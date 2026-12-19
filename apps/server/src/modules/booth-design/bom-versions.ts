import { createHash } from 'node:crypto';
import type pg from 'pg';
import { transaction } from '../../infra/database.js';
import { calculateFs62Bom, type Fs62Bom, type Fs62Layout } from './bom.js';
import { getFs62BomRules } from './bom-rules.js';

type Version = {
  id: string;
  designId: string;
  revision: number;
  name: string;
  createdAt: Date;
};

const versionFields = 'v.id, v.design_id AS "designId", v.revision, v.name, v.created_at AS "createdAt"';
const notFound = () => Object.assign(new Error('FS62 BOM version not found'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });

export async function saveFs62Bom(pool: pg.Pool, userId: string, designId: string, name: string, layout: Fs62Layout) {
  const layoutJson = JSON.stringify(layout, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  );
  return transaction(pool, async client => {
    await client.query('INSERT INTO fs62_bom_designs(id, user_id) VALUES($1, $2) ON CONFLICT DO NOTHING', [designId, userId]);
    const design = await client.query(`SELECT id FROM fs62_bom_designs WHERE id = $1 AND user_id = $2 FOR UPDATE`, [designId, userId]);
    if (!design.rowCount) throw notFound();
    const rules = await getFs62BomRules(client);
    const hash = createHash('sha256')
      .update(JSON.stringify([name, layoutJson, rules.version]))
      .digest('hex');
    const latest = await client.query<Version & { contentHash: string; bom: Fs62Bom }>(
      `SELECT ${versionFields}, v.content_hash AS "contentHash", v.bom
       FROM fs62_bom_versions v WHERE v.design_id = $1 ORDER BY v.revision DESC LIMIT 1`,
      [designId],
    );
    const current = latest.rows[0];
    if (current && current.contentHash === hash) {
      const { contentHash: _, ...saved } = current;
      return saved;
    }
    const bom = calculateFs62Bom(layout, rules);
    const { rows } = await client.query<Version & { bom: Fs62Bom }>(
      `INSERT INTO fs62_bom_versions AS v(design_id, revision, name, layout, bom, content_hash, created_at)
       VALUES($1, $2, $3, $4, $5, $6, clock_timestamp()) RETURNING ${versionFields}, v.bom`,
      [designId, (current?.revision ?? 0) + 1, name, layoutJson, JSON.stringify(bom), hash],
    );
    return rows[0]!;
  });
}

export async function getFs62BomVersion(pool: pg.Pool, id: string, userId?: string) {
  const { rows } = await pool.query<Version & { username: string; layout: Fs62Layout; bom: Fs62Bom }>(
    `SELECT ${versionFields}, u.username, v.layout, v.bom FROM fs62_bom_versions v
     JOIN fs62_bom_designs d ON d.id = v.design_id JOIN users u ON u.id = d.user_id
     WHERE v.id = $1 AND ($2::uuid IS NULL OR d.user_id = $2)`,
    [id, userId ?? null],
  );
  if (!rows[0]) throw notFound();
  return rows[0];
}

export async function listFs62BomVersions(pool: pg.Pool, query: { page?: number; pageSize?: number; keyword?: string; designId?: string }) {
  const { page = 1, pageSize = 20 } = query;
  const keyword = query.keyword?.trim() || null;
  const from = `FROM fs62_bom_versions v JOIN fs62_bom_designs d ON d.id = v.design_id JOIN users u ON u.id = d.user_id
    WHERE ($2::uuid IS NULL OR d.id = $2) AND ($1::text IS NULL OR strpos(lower(v.name), lower($1)) > 0 OR strpos(lower(u.username), lower($1)) > 0 OR d.id::text = $1)`;
  const [result, count] = await Promise.all([
    pool.query<Version & { username: string; frames: number; fixtures: number; area: number; ruleVersion: number }>(
      `SELECT ${versionFields}, u.username, (v.bom->>'frames')::int AS frames, (v.bom->>'fixtures')::int AS fixtures,
       (v.bom->>'area')::float AS area, (v.bom->>'ruleVersion')::int AS "ruleVersion" ${from}
       ORDER BY v.created_at DESC, v.id DESC LIMIT $3 OFFSET $4`,
      [keyword, query.designId ?? null, pageSize, (page - 1) * pageSize],
    ),
    pool.query<{ total: number }>(`SELECT count(*)::int AS total ${from}`, [keyword, query.designId ?? null]),
  ]);
  return { items: result.rows, total: count.rows[0]?.total ?? 0 };
}
