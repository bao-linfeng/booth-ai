import type pg from 'pg';
import { fs62 } from './fs62/index.js';

// Unsaved drafts use the same system as the design_records default in migration 133.
export const defaultDesignSystem = fs62;

export function resolveDesignSystem(value: string) {
  // item_value is immutable, unlike the localized product label.
  switch (value) {
    case 'fs62_fabric':
    case 'FS62布框':
      return fs62;
    default:
      throw Object.assign(new Error('Unsupported design product system'), {
        statusCode: 409,
        code: 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED',
        reason: 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED',
      });
  }
}

const systemQuery = `SELECT i.item_value AS value FROM design_records d
  JOIN dictionary_items i ON i.id = d.product_system_id
  JOIN dictionaries dict ON dict.id = i.dictionary_id AND dict.code = 'product_system'
  WHERE d.id = $1 AND d.user_id = $2`;

export async function getDesignSystem(db: pg.Pool | pg.PoolClient, designId: string, userId: string, lock = false) {
  const { rows } = await db.query<{ value: string }>(systemQuery + (lock ? ' FOR UPDATE OF d' : ''), [designId, userId]);
  if (!rows[0]) throw Object.assign(new Error('Design not found'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  return resolveDesignSystem(rows[0].value);
}

// Models and BOMs can be the first persisted part of a design. Serialize revisions on the owner row.
export async function lockDesignSystem(client: pg.PoolClient, designId: string, userId: string) {
  await client.query('INSERT INTO design_records(id, user_id) VALUES($1, $2) ON CONFLICT DO NOTHING', [designId, userId]);
  return getDesignSystem(client, designId, userId, true);
}
