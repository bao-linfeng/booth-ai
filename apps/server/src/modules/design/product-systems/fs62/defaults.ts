import { fs62Dimensions } from './dimensions.js';

export const splitOptions = {
  horizontal: [992, 496],
  narrow: [992, 496],
  wide: [2480, 992, 496],
  end: [2976, 2480, 1984, 1488, 992, 496],
  arch: [2976, 2480, 1984, 1488, 992, 496],
};

function frameCatalog() {
  const frames = new Map<string, { sku: string; name: string; width: number; height: number; enabled: boolean }>();
  for (const span of [310, ...fs62Dimensions.archSpans]) {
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
export const fs62Defaults = {
  frames: frameCatalog(),
  doors: fs62Dimensions.doorHeights.map((height: number) => ({ height, sku: `FS62-992x${height}M`, name: 'FS62 成品门', enabled: true })),
  splitting: structuredClone(splitOptions),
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
