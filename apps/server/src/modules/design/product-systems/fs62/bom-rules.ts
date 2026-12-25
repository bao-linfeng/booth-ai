import type { RuleIssue } from '../types.js';
import { fs62Dimensions } from './dimensions.js';
import { fs62Defaults, splitOptions } from './defaults.js';

export type Fs62RuleScope = 'plan' | 'wall' | 'arch' | 'column' | 'door' | 'fixture';
export type Fs62SupplementalRule = { name: string; per: Fs62RuleScope } & (
  | { kind: 'review' }
  | { kind: 'material'; sku: string; spec: string; quantity: number; unit: string }
);

export interface Fs62BomRuleSettings extends AdditionalSettings {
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
    ...fs62Defaults,
    deckMm: 15,
    longEdgeThresholdMm: 1984,
    columnCapExposureMm: 10,
    cornerGraphicExtensionMm: 58,
    archOutsideGraphicMm: 807.3,
    archInsideGraphicMm: 709.9,
    rules: [{ kind: 'review', per: 'plan', name: '现场固定、加固和用电配件按搭建条件另核。' }],
  },
} satisfies Pick<Fs62BomRuleVersion, 'version' | 'settings'>;

type AdditionalSettings = typeof fs62Defaults;
function object<const P extends Record<string, unknown>>(properties: P) {
  return { type: 'object', properties, required: Object.keys(properties) as (keyof P & string)[], additionalProperties: false } as const;
}
const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum }) as const;
const text = (maxLength: number) => ({ type: 'string', pattern: '\\S', minLength: 1, maxLength }) as const;
const sku = text(64),
  name = text(200),
  unit = text(12),
  spec = { type: 'string', maxLength: 120 } as const;
const enabled = { type: 'boolean' } as const;
const per = { type: 'string', enum: ['plan', 'wall', 'arch', 'column', 'door', 'fixture'] } as const;
const material = { sku, name, unit, spec, quantity: integer(1, 1000) };
const parts = { type: 'array', minItems: 1, maxItems: 20, items: object(material) } as const;
const sizes = { type: 'array', minItems: 1, maxItems: 6, items: integer(496, 2976), uniqueItems: true } as const;
const arc = { type: 'number', minimum: 1, maximum: 2000 } as const;
const height = integer(1, 2976);
export const fs62SettingsSchema = object({
  deckMm: integer(0, 100),
  longEdgeThresholdMm: integer(992, 6000),
  columnCapExposureMm: integer(0, 62),
  cornerGraphicExtensionMm: integer(0, 62),
  archOutsideGraphicMm: arc,
  archInsideGraphicMm: arc,
  rules: {
    type: 'array',
    maxItems: 80,
    items: { anyOf: [object({ kind: { const: 'review' }, per, name }), object({ kind: { const: 'material' }, per, ...material })] },
  },
  frames: { type: 'array', maxItems: 64, items: object({ width: height, height, enabled, sku, name }) },
  doors: { type: 'array', maxItems: 4, items: object({ height, enabled, sku, name }) },
  splitting: object({ horizontal: sizes, narrow: sizes, wide: sizes, end: sizes, arch: sizes }),
  connections: object({ bolt: parts, column: parts, corner: parts, side: parts, seam: parts, raised: parts, arch: parts }),
  middleBolt: enabled,
  columnSku: sku,
  capSku: sku,
  topCaps: integer(0, 20),
  bottomCaps: integer(0, 20),
  graphicSku: sku,
  hemMm: integer(0, 200),
  trimMm: integer(0, 200),
  carpetSku: { type: 'string', maxLength: 64 },
  wastePercent: { type: 'number', minimum: 0, maximum: 100 },
  areaDecimals: integer(0, 6),
  fixtureUnits: object({ meeting: unit, counter: unit, display: unit, other: unit }),
});

export function findFrame(settings: Fs62BomRuleSettings, a: number, b: number) {
  return settings.frames.find(item => item.enabled && item.width === Math.min(a, b) && item.height === Math.max(a, b));
}

export const connectionLabels = {
  bolt: '直框拼接',
  column: '墙体与立柱',
  corner: '直角连接',
  side: '端部侧接',
  seam: '竖缝侧接',
  raised: '抬高侧接',
  arch: '拱带接墙',
};
const splittingLabels = { horizontal: '横向', narrow: '窄框纵向', wide: '宽框纵向', end: '厚墙端框', arch: '拱带直框' };

export function validateFs62Settings(settings: Fs62BomRuleSettings): string[] {
  return fs62Errors(settings).map(issue => issue.message);
}

export function fs62Errors(settings: Fs62BomRuleSettings): RuleIssue[] {
  const errors = new Map<string, RuleIssue>();
  function error(code: string, path: string, message: string, extra?: Pick<RuleIssue, 'sku' | 'ruleId' | 'sourceId'>) {
    errors.set(path + ':' + message, { code, severity: 'error', path, message, ...extra });
  }
  const { splitting, frames, doors } = settings;
  const ends = Number(settings.topCaps > 0) + Number(settings.bottomCaps > 0);
  if (fs62Dimensions.minimumPanelHeight <= ends * settings.columnCapExposureMm)
    error('FS62_COLUMN_LENGTH', 'columnCapExposureMm', '最短标准立柱扣除封盖外露后下料长度必须大于零');
  for (const [field, label] of [
    ['columnSku', '立柱料号'],
    ['capSku', '封盖料号'],
    ['graphicSku', '画面料号'],
  ] as const) {
    if (!settings[field].trim()) error('FS62_REQUIRED_SKU', field, `${label}不能为空`);
  }
  const seenRules = new Set<string>();
  for (const [index, rule] of settings.rules.entries()) {
    const key = JSON.stringify(
      rule.kind === 'review' ? [rule.kind, rule.per, rule.name.trim()] : [rule.kind, rule.per, rule.sku.trim(), rule.spec.trim()],
    );
    if (seenRules.has(key)) error('FS62_DUPLICATE_RULE', 'rules[' + index + ']', `同一适用范围存在重复补充规则「${rule.name}」`);
    seenRules.add(key);
  }
  // Main fitting first, then a screw for corner joints. Extra accessories follow these required positions.
  for (const key of Object.keys(connectionLabels) as (keyof typeof connectionLabels)[]) {
    const items = settings.connections[key];
    if (!items[0]?.sku.trim()) error('FS62_MAIN_PART_REQUIRED', `connections.${key}[0]`, `${connectionLabels[key]}缺少主配件`);
    if (key !== 'bolt' && key !== 'column' && !items[1]?.sku.trim())
      error('FS62_SCREW_REQUIRED', `connections.${key}[1]`, `${connectionLabels[key]}缺少配套螺丝`);
  }
  if (settings.archOutsideGraphicMm < settings.archInsideGraphicMm)
    error('FS62_ARC_LENGTH', 'archOutsideGraphicMm', '弧形框外侧展开长度不能小于内侧');
  for (const key of Object.keys(splitOptions) as (keyof typeof splitOptions)[]) {
    const sizes = splitting[key];
    // Every allowed stock length is an integral multiple of 496. Including one
    // module guarantees exact coverage for any ordering of that stock.
    if (new Set(sizes).size !== sizes.length)
      error('FS62_DUPLICATE_SPLIT', `splitting.${key}`, `${splittingLabels[key]}拆分优先级中存在重复规格`);
    if (!sizes.includes(496) || sizes.some(size => !splitOptions[key].includes(size)))
      error('FS62_INVALID_SPLIT', `splitting.${key}`, `拆分规则 ${splittingLabels[key]} 必须包含 496 mm 且只能使用支持的规格`);
  }
  if (
    frames.length !== fs62Defaults.frames.length ||
    fs62Defaults.frames.some(item => !frames.some(f => f.width === item.width && f.height === item.height))
  )
    error('FS62_FRAME_CATALOG', 'frames', '标准框规格不完整或重复');
  if (doors.length !== fs62Defaults.doors.length || fs62Defaults.doors.some(item => !doors.some(d => d.height === item.height)))
    error('FS62_DOOR_CATALOG', 'doors', '成品门规格不完整或重复');
  function checkSkus(path: string, label: string, items: { sku: string }[]) {
    const seen = new Set<string>();
    for (const [index, item] of items.entries()) {
      const trimmed = item.sku.trim();
      const itemPath = `${path}[${index}].sku`;
      if (!trimmed) {
        error('FS62_EMPTY_SKU', itemPath, `${label}第 ${index + 1} 项料号不能为空`);
        continue;
      }
      if (seen.has(trimmed)) {
        error('FS62_DUPLICATE_SKU', itemPath, `${label}存在重复料号「${trimmed}」`, { sku: trimmed });
      } else {
        seen.add(trimmed);
      }
    }
  }
  checkSkus('frames', '标准框', frames);
  checkSkus('doors', '成品门', doors);
  for (const [key, parts] of Object.entries(settings.connections) as [keyof typeof connectionLabels, { sku: string }[]][])
    checkSkus('connections.' + key, connectionLabels[key] + '配件', parts);
  const check = (spans: number[], sizes: number[]) => {
    for (const span of spans)
      for (const size of sizes)
        if (!findFrame(settings, span, size)) {
          const index = frames.findIndex(frame => frame.width === Math.min(span, size) && frame.height === Math.max(span, size));
          error(
            'FS62_FRAME_SPLIT_RULE_MISSING',
            index < 0 ? 'frames' : 'frames[' + index + '].enabled',
            `拆分引用了未启用的标准框 ${span} × ${size} mm`,
          );
        }
  };
  for (const span of splitting.horizontal) check([span], span === 496 ? splitting.narrow : splitting.wide);
  check([310, 496, 992], splitting.end);
  check([496, 992], splitting.arch);
  return [...errors.values()];
}
