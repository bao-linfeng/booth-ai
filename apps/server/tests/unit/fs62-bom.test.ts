import { readFileSync } from 'node:fs';
import { defaultFs62BomRules, fs62Errors, type Fs62BomRuleSettings } from '../../src/modules/design/product-systems/fs62/bom-rules.js';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { calculateFs62Bom } from '../../src/modules/design/product-systems/fs62/bom.js';
import type { DesignLayout } from '../../src/modules/design/layouts/types.js';
import { designBomWorkbook } from '../../src/modules/design/bom/bom-workbook.js';

// FS62-Demo-Handoff/05_测试验收/20261208_本包实测/输入平面.json
const sample: DesignLayout = {
  width: 6000,
  depth: 3000,
  height: 2495,
  columns: [],
  doors: [],
  walls: [
    { id: 'w1', name: '主视觉展示墙', x: 4016, y: 0, length: 1984, thickness: 434, angle: 0 },
    {
      id: 'w2',
      name: '三拱背墙',
      x: 48,
      y: 0,
      length: 3968,
      thickness: 62,
      angle: 0,
      arches: [738, 1622, 2512].map(offset => ({ reach: 1984, span: 496, offset })),
    },
    { id: 'w3', name: '左侧形象墙', x: 48, y: 62, length: 1984, thickness: 62, angle: 90 },
  ],
  fixtures: [
    { kind: 'display', name: '展柜', x: 794, y: 2108, width: 992, depth: 496 },
    { kind: 'display', name: '展柜', x: 2064, y: 2118, width: 992, depth: 496 },
    { kind: 'meeting', name: '洽谈桌椅', x: 1101, y: 447, width: 1488, depth: 1240 },
    { kind: 'counter', name: '接待台', x: 4279, y: 2504, width: 1240, depth: 496 },
  ],
};

test('matches the handoff sample structural quantities, artwork and net area', () => {
  const bom = calculateFs62Bom(sample);
  const structural = bom.rows.filter(row => ['实体直框', '实体弧形框', '连接与紧固件'].includes(row.group));
  assert.deepEqual(Object.fromEntries(structural.map(row => [row.sku, row.qty])), {
    'FS62-310x2480': 2,
    'FS62-496x1488': 3,
    'FS62-496x1984': 3,
    'FS62-4Y992×496': 3,
    'FS62-992x2480': 10,
    'FS62-AC0001': 33,
    'FS62-AC0002': 30,
    'FS62-AC0015': 15,
  });
  assert.deepEqual([bom.frames, bom.fixtures, bom.area], [21, 4, 18]);
  assert.ok(bom.rows.some(row => row.spec === '496 × 807.3 mm' && row.sku === 'MCZ-02'));
  assert.ok(bom.notes.some(note => note.includes('未找到可固定的共同孔位')));
});

test('counts column caps, aligned column hardware and door height; arbitrary wall projections stay in notes', () => {
  const bom = calculateFs62Bom({
    ...sample,
    walls: [
      { id: 'rear', name: '背墙', x: 62, y: 0, length: 992, thickness: 62, angle: 0 },
      { id: 'side', name: '侧墙', x: 0, y: 62, length: 992, thickness: 62, angle: 90 },
      { id: 'unknown', name: '未确认墙', x: 2000, y: 500, length: 1000, thickness: 62, angle: 0 },
    ],
    columns: [{ name: '角柱', x: 0, y: 0 }],
    doors: [{ name: '门', x: 500, y: 500, height: 2976 }],
    fixtures: [],
  });
  assert.equal(bom.frames, 2);
  assert.equal(bom.rows.find(row => row.sku === 'FS62-AC0031')?.qty, 2);
  assert.equal(bom.rows.find(row => row.sku === 'FS62-AC0027')?.qty, 6);
  assert.equal(bom.rows.find(row => row.sku === 'FS62-992x2976M')?.qty, 1);
  assert.equal(bom.heightMm, 2991);
  assert.ok(bom.notes.some(note => note.includes('未确认墙')));
  assert.ok(bom.notes.some(note => note.includes('超过场馆限高')));
});

test('default walls use whole modules below the limit while explicit heights are preserved in the BOM and Excel', async () => {
  const wall = { id: 'rear', name: '背墙', x: 0, y: 0, length: 992, thickness: 62, angle: 0 } as const;
  for (const [height, explicit, expected] of [
    [2400, undefined, 1999],
    [2494, undefined, 1999],
    [2495, undefined, 2495],
    [2400, 2480, 2495],
    [2495, 1984, 1999],
  ] as const) {
    const layout = { ...sample, height, walls: [{ ...wall, height: explicit }], fixtures: [] };
    const bom = calculateFs62Bom(layout);
    assert.equal(bom.heightMm, expected);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.read(Readable.from([await designBomWorkbook('单墙', layout, bom)]));
    const sheet = workbook.getWorksheet('方案清单')!;
    assert.ok(sheet.getCell('A2').text.includes(`含地总高 ${expected} mm`));
    assert.equal(
      sheet.getColumn(1).values.some(value => String(value).includes('超过场馆限高')),
      expected > height,
    );
  }
});

test('known fixture heights contribute to overall height with the deck added once', async () => {
  const counter = { ...sample.fixtures[3]!, height: 766 };
  const layout = { ...sample, walls: [], fixtures: [counter] };
  const bom = calculateFs62Bom(layout);
  assert.equal(bom.heightMm, 781);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.read(Readable.from([await designBomWorkbook('接待台', layout, bom)]));
  assert.ok(workbook.getWorksheet('方案清单')!.getCell('A2').text.includes('含地总高 781 mm'));
  assert.equal(calculateFs62Bom({ ...sample, walls: [] }).heightMm, 15);
  assert.equal(calculateFs62Bom({ ...sample, fixtures: [counter] }).heightMm, 2495);
  const tall = calculateFs62Bom({ ...sample, fixtures: [counter, { ...sample.fixtures[0]!, height: 2600 }, sample.fixtures[1]!] });
  assert.equal(tall.heightMm, 2615);
  assert.ok(tall.notes.some(note => note.includes('超过场馆限高')));
});

test('Excel contains the saved revision, usage positions, the exact material rows and review notes', async () => {
  const bom = calculateFs62Bom(sample);
  const bytes = await designBomWorkbook('回归方案', sample, bom, { revision: 2, designId: 'test-design' });
  const parsed = new ExcelJS.Workbook();
  await parsed.xlsx.read(Readable.from([bytes]));
  const sheet = parsed.getWorksheet('方案清单');
  assert.ok(sheet);
  assert.equal(sheet.getCell('A3').text, '方案 test-design · 版本 2 · 规则 v1');
  assert.deepEqual(
    sheet
      .getRows(5, bom.rows.length)
      ?.map(row => [
        row.getCell(1).text,
        row.getCell(2).text,
        row.getCell(3).text,
        row.getCell(4).value,
        row.getCell(5).text,
        row.getCell(6).text,
        row.getCell(7).text,
      ]),
    bom.rows.map(row => [row.sku, row.name, row.spec, row.qty, row.unit, row.group, row.location]),
  );
  assert.equal(sheet.getCell(`A${5 + bom.rows.length}`).text, '待核对项目');
  assert.equal(sheet.getCell(`A${6 + bom.rows.length}`).text, bom.notes[0]);
});

test('Excel falls back to bom.issues when notes are absent and handles non-FS62 BOMs without FS62 metrics', async () => {
  const bytes = await designBomWorkbook(
    '模块化方案',
    { zone: 'A' },
    {
      ruleVersion: 3,
      rows: [{ group: '配件', name: '配重块', sku: 'WT-01', spec: '1.5kg', qty: 2.5, unit: 'kg', location: '底部' }],
      issues: [{ code: 'SITE_WEIGHT', severity: 'warning', message: '现场确认地面承重' }],
    },
  );
  const parsed = new ExcelJS.Workbook();
  await parsed.xlsx.read(Readable.from([bytes]));
  const sheet = parsed.getWorksheet('方案清单');
  assert.ok(sheet);
  assert.equal(sheet.getCell('A2').text, '自定义布局');
  assert.equal(sheet.getCell('A3').text, '预览版本（未归档） · 规则 v3');
  assert.equal(sheet.getCell('A6').text, '待核对项目');
  assert.equal(sheet.getCell('A7').text, '现场确认地面承重');
});

test('counts AC0017 only where a raised side frame meets a real host seam and pitch', () => {
  const layout: DesignLayout = {
    ...sample,
    height: 3472 + 15,
    fixtures: [],
    walls: [
      { id: 'host', name: '主框', x: 0, y: 0, length: 992, thickness: 62, angle: 0 },
      { id: 'raised', name: '抬高侧接框', x: 186, y: 62, length: 992, thickness: 62, angle: -90, baseZ: 1984, height: 992 },
    ],
  };
  assert.equal(calculateFs62Bom(layout).rows.find(row => row.sku === 'FS62-AC0017')?.qty, 1);
  const hostOnly = calculateFs62Bom({ ...layout, walls: layout.walls.slice(0, 1) });
  assert.equal(
    calculateFs62Bom(layout).rows.find(row => row.sku === 'FS62-AC0001')?.qty,
    hostOnly.rows.find(row => row.sku === 'FS62-AC0001')?.qty,
  );
  layout.walls[1]!.x += 1;
  const mismatch = calculateFs62Bom(layout);
  assert.ok(!mismatch.rows.some(row => row.sku === 'FS62-AC0017'));
  assert.ok(mismatch.notes.some(note => note.includes('未对齐主框横缝')));
});

test('default rules preserve the pre-migration handoff BOM, including locations, units and review notes', () => {
  const baseline = JSON.parse(readFileSync(new URL('./fs62-baseline.json', import.meta.url), 'utf8'));
  const bom = calculateFs62Bom(sample);
  for (const row of bom.rows)
    assert.equal(
      row.basis?.reduce((sum, item) => sum + item.qty, 0),
      row.qty,
    );
  assert.deepEqual({ ...bom, rows: bom.rows.map(({ basis: _basis, ...row }) => row) }, baseline);
});

test('configured frame split also changes matched hardware and trace', () => {
  const settings: Fs62BomRuleSettings = structuredClone(defaultFs62BomRules.settings);
  const layout: DesignLayout = {
    ...sample,
    fixtures: [],
    walls: [{ id: 'a', name: '样例', x: 0, y: 0, length: 2976, thickness: 62, angle: 0 }],
  };
  assert.deepEqual(fs62Errors(settings), []);
  const before = calculateFs62Bom(layout);
  assert.equal(before.frames, 3);
  assert.equal(before.rows.find(row => row.sku === 'FS62-AC0001')?.qty, 6);
  settings.middleBolt = false;
  settings.splitting.wide = [992, 496, 2480];
  settings.connections.bolt[0]!.quantity = 2;
  settings.connections.bolt[0]!.sku = 'ALT';
  settings.hemMm = 10;
  settings.trimMm = 5;
  settings.wastePercent = 5;
  const after = calculateFs62Bom(layout, { version: 9, settings });
  assert.equal(after.frames, 9);
  assert.equal(after.rows.find(row => row.sku === 'ALT')?.qty, 48);
  assert.equal(after.rows.find(row => row.group === '画面排版')?.spec, '3006 × 2510 mm');
  assert.equal(after.rows.find(row => row.group === '地面')?.qty, 18.9);
  assert.equal(after.area, 18);
  assert.match(after.rows[0]!.basis![0]!.formula, /992 \+ 992 \+ 496/);
  settings.splitting.wide = [992];
  assert.ok(fs62Errors(settings).length);
  assert.throws(() => calculateFs62Bom(layout, { version: 9, settings }), /Incomplete frame split/);
  settings.splitting.wide = [992, 496];
  settings.frames.find(item => item.sku === 'FS62-992x992')!.enabled = false;
  assert.ok(fs62Errors(settings).some(issue => issue.message.includes('未启用')));
});

test('column exposure only applies at capped ends and disabled doors require review', () => {
  const settings: Fs62BomRuleSettings = structuredClone(defaultFs62BomRules.settings);
  settings.bottomCaps = 0;
  settings.topCaps = 2;
  settings.capSku = 'CAP';
  settings.doors.find(d => d.height === 2480)!.enabled = false;
  const after = calculateFs62Bom(
    { ...sample, walls: [], fixtures: [], doors: [{ name: '门', x: 0, y: 0, height: 2480 }], columns: [{ name: '柱', x: 0, y: 0 }] },
    { version: 2, settings },
  );
  assert.equal(after.rows.find(row => row.sku === 'CAP')?.qty, 2);
  assert.match(after.rows.find(row => row.sku === 'W3094')!.spec, /2470 mm/);
  assert.ok(after.notes.some(note => note.includes('未启用')));
  assert.ok(!after.rows.some(row => row.group === '门模块'));
});

test('publication validation rejects incomplete connection kits, duplicate rules and invalid column cuts', () => {
  const settings: Fs62BomRuleSettings = structuredClone(defaultFs62BomRules.settings);
  settings.connections.seam.pop();
  settings.connections.column = [];
  settings.columnCapExposureMm = 248;
  settings.splitting.horizontal = [496, 496];
  settings.rules.push({ ...settings.rules[0]! });
  const supplement = { kind: 'material', per: 'plan', sku: 'SUP', quantity: 1, unit: '件', name: '附加件', spec: '' } as const;
  settings.rules.push(supplement, { ...supplement, quantity: 3, name: '附加件二' });
  const errors = fs62Errors(settings).map(issue => issue.message);
  for (const reason of ['配套螺丝', '主配件', '下料长度', '重复规格', '重复补充规则「附加件二」', '重复补充规则「现场固定']) {
    assert.ok(
      errors.some(error => error.includes(reason)),
      reason,
    );
  }
});

test('all split priorities cover supported stock and the area precision is applied only after waste', () => {
  const settings: Fs62BomRuleSettings = structuredClone(defaultFs62BomRules.settings);
  settings.areaDecimals = 6;
  settings.wastePercent = 10;
  for (const sizes of Object.values(settings.splitting)) sizes.reverse();
  assert.deepEqual(fs62Errors(settings), []);
  const after = calculateFs62Bom({ ...sample, width: 3001, depth: 2001 }, { version: 2, settings });
  assert.equal(after.rows.find(row => row.group === '地面')?.qty, 6.605501);
  assert.equal(
    after.rows.filter(row => row.group === '实体直框').every(row => row.spec.endsWith('496 mm')),
    true,
  );
});

test('connector trace shows the matched interval, strict threshold and mounted holes', () => {
  const layout: DesignLayout = {
    ...sample,
    fixtures: [],
    walls: [{ id: 'a', name: '背墙', x: 0, y: 0, length: 2976, thickness: 62, angle: 0 }],
  };
  const settings: Fs62BomRuleSettings = structuredClone(defaultFs62BomRules.settings);
  const bolts = () => calculateFs62Bom(layout, { version: 2, settings }).rows.find(row => row.sku === 'FS62-AC0001')!;
  assert.equal(bolts().qty, 6);
  assert.match(bolts().basis![0]!.formula, /2480 mm > 1984 mm，追加中间孔，孔位 155、2325、1271 mm/);
  settings.longEdgeThresholdMm = 2480;
  assert.equal(bolts().qty, 4);
  assert.match(bolts().basis![0]!.formula, /2480 mm ≤ 2480 mm，两端固定，孔位 155、2325 mm/);
  settings.middleBolt = false;
  assert.match(bolts().basis![0]!.formula, /中间螺栓已关闭/);
  layout.columns = [{ name: '柱', x: 2976, y: 0, height: 992 }];
  const postScrews = calculateFs62Bom(layout, { version: 2, settings }).rows.find(row => row.sku === 'FS62-AC0027')!;
  assert.equal(postScrews.qty, 2);
  assert.match(postScrews.basis![0]!.formula, /竖边 992 mm .*孔位 155、837 mm/);
});

test('fs62Errors pinpoints exact paths for required SKUs and indexed empty/duplicate SKUs', () => {
  const settings: Fs62BomRuleSettings = structuredClone(defaultFs62BomRules.settings);
  settings.capSku = '  ';
  settings.graphicSku = '';
  settings.frames[2]!.sku = ' ';
  settings.frames[4]!.sku = settings.frames[0]!.sku;
  settings.doors[1]!.sku = settings.doors[0]!.sku;
  settings.connections.bolt.push({ ...settings.connections.bolt[0]! });
  const issues = fs62Errors(settings);
  assert.ok(issues.some(i => i.code === 'FS62_REQUIRED_SKU' && i.path === 'capSku'));
  assert.ok(issues.some(i => i.code === 'FS62_REQUIRED_SKU' && i.path === 'graphicSku'));
  assert.ok(!issues.some(i => i.code === 'FS62_REQUIRED_SKU' && i.path === 'columnSku'));
  assert.ok(issues.some(i => i.code === 'FS62_EMPTY_SKU' && i.path === 'frames[2].sku'));
  assert.ok(issues.some(i => i.code === 'FS62_DUPLICATE_SKU' && i.path === 'frames[4].sku' && i.sku === settings.frames[0]!.sku));
  assert.ok(issues.some(i => i.code === 'FS62_DUPLICATE_SKU' && i.path === 'doors[1].sku' && i.sku === settings.doors[0]!.sku));
  assert.ok(
    issues.some(
      i => i.code === 'FS62_DUPLICATE_SKU' && i.path === 'connections.bolt[1].sku' && i.sku === settings.connections.bolt[0]!.sku,
    ),
  );
});
