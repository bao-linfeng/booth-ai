import { createHash } from 'node:crypto';
import type pg from 'pg';
import { transaction } from '../../../infra/database.js';
import type { DesignBom } from './types.js';
import type { DesignLayout } from '../layouts/types.js';
import { defaultDesignSystem, getDesignSystem, lockDesignSystem } from '../product-systems/index.js';

export async function previewDesignBom(pool: pg.Pool, layout: DesignLayout, design?: { id: string; userId: string }) {
  const system = design ? await getDesignSystem(pool, design.id, design.userId) : defaultDesignSystem;
  return (await system.loadCalculator(pool)).calculate(layout);
}

type Version = {
  id: string;
  designId: string;
  revision: number;
  name: string;
  createdAt: Date;
};

const versionFields = 'v.id, v.design_id AS "designId", v.revision, v.name, v.created_at AS "createdAt"';
const notFound = () => Object.assign(new Error('Design BOM version not found'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });

export async function saveDesignBom(pool: pg.Pool, userId: string, designId: string, name: string, layout: DesignLayout) {
  const layoutJson = JSON.stringify(layout, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  );
  return transaction(pool, async client => {
    const system = await lockDesignSystem(client, designId, userId);
    const calculator = await system.loadCalculator(client);
    const hash = createHash('sha256')
      .update(JSON.stringify([name, layoutJson, calculator.version]))
      .digest('hex');
    const latest = await client.query<Version & { contentHash: string; bom: DesignBom }>(
      `SELECT ${versionFields}, v.content_hash AS "contentHash", v.bom
       FROM design_bom_versions v WHERE v.design_id = $1 ORDER BY v.revision DESC LIMIT 1`,
      [designId],
    );
    const current = latest.rows[0];
    if (current && current.contentHash === hash) {
      const { contentHash: _, ...saved } = current;
      return saved;
    }
    const bom = calculator.calculate(layout);
    const { rows } = await client.query<Version & { bom: DesignBom }>(
      `INSERT INTO design_bom_versions AS v(design_id, revision, name, layout, bom, content_hash, created_at)
       VALUES($1, $2, $3, $4, $5, $6, clock_timestamp()) RETURNING ${versionFields}, v.bom`,
      [designId, (current?.revision ?? 0) + 1, name, layoutJson, JSON.stringify(bom), hash],
    );
    return rows[0]!;
  });
}

export async function getDesignBomVersion(pool: pg.Pool, id: string, userId?: string) {
  const { rows } = await pool.query<Version & { username: string; layout: DesignLayout; bom: DesignBom }>(
    `SELECT ${versionFields}, u.username, v.layout, v.bom FROM design_bom_versions v
     JOIN design_records d ON d.id = v.design_id JOIN users u ON u.id = d.user_id
     WHERE v.id = $1 AND ($2::uuid IS NULL OR d.user_id = $2)`,
    [id, userId ?? null],
  );
  if (!rows[0]) throw notFound();
  return rows[0];
}

export async function listDesignBomVersions(
  pool: pg.Pool,
  query: { page?: number; pageSize?: number; keyword?: string; designId?: string },
) {
  const { page = 1, pageSize = 20 } = query;
  const keyword = query.keyword?.trim() || null;
  const from = `FROM design_bom_versions v JOIN design_records d ON d.id = v.design_id JOIN users u ON u.id = d.user_id
    WHERE ($2::uuid IS NULL OR d.id = $2) AND ($1::text IS NULL OR strpos(lower(v.name), lower($1)) > 0 OR strpos(lower(u.username), lower($1)) > 0 OR d.id::text = $1)`;
  const [result, count] = await Promise.all([
    pool.query<Version & { username: string; frames: number; fixtures: number; area: number; bomRuleVersion: number }>(
      `SELECT ${versionFields}, u.username, (v.bom->>'frames')::int AS frames, (v.bom->>'fixtures')::int AS fixtures,
       (v.bom->>'area')::float AS area, (v.bom->>'ruleVersion')::int AS "bomRuleVersion" ${from}
       ORDER BY v.created_at DESC, v.id DESC LIMIT $3 OFFSET $4`,
      [keyword, query.designId ?? null, pageSize, (page - 1) * pageSize],
    ),
    pool.query<{ total: number }>(`SELECT count(*)::int AS total ${from}`, [keyword, query.designId ?? null]),
  ]);
  return { items: result.rows, total: count.rows[0]?.total ?? 0 };
}
