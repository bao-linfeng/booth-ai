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
