import type { DesignLayout, Wall } from '../../layouts/types.js';
const wall: Wall = { id: 'rear', name: '背景墙', x: 0, y: 0, length: 992, thickness: 62, angle: 0, height: 2480 };
const side: Wall = { ...wall, id: 'side', name: '侧墙', angle: 90, y: 62 };
const base: DesignLayout = { width: 6000, depth: 3000, height: 2495, walls: [wall], columns: [], doors: [], fixtures: [] };
const cases: DesignLayout[] = [
  base,
  { ...base, walls: [{ ...wall, length: 2976 }] },
  { ...base, walls: [{ ...wall, length: 496 }] },
  { ...base, walls: [wall, side] },
  {
    ...base,
    walls: [
      { ...wall, length: 2976 },
      { ...side, x: 992 },
    ],
  },
  { ...base, walls: [{ ...wall, x: 62 }, side], columns: [{ name: '角柱', x: 0, y: 0 }] },
  { ...base, walls: [{ ...wall, thickness: 434, length: 2976 }] },
  { ...base, walls: [{ ...wall, arches: [{ span: 992, reach: 1984, offset: 0 }] }] },
  {
    ...base,
    height: 3487,
    walls: [
      { ...wall, height: 3472 },
      { ...side, x: 186, angle: -90, baseZ: 1984, height: 992 },
    ],
  },
  { ...base, doors: [{ name: '成品门', x: 2000, y: 0, height: 2480 }] },
  { ...base, walls: [{ ...wall, length: 1000 }] },
  { ...base, walls: [{ ...wall, height: 2976 }] },
];

const names = ['单墙', '多跨直墙', '窄墙', '直角连接', '侧接', '带柱转角', '厚墙', '拱带', '抬高侧接', '成品门', '非标墙长', '超限墙高'];
export function getStandardCases() {
  return cases.map((layout, index) => ({
    id: String(index + 1),
    name: names[index]!,
    layout: structuredClone(layout),
    ...(index === 10 ? { expectedErrorCodes: ['FS62_WALL_UNSUPPORTED'] } : {}),
  }));
}
