import type pg from 'pg';
import { transaction } from '../../infra/database.js';
import { leasedOutbox } from '../../infra/leased-outbox.js';
import { escapeHtml, fill } from '../../infra/mail-template.js';
import { MAIL_RETRY_BACKOFF } from '../../infra/mailer.js';
import type { CsLocale } from './domain.js';
import { csEmailMessages } from './email-messages.js';

// 客服邮件 outbox（设计 §8.3、计划 §6.6）：租约、退避与永久失败沿用 infra/leased-outbox，取消与顺延是本表特有的终态与动作。
// 每个（会话，类型，收件人）至多一封待发邮件，期间的新消息合并进去；发送时记录覆盖到的 seq，下一封从这里继续。
export const CS_EMAIL_MAX_ATTEMPTS = 6;
export const CS_EMAIL_LEASE_SECONDS = 120;
const pending = 'sent_at IS NULL AND cancelled_at IS NULL AND failed_at IS NULL';
const outbox = leasedOutbox({
  table: 'cs_email_outbox',
  dueColumn: 'due_at',
  doneColumn: 'sent_at',
  pending,
  maxAttempts: CS_EMAIL_MAX_ATTEMPTS,
  backoff: MAIL_RETRY_BACKOFF,
});

type Db = Pick<pg.Pool, 'query'>;

/** 客户留言后，为每个通知邮箱入队（坐席语言）；距上一封不足 10 分钟时顺延 */
export async function enqueueOfflineNotice(db: Db, conversationId: string, recipients: string[], locale: CsLocale): Promise<void> {
  if (recipients.length === 0) return;
  await db.query(
    `INSERT INTO cs_email_outbox(conversation_id,kind,recipient,locale,after_seq,due_at)
    SELECT $1,'offline_notice',r.recipient,$3,COALESCE(prev.covered_seq,0),GREATEST(now(),COALESCE(prev.sent_at + interval '10 minutes',now()))
    FROM unnest($2::text[]) AS r(recipient)
    LEFT JOIN LATERAL (SELECT covered_seq, sent_at FROM cs_email_outbox o WHERE o.conversation_id=$1 AND o.kind='offline_notice'
      AND o.recipient=r.recipient AND o.sent_at IS NOT NULL ORDER BY o.sent_at DESC LIMIT 1) prev ON true
    ON CONFLICT DO NOTHING`,
    [conversationId, recipients, locale],
  );
}

/** 回复提醒：坐席回复 5 分钟后到期；到期时客户仍在线则每分钟顺延，自首条回复起最多顺延 30 分钟 */
const REPLY_DELAY_MINUTES = 5;
const REPLY_ONLINE_RECHECK_SECONDS = 60;
const REPLY_MAX_DEFER_MINUTES = 30;

/**
 * 坐席发出 text 后：已开启回复邮件且有可用邮箱时，一律排一封延迟提醒；已有待发行时合并。
 * 是否真正发送在到期时以已读游标为准（见 loadEmailContent），在线状态只用于顺延，不在入队时判断。
 * 收件人优先使用会话联系邮箱，登录用户没有时使用账户邮箱。与发消息共用事务，对配置加共享锁直到入队提交。
 * 每封新提醒从触发入队的回复算起，重新启用时不补发已取消或停用期间的旧回复。
 */
export async function scheduleReplyNotice(db: Db, conversationId: string): Promise<boolean> {
  const row = (
    await db.query<{ enabled: boolean; recipient: string | null; locale: CsLocale; afterSeq: string }>(
      `SELECT s.reply_email_enabled AS enabled, lower(COALESCE(c.contact_email, u.email)) AS recipient, c.customer_locale AS locale, c.last_public_seq - 1 AS "afterSeq"
     FROM cs_conversations c CROSS JOIN cs_settings s LEFT JOIN users u ON u.id=c.customer_user_id WHERE c.id=$1 FOR SHARE OF s`,
      [conversationId],
    )
  ).rows[0];
  if (!row?.enabled || !row.recipient) return false;
  const result = await db.query(
    `INSERT INTO cs_email_outbox(conversation_id,kind,recipient,locale,after_seq,due_at)
    SELECT $1,'reply_notice',$2,$3,$4,now() + make_interval(mins => $5)
    WHERE NOT EXISTS (SELECT 1 FROM cs_email_outbox WHERE conversation_id=$1 AND kind='reply_notice' AND ${pending})
    ON CONFLICT DO NOTHING`,
    [conversationId, row.recipient, row.locale, row.afterSeq, REPLY_DELAY_MINUTES],
  );
  return result.rowCount === 1;
}

/** 关闭设置时，连同已被批量领取、尚在等候投递的提醒一起取消。 */
export async function cancelPendingReplyNotices(db: Db): Promise<void> {
  await db.query(`UPDATE cs_email_outbox SET cancelled_at=now(), locked_until=NULL WHERE kind='reply_notice' AND ${pending}`);
}

/** 和发消息一样先锁会话，再用新快照复核未读。若查询正文期间有新回复或部分已读，保留提醒重新取正文。 */
export async function beginReplyDelivery(pool: pg.Pool, email: CsEmail, firstSeq: string | undefined): Promise<boolean> {
  return transaction(pool, async db => {
    await db.query('SELECT id FROM cs_conversations WHERE id=$1 FOR UPDATE', [email.conversationId]);
    const row = (
      await db.query<{ unread: boolean; stale: boolean }>(
        `SELECT s.reply_email_enabled AND c.deleted_at IS NULL AND EXISTS (
           SELECT 1 FROM cs_messages m WHERE m.conversation_id=c.id AND m.seq > GREATEST(o.after_seq, c.customer_read_seq)
           AND m.deleted_at IS NULL AND m.visibility='public' AND m.sender_type='agent' AND m.kind='text'
         ) AS unread, c.customer_read_seq >= $2::bigint AS stale
         FROM cs_email_outbox o JOIN cs_conversations c ON c.id=o.conversation_id CROSS JOIN cs_settings s
         WHERE o.id=$1 AND ${pending} AND locked_until > clock_timestamp() AND o.attempts=$3 FOR UPDATE OF o`,
        [email.id, firstSeq ?? '0', email.attempts],
      )
    ).rows[0];
    if (!row) return false;
    if (!row.unread) await cancelCsEmail(db, email.id);
    else if (row.stale) await deferCsEmail(db, email.id);
    else return true;
    return false;
  });
}

/** 客户读完全部消息时取消尚未投递的回复提醒；正在投递（租约内）的不受影响，投递时会按已读游标重新筛选 */
export async function cancelReplyNotices(db: Db, conversationId: string): Promise<void> {
  await db.query(
    `UPDATE cs_email_outbox SET cancelled_at=now() WHERE conversation_id=$1 AND kind='reply_notice' AND ${pending}
    AND (locked_until IS NULL OR locked_until < now())`,
    [conversationId],
  );
}

export interface CsEmail {
  id: string;
  conversationId: string;
  kind: 'offline_notice' | 'reply_notice';
  recipient: string;
  locale: CsLocale;
  afterSeq: string;
  attempts: number;
  conversationNo: string;
  deleted: boolean;
  /** 回复提醒自首条回复起未满最长顺延时间：客户在线时可再顺延 */
  deferrable: boolean;
}

export async function claimCsEmails(db: Db, limit = 10): Promise<CsEmail[]> {
  return (
    await db.query<CsEmail>(
      `${outbox.claim('o')}, cs_conversations c
    WHERE o.id=claimed.id AND c.id=o.conversation_id
    RETURNING o.id, o.conversation_id AS "conversationId", o.kind, o.recipient, o.locale, o.after_seq AS "afterSeq", o.attempts,
      c.conversation_no AS "conversationNo", c.deleted_at IS NOT NULL AS deleted,
      o.created_at > now() - make_interval(mins => $3) AS deferrable`,
      [limit, CS_EMAIL_LEASE_SECONDS, REPLY_MAX_DEFER_MINUTES],
    )
  ).rows;
}

export interface EmailLine {
  seq: string;
  body: string;
  translation: string | null;
}
export interface EmailContent {
  lines: EmailLine[];
  total: number;
  customer: string | null;
  visitor: boolean;
  contexts: string[];
  contactEmail: string | null;
}

/**
 * 邮件覆盖的消息：离线通知取客户留言（附坐席语言译文）；回复通知只取客户尚未读到的坐席回复，最多展示最近 3 条（附客户语言译文）。
 * 已读游标在发送时读取，入队后客户读过的回复不会再出现在邮件里，全部读过时返回空列表（调用方取消该邮件）。
 */
export async function loadEmailContent(db: Db, email: CsEmail): Promise<EmailContent> {
  const offline = email.kind === 'offline_notice';
  const rows = (
    await db.query<EmailLine>(
      `SELECT m.seq, m.body, t.body AS translation FROM cs_messages m
      JOIN cs_conversations c ON c.id=m.conversation_id
      LEFT JOIN cs_message_translations t ON t.message_id=m.id AND t.target_locale=$3 AND t.status='done'
    WHERE m.conversation_id=$1 AND m.seq > $2 AND m.deleted_at IS NULL AND m.visibility='public'
      AND ${offline ? "m.kind='offline'" : "m.sender_type='agent' AND m.kind='text' AND m.seq > c.customer_read_seq"} ORDER BY m.seq`,
      [email.conversationId, email.afterSeq, email.locale],
    )
  ).rows;
  const info = (
    await db.query<{ username: string | null; visitor: boolean; contactEmail: string | null; contexts: string[] }>(
      `SELECT u.username, c.visitor_id IS NOT NULL AS visitor, c.contact_email AS "contactEmail",
       ARRAY(SELECT CASE WHEN x.kind='scheme' THEN (x.snapshot->>'schemeCode') || ' ' || (x.snapshot->>'name') WHEN x.kind='design' THEN (x.snapshot->>'name') || ' V' || (x.snapshot->>'revision') ELSE x.snapshot->>'projectNo' END
             FROM cs_conversation_contexts x WHERE x.conversation_id=c.id ORDER BY x.created_at) AS contexts
     FROM cs_conversations c LEFT JOIN users u ON u.id=c.customer_user_id WHERE c.id=$1`,
      [email.conversationId],
    )
  ).rows[0];
  return {
    lines: offline ? rows : rows.slice(-3),
    total: rows.length,
    customer: info?.username ?? null,
    visitor: info?.visitor ?? true,
    contexts: info?.contexts ?? [],
    contactEmail: info?.contactEmail ?? null,
  };
}

const clip = (value: string, length: number) => (value.length > length ? `${value.slice(0, length)}…` : value);

/** 纯文本 + HTML；正文一律转义，链接不带任何凭据 */
export function renderCsEmail(email: CsEmail, content: EmailContent, clientPublicUrl: string) {
  const m = csEmailMessages[email.locale] ?? csEmailMessages.zh;
  const dir = email.locale === 'ar' ? 'rtl' : 'ltr';
  const shell = (body: string) =>
    `<!doctype html><html lang="${email.locale}" dir="${dir}"><body style="font-family:Arial,sans-serif;line-height:1.6;color:#1f2937">${body}` +
    `<p style="color:#9ca3af;font-size:12px">${escapeHtml(m.footer)}</p></body></html>`;
  const paragraph = (value: string) => `<p style="white-space:pre-wrap">${escapeHtml(value)}</p>`;
  if (email.kind === 'offline_notice') {
    const customer = content.visitor
      ? `${m.visitor} · ${content.contactEmail ?? ''}`
      : `${content.customer ?? ''}${content.contactEmail ? ` · ${content.contactEmail}` : ''}`;
    const rows: [string, string][] = [
      [m.conversationNo, email.conversationNo],
      [m.customer, customer],
      ...(content.contexts.length ? [[m.contexts, content.contexts.join('；')] as [string, string]] : []),
    ];
    const lines = content.lines.map(line => ({ body: line.body, translation: line.translation }));
    const text = [
      m.offlineTitle,
      ...rows.map(([label, value]) => `${label}: ${value}`),
      '',
      `${m.messages}:`,
      ...lines.flatMap(line => [line.body, ...(line.translation ? [`${m.translation}: ${line.translation}`] : []), '']),
      m.offlineNote,
      '',
      m.footer,
    ].join('\n');
    const html = shell(
      `<h2 style="font-size:18px">${escapeHtml(m.offlineTitle)}</h2><table style="border-collapse:collapse">` +
        rows
          .map(
            ([label, value]) =>
              `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`,
          )
          .join('') +
        `</table><h3 style="font-size:16px">${escapeHtml(m.messages)}</h3>` +
        lines
          .map(
            line =>
              paragraph(line.body) +
              (line.translation
                ? `<p style="white-space:pre-wrap;color:#6b7280">${escapeHtml(`${m.translation}: ${line.translation}`)}</p>`
                : ''),
          )
          .join('') +
        paragraph(m.offlineNote),
    );
    return { subject: fill(m.offlineSubject, { conversationNo: email.conversationNo }), text, html };
  }
  const link = `${clientPublicUrl}/?cs=open`;
  const replies = content.lines.map(line => clip(line.translation ?? line.body, 200));
  const more = content.total > replies.length ? fill(m.replyMore, { count: content.total - replies.length }) : null;
  const text = [
    m.replyTitle,
    '',
    m.replyIntro,
    ...replies.flatMap(reply => [reply, '']),
    ...(more ? [more, ''] : []),
    m.replyAction,
    link,
    '',
    m.footer,
  ].join('\n');
  const html = shell(
    `<h2 style="font-size:18px">${escapeHtml(m.replyTitle)}</h2>${paragraph(m.replyIntro)}` +
      replies
        .map(
          reply =>
            `<blockquote style="margin:8px 0;padding:8px 12px;background:#f3f4f6;white-space:pre-wrap">${escapeHtml(reply)}</blockquote>`,
        )
        .join('') +
      (more ? paragraph(more) : '') +
      `<p>${escapeHtml(m.replyAction)}<br><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>`,
  );
  return { subject: fill(m.replySubject, { conversationNo: email.conversationNo }), text, html };
}

/**
 * 标记已发送并记录覆盖到的 seq。投递期间新到的消息不在本封邮件内，此时补一封待发邮件：
 * 离线通知距本封 10 分钟后发送，回复通知 5 分钟后发送（到期时同样按已读游标筛选、在线时顺延）。
 */
export async function completeCsEmail(pool: pg.Pool, email: CsEmail, coveredSeq: string): Promise<void> {
  await transaction(pool, async db => {
    await db.query('SELECT id FROM cs_conversations WHERE id=$1 FOR UPDATE', [email.conversationId]);
    if (email.kind === 'reply_notice') await db.query('SELECT id FROM cs_settings WHERE id FOR SHARE');
    // 已经交给 SMTP 的邮件无法撤回。如投递期间关闭，按实际送达记账，但不再补排提醒。
    const completed = await db.query<{ cancelled: boolean }>(
      `UPDATE cs_email_outbox SET sent_at=now(), covered_seq=$2, locked_until=NULL, last_error_code=NULL, cancelled_at=NULL
     WHERE id=$1 AND sent_at IS NULL RETURNING OLD.cancelled_at IS NOT NULL AS cancelled`,
      [email.id, coveredSeq],
    );
    if (!completed.rows[0] || completed.rows[0].cancelled) return;
    const offline = email.kind === 'offline_notice';
    await db.query(
      `INSERT INTO cs_email_outbox(conversation_id,kind,recipient,locale,after_seq,due_at)
    SELECT $1,$2,$3,$4,$5,now() + make_interval(mins => $6)
    WHERE ${offline ? '' : 'EXISTS (SELECT 1 FROM cs_settings WHERE id AND reply_email_enabled) AND'}
      EXISTS (SELECT 1 FROM cs_messages m JOIN cs_conversations c ON c.id=m.conversation_id WHERE m.conversation_id=$1 AND m.seq > $5
      AND m.deleted_at IS NULL AND c.deleted_at IS NULL AND ${offline ? "m.kind='offline'" : "m.sender_type='agent' AND m.kind='text' AND m.seq > c.customer_read_seq"})
    ON CONFLICT DO NOTHING`,
      [email.conversationId, email.kind, email.recipient, email.locale, coveredSeq, offline ? 10 : REPLY_DELAY_MINUTES],
    );
  });
}

/** 客户仍在线：释放租约并稍后重新检查，不计入尝试次数 */
export async function deferCsEmail(db: Db, id: string): Promise<void> {
  await db.query(
    `UPDATE cs_email_outbox SET locked_until=NULL, attempts=GREATEST(attempts-1,0), due_at=now() + make_interval(secs => $2)
    WHERE id=$1 AND ${pending}`,
    [id, REPLY_ONLINE_RECHECK_SECONDS],
  );
}

export const releaseCsEmails = (db: Db, ids: string[]) => outbox.release(db, ids);

export async function cancelCsEmail(db: Db, id: string): Promise<void> {
  await db.query(`UPDATE cs_email_outbox SET cancelled_at=now(), locked_until=NULL WHERE id=$1 AND ${pending}`, [id]);
}

export const csEmailBackoffSeconds = outbox.backoffSeconds;

export const failCsEmail = (db: Db, email: Pick<CsEmail, 'id' | 'attempts'>, code: string, permanent: boolean) =>
  outbox.fail(db, email, code, permanent, sql => `${sql} AND cancelled_at IS NULL`);
