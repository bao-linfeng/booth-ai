import type pg from 'pg';
import { transaction } from '../../infra/database.js';
import { restoreTemplate } from '../design/records/promotion.js';
import { confirmSchemeTemplate, readSchemeTemplate } from '../schemes/promotion.js';
import { loadAndEvaluate } from '../schemes/readiness.js';

type Row = NonNullable<Awaited<ReturnType<typeof readSchemeTemplate>>>;
type Db = pg.Pool | pg.PoolClient;

function unavailable(): never {
  throw Object.assign(new Error('Template unavailable'), { statusCode: 409, reason: 'DESIGN_TEMPLATE_UNAVAILABLE' });
}

async function compatible(db: Db, row: Row) {
  const { scheme, layout, productSystemId } = row;
  if (
    scheme.archived ||
    scheme.productSystemId !== productSystemId ||
    scheme.lengthMm !== layout.width ||
    scheme.widthMm !== layout.depth ||
    scheme.heightMm !== layout.height
  )
    return null;
  return restoreTemplate(db, row);
}

export async function getDesignTemplateSummary(pool: pg.Pool, code: string) {
  const row = await readSchemeTemplate(pool, code, 'none');
  if (!row) return null;
  const { revision, schemaVersion, sourceDesignId, sourceDesignRevision, mode, contentHash, createdAt, createdBy } = row;
  const schemeRevision = row.scheme.revision;
  const status = !(await compatible(pool, row)) ? 'incompatible' : row.confirmedRevision === schemeRevision ? 'confirmed' : 'pending';
  return {
    revision,
    schemaVersion,
    sourceDesignId,
    sourceDesignRevision,
    mode,
    contentHash,
    createdAt,
    createdBy,
    schemeRevision,
    status,
  } as const;
}

export async function confirmTemplate(
  pool: pg.Pool,
  adminId: string,
  code: string,
  input: { expectedSchemeRevision: number; expectedTemplateRevision: number },
) {
  await transaction(pool, async db => {
    const row = await readSchemeTemplate(db, code, 'update');
    if (
      !row ||
      row.scheme.revision !== input.expectedSchemeRevision ||
      row.revision !== input.expectedTemplateRevision ||
      !(await compatible(db, row))
    )
      unavailable();
    if (row.confirmedRevision !== row.scheme.revision) await confirmSchemeTemplate(db, adminId, row);
  });
}

async function selectable(db: Db, code: string, lock: 'share' | 'none') {
  const row = await readSchemeTemplate(db, code, lock);
  if (!row || row.scheme.publishStatus !== 'published' || row.confirmedRevision !== row.scheme.revision) return null;
  const restored = await compatible(db, row);
  if (!restored || !(await loadAndEvaluate(db, row.scheme)).canSelect) return null;
  return {
    ...restored,
    name: row.scheme.name.slice(0, 80),
    productSystemId: row.productSystemId,
    schemeRevision: row.scheme.revision,
    templateRevision: row.revision,
    contentHash: row.contentHash,
  };
}

export async function canDeriveDesign(pool: pg.Pool, code: string) {
  return !!(await selectable(pool, code, 'none'));
}

export async function preflightTemplate(pool: pg.Pool, code: string) {
  return (await selectable(pool, code, 'none')) ?? unavailable();
}

export async function loadTemplate(db: pg.PoolClient, code: string) {
  return (await selectable(db, code, 'share')) ?? unavailable();
}
