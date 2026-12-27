import type pg from 'pg';
import { leasedOutbox } from '../../infra/leased-outbox.js';
import { escapeHtml, fill } from '../../infra/mail-template.js';
import { MAIL_RETRY_BACKOFF } from '../../infra/mailer.js';
import type { MessageLocale } from '../match/messages/index.js';
import { receiptEmailMessages } from './receipt-email-messages.js';

// 回执邮件是受理的副作用：发信失败不影响项目受理，Worker 崩溃于发送后、完成前时可能重复发送。
export const RECEIPT_EMAIL_MAX_ATTEMPTS = 6;
// 同一收件人 24 小时内最多入队的回执数，超出后静默跳过，防止匿名提交被用来批量骚扰任意邮箱
export const RECEIPT_EMAIL_DAILY_LIMIT_PER_RECIPIENT = 5;
export const RECEIPT_EMAIL_LEASE_SECONDS = 120;

const outbox = leasedOutbox({
  table: 'project_receipt_emails',
  maxAttempts: RECEIPT_EMAIL_MAX_ATTEMPTS,
  backoff: MAIL_RETRY_BACKOFF,
});

export interface ReceiptEmailInput {
  projectId: string;
  recipient: string;
  locale: MessageLocale;
  accountBound: boolean;
}

export async function enqueueReceiptEmail(client: pg.PoolClient, input: ReceiptEmailInput): Promise<boolean> {
  const result = await client.query(
    `INSERT INTO project_receipt_emails(project_id,recipient,locale,account_bound)
    SELECT $1,$2,$3,$4 WHERE (SELECT count(*) FROM project_receipt_emails
      WHERE lower(recipient)=lower($2) AND created_at > now() - interval '24 hours') < $5`,
    [input.projectId, input.recipient, input.locale, input.accountBound, RECEIPT_EMAIL_DAILY_LIMIT_PER_RECIPIENT],
  );
  return result.rowCount === 1;
}

export interface ReceiptEmail {
  id: string;
  projectId: string;
  recipient: string;
  locale: MessageLocale;
  accountBound: boolean;
  attempts: number;
  projectNo: string;
  requestNo: string;
  sourceType: 'quote_request' | 'custom_request' | 'design_quote';
  contactName: string;
  exhibition: { name: string; city: string; startDate: string; endDate: string } | null;
  schemeName: string | null;
  schemeCode: string | null;
}

export async function claimReceiptEmails(database: Pick<pg.Pool, 'query'>, limit = 10): Promise<ReceiptEmail[]> {
  return (
    await database.query<ReceiptEmail>(
      `${outbox.claim('r')}, projects p
     WHERE r.id = claimed.id AND p.id = r.project_id
     RETURNING r.id, r.project_id AS "projectId", r.recipient, r.locale, r.account_bound AS "accountBound", r.attempts,
       p.project_no AS "projectNo", p.request_no AS "requestNo", p.source_type AS "sourceType",
       p.request_snapshot->'contact'->>'name' AS "contactName", p.request_snapshot->'exhibition' AS exhibition,
       p.scheme_snapshot->>'name' AS "schemeName", p.scheme_code AS "schemeCode"`,
      [limit, RECEIPT_EMAIL_LEASE_SECONDS],
    )
  ).rows;
}

export const completeReceiptEmail = (database: Pick<pg.Pool, 'query'>, id: string) => outbox.complete(database, id);
export const releaseReceiptEmails = (database: Pick<pg.Pool, 'query'>, ids: string[]) => outbox.release(database, ids);
export const failReceiptEmail = (
  database: Pick<pg.Pool, 'query'>,
  email: Pick<ReceiptEmail, 'id' | 'attempts'>,
  code: string,
  permanent: boolean,
) => outbox.fail(database, email, code, permanent);

export function renderReceiptEmail(email: ReceiptEmail, clientPublicUrl: string) {
  const m = receiptEmailMessages[email.locale] ?? receiptEmailMessages.zh;
  const link = email.accountBound
    ? `${clientPublicUrl}/projects/${encodeURIComponent(email.projectId)}`
    : `${clientPublicUrl}/login?redirect=${encodeURIComponent('/projects')}`;
  const rows: [string, string][] = [
    [m.typeLabel, email.sourceType === 'design_quote' ? m.typeDesign : email.sourceType === 'quote_request' ? m.typeQuote : m.typeManual],
    [m.projectNo, email.projectNo],
    [m.requestNo, email.requestNo],
    ...(email.exhibition
      ? [
          [
            m.exhibition,
            `${email.exhibition.name} · ${email.exhibition.city} · ${email.exhibition.startDate} ~ ${email.exhibition.endDate}`,
          ] as [string, string],
        ]
      : []),
    ...(email.schemeCode
      ? [[m.scheme, email.schemeName ? `${email.schemeName} (${email.schemeCode})` : email.schemeCode] as [string, string]]
      : []),
  ];
  const greeting = fill(m.greeting, { name: email.contactName || email.recipient });
  const view = email.accountBound ? m.viewAccount : fill(m.viewGuest, { email: email.recipient });
  const text = [
    greeting,
    '',
    m.title,
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    m.note,
    '',
    view,
    link,
    '',
    m.footer,
  ].join('\n');
  const dir = email.locale === 'ar' ? 'rtl' : 'ltr';
  const html =
    `<!doctype html><html lang="${email.locale}" dir="${dir}"><body style="font-family:Arial,sans-serif;line-height:1.6;color:#1f2937">` +
    `<p>${escapeHtml(greeting)}</p><h2 style="font-size:18px">${escapeHtml(m.title)}</h2>` +
    `<table style="border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">${escapeHtml(label)}</td><td style="padding:4px 0">${escapeHtml(value)}</td></tr>`).join('')}</table>` +
    `<p>${escapeHtml(m.note)}</p><p>${escapeHtml(view)}<br><a href="${escapeHtml(link)}">${escapeHtml(link)}</a></p>` +
    `<p style="color:#9ca3af;font-size:12px">${escapeHtml(m.footer)}</p></body></html>`;
  return { subject: `${m.title} · ${email.projectNo}`, text, html };
}
