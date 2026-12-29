import type pg from 'pg';
import { projectError, type ProjectStatus } from './domain.js';
import type { MaterialsSnapshot, SchemeSnapshot } from './snapshot.js';
import { assigneeStatusSql, type AssigneeStatus } from './assignment.js';
import { activeStatusesSql, nextFollowUpSql, todayStartSql } from './follow-up-schedule.js';
import { dictionaryItemLabels } from '../dictionaries/service.js';
import type { StoredImage } from '../media/links.js';
import { isQuotationEmailFollowUpSql } from './quotation-delivery.js';

export interface RequestSnapshot {
  exhibition?: { name: string; countryCode: string; city: string; startDate: string; endDate: string };
  materialBudget?: { currency: string; amount: string };
  contact: { name: string; email?: string; phone?: string; legacyDetail?: string };
  company?: string;
  customerType?: string;
  scopeCodes?: string[];
  scopeNotes?: string;
  notes?: string;
  entryPoint?: string;
  originalDescription?: string;
  confirmedRequirements?: Record<string, unknown>;
  parsedRequirements?: Record<string, unknown>;
  requirementContext?: { originalDescription: string; confirmedRequirements: Record<string, unknown> };
  unresolvedQuestions?: string[];
  matchingSummary?: Record<string, unknown>;
  legacyIncomplete?: boolean;
  referenceScheme?: unknown;
}
export interface ProjectRecord {
  projectId: string;
  projectNo: string;
  requestNo: string;
  sourceType: 'quote_request' | 'custom_request' | 'design_quote';
  customerUserId: string | null;
  /** 待分配项目为空 */
  assigneeAdminId: string | null;
  assigneeName: string | null;
  assigneeStatus: AssigneeStatus;
  status: ProjectStatus;
  revision: number;
  schemeCode: string | null;
  request: RequestSnapshot;
  schemeSnapshot: SchemeSnapshot | null;
  materials: Partial<MaterialsSnapshot>;
  publicResult: string | null;
  /** 最新一条跟进记录约定的下次跟进时间 */
  nextFollowUpAt: Date | null;
  createdAt: string;
  updatedAt: string;
}
export interface ProjectQuery {
  page?: number;
  pageSize?: number;
  designId?: string;
  projectNo?: string;
  schemeCode?: string;
  status?: ProjectStatus;
  sourceType?: string;
  exhibitionName?: string;
  city?: string;
  customerName?: string;
  createdFrom?: string;
  createdTo?: string;
  customerUserId?: string;
  assigneeAdminId?: string;
  exhibitionStartFrom?: string;
  exhibitionStartTo?: string;
  /** unassigned：待分配；needs_assignment：待分配，或承接人已失效且项目未结束 */
  assignment?: 'needs_assignment' | 'needs_reassignment' | 'unassigned';
  /** 未结束项目中下次跟进已逾期 / 今天到期的，口径与工作台一致 */
  followUp?: 'overdue' | 'today';
}
export const projectColumns = `p.id AS "projectId",p.project_no AS "projectNo",p.request_no AS "requestNo",p.source_type AS "sourceType",
  p.customer_user_id AS "customerUserId",p.assignee_admin_id AS "assigneeAdminId",coalesce(a.nickname,a.username) AS "assigneeName",
  ${assigneeStatusSql('a')} AS "assigneeStatus",
  p.status,p.revision,p.scheme_code AS "schemeCode",p.request_snapshot AS request,p.scheme_snapshot AS "schemeSnapshot",
  p.materials_snapshot AS materials,p.public_result AS "publicResult",${nextFollowUpSql('p')} AS "nextFollowUpAt",p.created_at AS "createdAt",p.updated_at AS "updatedAt"`;
export async function getProject(db: pg.Pool | pg.PoolClient, id: string, userId?: string, lock = false): Promise<ProjectRecord> {
  const where = `WHERE p.id=$1 ${userId ? 'AND p.customer_user_id=$2' : ''}`;
  const args = userId ? [id, userId] : [id];
  // 先单独锁行再读：带 JOIN 的 FOR UPDATE 等锁后只重读被锁的 projects 行，
  // admins 仍是等锁前的快照，承接人刚被并发写入时姓名、状态会读成空
  if (lock) await db.query(`SELECT 1 FROM projects p ${where} FOR UPDATE`, args);
  const row = (
    await db.query<ProjectRecord>(`SELECT ${projectColumns} FROM projects p LEFT JOIN admins a ON a.id=p.assignee_admin_id ${where}`, args)
  ).rows[0];
  if (!row) throw projectError('RESOURCE_NOT_FOUND', 404);
  return row;
}
const listFrom = 'FROM projects p LEFT JOIN admins a ON a.id=p.assignee_admin_id';
export async function listProjects(db: pg.Pool, query: ProjectQuery, userId?: string) {
  const args: unknown[] = [];
  const conditions: string[] = [];
  const add = (clause: string, value: unknown) => {
    args.push(value);
    conditions.push(clause.replace('?', `$${args.length}`));
  };
  if (userId) add('p.customer_user_id=?', userId);
  for (const [field, column] of Object.entries({
    designId: 'p.design_id',
    projectNo: 'p.project_no',
    schemeCode: 'p.scheme_code',
    status: 'p.status',
    sourceType: 'p.source_type',
    customerUserId: 'p.customer_user_id',
    assigneeAdminId: 'p.assignee_admin_id',
  })) {
    const value = query[field as keyof ProjectQuery];
    if (value) add(`${column}=?`, value);
  }
  for (const [field, column] of Object.entries({
    exhibitionName: "p.request_snapshot->'exhibition'->>'name'",
    city: "p.request_snapshot->'exhibition'->>'city'",
  })) {
    const value = query[field as keyof ProjectQuery];
    if (value) add(`${column} ILIKE ?`, `%${String(value).replace(/[\\%_]/g, '\\$&')}%`);
  }
  if (query.customerName)
    add(
      "concat(p.request_snapshot->>'company',' ',p.request_snapshot->'contact'->>'name') ILIKE ?",
      `%${query.customerName.replace(/[\\%_]/g, '\\$&')}%`,
    );
  if (query.createdFrom) add('p.created_at>=?::date', query.createdFrom);
  if (query.createdTo) add("p.created_at<(?::date+interval '1 day')", query.createdTo);
  if (query.exhibitionStartFrom) add("p.request_snapshot->'exhibition'->>'startDate'>=?", query.exhibitionStartFrom);
  if (query.exhibitionStartTo) add("p.request_snapshot->'exhibition'->>'startDate'<=?", query.exhibitionStartTo);
  if (query.followUp === 'overdue') conditions.push(`p.status IN ${activeStatusesSql} AND ${nextFollowUpSql('p')}<now()`);
  if (query.followUp === 'today')
    conditions.push(
      `p.status IN ${activeStatusesSql} AND ${nextFollowUpSql('p')}>=${todayStartSql} AND ${nextFollowUpSql('p')}<${todayStartSql}+interval '1 day'`,
    );
  if (query.assignment === 'unassigned') conditions.push('p.assignee_admin_id IS NULL');
  if (query.assignment === 'needs_reassignment')
    conditions.push(`p.assignee_admin_id IS NOT NULL AND p.status IN ${activeStatusesSql} AND ${assigneeStatusSql('a')}<>'active'`);
  if (query.assignment === 'needs_assignment')
    conditions.push(
      `(p.assignee_admin_id IS NULL OR (p.status IN ('pending','following','quoted') AND ${assigneeStatusSql('a')}<>'active'))`,
    );
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 20;
  const rows = await db.query<ProjectRecord>(
    `SELECT ${projectColumns} ${listFrom} ${where}
    ORDER BY p.updated_at DESC,p.id DESC LIMIT $${args.length + 1} OFFSET $${args.length + 2}`,
    [...args, pageSize, (page - 1) * pageSize],
  );
  const count = await db.query<{ total: string }>(`SELECT count(*)::text AS total ${listFrom} ${where}`, args);
  return { items: rows.rows, total: Number(count.rows[0]?.total ?? 0), page, pageSize };
}
export async function projectEvents(db: pg.Pool, id: string) {
  const rows = await db.query(
    `SELECT e.id,e.kind,e.actor_admin_id AS "actorAdminId",coalesce(a.nickname,a.username) AS "actorName",
    coalesce(t.nickname,t.username) AS "assigneeName",coalesce(f.nickname,f.username) AS "fromAssigneeName",
    CASE WHEN e.kind='follow-up' AND e.payload ? 'quoteEvidence' AND ${isQuotationEmailFollowUpSql('e')}
      THEN (e.payload - 'quoteEvidence') || jsonb_build_object('source','quotation_email','quotationRevision',e.payload#>'{quoteEvidence,quotationRevision}',
        'nextFollowUpAction','keep','content','系统报价邮件已入队 r'||(e.payload#>>'{quoteEvidence,quotationRevision}'))
      ELSE e.payload END AS payload,e.created_at AS "createdAt"
    FROM project_events e LEFT JOIN admins a ON a.id=e.actor_admin_id
    LEFT JOIN admins t ON t.id::text=e.payload->>'assigneeAdminId' LEFT JOIN admins f ON f.id::text=e.payload->>'fromAdminId'
    WHERE project_id=$1 ORDER BY e.created_at DESC,e.id DESC`,
    [id],
  );
  return rows.rows;
}
/** 确认条件中字典项 ID 对应的名称；关键词为自由文本，不参与查询。 */
export async function requirementOptionLabels(db: pg.Pool, request: RequestSnapshot) {
  const requirement = request.confirmedRequirements ?? request.requirementContext?.confirmedRequirements ?? {};
  const ids = Object.entries(requirement)
    .filter(([key]) => key !== 'keywords')
    .flatMap(([, value]) => (Array.isArray(value) ? value : [value]))
    .filter((value): value is string => typeof value === 'string');
  return dictionaryItemLabels(db, [...new Set(ids)]);
}

/** 项目快照冻结的图片版本（含衍生图），供后台工作区显示缩略图 */
export async function listProjectImageVersions(
  db: Pick<pg.Pool, 'query'>,
  projectId: string,
): Promise<(StoredImage & { versionId: string })[]> {
  return (
    await db.query<StoredImage & { versionId: string }>(
      `SELECT v.id::text AS "versionId",v.object_key AS "objectKey",v.renditions
    FROM project_asset_versions p JOIN asset_versions v ON v.id=p.asset_version_id
    WHERE p.project_id=$1 AND v.mime_type LIKE 'image/%' ORDER BY v.id`,
      [projectId],
    )
  ).rows;
}

/** 项目快照冻结的资产版本；不属于该项目的版本视为不存在 */
export async function findProjectAssetVersion(
  db: Pick<pg.Pool, 'query'>,
  projectId: string,
  versionId: string,
): Promise<{ objectKey: string; filename: string }> {
  const asset = (
    await db.query<{ objectKey: string; filename: string }>(
      `SELECT v.object_key AS "objectKey",v.original_filename AS filename
    FROM project_asset_versions p JOIN asset_versions v ON v.id=p.asset_version_id WHERE p.project_id=$1 AND v.id=$2`,
      [projectId, versionId],
    )
  ).rows[0];
  if (!asset) throw projectError('RESOURCE_NOT_FOUND', 404);
  return asset;
}
