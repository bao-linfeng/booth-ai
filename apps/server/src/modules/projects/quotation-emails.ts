import { receiptEmailMessages } from './receipt-email-messages.js';
import type pg from 'pg';
import { transaction } from '../../infra/database.js';
import { deliveryAttemptSql } from './quotation-delivery.js';
import { leasedOutbox } from '../../infra/leased-outbox.js';
import { escapeHtml, fill } from '../../infra/mail-template.js';
import { MAIL_RETRY_BACKOFF } from '../../infra/mailer.js';
import { DEFAULT_MESSAGE_LOCALE, type MessageLocale } from '../match/messages/index.js';
import { quotationEmailMessages } from './quotation-email-messages.js';
import type { SavedQuotation } from './quotation.js';
import { quotationScopeRows, quotationWorkbookMessages } from './quotation-workbook-messages.js';

// 入队不改变销售阶段。delivered_at 代表邮件服务接受，不代表客户收到或已读。
export const QUOTATION_EMAIL_MAX_ATTEMPTS = 6;
export const QUOTATION_EMAIL_LEASE_SECONDS = 120;

const outbox = leasedOutbox({
  table: 'project_quotation_emails',
  maxAttempts: QUOTATION_EMAIL_MAX_ATTEMPTS,
  backoff: MAIL_RETRY_BACKOFF,
});

/** 语言沿用受理回执（提交时的界面语言），没有回执的项目用默认语言 */
export async function enqueueQuotationEmail(
  client: pg.PoolClient,
  input: { projectId: string; quotationRevision: number; recipient: string; requestedBy: string },
): Promise<void> {
  await client.query(
    `INSERT INTO project_quotation_emails(project_id,quotation_revision,recipient,locale,requested_by)
    VALUES($1,$2,$3,COALESCE((SELECT locale FROM project_receipt_emails WHERE project_id=$1),$5),$4)`,
    [input.projectId, input.quotationRevision, input.recipient, input.requestedBy, DEFAULT_MESSAGE_LOCALE],
  );
}

export interface QuotationEmail {
  id: string;
  projectId: string;
  recipient: string;
  locale: MessageLocale;
  attempts: number;
  projectNo: string;
  sourceType?: 'quote_request' | 'custom_request' | 'design_quote';
  schemeCode: string | null;
  contact: { name: string; email?: string; phone?: string };
  company?: string;
  quotation: SavedQuotation;
}

export async function claimQuotationEmails(database: Pick<pg.Pool, 'query'>, limit = 10): Promise<QuotationEmail[]> {
  return (
    await database.query<QuotationEmail>(
      `${outbox.claim('e')}, projects p, project_quotation_revisions q
     WHERE e.id = claimed.id AND p.id = e.project_id AND q.project_id = e.project_id AND q.revision = e.quotation_revision
     RETURNING e.id, e.project_id AS "projectId", e.recipient, e.locale, e.attempts,
       p.project_no AS "projectNo", p.scheme_code AS "schemeCode",p.source_type AS "sourceType",
       p.request_snapshot->'contact' AS contact, p.request_snapshot->>'company' AS company, q.snapshot AS quotation`,
      [limit, QUOTATION_EMAIL_LEASE_SECONDS],
    )
  ).rows.map(row => (row.company === null ? { ...row, company: undefined } : row));
}

// 邮件服务接受与终态失败都在同一条语句里写入时间线事件（系统事件，无操作人）
const recordEvent = (status: 'delivered' | 'failed') => `INSERT INTO project_events(project_id,kind,payload,created_at)
    SELECT project_id,'quotation-email',
      jsonb_build_object('status','${status}','quotationRevision',quotation_revision,'recipient',recipient,'errorCode',last_error_code),
      clock_timestamp() FROM done`;

export async function completeQuotationEmail(database: pg.Pool, id: string) {
  await transaction(database, async client => {
    // SMTP 调用已结束。先与保存、人工交付串行，再用下一条语句的快照判断最新发起记录。
    await client.query('SELECT id FROM projects WHERE id=(SELECT project_id FROM project_quotation_emails WHERE id=$1) FOR UPDATE', [id]);
    await outbox.complete(
      client,
      id,
      update => `WITH done AS (
      ${update} AND failed_at IS NULL RETURNING project_id, quotation_revision, recipient, last_error_code
    ), latest AS (
      SELECT payload FROM project_events WHERE project_id=(SELECT project_id FROM done)
        AND ((${deliveryAttemptSql}) OR (kind='follow-up' AND payload->>'status' IN ('won','lost','closed')))
      ORDER BY created_at DESC,id DESC LIMIT 1
    ), advanced AS (
      UPDATE projects p SET status='quoted',revision=revision+1,updated_at=clock_timestamp()
      FROM done d, latest l
      WHERE p.id=d.project_id AND p.status IN ('pending','following')
        AND l.payload->>'source'='quotation_email' AND l.payload->>'quotationRevision'=d.quotation_revision::text
        AND l.payload->>'status' IS DISTINCT FROM 'quoted'
      RETURNING p.revision
    )
    ${recordEvent('delivered')}`,
    );
  });
}

export const releaseQuotationEmails = (database: Pick<pg.Pool, 'query'>, ids: string[]) => outbox.release(database, ids);

export const failQuotationEmail = (
  database: Pick<pg.Pool, 'query'>,
  email: Pick<QuotationEmail, 'id' | 'attempts'>,
  code: string,
  permanent: boolean,
) =>
  outbox.fail(
    database,
    email,
    code,
    permanent,
    update => `WITH done AS (${update} AND failed_at IS NULL RETURNING project_id, quotation_revision, recipient, last_error_code, failed_at, requested_by),
    failure AS (${recordEvent('failed')} WHERE failed_at IS NOT NULL RETURNING id, project_id)
    INSERT INTO project_notification_outbox(project_id,event_id,audience,recipient_admin_id)
    SELECT f.project_id,f.id,'recipient',COALESCE(p.assignee_admin_id,d.requested_by)
    FROM failure f JOIN projects p ON p.id=f.project_id JOIN done d ON d.project_id=f.project_id`,
  );

export function renderQuotationEmail(email: QuotationEmail) {
  const m = quotationEmailMessages[email.locale] ?? quotationEmailMessages[DEFAULT_MESSAGE_LOCALE];
  const quotation = email.quotation;
  const workbook = quotationWorkbookMessages[email.locale] ?? quotationWorkbookMessages[DEFAULT_MESSAGE_LOCALE];
  const basis = workbook.priceBases[quotation.priceBasis];
  const source = receiptEmailMessages[email.locale] ?? receiptEmailMessages.zh;
  const rows: [string, string][] = [
    [
      source.typeLabel,
      email.sourceType === 'design_quote'
        ? source.typeDesign
        : email.sourceType === 'custom_request'
          ? source.typeManual
          : source.typeQuote,
    ],
    [m.quotationNo, `${quotation.quotationNo} (r${quotation.revision})`],
    [m.projectNo, email.projectNo],
    [m.total, `${quotation.currency} ${quotation.totalAmount ?? ''}`],
    [m.priceBasis, basis],
    ...quotationScopeRows(quotation, workbook),
    [m.validUntil, `${quotation.validUntil} (${quotation.validityTimeZone})`],
  ];
  // 客户可见的范围与条款为选填，空的不展示
  const sections = (
    [
      [m.inclusions, quotation.inclusions],
      [m.exclusions, quotation.exclusions],
      [m.terms, quotation.terms],
    ] as [string, string][]
  ).filter(([, value]) => value.trim());
  const greeting = fill(m.greeting, { name: email.contact.name || email.recipient });
  const text = [
    greeting,
    '',
    m.intro,
    ...rows.map(([label, value]) => `${label}: ${value}`),
    ...sections.flatMap(([label, value]) => ['', `${label}:`, value]),
    '',
    m.note,
    '',
    m.footer,
  ].join('\n');
  const dir = email.locale === 'ar' ? 'rtl' : 'ltr';
  const html =
    `<!doctype html><html lang="${email.locale}" dir="${dir}"><body style="font-family:Arial,sans-serif;line-height:1.6;color:#1f2937">` +
    `<p>${escapeHtml(greeting)}</p><h2 style="font-size:18px">${escapeHtml(m.title)}</h2><p>${escapeHtml(m.intro)}</p>` +
    `<table style="border-collapse:collapse">${rows.map(([label, value]) => `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">${escapeHtml(label)}</td><td style="padding:4px 0">${escapeHtml(value)}</td></tr>`).join('')}</table>` +
    sections
      .map(
        ([label, value]) =>
          `<h3 style="font-size:14px;margin:16px 0 4px">${escapeHtml(label)}</h3><p style="white-space:pre-wrap;margin:0">${escapeHtml(value)}</p>`,
      )
      .join('') +
    `<p>${escapeHtml(m.note)}</p><p style="color:#9ca3af;font-size:12px">${escapeHtml(m.footer)}</p></body></html>`;
  return { subject: `${m.title} · ${quotation.quotationNo} r${quotation.revision}`, text, html };
}
