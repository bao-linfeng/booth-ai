import { loadCalculator } from '../bom-rules/service.js';
import { createHash } from 'node:crypto';
import { digest } from '../../../lib/digest.js';
import type pg from 'pg';
import { transaction } from '../../../infra/database.js';
import type { BomReview, DesignBom } from './types.js';
import type { LayoutSnapshot } from '../product-systems/types.js';
import { systemByCode, defaultDesignSystem, getDesignSystem } from '../product-systems/index.js';
import { getDraftSystem } from '../records/drafts.js';
import type { Identity } from '../records/browser.js';

export type ExpectedBom = {
  expectedProductSystemId: string;
  expectedRuleVersion: number;
  expectedEngineVersion: string;
};

export async function previewDesignBom(
  pool: pg.Pool,
  layout: LayoutSnapshot,
  design?: { id: string; userId: string } | { draftId: string; identity: Identity },
  expected?: ExpectedBom,
) {
  const system = !design
    ? await systemByCode(pool, defaultDesignSystem.code)
    : 'draftId' in design
      ? await getDraftSystem(pool, design.identity, design.draftId)
      : await getDesignSystem(pool, design.id, design.userId);
  const calculator = await loadCalculator(pool, system);
  if (
    expected &&
    (expected.expectedProductSystemId !== system.id ||
      expected.expectedRuleVersion !== calculator.version ||
      expected.expectedEngineVersion !== system.provider.bomRules?.engineVersion)
  ) {
    throw Object.assign(new Error('BOM preview changed'), { statusCode: 409, reason: 'DESIGN_BOM_PREVIEW_CHANGED' });
  }
  system.provider.validateLayout?.(layout);
  const bom = expected ? calculator.calculate(layout) : calculator.preview(layout);
  return { ...bom, productSystemId: system.id, productSystemCode: system.code };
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

function serializeLayout(layout: LayoutSnapshot) {
  return JSON.stringify(layout, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)))
      : value,
  );
}

function contentHash(name: string, layoutJson: string, productSystemId: string, bom: DesignBom) {
  return createHash('sha256')
    .update(JSON.stringify([name, layoutJson, productSystemId, bom.ruleVersion, bom.engineVersion]))
    .digest('hex');
}

// The original hash binds the archive to its product system. A matching row count or
// even identical totals alone do not prove that the geometry is still the same.
export function matchesArchivedBom(
  archive: { name: string; layout: LayoutSnapshot; bom: DesignBom; contentHash: string },
  productSystemId: string,
  layout: LayoutSnapshot,
  calculated: DesignBom,
) {
  const { brief: _previous, ...previous } = archive.layout;
  const { brief: _current, ...current } = layout;
  return (
    archive.contentHash === contentHash(archive.name, serializeLayout(archive.layout), productSystemId, calculated) &&
    digest(previous) === digest(current) &&
    digest(archive.bom) === digest(calculated)
  );
}

export async function saveDesignBom(
  pool: pg.Pool,
  userId: string,
  designId: string,
  name: string,
  layout: LayoutSnapshot,
  designRevision?: number,
) {
  const layoutJson = serializeLayout(layout);
  return transaction(pool, async client => {
    const system = await getDesignSystem(client, designId, userId, true);
    if (
      designRevision !== undefined &&
      !(
        await client.query('SELECT id FROM design_records WHERE id=$1 AND revision=$2 AND layout=$3::jsonb', [
          designId,
          designRevision,
          layoutJson,
        ])
      ).rowCount
    )
      throw Object.assign(new Error('Saved design changed'), { statusCode: 409, reason: 'DESIGN_RECORD_CONFLICT' });
    system.provider.validateLayout?.(layout);
    const calculator = await loadCalculator(client, system);
    const bom = calculator.calculate(layout);
    const hash = contentHash(name, layoutJson, system.id, bom);
    const latest = await client.query<Version & { contentHash: string; bom: DesignBom }>(
      `SELECT ${versionFields}, v.content_hash AS "contentHash", v.bom
       FROM design_bom_versions v WHERE v.design_id = $1 ORDER BY v.revision DESC LIMIT 1`,
      [designId],
    );
    const current = latest.rows[0];
    if (current && current.contentHash === hash && digest(current.bom) === digest(bom)) {
      const { contentHash: _, ...saved } = current;
      return saved;
    }
    const { rows } = await client.query<Version & { bom: DesignBom }>(
      `INSERT INTO design_bom_versions AS v(design_id, revision, name, layout, bom, content_hash,design_revision, created_at)
       VALUES($1, $2, $3, $4, $5, $6,$7, clock_timestamp()) RETURNING ${versionFields}, v.bom`,
      [designId, (current?.revision ?? 0) + 1, name, layoutJson, JSON.stringify(bom), hash, designRevision],
    );
    return rows[0]!;
  });
}

export async function getDesignBomVersion(pool: pg.Pool, id: string, userId?: string) {
  const { rows } = await pool.query<Version & { username: string; layout: LayoutSnapshot; bom: DesignBom } & Partial<BomReview>>(
    `SELECT ${versionFields}, u.username, v.layout, v.bom, r.confirmed_by AS "confirmedBy",
       r.confirmed_at AS "confirmedAt", r.description, r.issues FROM design_bom_versions v
     JOIN design_records d ON d.id = v.design_id JOIN users u ON u.id = d.user_id
     LEFT JOIN design_bom_reviews r ON r.bom_version_id = v.id
     WHERE v.id = $1 AND d.status = 'saved' AND ($2::uuid IS NULL OR d.user_id = $2)`,
    [id, userId ?? null],
  );
  if (!rows[0]) throw notFound();
  const { confirmedBy, confirmedAt, description, issues, ...version } = rows[0];
  const review = confirmedBy && confirmedAt && description && issues ? { confirmedBy, confirmedAt, description, issues } : null;
  return { ...version, review };
}

export async function confirmDesignBom(pool: pg.Pool, id: string, adminId: string, description: string) {
  const { bom } = await getDesignBomVersion(pool, id);
  const issues = bom.issues ?? (bom.notes ?? []).map(message => ({ code: 'ARCHIVED_NOTE', severity: 'warning' as const, message }));
  if (issues.some(issue => issue.severity === 'error')) {
    throw Object.assign(new Error('BOM contains errors'), { statusCode: 400, reason: 'DESIGN_BOM_RULES_INVALID' });
  }
  const { rows } = await pool.query<BomReview>(
    `INSERT INTO design_bom_reviews (bom_version_id, admin_id, confirmed_by, description, issues)
     SELECT $1, id, username, $3, $4 FROM admins WHERE id = $2
     ON CONFLICT (bom_version_id) DO NOTHING
     RETURNING confirmed_by AS "confirmedBy", confirmed_at AS "confirmedAt", description, issues`,
    [id, adminId, description.trim(), JSON.stringify(issues)],
  );
  if (!rows[0]) throw Object.assign(new Error('BOM already confirmed'), { statusCode: 409, reason: 'REVISION_CONFLICT' });
  return rows[0];
}

export async function listDesignBomVersions(
  pool: pg.Pool,
  query: { page?: number; pageSize?: number; keyword?: string; designId?: string; productSystemId?: string },
) {
  const { page = 1, pageSize = 20 } = query;
  const keyword = query.keyword?.trim() || null;
  const from = `FROM design_bom_versions v JOIN design_records d ON d.id = v.design_id JOIN users u ON u.id = d.user_id
    WHERE d.status = 'saved' AND ($2::uuid IS NULL OR d.id = $2)
      AND ($3::uuid IS NULL OR d.product_system_id = $3)
      AND ($1::text IS NULL OR strpos(lower(v.name), lower($1)) > 0 OR strpos(lower(u.username), lower($1)) > 0 OR d.id::text = $1)`;
  const filters = [keyword, query.designId ?? null, query.productSystemId ?? null];
  const [result, count] = await Promise.all([
    pool.query<
      Version & {
        username: string;
        frames: number | null;
        fixtures: number | null;
        area: number | null;
        metrics: Record<string, number> | null;
        bomRuleVersion: number;
      }
    >(
      `SELECT ${versionFields}, u.username, (v.bom->>'frames')::int AS frames, (v.bom->>'fixtures')::int AS fixtures,
       (v.bom->>'area')::float AS area, v.bom->'metrics' AS metrics, (v.bom->>'ruleVersion')::int AS "bomRuleVersion" ${from}
       ORDER BY v.created_at DESC, v.id DESC LIMIT $4 OFFSET $5`,
      [...filters, pageSize, (page - 1) * pageSize],
    ),
    pool.query<{ total: number }>(`SELECT count(*)::int AS total ${from}`, filters),
  ]);
  return { items: result.rows, total: count.rows[0]?.total ?? 0 };
}
