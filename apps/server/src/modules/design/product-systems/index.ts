import type pg from 'pg';
import { registry, resolveDesignSystem, unsupported } from './registry.js';
export { registry, resolveDesignSystem };
export const defaultDesignSystem = resolveDesignSystem('fs62_fabric');

function ambiguous(): never {
  throw Object.assign(new Error('Ambiguous dictionary mapping'), { statusCode: 409, reason: 'DESIGN_PRODUCT_SYSTEM_CONFLICT' });
}
export async function listSystems(db: pg.Pool | pg.PoolClient, providers = registry) {
  const { rows } = await db.query<{
    id: string;
    value: string;
    name: string;
    initialized: boolean;
  }>(`SELECT i.id,i.item_value AS value,i.item_label AS name,
 EXISTS(SELECT 1 FROM design_bom_rule_versions WHERE product_system_id=i.id) AS initialized
 FROM dictionary_items i JOIN dictionaries dict ON dict.id=i.dictionary_id
 WHERE dict.code='product_system' AND dict.enabled AND i.enabled ORDER BY i.sort_order,i.id`);
  return rows.map(({ id, value, name, initialized }) => {
    const provider = providers.lookup(value);
    const productSystemCode = provider?.code ?? value;
    const rules = provider?.bomRules;
    return {
      id,
      productSystemCode,
      name,
      initialized,
      schemaVersion: rules?.schemaVersion ?? null,
      capabilities: { bomRules: !!rules, simulation: !!rules, model: !!provider?.renderer },
      cases: rules?.getStandardCases().map(({ id, name }) => ({ id, name })) ?? [],
    };
  });
}

export async function systemByCode(db: pg.Pool | pg.PoolClient, code: string, providers = registry) {
  const provider = providers.lookup(code);
  if (!provider || provider.code !== code) return unsupported();
  const { rows } = await db.query<{ id: string }>(
    `SELECT i.id FROM dictionary_items i JOIN dictionaries dict ON dict.id=i.dictionary_id
 WHERE dict.code='product_system' AND dict.enabled AND i.enabled AND i.item_value=ANY($1::text[])`,
    [[code, ...provider.dictionaryValues]],
  );
  if (rows.length > 1) ambiguous();
  const system = rows[0] ?? unsupported();
  return { id: system.id, code, provider };
}
const systemQuery = `SELECT i.id,i.item_value AS value FROM design_records d
  JOIN dictionary_items i ON i.id = d.product_system_id
  JOIN dictionaries dict ON dict.id = i.dictionary_id AND dict.code = 'product_system'
  WHERE d.id = $1 AND d.user_id = $2 AND ((d.status = $3 AND NOT d.archived) OR ($3='model' AND d.status IN ('draft','saved')))`;

export async function getDesignSystem(
  db: pg.Pool | pg.PoolClient,
  designId: string,
  userId: string,
  lock = false,
  status: 'saved' | 'draft' | 'model' = 'saved',
) {
  const { rows } = await db.query<{ id: string; value: string }>(systemQuery + (lock ? ' FOR UPDATE OF d' : ''), [
    designId,
    userId,
    status,
  ]);
  if (!rows[0]) throw Object.assign(new Error('Design not found'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
  const provider = resolveDesignSystem(rows[0].value);
  return { id: rows[0].id, code: provider.code, provider };
}
