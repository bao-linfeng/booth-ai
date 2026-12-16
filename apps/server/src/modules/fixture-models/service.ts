import type pg from 'pg';
import type { createStorage } from '../../infra/storage.js';

type Storage = Pick<ReturnType<typeof createStorage>, 'putBuffer' | 'deleteObject' | 'signDownload'>;

export interface FixtureModel {
  id: string;
  groupName: string;
  kind: 'counter' | 'display' | 'meeting' | 'other';
  name: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  publisher?: string;
  license?: string;
  sku?: string;
  thumbnailKey?: string;
  blendKey?: string;
  enabled: boolean;
  sortOrder: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface FixtureModelWithUrl extends FixtureModel {
  thumbnailUrl?: string;
}

export async function withThumbnailUrl(model: FixtureModel, storage: Pick<Storage, 'signDownload'>): Promise<FixtureModelWithUrl> {
  if (!model.thumbnailKey) return model;
  return {
    ...model,
    thumbnailUrl: await storage.signDownload(model.thumbnailKey, 300),
  };
}

export interface PublicFixtureModel {
  id: string;
  group: string;
  kind: 'counter' | 'display' | 'meeting' | 'other';
  name: string;
  width: number;
  depth: number;
  height: number;
  publisher?: string;
  license?: string;
  sku?: string;
  thumbnail?: string;
}

const cols = `id, group_name AS "groupName", kind, name,
  width_mm AS "widthMm", depth_mm AS "depthMm", height_mm AS "heightMm",
  publisher, license, sku, thumbnail_key AS "thumbnailKey", blend_key AS "blendKey",
  enabled, sort_order AS "sortOrder", revision,
  created_at AS "createdAt", updated_at AS "updatedAt"`;

type Row = Omit<FixtureModel, 'createdAt' | 'updatedAt'> & { createdAt: Date; updatedAt: Date };

function toModel(row: Row): FixtureModel {
  return {
    ...row,
    publisher: row.publisher ?? undefined,
    license: row.license ?? undefined,
    sku: row.sku ?? undefined,
    thumbnailKey: row.thumbnailKey ?? undefined,
    blendKey: row.blendKey ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listFixtureModels(
  pool: pg.Pool,
  filters: { enabled?: boolean; groupName?: string; page: number; pageSize: number },
): Promise<{ items: FixtureModel[]; total: number }> {
  const where: string[] = [];
  const values: unknown[] = [];
  if (filters.enabled !== undefined) {
    values.push(filters.enabled);
    where.push(`enabled = $${values.length}`);
  }
  if (filters.groupName !== undefined) {
    values.push(filters.groupName);
    where.push(`group_name = $${values.length}`);
  }
  const condition = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const offset = (filters.page - 1) * filters.pageSize;
  const [items, count] = await Promise.all([
    pool.query<Row>(
      `SELECT ${cols} FROM fs62_fixture_models${condition} ORDER BY sort_order ASC, id ASC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, filters.pageSize, offset],
    ),
    pool.query<{ total: string }>(`SELECT count(*) AS total FROM fs62_fixture_models${condition}`, values),
  ]);
  return { items: items.rows.map(toModel), total: Number(count.rows[0]?.total ?? 0) };
}

export async function getFixtureModel(pool: pg.Pool, id: string): Promise<FixtureModel | null> {
  const result = await pool.query<Row>(`SELECT ${cols} FROM fs62_fixture_models WHERE id = $1`, [id]);
  return result.rows[0] ? toModel(result.rows[0]) : null;
}

export interface CreateFixtureModelInput {
  id: string;
  groupName: string;
  kind: 'counter' | 'display' | 'meeting' | 'other';
  name: string;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  publisher?: string;
  license?: string;
  sku?: string;
}

export async function createFixtureModel(pool: pg.Pool, input: CreateFixtureModelInput, adminId?: string): Promise<FixtureModel> {
  const existing = await pool.query('SELECT id FROM fs62_fixture_models WHERE id = $1', [input.id]);
  if (existing.rowCount) throw Object.assign(new Error('展具型号 ID 已存在'), { statusCode: 409, reason: 'CONFLICT' });
  const result = await pool.query<Row>(
    `INSERT INTO fs62_fixture_models(id, group_name, kind, name, width_mm, depth_mm, height_mm, publisher, license, sku, created_by, updated_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11) RETURNING ${cols}`,
    [
      input.id,
      input.groupName,
      input.kind,
      input.name,
      input.widthMm,
      input.depthMm,
      input.heightMm,
      input.publisher ?? null,
      input.license ?? null,
      input.sku ?? null,
      adminId ?? null,
    ],
  );
  return toModel(result.rows[0]!);
}

export interface UpdateFixtureModelInput {
  name?: string;
  widthMm?: number;
  depthMm?: number;
  heightMm?: number;
  publisher?: string | null;
  license?: string | null;
  sku?: string | null;
  enabled?: boolean;
  sortOrder?: number;
  expectedRevision: number;
}

export async function updateFixtureModel(
  pool: pg.Pool,
  id: string,
  input: UpdateFixtureModelInput,
  adminId?: string,
): Promise<FixtureModel> {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (input.name !== undefined) {
    values.push(input.name);
    sets.push(`name = $${values.length}`);
  }
  if (input.widthMm !== undefined) {
    values.push(input.widthMm);
    sets.push(`width_mm = $${values.length}`);
  }
  if (input.depthMm !== undefined) {
    values.push(input.depthMm);
    sets.push(`depth_mm = $${values.length}`);
  }
  if (input.heightMm !== undefined) {
    values.push(input.heightMm);
    sets.push(`height_mm = $${values.length}`);
  }
  if ('publisher' in input) {
    values.push(input.publisher ?? null);
    sets.push(`publisher = $${values.length}`);
  }
  if ('license' in input) {
    values.push(input.license ?? null);
    sets.push(`license = $${values.length}`);
  }
  if ('sku' in input) {
    values.push(input.sku ?? null);
    sets.push(`sku = $${values.length}`);
  }
  if (input.enabled !== undefined) {
    values.push(input.enabled);
    sets.push(`enabled = $${values.length}`);
  }
  if (input.sortOrder !== undefined) {
    values.push(input.sortOrder);
    sets.push(`sort_order = $${values.length}`);
  }
  if (!sets.length) throw Object.assign(new Error('No fields to update'), { statusCode: 400, reason: 'REQUEST_ERROR' });
  sets.push(`updated_by = $${values.length + 1}`, `revision = revision + 1`, `updated_at = now()`);
  values.push(adminId ?? null);
  values.push(id, input.expectedRevision);
  const result = await pool.query<Row>(
    `UPDATE fs62_fixture_models SET ${sets.join(', ')} WHERE id = $${values.length - 1} AND revision = $${values.length} RETURNING ${cols}`,
    values,
  );
  if (!result.rowCount) throw Object.assign(new Error('展具型号未找到或版本不匹配'), { statusCode: 409, reason: 'CONFLICT' });
  return toModel(result.rows[0]!);
}

export async function deleteFixtureModel(pool: pg.Pool, storage: Storage, id: string): Promise<void> {
  const row = await pool.query<{ thumbnailKey: string | null; blendKey: string | null }>(
    'SELECT thumbnail_key AS "thumbnailKey", blend_key AS "blendKey" FROM fs62_fixture_models WHERE id = $1',
    [id],
  );
  if (!row.rowCount) throw Object.assign(new Error('展具型号未找到'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  const { thumbnailKey, blendKey } = row.rows[0]!;
  await pool.query('DELETE FROM fs62_fixture_models WHERE id = $1', [id]);
  if (thumbnailKey) await storage.deleteObject(thumbnailKey).catch(() => {});
  if (blendKey) await storage.deleteObject(blendKey).catch(() => {});
}

export async function setThumbnail(pool: pg.Pool, storage: Storage, id: string, buffer: Buffer, mimeType: string): Promise<FixtureModel> {
  const row = await pool.query<{ thumbnailKey: string | null }>(
    'SELECT thumbnail_key AS "thumbnailKey" FROM fs62_fixture_models WHERE id = $1',
    [id],
  );
  if (!row.rowCount) throw Object.assign(new Error('展具型号未找到'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  const oldKey = row.rows[0]!.thumbnailKey;
  const newKey = `fs62-fixtures/${id}/thumbnail.webp`;
  await storage.putBuffer(newKey, buffer, mimeType);
  if (oldKey && oldKey !== newKey) await storage.deleteObject(oldKey).catch(() => {});
  const result = await pool.query<Row>(
    `UPDATE fs62_fixture_models SET thumbnail_key = $1, revision = revision + 1, updated_at = now() WHERE id = $2 RETURNING ${cols}`,
    [newKey, id],
  );
  return toModel(result.rows[0]!);
}

export async function setBlend(pool: pg.Pool, storage: Storage, id: string, buffer: Buffer): Promise<FixtureModel> {
  const row = await pool.query<{ blendKey: string | null }>('SELECT blend_key AS "blendKey" FROM fs62_fixture_models WHERE id = $1', [id]);
  if (!row.rowCount) throw Object.assign(new Error('展具型号未找到'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  const oldKey = row.rows[0]!.blendKey;
  const newKey = `fs62-fixtures/${id}/model.blend`;
  await storage.putBuffer(newKey, buffer, 'application/x-blender');
  if (oldKey && oldKey !== newKey) await storage.deleteObject(oldKey).catch(() => {});
  const result = await pool.query<Row>(
    `UPDATE fs62_fixture_models SET blend_key = $1, revision = revision + 1, updated_at = now() WHERE id = $2 RETURNING ${cols}`,
    [newKey, id],
  );
  return toModel(result.rows[0]!);
}

export async function getFixtureBlendUrls(pool: pg.Pool, storage: Storage, modelIds: string[]): Promise<Record<string, string>> {
  const uniqueModelIds = [...new Set(modelIds)];
  if (!uniqueModelIds.length) return {};
  const rows = await pool.query<{ id: string; blendKey: string }>(
    'SELECT id, blend_key AS "blendKey" FROM fs62_fixture_models WHERE id = ANY($1::text[]) AND blend_key IS NOT NULL AND enabled = true',
    [uniqueModelIds],
  );
  const available = new Set(rows.rows.map(row => row.id));
  const unavailable = uniqueModelIds.filter(id => !available.has(id));
  if (unavailable.length) {
    throw Object.assign(new Error('One or more fixture models are unavailable'), {
      statusCode: 409,
      reason: 'FIXTURE_MODEL_UNAVAILABLE',
      details: { modelIds: unavailable },
    });
  }
  const result: Record<string, string> = {};
  for (const row of rows.rows) {
    result[row.id] = await storage.signDownload(row.blendKey, 900);
  }
  return result;
}

export async function assertFixtureModelsAvailable(pool: Pick<pg.Pool, 'query'>, modelIds: string[]): Promise<Map<string, string>> {
  const uniqueModelIds = [...new Set(modelIds)];
  if (!uniqueModelIds.length) return new Map();
  const rows = await pool.query<{ id: string; kind: string }>(
    'SELECT id, kind FROM fs62_fixture_models WHERE id = ANY($1::text[]) AND blend_key IS NOT NULL AND enabled = true',
    [uniqueModelIds],
  );
  const available = new Map(rows.rows.map(row => [row.id, row.kind]));
  const unavailable = uniqueModelIds.filter(id => !available.has(id));
  if (unavailable.length) {
    throw Object.assign(new Error('One or more fixture models are unavailable'), {
      statusCode: 409,
      reason: 'FIXTURE_MODEL_UNAVAILABLE',
      details: { modelIds: unavailable },
    });
  }
  return available;
}

export async function listEnabledFixtureModels(pool: pg.Pool, storage: Storage): Promise<PublicFixtureModel[]> {
  const rows = await pool.query<Row>(`SELECT ${cols} FROM fs62_fixture_models WHERE enabled = true ORDER BY sort_order ASC, id ASC`);
  const result: PublicFixtureModel[] = [];
  for (const row of rows.rows) {
    const model = toModel(row);
    const entry: PublicFixtureModel = {
      id: model.id,
      group: model.groupName,
      kind: model.kind,
      name: model.name,
      width: model.widthMm,
      depth: model.depthMm,
      height: model.heightMm,
      ...(model.publisher ? { publisher: model.publisher } : {}),
      ...(model.license ? { license: model.license } : {}),
      ...(model.sku ? { sku: model.sku } : {}),
    };
    if (model.thumbnailKey) {
      entry.thumbnail = await storage.signDownload(model.thumbnailKey, 300);
    }
    result.push(entry);
  }
  return result;
}
