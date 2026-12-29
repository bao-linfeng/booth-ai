import type { DesignLayout } from '../layouts/types.js';
import { designArtwork } from './design-artwork.js';
import { hydrateAssets } from './assets.js';
import type pg from 'pg';
import type { createStorage } from '../../../infra/storage.js';
import { getLatestDesignRendering } from '../renderings/renderings.js';
import { registry } from '../product-systems/registry.js';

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
type AdminSummary = Summary & { status: 'draft' | 'saved' | 'discarded' | 'archived' };
const statusSql = "CASE WHEN d.archived THEN 'archived' ELSE d.status END";
type Filter = {
  status?: AdminSummary['status'];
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

const nameSql = "coalesce(d.name,v.name,ps.item_label || ' ' || left(d.id::text,8))";
const usernameSql = "coalesce(u.username,'游客')";
const fields = `d.id AS "designId",${nameSql} AS name,${usernameSql} AS username,d.created_at AS "createdAt",d.updated_at AS "updatedAt",
 d.product_system_id AS "productSystemId",ps.item_label AS "productSystemLabel",
 d.concept_job_id AS "conceptJobId",d.background_job_id AS "backgroundJobId",
 (SELECT count(*)::int FROM design_bom_versions WHERE design_id=d.id) AS "bomVersionCount",
 (SELECT count(*)::int FROM design_model_jobs WHERE design_id=d.id) AS "modelJobCount"`;
const source = `FROM design_records d LEFT JOIN users u ON u.id=d.user_id
 JOIN dictionary_items ps ON ps.id=d.product_system_id
 LEFT JOIN LATERAL (SELECT name,layout,bom FROM design_bom_versions WHERE design_id=d.id ORDER BY revision DESC LIMIT 1) v ON true`;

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
type ClientSummary = Summary & { revision: number; preview: Preview | null; quoteState: 'review_layout' | 'recalculate' | 'ready' };
// Only project version metadata for history. The quote context verifies the complete archive against a fresh calculation.
const previewSql = `, d.revision, ps.item_value AS "systemValue",
 CASE WHEN d.layout - 'brief' = v.layout - 'brief'
   AND v.bom->'ruleVersion' = (SELECT to_jsonb(r.version) FROM design_bom_rule_versions r
     WHERE r.product_system_id=d.product_system_id ORDER BY r.version DESC LIMIT 1)
 THEN v.bom->>'engineVersion' END AS "currentEngine",
 CASE WHEN d.layout IS NOT NULL THEN jsonb_build_object(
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

export function listDesigns(pool: pg.Pool, q: Filter): Promise<{ items: AdminSummary[]; total: number }>;
export function listDesigns(pool: pg.Pool, q: Filter, userId: string): Promise<{ items: ClientSummary[]; total: number }>;
export async function listDesigns(pool: pg.Pool, q: Filter, userId?: string) {
  const { page = 1, pageSize = 20 } = q;
  const where = `${source} WHERE ($1::uuid IS NULL OR (d.user_id=$1 AND d.draft IS NOT NULL))
 AND ($2::uuid IS NULL OR d.id=$2) AND ($3::uuid IS NULL OR d.concept_job_id=$3)
 AND ($4::uuid IS NULL OR d.background_job_id=$4)
 AND ($5::text IS NULL OR strpos(lower(${usernameSql}),lower($5))>0)
 AND ($6::text IS NULL OR strpos(lower(${nameSql}),lower($6))>0 OR d.id::text=$6)
 AND ($7::uuid IS NULL OR d.product_system_id=$7)
 AND ($8::text IS NULL OR ${statusSql}=$8)`;
  const params = [
    userId,
    q.designId,
    q.conceptJobId,
    q.backgroundJobId,
    q.username?.trim() || null,
    q.keyword?.trim() || null,
    q.productSystemId,
    userId ? 'saved' : q.status,
  ];
  const [list, count] = await Promise.all([
    pool.query<AdminSummary | (Omit<ClientSummary, 'quoteState'> & { systemValue: string; currentEngine: string | null })>(
      `SELECT ${fields}${userId ? previewSql : ',' + statusSql + ' AS status'} ${where} ORDER BY d.updated_at DESC,d.id DESC LIMIT $9 OFFSET $10`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    pool.query<{ total: number }>(`SELECT count(*)::int AS total ${where}`, params),
  ]);
  const items = list.rows.map((item): AdminSummary | ClientSummary => {
    if ('status' in item) return item;
    const { systemValue, currentEngine, ...summary } = item;
    const current = currentEngine && currentEngine === registry.lookup(systemValue)?.bomRules?.engineVersion;
    return { ...summary, quoteState: !summary.preview ? 'review_layout' : current ? 'ready' : 'recalculate' };
  });
  return { items, total: count.rows[0]!.total };
}

export async function loadDesign(pool: pg.Pool, userId: string, id: string, storage?: Pick<ReturnType<typeof createStorage>, 'getBuffer'>) {
  const result = await pool.query<Summary & { layout: object; draft: Record<string, unknown> }>(
    `SELECT ${fields},d.layout,d.draft ${source}
 WHERE d.id=$1 AND d.user_id=$2 AND d.status='saved' AND NOT d.archived AND d.draft IS NOT NULL`,
    [id, userId],
  );
  if (!result.rows[0]) throw missing();
  const design = result.rows[0];
  return { ...design, draft: (await hydrateAssets(pool, storage, id, design.draft))! };
}

export async function archiveDesign(pool: pg.Pool, userId: string, id: string, revision: number) {
  const result = await pool.query(
    `UPDATE design_records SET archived=true
     WHERE id=$1 AND user_id=$2 AND status='saved' AND revision=$3`,
    [id, userId, revision],
  );
  if (!result.rowCount) {
    const owned = await pool.query("SELECT id FROM design_records WHERE id=$1 AND user_id=$2 AND status='saved'", [id, userId]);
    if (!owned.rowCount) throw missing();
    throw Object.assign(new Error('Design changed'), { statusCode: 409, reason: 'DESIGN_RECORD_CONFLICT' });
  }
  return { archived: true };
}

export async function inspectDesign(pool: pg.Pool, storage: ReturnType<typeof createStorage>, id: string) {
  const result = await pool.query<
    AdminSummary & { owner: string | null; layout: DesignLayout | null; draft: Record<string, unknown> | null }
  >(
    `SELECT ${fields},${statusSql} AS status,d.user_id AS owner, d.draft,
 coalesce(d.layout,v.layout,(SELECT layout - 'artworkFiles' - 'previewFaces' FROM design_model_jobs WHERE design_id=d.id ORDER BY created_at DESC LIMIT 1)) AS layout
 ${source} WHERE d.id=$1`,
    [id],
  );
  if (!result.rows[0]) throw missing();
  const { owner, draft, ...design } = result.rows[0];
  const [rendering, artwork] = await Promise.all([
    owner && (design.status === 'saved' || design.status === 'archived') ? getLatestDesignRendering(pool, storage, owner, id) : null,
    design.status === 'discarded'
      ? designArtwork(pool, draft, design.layout)
      : hydrateAssets(pool, storage, id, draft).then(data => designArtwork(pool, data, design.layout)),
  ]);
  return { ...design, artwork, renderingUrl: rendering?.images.front ?? null, renderingImages: rendering?.images ?? null };
}
