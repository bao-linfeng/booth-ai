import { Ajv, type ErrorObject } from 'ajv';
import type { RuleIssue } from '../types.js';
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
const ajv = new Ajv({ allErrors: true });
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

const fieldLabels: Record<string, string> = {
  deckMm: '地面厚度',
  longEdgeThresholdMm: '追加中间螺栓的短边阈值',
  columnCapExposureMm: '每端立柱封盖外露',
  cornerGraphicExtensionMm: '带柱转角画面每端外延',
  archOutsideGraphicMm: '弧形框外侧画面展开长',
  archInsideGraphicMm: '弧形框内侧画面展开长',
  rules: '补充规则',
  frames: '标准框',
  doors: '成品门',
  splitting: '拆框优先级',
  connections: '连接配件',
  middleBolt: '中间螺栓',
  columnSku: '立柱料号',
  capSku: '封盖料号',
  topCaps: '顶盖数',
  bottomCaps: '底盖数',
  graphicSku: '画面料号',
  hemMm: '画面包边',
  trimMm: '画面裁切',
  carpetSku: '地毯料号',
  wastePercent: '地毯损耗率',
  areaDecimals: '面积小数位',
  fixtureUnits: '展具单位',
  sku: '料号',
  name: '名称',
  spec: '规格',
  enabled: '启用状态',
  width: '宽度',
  height: '高度',
  unit: '单位',
  quantity: '数量',
  per: '适用对象',
  kind: '类型',
  bolt: '直框拼接',
  column: '墙体与立柱',
  corner: '直角连接',
  side: '端部侧接',
  seam: '竖缝侧接',
  raised: '抬高侧接',
  arch: '拱带',
  horizontal: '横向',
  narrow: '窄框纵向',
  wide: '宽框纵向',
  end: '厚墙端框',
  meeting: '洽谈桌椅',
  counter: '接待台',
  display: '展示柜',
  other: '其他展具',
};

const typeLabels: Record<string, string> = {
  integer: '整数',
  number: '数字',
  string: '文本',
  boolean: '布尔值',
  array: '列表',
  object: '对象',
};

function toRulePath(instancePath: string, extra?: string): string {
  const segments = instancePath
    .split('/')
    .slice(1)
    .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'));
  if (extra) segments.push(extra);
  let result = '';
  for (const segment of segments) {
    if (/^\d+$/.test(segment)) result += `[${segment}]`;
    else result = result ? `${result}.${segment}` : segment;
  }
  return result;
}

function describePath(path: string): string {
  if (!path) return '';
  return path
    .replaceAll(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean)
    .map(part => (/^\d+$/.test(part) ? `#${Number(part) + 1}` : (fieldLabels[part] ?? part)))
    .join(' / ');
}

function errorPath(err: ErrorObject): string {
  const params = err.params as Record<string, unknown>;
  if (err.keyword === 'required' && typeof params.missingProperty === 'string') {
    return toRulePath(err.instancePath, params.missingProperty);
  }
  if (err.keyword === 'additionalProperties' && typeof params.additionalProperty === 'string') {
    return toRulePath(err.instancePath, params.additionalProperty);
  }
  return toRulePath(err.instancePath);
}

function errorMessage(err: ErrorObject, path: string): string {
  const target = describePath(path);
  const prefix = target ? `${target}：` : '';
  const params = err.params as Record<string, unknown>;
  switch (err.keyword) {
    case 'required': {
      return target ? `缺少必填字段：${target}` : '缺少必填字段';
    }
    case 'additionalProperties': {
      const extra = String(params.additionalProperty ?? '');
      return `包含不支持的字段 ${extra}`;
    }
    case 'type': {
      const expected = String(params.type ?? '');
      return `${prefix}类型无效，应为${typeLabels[expected] ?? expected}`;
    }
    case 'minimum':
      return `${prefix}不能小于 ${params.limit}`;
    case 'maximum':
      return `${prefix}不能大于 ${params.limit}`;
    case 'minLength':
      return `${prefix}不能为空`;
    case 'pattern':
      return params.pattern === '\\S' ? `${prefix}不能为空` : `${prefix}格式不符合要求`;
    case 'maxLength':
      return `${prefix}长度不能超过 ${params.limit} 个字符`;
    case 'minItems':
      return `${prefix}至少需要 ${params.limit} 项`;
    case 'maxItems':
      return `${prefix}最多只能包含 ${params.limit} 项`;
    case 'uniqueItems':
      return `${prefix}存在重复项`;
    case 'enum':
    case 'const':
      return `${prefix}取值无效`;
    case 'anyOf':
      return `${prefix}配置结构无效`;
    default:
      return `${prefix}${err.message || '格式无效'}`;
  }
}

function pruneAnyOfErrors(rawErrors: readonly ErrorObject[]): ErrorObject[] {
  const drop = new Set<ErrorObject>();
  for (const parent of rawErrors) {
    if (parent.keyword !== 'anyOf') continue;
    const prefix = `${parent.schemaPath}/`;
    const branches = new Map<string, ErrorObject[]>();
    for (const err of rawErrors) {
      if (err === parent || !err.schemaPath.startsWith(prefix)) continue;
      if (err.instancePath !== parent.instancePath && !err.instancePath.startsWith(`${parent.instancePath}/`)) continue;
      const branch = err.schemaPath.slice(prefix.length).split('/')[0];
      if (!branch) continue;
      const list = branches.get(branch) ?? [];
      list.push(err);
      branches.set(branch, list);
    }
    if (branches.size === 0) continue;
    const branchEntries = [...branches.values()];
    const matched = branchEntries.filter(list => !list.some(err => err.keyword === 'const'));
    if (matched.length > 0 && matched.length < branchEntries.length) {
      drop.add(parent);
      for (const list of branchEntries) {
        if (!matched.includes(list)) for (const err of list) drop.add(err);
      }
      continue;
    }
    const allBranchErrors = branchEntries.flat();
    const constErrors = allBranchErrors.filter(err => err.keyword === 'const');
    if (constErrors.length > 0 && new Set(constErrors.map(err => err.instancePath)).size === 1) {
      drop.add(parent);
      const kept = constErrors[0]!;
      for (const err of allBranchErrors) if (err !== kept) drop.add(err);
      continue;
    }
    const typeErrors = allBranchErrors.filter(err => err.keyword === 'type' && err.instancePath === parent.instancePath);
    if (typeErrors.length === branchEntries.length) {
      drop.add(parent);
      const kept = typeErrors[0]!;
      for (const err of allBranchErrors) if (err !== kept) drop.add(err);
      continue;
    }
    for (const err of allBranchErrors) drop.add(err);
  }
  return rawErrors.filter(err => !drop.has(err));
}

export function ajvErrorsToIssues(rawErrors: readonly ErrorObject[] | null | undefined): RuleIssue[] {
  if (!rawErrors?.length) return [];
  const issues = new Map<string, RuleIssue>();
  for (const err of pruneAnyOfErrors(rawErrors)) {
    const path = errorPath(err);
    const message = errorMessage(err, path);
    const key = `${path}:${message}`;
    if (!issues.has(key)) {
      issues.set(key, {
        code: 'FS62_SCHEMA_INVALID',
        severity: 'error',
        ...(path ? { path } : {}),
        message,
      });
    }
  }
  return [...issues.values()];
}

export function invalidSettings(message: string, errors?: RuleIssue[]): never {
  throw Object.assign(new Error(message), {
    statusCode: 400,
    reason: 'DESIGN_BOM_RULES_INVALID',
    ...(errors?.length ? { details: { errors } } : {}),
  });
}

const migrations = new Map<number, (raw: unknown) => unknown>([
  [
    1,
    raw => {
      if (!legacy(raw)) invalidSettings('Invalid FS62 schema 1', ajvErrorsToIssues(legacy.errors));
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
  if (!current(raw)) invalidSettings('Invalid FS62 schema 2', ajvErrorsToIssues(current.errors));
  return structuredClone(raw);
}
