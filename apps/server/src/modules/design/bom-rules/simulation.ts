import type pg from 'pg';
import type { DesignLayout, Wall } from '../layouts/types.js';
import { calculateFs62Bom } from '../product-systems/fs62/bom.js';
import { validateFs62Settings, type Fs62BomRuleSettings } from '../product-systems/fs62/bom-rules.js';
import { missing } from './repository.js';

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

export async function simulationLayout(client: pg.PoolClient, systemId: string, source: 'case' | 'design' | 'bom', id: string) {
  if (source === 'case') return cases[Number(id) - 1] ?? missing();
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) missing();
  const query =
    source === 'bom'
      ? 'SELECT b.layout FROM design_bom_versions b JOIN design_records d ON d.id=b.design_id WHERE b.id=$1 AND d.product_system_id=$2'
      : `SELECT coalesce(d.layout,
 (SELECT layout FROM design_bom_versions WHERE design_id=d.id ORDER BY revision DESC LIMIT 1),
 (SELECT layout - 'artworkFiles' - 'previewFaces' FROM design_model_jobs WHERE design_id=d.id ORDER BY created_at DESC LIMIT 1)) AS layout
 FROM design_records d WHERE d.id=$1 AND d.product_system_id=$2`;
  return (await client.query<{ layout: DesignLayout | null }>(query, [id, systemId])).rows[0]?.layout ?? missing();
}

type Rules = { version: number; settings: Fs62BomRuleSettings };
export function simulate(layout: DesignLayout, current: Rules, settings: Fs62BomRuleSettings) {
  return {
    layout,
    current: calculateFs62Bom(layout, current),
    draft: calculateFs62Bom(layout, { version: current.version + 1, settings }),
  };
}

export function validate(current: Rules, settings: Fs62BomRuleSettings) {
  const errors = validateFs62Settings(settings);
  const warnings: string[] = [];
  if (errors.length === 0) {
    for (const [index, layout] of cases.entries()) {
      const result = simulate(layout, current, settings);
      const summary = (bom: typeof result.current) =>
        JSON.stringify([bom.rows.map(r => [r.sku, r.name, r.spec, r.qty, r.unit, r.location]), bom.notes, bom.heightMm]);
      if (summary(result.current) !== summary(result.draft)) warnings.push(`标准案例 ${index + 1} 的物料、搭建高度或待核事项有变化`);
    }
    if ([...settings.frames, ...settings.doors].some(item => !item.enabled)) warnings.push('存在停用的标准框或门规格，请确认适用范围');
  }
  return { errors, warnings };
}
