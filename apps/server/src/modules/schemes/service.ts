import { selectSchemePage, loadPageHistory, type SummaryFilters, type SummaryAccess } from './list.js';
import { isDeepStrictEqual } from 'node:util';
import type pg from 'pg';
import { transaction } from '../../infra/database.js';
import { ensureSelectionSizes } from '../dictionaries/sizes.js';
import { writeAuditLog } from '../../infra/audit.js';
import { validateSchemeDictionaryIds } from './dictionary-ids.js';

export interface SchemeInput {
  code?: string;
  name?: string;
  parentCode?: string | null;
  lengthMm?: number | null;
  widthMm?: number | null;
  heightMm?: number | null;
  areaM2?: number | null;
  openingCount?: number | null;
  productSystemId?: string | null;
  styleId?: string | null;
  industryIds?: string[] | null;
  budgetTierId?: string | null;
  zoneIds?: string[] | null;
  featureIds?: string[] | null;
  description?: string | null;
  keywords?: string[] | null;
  source?: string | null;
  visualTheme?: string | null;
  notes?: string | null;
}

export interface ListSchemesOptions extends SummaryFilters {
  archived?: boolean;
  page: number;
  pageSize: number;
  /** 编号或名称包含该关键词 */
  keyword?: string;
  code?: string;
  name?: string;
  styleId?: string;
  industryId?: string;
  productSystemId?: string;
  publishStatus?: string;
  verificationStatus?: string;
  openingCount?: number;
  budgetTierId?: string;
  zoneIds?: string[];
  featureIds?: string[];
  parentCode?: string;
  sortBy?: 'updatedAt' | 'createdAt';
  sortOrder?: 'asc' | 'desc';
}

export interface SchemeRecord {
  id: string;
  code: string;
  name: string;
  parentCode: string | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  areaM2: string | null;
  openingCount: number | null;
  productSystemId: string | null;
  styleId: string | null;
  industryIds: string[];
  budgetTierId: string | null;
  zoneIds: string[];
  featureIds: string[];
  description: string | null;
  keywords: string[] | null;
  source: string | null;
  visualTheme: string | null;
  publishStatus: string;
  verificationStatus: string;
  notes: string | null;
  archived?: boolean;
  editRevision: number;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SchemeRow extends Omit<SchemeRecord, 'createdAt' | 'updatedAt'> {
  createdAt: Date | string;
  updatedAt: Date | string;
}

const schemeColumns = `
  id, code, name, parent_code AS "parentCode", length_mm AS "lengthMm",
  width_mm AS "widthMm", height_mm AS "heightMm", area_sqm::text AS "areaM2",
  opening_count AS "openingCount", product_system_id::text AS "productSystemId",
  style_id::text AS "styleId", industry_ids::text[] AS "industryIds", budget_tier_id::text AS "budgetTierId", zone_ids::text[] AS "zoneIds",
  feature_ids::text[] AS "featureIds", description, keywords, source, visual_theme AS "visualTheme",
  archived, publish_status AS "publishStatus",
  verification_status AS "verificationStatus", notes, revision AS "editRevision", created_by::text AS "createdBy",
  updated_by::text AS "updatedBy", created_at AS "createdAt", updated_at AS "updatedAt"
`;

const columnByInput: Record<keyof SchemeInput, string> = {
  code: 'code',
  name: 'name',
  parentCode: 'parent_code',
  lengthMm: 'length_mm',
  widthMm: 'width_mm',
  heightMm: 'height_mm',
  areaM2: 'area_sqm',
  openingCount: 'opening_count',
  productSystemId: 'product_system_id',
  styleId: 'style_id',
  industryIds: 'industry_ids',
  budgetTierId: 'budget_tier_id',
  zoneIds: 'zone_ids',
  featureIds: 'feature_ids',
  description: 'description',
  keywords: 'keywords',
  source: 'source',
  visualTheme: 'visual_theme',
  notes: 'notes',
};

function requestError(message: string, statusCode: number): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

function toSchemeRecord(row: SchemeRow): SchemeRecord {
  return { ...row, createdAt: toIsoString(row.createdAt), updatedAt: toIsoString(row.updatedAt) };
}

function hasInput(input: SchemeInput, key: keyof SchemeInput): boolean {
  return Object.hasOwn(input, key);
}

function calculatedArea(input: SchemeInput): number | null | undefined {
  if (input.lengthMm !== undefined && input.lengthMm !== null && input.widthMm !== undefined && input.widthMm !== null) {
    const calculated = (input.lengthMm * input.widthMm) / 1_000_000;
    if (input.areaM2 !== undefined && input.areaM2 !== null && Math.abs(input.areaM2 - calculated) > 0.000001)
      throw requestError('Area conflicts with dimensions', 400);
    return calculated;
  }
  return hasInput(input, 'areaM2') ? input.areaM2 : undefined;
}

function comparable(value: unknown): unknown {
  if (value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) return null;
  return value;
}

/** 返回与当前记录实际不同的输入字段；面积由长宽推导时不单独比较。手动编辑与导入覆盖共用。 */
export function changedSchemeFields(current: Omit<SchemeRecord, 'createdAt' | 'updatedAt'>, input: SchemeInput): (keyof SchemeInput)[] {
  const changed: (keyof SchemeInput)[] = [];
  for (const key of Object.keys(columnByInput) as (keyof SchemeInput)[]) {
    if (key === 'code' || key === 'areaM2' || !hasInput(input, key)) continue;
    if (!isDeepStrictEqual(comparable(current[key]), comparable(input[key]))) changed.push(key);
  }
  const lengthMm = hasInput(input, 'lengthMm') ? input.lengthMm : current.lengthMm;
  const widthMm = hasInput(input, 'widthMm') ? input.widthMm : current.widthMm;
  const areaDerived = lengthMm !== null && lengthMm !== undefined && widthMm !== null && widthMm !== undefined;
  if (hasInput(input, 'areaM2') && !areaDerived) {
    const previous = current.areaM2 === null ? null : Number(current.areaM2);
    const next = input.areaM2 ?? null;
    if (previous === null || next === null ? previous !== next : Math.abs(previous - next) > 0.000001) changed.push('areaM2');
  }
  return changed;
}

function validateDimensions(input: SchemeInput): void {
  for (const value of [input.lengthMm, input.widthMm, input.heightMm]) {
    if (value !== undefined && value !== null && (!Number.isSafeInteger(value) || value < 1 || value > 2147483647))
      throw requestError('Dimensions must be positive integer millimeters', 400);
  }
}

/** 按字面包含匹配的 ILIKE 模式：转义用户输入里的 `%`、`_` 与反斜杠。 */
function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}

export async function listSchemes(
  pool: pg.Pool,
  options: ListSchemesOptions & { exactCode?: string },
  access: SummaryAccess = { readiness: false, assets: [], bom: false, reviewNotes: false },
) {
  const conditions: string[] = [];
  const values: (string | string[])[] = [];
  const add = (condition: string, value: string) => {
    values.push(value);
    conditions.push(condition.replace('?', `$${values.length}`));
  };
  if (!options.exactCode) conditions.push(options.archived ? 's.archived' : 'NOT s.archived');
  if (options.exactCode) add('code = ?', options.exactCode);
  if (options.keyword) {
    values.push(containsPattern(options.keyword));
    conditions.push(`(code ILIKE $${values.length} OR name ILIKE $${values.length})`);
  }
  if (options.code) add('code ILIKE ?', containsPattern(options.code));
  if (options.name) add('name ILIKE ?', containsPattern(options.name));
  if (options.styleId) add('style_id = ?::uuid', options.styleId);
  if (options.industryId) add('?::uuid = ANY(industry_ids)', options.industryId);
  if (options.productSystemId) add('product_system_id = ?::uuid', options.productSystemId);
  if (options.publishStatus) add('publish_status = ?', options.publishStatus);
  if (options.verificationStatus) add('verification_status = ?', options.verificationStatus);
  if (options.openingCount !== undefined) add('opening_count = ?', String(options.openingCount));
  if (options.budgetTierId) add('budget_tier_id = ?::uuid', options.budgetTierId);
  if (options.zoneIds && options.zoneIds.length > 0) {
    values.push(options.zoneIds);
    conditions.push(`zone_ids && $${values.length}::uuid[]`);
  }
  if (options.featureIds && options.featureIds.length > 0) {
    values.push(options.featureIds);
    conditions.push(`feature_ids && $${values.length}::uuid[]`);
  }
  if (options.parentCode) add('parent_code = ?', options.parentCode);
  if (options.lengthMm !== undefined) add('length_mm = ?', String(options.lengthMm));
  if (options.widthMm !== undefined) add('width_mm = ?', String(options.widthMm));
  if (options.heightMm !== undefined) add('height_mm = ?', String(options.heightMm));
  if (options.minAreaM2 !== undefined) add('area_sqm >= ?', String(options.minAreaM2));
  if (options.maxAreaM2 !== undefined) add('area_sqm <= ?', String(options.maxAreaM2));
  if (options.createdFrom) add('created_at >= ?', options.createdFrom);
  if (options.createdTo) add('created_at <= ?', options.createdTo);
  if (options.updatedFrom) add('updated_at >= ?', options.updatedFrom);
  if (options.updatedTo) add('updated_at <= ?', options.updatedTo);
  const clause = conditions.length === 0 ? '' : ` WHERE ${conditions.join(' AND ')}`;
  const sortColumn = options.sortBy === 'createdAt' ? 'created_at' : 'updated_at';
  const sortDir = options.sortOrder === 'asc' ? 'ASC' : 'DESC';

  const {
    counts,
    total,
    data: pageRows,
  } = await selectSchemePage(pool, `${clause} ORDER BY ${sortColumn} ${sortDir},s.id ${sortDir}`, values, options, access);
  const ids = pageRows.map(r => r.id);
  const page = { counts, total, page: options.page, pageSize: options.pageSize };
  if (!ids.length) return { ...page, data: [] };
  const [records, history] = await Promise.all([
    pool.query<SchemeRow>(`SELECT ${schemeColumns} FROM schemes WHERE id=ANY($1::uuid[]) ORDER BY array_position($1::uuid[],id)`, [ids]),
    loadPageHistory(pool, ids, access),
  ]);
  const summaries = new Map(pageRows.map(row => [row.id, row]));
  return { ...page, data: records.rows.map(row => ({ ...toSchemeRecord(row), ...summaries.get(row.id), ...history.get(row.id) })) };
}

export async function findSchemesByCodes(client: pg.Pool | pg.PoolClient, codes: string[], lock = false): Promise<SchemeRecord[]> {
  if (codes.length === 0) return [];
  const result = await client.query<SchemeRow>(
    `SELECT ${schemeColumns} FROM schemes WHERE code = ANY($1::text[]) ORDER BY code${lock ? ' FOR UPDATE' : ''}`,
    [codes],
  );
  return result.rows.map(toSchemeRecord);
}

export async function getScheme(pool: pg.Pool, code: string): Promise<SchemeRecord> {
  const result = await pool.query<SchemeRow>(`SELECT ${schemeColumns} FROM schemes WHERE code = $1`, [code]);
  const row = result.rows[0];
  if (!row) throw requestError('Scheme not found', 404);
  return toSchemeRecord(row);
}

export async function createScheme(pool: pg.Pool, adminId: string, input: SchemeInput): Promise<SchemeRecord> {
  if ('publishStatus' in input || 'verificationStatus' in input) throw requestError('Publication and verification require review', 400);
  validateDimensions(input);
  return transaction(pool, client => createSchemeRecord(client, adminId, input));
}

async function createSchemeRecord(pool: pg.PoolClient, adminId: string, input: SchemeInput): Promise<SchemeRecord> {
  const code = input.code?.trim();
  const name = input.name?.trim();
  if (!code || !name) throw requestError('Code and name are required', 400);
  await validateSchemeDictionaryIds(pool, input);
  const existing = await pool.query('SELECT 1 FROM schemes WHERE code = $1', [code]);
  if (existing.rowCount) throw requestError('Scheme code already exists', 409);

  const values: unknown[] = [code, name, adminId, adminId];
  const columns = ['code', 'name', 'created_by', 'updated_by'];
  const placeholders = ['$1', '$2', '$3', '$4'];
  for (const key of Object.keys(columnByInput) as (keyof SchemeInput)[]) {
    if (key === 'code' || key === 'name' || key === 'areaM2' || !hasInput(input, key)) continue;
    columns.push(columnByInput[key]);
    values.push(input[key]);
    placeholders.push(`$${values.length}`);
  }
  const area = calculatedArea(input);
  if (area !== undefined) {
    columns.push('area_sqm');
    values.push(area);
    placeholders.push(`$${values.length}`);
  }
  const result = await pool.query<SchemeRow>(
    `INSERT INTO schemes (${columns.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING ${schemeColumns}`,
    values,
  );
  const row = result.rows[0];
  if (!row) throw requestError('Failed to create scheme', 500);
  await ensureSelectionSizes(pool, [row]);
  await writeAuditLog(pool, {
    adminId,
    action: 'scheme.create',
    targetType: 'scheme',
    targetId: row.code,
    detail: { revision: row.editRevision },
  });
  return toSchemeRecord(row);
}

interface SchemeReferences {
  previouslyPublished: boolean;
  assets: number;
  uploads: number;
  boms: number;
  bomImports: number;
  reviews: number;
  children: number;
  projects: number;
  generationJobs: number;
  matches: number;
  conversations: number;
}

async function checkDeletion(client: pg.Pool | pg.PoolClient, code: string, lock: boolean) {
  // 先单独锁住方案，等待在途发布及外键写入完成后再用新快照检查引用。
  const {
    rows: [scheme],
  } = await client.query<{ id: string; archived: boolean; status: string }>(
    `SELECT id, archived, publish_status AS status FROM schemes WHERE code = $1${lock ? ' FOR UPDATE' : ''}`,
    [code],
  );
  if (!scheme) throw requestError('Scheme not found', 404);

  // 包含已停用资源、生成素材和审核历史，避免级联删除。按编号存储的历史快照也不能被同编号新方案复用。
  const {
    rows: [references],
  } = await client.query<SchemeReferences>(
    `SELECT
       EXISTS (SELECT 1 FROM admin_audit_logs WHERE target_type = 'scheme' AND target_id = $2
               AND action IN ('scheme.publish', 'scheme.unpublish')) AS "previouslyPublished",
       (SELECT count(*)::int FROM scheme_assets WHERE scheme_id = $1) AS assets,
       (SELECT count(*)::int FROM asset_upload_requests WHERE scheme_id = $1) AS uploads,
       (SELECT count(*)::int FROM scheme_boms WHERE scheme_id = $1) AS boms,
       (SELECT count(*)::int FROM scheme_bom_imports WHERE scheme_id = $1) AS "bomImports",
       (SELECT count(*)::int FROM scheme_reviews WHERE scheme_id = $1) AS reviews,
       (SELECT count(*)::int FROM schemes WHERE parent_code = $2) AS children,
       (SELECT count(*)::int FROM projects WHERE scheme_code = $2) AS projects,
       ((SELECT count(*) FROM scheme_theme_jobs WHERE scheme_code = $2)
        + (SELECT count(*) FROM scheme_artwork_jobs WHERE scheme_code = $2))::int AS "generationJobs",
       (SELECT count(*)::int FROM match_records WHERE jsonb_path_query_array(result_snapshot, '$[*].code')
         @> jsonb_build_array($2::text)) AS matches,
       (SELECT count(*)::int FROM cs_conversation_contexts WHERE snapshot->>'schemeCode' = $2) AS conversations`,
    [scheme.id, code],
  );
  if (!references) throw new Error('Missing scheme reference counts');
  return {
    ...references,
    published: scheme.status === 'published',
    previouslyPublished: scheme.status === 'unpublished' || references.previouslyPublished,
    canDelete: !scheme.archived && scheme.status === 'draft' && !Object.values(references).some(Boolean),
  };
}

export function getSchemeDeletionImpact(pool: pg.Pool, code: string) {
  return checkDeletion(pool, code, false);
}

export async function deleteScheme(pool: pg.Pool, adminId: string, code: string): Promise<void> {
  await transaction(pool, async client => {
    const impact = await checkDeletion(client, code, true);
    if (!impact.canDelete) throw Object.assign(requestError('Scheme deletion blocked', 409), { reason: 'SCHEME_DELETE_BLOCKED' });
    const result = await client.query('DELETE FROM schemes WHERE code = $1', [code]);
    if (!result.rowCount) throw requestError('Scheme not found', 404);
    await writeAuditLog(client, {
      adminId,
      action: 'scheme.delete',
      targetType: 'scheme',
      targetId: code,
      detail: { impact },
    });
  });
}

export async function updateScheme(
  pool: pg.Pool,
  code: string,
  adminId: string,
  input: SchemeInput,
  expectedRevision: number,
): Promise<SchemeRecord> {
  if ('publishStatus' in input || 'verificationStatus' in input) throw requestError('Publication and verification require review', 400);
  if (hasInput(input, 'code')) throw requestError('Scheme code cannot be changed', 400);
  validateDimensions(input);
  return transaction(pool, client => updateSchemeRecord(client, code, adminId, input, expectedRevision));
}

export async function updateSchemeRecord(
  pool: pg.PoolClient,
  code: string,
  adminId: string,
  input: SchemeInput,
  expectedRevision: number,
): Promise<SchemeRecord> {
  await validateSchemeDictionaryIds(pool, input);
  const currentResult = await pool.query<SchemeRow>(`SELECT ${schemeColumns} FROM schemes WHERE code = $1 FOR UPDATE`, [code]);
  const current = currentResult.rows[0];
  if (!current) throw requestError('Scheme not found', 404);
  if (current.archived || current.editRevision !== expectedRevision) throw requestError('Scheme revision conflict', 409);
  if (input.areaM2 !== undefined && input.areaM2 !== null) {
    const lengthMm = hasInput(input, 'lengthMm') ? input.lengthMm : current.lengthMm;
    const widthMm = hasInput(input, 'widthMm') ? input.widthMm : current.widthMm;
    if (
      lengthMm !== null &&
      lengthMm !== undefined &&
      widthMm !== null &&
      widthMm !== undefined &&
      Math.abs(input.areaM2 - (lengthMm * widthMm) / 1_000_000) > 0.000001
    )
      throw requestError('Area conflicts with dimensions', 400);
  }
  const changed = changedSchemeFields(current, input);
  if (changed.length === 0) return toSchemeRecord(current);
  // 仅内部备注变更不影响匹配、资产与交付：不递增修订、不使审核失效、不下架
  const notesOnly = changed.every(key => key === 'notes');
  const values: unknown[] = [];
  const updates: string[] = [];
  for (const key of Object.keys(columnByInput) as (keyof SchemeInput)[]) {
    if (key === 'code' || key === 'areaM2' || !hasInput(input, key)) continue;
    values.push(input[key]);
    // 长宽参数还参与面积的 numeric 运算，先明确列的整数类型。
    const cast = key === 'lengthMm' || key === 'widthMm' ? '::integer' : '';
    updates.push(`${columnByInput[key]} = $${values.length}${cast}`);
  }
  if (hasInput(input, 'lengthMm') || hasInput(input, 'widthMm') || hasInput(input, 'areaM2')) {
    const requestedArea = `$${values.length + 1}::numeric`;
    const length = hasInput(input, 'lengthMm') ? updates.find(update => update.startsWith('length_mm = '))!.split(' = ')[1]! : 'length_mm';
    const width = hasInput(input, 'widthMm') ? updates.find(update => update.startsWith('width_mm = '))!.split(' = ')[1]! : 'width_mm';
    if (input.areaM2 !== undefined && input.areaM2 !== null) {
      values.push(input.areaM2);
      updates.push(
        `area_sqm = CASE WHEN ${length} IS NOT NULL AND ${width} IS NOT NULL THEN ${length}::numeric * ${width}::numeric / 1000000 ELSE ${requestedArea} END`,
      );
    } else {
      updates.push(
        `area_sqm = CASE WHEN ${length} IS NOT NULL AND ${width} IS NOT NULL THEN ${length}::numeric * ${width}::numeric / 1000000 ELSE NULL END`,
      );
    }
  }
  if (updates.length === 0) throw requestError('No fields to update', 400);
  values.push(adminId);
  updates.push(`updated_by = $${values.length}`, 'updated_at = now()');
  if (!notesOnly)
    updates.push(
      'revision = revision + 1',
      "publish_status = CASE WHEN publish_status = 'published' THEN 'draft' ELSE publish_status END",
      "verification_status = 'unverified'",
    );
  values.push(code, expectedRevision);
  const result = await pool.query<SchemeRow & { promoted: boolean }>(
    `UPDATE schemes SET ${updates.join(', ')} WHERE code = $${values.length - 1} AND revision = $${values.length} RETURNING ${schemeColumns},
      EXISTS (SELECT FROM scheme_design_templates t WHERE t.scheme_id=schemes.id) AS promoted`,
    values,
  );
  if (result.rows[0]) {
    const { promoted, ...row } = result.rows[0];
    // 转入的草稿需人工补录开口面数，编辑名称、备注等字段时不应污染公共尺寸字典。
    if (
      !promoted ||
      (row.openingCount !== null && changed.some(key => ['lengthMm', 'widthMm', 'heightMm', 'openingCount'].includes(key)))
    ) {
      await ensureSelectionSizes(pool, [row]);
    }
    await writeAuditLog(pool, {
      adminId,
      action: 'scheme.update',
      targetType: 'scheme',
      targetId: row.code,
      detail: { revision: row.editRevision, fields: changed, autoUnpublished: !notesOnly && current.publishStatus === 'published' },
    });
    return toSchemeRecord(row);
  }
  const exists = await pool.query('SELECT 1 FROM schemes WHERE code = $1', [code]);
  if (!exists.rowCount) throw requestError('Scheme not found', 404);
  throw requestError('Scheme revision conflict', 409);
}

export type SchemeFormOptions = Record<string, { id: string; label: string; itemValue: string }[]>;

/** 方案编辑表单使用的启用字典项，按字典编码分组 */
export async function schemeFormOptions(pool: Pick<pg.Pool, 'query'>): Promise<SchemeFormOptions> {
  const result = await pool.query<{ code: string; id: string; label: string; itemValue: string }>(`
    SELECT d.code, i.id::text AS id, i.item_label AS label, i.item_value AS "itemValue" FROM dictionaries d
    JOIN dictionary_items i ON i.dictionary_id = d.id
     WHERE d.enabled AND i.enabled AND d.code IN ('opening_count','booth_size','product_system','style','industry','budget_tier','functional_zone','key_feature')
    ORDER BY d.code, i.sort_order, i.id`);
  return result.rows.reduce<SchemeFormOptions>((options, item) => {
    (options[item.code] ??= []).push({ id: item.id, label: item.label, itemValue: item.itemValue });
    return options;
  }, {});
}

export async function copyDraft(pool: pg.Pool, adminId: string, code: string, newCode: string, expected: number) {
  return transaction(pool, async client => {
    const [source] = await findSchemesByCodes(client, [code], true);
    if (!source) throw requestError('Scheme not found', 404);
    if (source.editRevision !== expected) throw requestError('Revision conflict', 409);
    const draft = await createSchemeRecord(client, adminId, {
      ...source,
      code: newCode,
      areaM2: source.areaM2 === null ? null : Number(source.areaM2),
    });
    await writeAuditLog(client, {
      adminId,
      action: 'scheme.copy',
      targetType: 'scheme',
      targetId: draft.code,
      detail: { source: code, revision: draft.editRevision },
    });
    return draft;
  });
}

export async function setArchived(pool: pg.Pool, adminId: string, code: string, archived: boolean, expected: number) {
  return transaction(pool, async client => {
    const result = await client.query<SchemeRow>(
      `UPDATE schemes SET archived=$2, revision=revision+1, updated_at=now(), updated_by=$3, verification_status='unverified'
       WHERE code=$1 AND archived<>$2 AND revision=$4 AND publish_status<>'published' RETURNING ${schemeColumns}`,
      [code, archived, adminId, expected],
    );
    const row = result.rows[0];
    if (!row) throw requestError('State conflict', 409);
    await writeAuditLog(client, {
      adminId,
      action: archived ? 'scheme.archive' : 'scheme.restore',
      targetType: 'scheme',
      targetId: code,
      detail: { revision: row.editRevision },
    });
    return toSchemeRecord(row);
  });
}
