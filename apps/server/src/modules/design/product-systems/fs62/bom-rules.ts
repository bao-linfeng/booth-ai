import type pg from 'pg';

export type Fs62RuleScope = 'plan' | 'wall' | 'arch' | 'column' | 'door' | 'fixture';
export type Fs62SupplementalRule = { name: string; per: Fs62RuleScope } & (
  | { kind: 'review' }
  | { kind: 'material'; sku: string; spec: string; quantity: number; unit: string }
);

export interface Fs62BomRuleSettings {
  deckMm: number;
  longEdgeThresholdMm: number;
  columnCapExposureMm: number;
  cornerGraphicExtensionMm: number;
  archOutsideGraphicMm: number;
  archInsideGraphicMm: number;
  rules: Fs62SupplementalRule[];
}

export interface Fs62BomRuleVersion {
  version: number;
  settings: Fs62BomRuleSettings;
  createdAt: Date;
}

export const defaultFs62BomRules = {
  version: 1,
  settings: {
    deckMm: 15,
    longEdgeThresholdMm: 1984,
    columnCapExposureMm: 10,
    cornerGraphicExtensionMm: 58,
    archOutsideGraphicMm: 807.3,
    archInsideGraphicMm: 709.9,
    rules: [{ kind: 'review', per: 'plan', name: '现场固定、加固和用电配件按搭建条件另核。' }],
  },
} satisfies Pick<Fs62BomRuleVersion, 'version' | 'settings'>;

export async function getFs62BomRules(db: pg.Pool | pg.PoolClient) {
  const { rows } = await db.query<Fs62BomRuleVersion>(
    'SELECT version, settings, created_at AS "createdAt" FROM design_bom_rule_versions ORDER BY version DESC LIMIT 1',
  );
  if (!rows[0]) throw new Error('FS62 BOM rules are missing');
  return rows[0];
}

export async function updateFs62BomRules(pool: pg.Pool, expectedVersion: number, settings: Fs62BomRuleSettings, adminId: string) {
  if (settings.archOutsideGraphicMm < settings.archInsideGraphicMm) {
    throw Object.assign(new Error('Invalid FS62 arch graphic dimensions'), { statusCode: 400, reason: 'FS62_BOM_RULES_INVALID' });
  }
  const { rows } = await pool.query<Fs62BomRuleVersion>(
    `INSERT INTO design_bom_rule_versions (version, settings, created_by)
     SELECT version + 1, $2::jsonb, $3 FROM (SELECT max(version) AS version FROM design_bom_rule_versions) current_rules
     WHERE version = $1 ON CONFLICT (version) DO NOTHING
     RETURNING version, settings, created_at AS "createdAt"`,
    [expectedVersion, JSON.stringify(settings), adminId],
  );
  if (!rows[0]) throw Object.assign(new Error('FS62 BOM rules changed'), { statusCode: 409, reason: 'REVISION_CONFLICT' });
  return rows[0];
}
