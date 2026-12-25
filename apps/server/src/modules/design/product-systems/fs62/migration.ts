import { Ajv } from 'ajv';
import { fs62SettingsSchema, type Fs62BomRuleSettings } from './bom-rules.js';

// Schema 1 snapshots have six parameters and supplemental rules. Keep the
// historical catalog here independent of defaults for newly installed systems.
const splitOptions = {
  horizontal: [992, 496],
  narrow: [992, 496],
  wide: [2480, 992, 496],
  end: [2976, 2480, 1984, 1488, 992, 496],
  arch: [2976, 2480, 1984, 1488, 992, 496],
};

function frameCatalog() {
  const frames = new Map<string, { sku: string; name: string; width: number; height: number; enabled: boolean }>();
  for (const span of [310, 496, 992]) {
    for (const section of splitOptions.end) {
      const width = Math.min(span, section),
        height = Math.max(span, section);
      const sku = `FS62-${width}x${height}`;
      frames.set(sku, { sku, name: '带孔铝直框', width, height, enabled: true });
    }
  }
  return [...frames.values()];
}

function corner(code: string, quantity = 2) {
  return [
    { sku: 'FS62-' + code, name: '90° 转角连接件', spec: '按平面所选形式', quantity: 1, unit: '件' },
    { sku: 'FS62-AC0002', name: '转角连接螺丝', spec: '用于直角连接件', quantity, unit: '个' },
  ];
}
const v1Additions = {
  frames: frameCatalog(),
  doors: [1984, 2418, 2480, 2976].map((height: number) => ({ height, sku: `FS62-992x${height}M`, name: 'FS62 成品门', enabled: true })),
  splitting: splitOptions,
  connections: {
    bolt: [{ sku: 'FS62-AC0001', name: '大螺栓组合件', spec: '框间拼接与对应转角', quantity: 1, unit: '套' }],
    column: [{ sku: 'FS62-AC0027', name: '立柱连接大螺丝', spec: '墙端与立柱连接，按短边孔位计量', quantity: 1, unit: '个' }],
    corner: corner('AC0014'),
    side: corner('AC0015'),
    seam: corner('AC0016', 1),
    raised: corner('AC0017'),
    arch: corner('AC0015'),
  },
  middleBolt: true,
  columnSku: 'W3094',
  capSku: 'FS62-AC0031',
  topCaps: 1,
  bottomCaps: 1,
  graphicSku: 'MCZ-02',
  hemMm: 0,
  trimMm: 0,
  carpetSku: '',
  wastePercent: 0,
  areaDecimals: 3,
  fixtureUnits: { meeting: '组', counter: '件', display: '件', other: '件' },
};

export const schemaVersion = 2;
const ajv = new Ajv();
const { deckMm, longEdgeThresholdMm, columnCapExposureMm, cornerGraphicExtensionMm, archOutsideGraphicMm, archInsideGraphicMm, rules } =
  fs62SettingsSchema.properties;
const legacyProperties = {
  deckMm,
  longEdgeThresholdMm,
  columnCapExposureMm,
  cornerGraphicExtensionMm,
  archOutsideGraphicMm,
  archInsideGraphicMm,
  rules,
};
const legacy = ajv.compile<Record<string, unknown>>({
  type: 'object',
  additionalProperties: false,
  properties: legacyProperties,
  required: Object.keys(legacyProperties),
});
const current = ajv.compile<Fs62BomRuleSettings>(fs62SettingsSchema);
export function invalidSettings(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 400, reason: 'DESIGN_BOM_RULES_INVALID' });
}

const migrations = new Map<number, (raw: unknown) => unknown>([
  [
    1,
    raw => {
      if (!legacy(raw)) invalidSettings('Invalid FS62 schema 1');
      return { ...v1Additions, ...raw };
    },
  ],
]);

export function migrateSettings(raw: unknown, version: number): Fs62BomRuleSettings {
  if (!Number.isInteger(version) || version > schemaVersion) invalidSettings('Unsupported FS62 schema version');
  for (let source = version; source < schemaVersion; source++) {
    const upgrade = migrations.get(source);
    if (!upgrade) invalidSettings('Missing FS62 migration from schema ' + source);
    raw = upgrade(raw);
  }
  if (!current(raw)) invalidSettings('Invalid FS62 schema 2');
  return structuredClone(raw);
}
