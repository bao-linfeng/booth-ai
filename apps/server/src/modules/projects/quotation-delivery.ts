import type pg from 'pg';
import { contactMethods, type ContactMethod } from './domain.js';
import { localCalendarDate, type SavedQuotation } from './quotation.js';

export const deliveryStatuses = ['pending', 'accepted', 'failed', 'manual', 'unknown'] as const;
type DeliveryStatus = (typeof deliveryStatuses)[number];
export type QuoteEvidence =
  | { type: 'platform'; quotationRevision: number; sentAt: string; channel: ContactMethod }
  | { type: 'external_manual'; reference: string; sentAt: string; channel: ContactMethod };

// 旧版系统发送与同事务的报价事件共用项目版本号；人工跟进永远另增一个版本。
export function isQuotationEmailFollowUpSql(alias: string) {
  return `(COALESCE(${alias}.payload->>'source'='quotation_email',false) OR
    (${alias}.payload @> '{"quoteEvidence":{"type":"platform","channel":"email"}}' AND EXISTS (
      SELECT 1 FROM project_events saved WHERE saved.project_id=${alias}.project_id AND saved.kind='quotation'
      AND saved.payload->>'revision'=${alias}.payload->>'revision'
      AND saved.payload->>'quotationRevision'=${alias}.payload#>>'{quoteEvidence,quotationRevision}')))`;
}

// 新邮件入队不改变销售阶段。旧邮件和人工交付仍按已报价跟进记录识别。
export const deliveryAttemptSql = `kind='follow-up' AND (payload->>'source'='quotation_email'
  OR (payload->>'status'='quoted' AND (payload->>'fromStatus' IS DISTINCT FROM 'quoted' OR payload ? 'quoteEvidence')))`;

type EvidenceQuotation = Pick<SavedQuotation, 'completeness' | 'createdAt' | 'validUntil' | 'validityTimeZone'>;
export function validPlatformEvidence(quotation: EvidenceQuotation | null, sentAt: string) {
  return (
    !!quotation &&
    quotation.completeness === 'ready' &&
    Date.parse(sentAt) >= Date.parse(quotation.createdAt) &&
    localCalendarDate(sentAt, quotation.validityTimeZone) <= quotation.validUntil
  );
}

interface DeliveryRow {
  projectId: string;
  revision: number | null;
  requestedAt: Date;
  automatic: boolean;
  evidence: QuoteEvidence | null;
  design: boolean;
  quotation: EvidenceQuotation | null;
  queued: boolean;
  result: string | null;
  resultAt: Date | null;
  errorCode: string | null;
}

function statusOf(row: DeliveryRow): DeliveryStatus {
  if (row.automatic) {
    if (row.result === 'delivered') return 'accepted';
    if (row.result === 'failed') return 'failed';
    return row.queued ? 'pending' : 'unknown';
  }
  // 旧跟进可能没有凭据，或同阶段追加时没有校验凭据。
  const e = row.evidence;
  if (
    !e ||
    !contactMethods.includes(e.channel) ||
    !Number.isFinite(Date.parse(e.sentAt)) ||
    Date.parse(e.sentAt) > row.requestedAt.getTime() + 300_000
  )
    return 'unknown';
  if (e.type === 'external_manual' && !row.design && typeof e.reference === 'string' && e.reference.trim()) return 'manual';
  if (e.type === 'platform' && validPlatformEvidence(row.quotation, e.sentAt)) return 'manual';
  return 'unknown';
}

interface QuotationDelivery {
  revision: number | null;
  status: DeliveryStatus;
  errorCode: string | null;
  requestedAt: Date;
  at: Date;
}

/** 按发起顺序而非 Worker 完成顺序归档。旧修订的迟到结果不能覆盖新修订。 */
export async function loadQuotationDeliveries(db: pg.Pool | pg.PoolClient, ids: string[], scope: 'latest' | 'history' = 'history') {
  const byProject = new Map<string, QuotationDelivery[]>();
  if (!ids.length) return byProject;
  const { rows } = await db.query<DeliveryRow>(
    `SELECT e.project_id AS "projectId", q.revision, e.created_at AS "requestedAt",
      ${isQuotationEmailFollowUpSql('e')} AS automatic,
      e.payload->'quoteEvidence' AS evidence,p.source_type='design_quote' AS design,
      jsonb_build_object('completeness',q.snapshot->>'completeness','createdAt',q.snapshot->>'createdAt',
        'validUntil',q.snapshot->>'validUntil','validityTimeZone',q.snapshot->>'validityTimeZone') AS quotation,
      m.id IS NOT NULL AS queued,
      CASE WHEN m.delivered_at IS NOT NULL THEN 'delivered' WHEN m.failed_at IS NOT NULL THEN 'failed'
        ELSE outcome.payload->>'status' END AS result,
      coalesce(m.delivered_at,m.failed_at,outcome.created_at) AS "resultAt",
      coalesce(m.last_error_code,outcome.payload->>'errorCode') AS "errorCode"
    FROM (
      SELECT ${scope === 'latest' ? 'DISTINCT ON (project_id)' : ''} project_id,id,created_at,payload
      FROM project_events WHERE project_id=ANY($1::uuid[]) AND ${deliveryAttemptSql}
      ${scope === 'latest' ? 'ORDER BY project_id,created_at DESC,id DESC' : ''}
    ) e JOIN projects p ON p.id=e.project_id
    LEFT JOIN project_quotation_revisions q ON q.project_id=e.project_id
      AND q.revision::text=coalesce(e.payload->>'quotationRevision',e.payload#>>'{quoteEvidence,quotationRevision}')
    LEFT JOIN project_quotation_emails m ON m.project_id=e.project_id AND m.quotation_revision=q.revision
    LEFT JOIN LATERAL (
      SELECT payload,created_at FROM project_events WHERE project_id=e.project_id AND kind='quotation-email'
      AND payload->>'quotationRevision'=q.revision::text ORDER BY created_at DESC,id DESC LIMIT 1
    ) outcome ON m.id IS NULL
    ORDER BY e.created_at,e.id`,
    [ids],
  );
  for (const row of rows) {
    const deliveries = byProject.get(row.projectId) ?? [];
    const status = statusOf(row);
    deliveries.push({
      revision: row.revision,
      status,
      errorCode: status === 'failed' ? row.errorCode : null,
      requestedAt: row.requestedAt,
      at: row.automatic && row.resultAt ? row.resultAt : row.requestedAt,
    });
    byProject.set(row.projectId, deliveries);
  }
  return byProject;
}

export async function withQuotationDelivery<T extends { projectId: string }>(db: pg.Pool, projects: T[]) {
  const deliveries = await loadQuotationDeliveries(
    db,
    projects.map(project => project.projectId),
    'latest',
  );
  return projects.map(project => {
    const latest = deliveries.get(project.projectId)?.at(-1);
    const quotationDelivery = latest?.revision ? { revision: latest.revision, status: latest.status, errorCode: latest.errorCode } : null;
    return { ...project, quotationDelivery };
  });
}
