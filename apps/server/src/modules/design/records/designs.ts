import type { DesignLayout } from '../layouts/types.js';
import { defaultDesignSystem, registry } from '../product-systems/index.js';
import { designArtwork } from './design-artwork.js';
import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';
import { getLatestDesignRendering } from '../renderings/renderings.js';

type Summary = {
  designId: string;
  productSystemId: string;
  productSystemLabel: string;
  name: string;
  username: string;
  conceptJobId: string | null;
  backgroundJobId: string | null;
  bomVersionCount: number;
  modelJobCount: number;
  createdAt: Date;
  updatedAt: Date;
};
type Input = { name: string; layout: object; draft: object; conceptJobId?: string | null; backgroundJobId?: string | null };
type Filter = {
  page?: number;
  pageSize?: number;
  keyword?: string;
  username?: string;
  conceptJobId?: string;
  backgroundJobId?: string;
  designId?: string;
  productSystemId?: string;
};
const missing = () => Object.assign(new Error('Design or linked task unavailable'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });

export async function saveDesign(pool: pg.Pool, userId: string, id: string, input: Input) {
  const existing = await pool.query<{ userId: string; value: string }>(
    `SELECT d.user_id AS "userId", i.item_value AS value FROM design_records d
     JOIN dictionary_items i ON i.id = d.product_system_id WHERE d.id = $1 AND d.status='saved'`,
    [id],
  );
  const current = existing.rows[0];
  if (current && current.userId !== userId) throw missing();
  const provider = current ? registry.lookup(current.value) : defaultDesignSystem;
  provider?.validateLayout?.(input.layout);
  const result = await pool.query<Pick<Summary, 'designId' | 'updatedAt'>>(
    `INSERT INTO design_records AS d(id,user_id,name,layout,draft,concept_job_id,background_job_id)
 SELECT $1,$2,$3,$4,$5,$6,$7
 WHERE ($6::uuid IS NULL OR EXISTS(SELECT 1 FROM design_concept_jobs WHERE id=$6 AND user_id=$2))
 AND ($7::uuid IS NULL OR EXISTS(SELECT 1 FROM design_background_jobs WHERE id=$7 AND user_id=$2))
 ON CONFLICT(id) DO UPDATE SET name=excluded.name, layout=excluded.layout,draft=excluded.draft,
 concept_job_id=excluded.concept_job_id,background_job_id=excluded.background_job_id,
 revision=d.revision+1,saved_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE d.user_id=excluded.user_id AND d.status='saved'
 RETURNING id AS "designId",updated_at AS "updatedAt"`,
    [
      id,
      userId,
      input.name.trim(),
      JSON.stringify(input.layout),
      JSON.stringify(input.draft),
      input.conceptJobId ?? null,
      input.backgroundJobId ?? null,
    ],
  );
  if (!result.rows[0]) throw missing();
  return result.rows[0];
}

const nameSql = "coalesce(d.name,v.name,ps.item_label || ' ' || left(d.id::text,8))";
const fields = `d.id AS "designId",${nameSql} AS name,u.username,d.created_at AS "createdAt",d.updated_at AS "updatedAt",
 d.product_system_id AS "productSystemId",ps.item_label AS "productSystemLabel",
 d.concept_job_id AS "conceptJobId",d.background_job_id AS "backgroundJobId",
 (SELECT count(*)::int FROM design_bom_versions WHERE design_id=d.id) AS "bomVersionCount",
 (SELECT count(*)::int FROM design_model_jobs WHERE design_id=d.id) AS "modelJobCount"`;
const source = `FROM design_records d JOIN users u ON u.id=d.user_id AND d.status='saved'
 JOIN dictionary_items ps ON ps.id=d.product_system_id
 LEFT JOIN LATERAL (SELECT name,layout FROM design_bom_versions WHERE design_id=d.id ORDER BY revision DESC LIMIT 1) v ON true`;

// Drafts may contain embedded images and arbitrary legacy data. Project only bounded geometry.
type Preview = {
  width: number;
  depth: number;
  blocks: Array<{
    kind: string;
    x: number;
    y: number;
    width: number;
    depth: number;
    angle?: number;
    bare?: boolean;
    fixtureKind?: 'counter' | 'display' | 'meeting' | 'other';
    arches?: Array<{ span: number; reach: number; offset: number; side?: -1 | 1 }>;
  }>;
};
const previewSql = `, CASE WHEN d.layout IS NOT NULL THEN jsonb_build_object(
 'width',d.layout->'width','depth',d.layout->'depth',
 'blocks',ARRAY(
   SELECT jsonb_strip_nulls(jsonb_build_object(
     'kind',e->'kind','x',e->'x','y',e->'y','width',e->'width','depth',e->'depth',
     'angle',CASE WHEN jsonb_typeof(e->'angle')='number' THEN e->'angle' END,
     'bare',CASE WHEN e->>'kind'='wall' AND jsonb_typeof(e->'bare')='boolean' THEN e->'bare' END,
     'fixtureKind',CASE WHEN e->>'kind'='fixture' AND e->>'fixtureKind' IN ('counter','display','meeting','other') THEN e->'fixtureKind' END,
     'arches',CASE WHEN e->>'kind'='wall' AND jsonb_typeof(e->'arches')='array' THEN ARRAY(
       SELECT jsonb_build_object('span',a->'span','reach',a->'reach','offset',a->'offset',
         'side',CASE WHEN a->'side' IN ('1'::jsonb,'-1'::jsonb) THEN a->'side' END)
       FROM jsonb_array_elements(e->'arches') a
       WHERE jsonb_typeof(a->'span')='number' AND a->'span' > '0'::jsonb
         AND jsonb_typeof(a->'reach')='number' AND a->'reach' > '0'::jsonb
         AND jsonb_typeof(a->'offset')='number' AND a->'offset' >= '0'::jsonb
       LIMIT 12
     ) END
   ))
   FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.draft->'entities')='array' THEN d.draft->'entities' ELSE '[]'::jsonb END) e
   WHERE e->>'kind' IN ('wall','column','door','fixture')
     AND jsonb_typeof(e->'x')='number' AND jsonb_typeof(e->'y')='number'
     AND jsonb_typeof(e->'width')='number' AND jsonb_typeof(e->'depth')='number'
     AND e->'width' > '0'::jsonb AND e->'depth' > '0'::jsonb
   LIMIT 128
 )) END AS preview`;

export async function listDesigns(pool: pg.Pool, q: Filter, userId?: string) {
  const { page = 1, pageSize = 20 } = q;
  const where = `${source} WHERE ($1::uuid IS NULL OR (d.user_id=$1 AND d.draft IS NOT NULL))
 AND ($2::uuid IS NULL OR d.id=$2) AND ($3::uuid IS NULL OR d.concept_job_id=$3)
 AND ($4::uuid IS NULL OR d.background_job_id=$4)
 AND ($5::text IS NULL OR strpos(lower(u.username),lower($5))>0)
 AND ($6::text IS NULL OR strpos(lower(${nameSql}),lower($6))>0 OR d.id::text=$6)
 AND ($7::uuid IS NULL OR d.product_system_id=$7)`;
  const params = [
    userId,
    q.designId,
    q.conceptJobId,
    q.backgroundJobId,
    q.username?.trim() || null,
    q.keyword?.trim() || null,
    q.productSystemId,
  ];
  const [list, count] = await Promise.all([
    pool.query<Summary & { preview?: Preview | null }>(
      `SELECT ${fields}${userId ? previewSql : ''} ${where} ORDER BY d.updated_at DESC,d.id DESC LIMIT $8 OFFSET $9`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    pool.query<{ total: number }>(`SELECT count(*)::int AS total ${where}`, params),
  ]);
  return { items: list.rows, total: count.rows[0]!.total };
}

export async function loadDesign(pool: pg.Pool, userId: string, id: string) {
  const result = await pool.query<Summary & { layout: object; draft: Record<string, unknown> }>(
    `SELECT ${fields},d.layout,d.draft ${source}
 WHERE d.id=$1 AND d.user_id=$2 AND d.draft IS NOT NULL`,
    [id, userId],
  );
  if (!result.rows[0]) throw missing();
  return result.rows[0];
}

export async function inspectDesign(pool: pg.Pool, storage: ReturnType<typeof createStorage>, id: string) {
  const result = await pool.query<Summary & { owner: string; layout: DesignLayout | null; draft: Record<string, unknown> | null }>(
    `SELECT ${fields},d.user_id AS owner, d.draft,
 coalesce(d.layout,v.layout,(SELECT layout - 'artworkFiles' - 'previewFaces' FROM design_model_jobs WHERE design_id=d.id ORDER BY created_at DESC LIMIT 1)) AS layout
 ${source} WHERE d.id=$1`,
    [id],
  );
  if (!result.rows[0]) throw missing();
  const { owner, draft, ...design } = result.rows[0];
  const [rendering, artwork] = await Promise.all([
    getLatestDesignRendering(pool, storage, owner, id),
    designArtwork(pool, draft, design.layout),
  ]);
  return { ...design, artwork, renderingUrl: rendering?.images.front ?? null, renderingImages: rendering?.images ?? null };
}
