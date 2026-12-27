import ExcelJS from 'exceljs';
import type pg from 'pg';
import { domainError } from '../../lib/errors.js';
import { digest } from '../../lib/digest.js';
import { transaction } from '../../infra/database.js';
import type { Mapping } from './materials.js';
import { listMappings, lockSystem, mappingError, readMappings, writeMappings } from './mappings.js';

const headers = [
  '产品体系编码',
  'SKU',
  '物料名称',
  'ERP 编码',
  '产品型号',
  '来源单位',
  '计量方式',
  '换算系数',
  '默认计价单位',
  '参考单价',
  '币种',
  '含税口径',
  '状态',
  '备注',
];
const statuses = ['启用', '停用'];
const kinds = { length: '长度', count: '件数', area: '面积' };
const bases = { included: '含税', excluded: '不含税', not_applicable: '不适用' };
const keyOf = <T extends Record<string, string>>(map: T, label: string) =>
  Object.keys(map).find(k => map[k] === label) as keyof T | undefined;

export async function catalogWorkbook(pool: pg.Pool, id: string, template: boolean, currencies: string[]) {
  const { code, items } = await transaction(pool, async db => ({
    code: await lockSystem(db, id),
    items: template ? [] : await readMappings(db, id, undefined, true),
  }));
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('物料档案', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = headers.map(header => ({ header, width: 21, style: { numFmt: '@' } }));
  sheet.getRow(1).font = { bold: true };
  for (const m of items)
    sheet.addRow([
      code,
      m.sku,
      m.productName,
      m.erpCode,
      m.productModel,
      m.sourceUnit,
      m.measurementKind ? kinds[m.measurementKind] : null,
      m.factor?.toString(),
      m.defaultUnit,
      m.referencePrice,
      m.referenceCurrency,
      m.referencePriceBasis ? bases[m.referencePriceBasis as keyof typeof bases] : null,
      m.enabled ? '启用' : '停用',
      m.remark,
    ]);
  if (template) sheet.getCell('A2').value = code;
  for (const [column, values] of [
    [7, Object.values(kinds)],
    [11, currencies],
    [12, Object.values(bases)],
    [13, statuses],
  ] as const) {
    for (let row = 2; row <= 1001; row++)
      sheet.getCell(row, column).dataValidation = { type: 'list', allowBlank: column !== 13, formulae: [`"${values.join(',')}"`] };
  }
  const help = book.addWorksheet('填写说明');
  help.getColumn(1).width = 110;
  for (const line of [
    `产品体系编码填 ${code}，最多 1000 行。SKU、物料名称、ERP 编码、产品型号和状态必填。`,
    '同体系同 SKU 整行覆盖，空值将清除原数据。其他 SKU 不变。编码、单价请使用文本格式。',
    '来源单位、计量方式和正数系数须成组填写。长度按 m，面积按 m²，件数使用件或原计数单位。例 mm、长度、0.001、m。',
    '参考单价可空，填写时须指定默认计价单位、币种和含税口径。单价最多 12 位整数、6 位小数。',
    `币种可选 ${currencies.join('、')}，含税口径可选含税、不含税、不适用。状态为启用或停用。`,
  ])
    help.addRow([line]);
  return Buffer.from(await book.xlsx.writeBuffer());
}

export async function parseCatalog(buffer: Buffer) {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(buffer as unknown as Parameters<typeof book.xlsx.load>[0]);
  } catch {
    throw domainError('MATERIAL_WORKBOOK_INVALID', 400);
  }
  const sheet = book.worksheets[0];
  if (!sheet || headers.some((h, i) => sheet.getRow(1).getCell(i + 1).text !== h) || sheet.rowCount > 1001)
    throw domainError('MATERIAL_WORKBOOK_INVALID', 400);
  const rows: { row: number; code: string; item: Mapping; error: string }[] = [];
  sheet.eachRow((record, row) => {
    if (row === 1) return;
    const get = (column: number) => record.getCell(column).text.trim();
    if (!headers.some((_, i) => get(i + 1))) return;
    const kind = keyOf(kinds, get(7));
    const basis = keyOf(bases, get(12));
    let error = '';
    record.eachCell((cell, c) => {
      if (c > headers.length || ![ExcelJS.ValueType.String, ExcelJS.ValueType.Number, ExcelJS.ValueType.Null].includes(cell.type))
        error = '仅支持模板列中的文本和数字';
      if ([2, 4].includes(c) && cell.type === ExcelJS.ValueType.Number) error = 'SKU 和 ERP 编码请使用文本格式，避免丢失前导零';
    });
    if (!statuses.includes(get(13))) error = '状态应为启用或停用';
    if (get(7) && !kind) error = '计量方式应为件数、长度或面积';
    if (get(12) && !basis) error = '含税口径无效';
    if (get(8) && !Number.isFinite(Number(get(8)))) error = '换算系数无效';
    if (get(8) && !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(get(8))) error = '换算系数无效';
    rows.push({
      row,
      code: get(1),
      error,
      item: {
        sku: get(2),
        productName: get(3),
        erpCode: get(4),
        productModel: get(5),
        sourceUnit: get(6) || undefined,
        measurementKind: kind,
        factor: get(8) && Number.isFinite(Number(get(8))) ? Number(get(8)) : undefined,
        defaultUnit: get(9) || null,
        referencePrice: get(10) || null,
        referenceCurrency: get(11) || null,
        referencePriceBasis: basis ?? null,
        enabled: get(13) === '启用',
        remark: get(14) || null,
      },
    });
  });
  if (!rows.length) throw domainError('MATERIAL_WORKBOOK_INVALID', 400);
  return rows;
}

export async function importCatalog(pool: pg.Pool, id: string, buffer: Buffer, currencies: string[], previewHash?: string) {
  const rows = await parseCatalog(buffer);
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const {
    item: { sku },
  } of rows) {
    if (seen.has(sku)) duplicates.add(sku);
    seen.add(sku);
  }
  return transaction(pool, async db => {
    const code = await lockSystem(db, id);
    const { items, references } = await listMappings(db, id);
    const existing = new Map(items.map(m => [m.sku, m]));
    const results = rows.map(({ item, row, error, code: provided }) => {
      const reason = mappingError(item, currencies);
      if (provided !== code) error = '产品体系编码不符';
      else if (!item.productName || reason === 'MATERIAL_FIELDS_INVALID') error = '请核对必填字段及长度';
      else if (reason === 'DESIGN_PROMOTION_UNIT_INVALID') error = '来源单位、计量方式、换算系数或默认计价单位不一致';
      else if (reason === 'MATERIAL_PRICE_INVALID') error = '请核对参考单价、计价单位、币种及含税口径';
      const duplicate = item.sku && duplicates.has(item.sku);
      const old = existing.get(item.sku);
      const impact = old?.enabled && !item.enabled ? references.filter(ref => ref.sku === item.sku).map(ref => ref.label) : [];
      return {
        row,
        item,
        action: error ? '错误' : duplicate ? '重复' : old ? '更新' : '新增',
        message: error || (duplicate ? '文件内 SKU 重复' : impact.length ? '将停用，涉及 ' + impact.join('、') : ''),
      };
    });
    const hash = digest([id, results, items.filter(m => seen.has(m.sku))]);
    const valid = results.every(r => r.action === '更新' || r.action === '新增');
    if (previewHash) {
      if (!valid || previewHash !== hash) throw domainError('MATERIAL_PREVIEW_CHANGED');
      await writeMappings(
        db,
        id,
        rows.map(r => r.item),
      );
    }
    return { hash, valid, results, committed: !!previewHash };
  });
}
