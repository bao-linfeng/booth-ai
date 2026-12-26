import type pg from 'pg';
import type { Candidate, Catalog, Specifications } from '../domain.js';
import { loadCandidatePool, loadCatalog } from '../records/repository.js';

type Size = Pick<Specifications, 'lengthMm' | 'widthMm' | 'heightMm'>;

export function summarizeCoverage(catalog: Catalog, sizes: Size[], candidates: Candidate[]) {
  const groups = new Map<string, { dimension: string; value: string; label: string; codes: Set<string> }>();
  function add(dimension: string, value: string, label: string, code?: string) {
    const key = dimension + ':' + value;
    let group = groups.get(key);
    if (!group) {
      group = { dimension, value, label, codes: new Set<string>() };
      groups.set(key, group);
    }
    if (code) group.codes.add(code);
  }

  function addSize({ lengthMm, widthMm, heightMm }: Size, code?: string) {
    const dimensions = [lengthMm, widthMm, heightMm];
    const area = String((lengthMm * widthMm) / 1_000_000);
    add('size', dimensions.join('x'), dimensions.map(mm => mm / 1000).join(' × ') + ' m', code);
    add('area', area, area + ' m²', code);
  }

  for (const size of sizes) addSize(size);
  for (const [dimension, options] of Object.entries({
    openingCount: catalog.openingCounts,
    productSystem: catalog.productSystems,
    style: catalog.styles,
    industry: catalog.industries,
    budget: catalog.budgetTiers,
    zone: catalog.zones,
  })) {
    for (const option of options) add(dimension, option.id, option.label);
  }

  for (const { code, specifications, styleId, budgetTierId, industryIds, zoneIds } of candidates) {
    addSize(specifications, code);
    add('openingCount', String(specifications.openingCount), specifications.openingCount + '面开口', code);
    add('productSystem', specifications.productSystemId, specifications.productSystemLabel, code);
    if (styleId) add('style', styleId, styleId, code);
    if (budgetTierId) add('budget', budgetTierId, budgetTierId, code);
    for (const id of industryIds) add('industry', id, id, code);
    for (const id of zoneIds) add('zone', id, id, code);
  }
  return Array.from(groups.values(), ({ codes, ...group }) => ({ ...group, count: codes.size, codes: [...codes] }));
}

export async function getCoverage(pool: pg.Pool) {
  // 客户端目录只列已发布尺寸，覆盖统计还需要保留字典中无方案的尺寸。
  const sizes = await pool.query<Size>(`
    SELECT i.length_mm AS "lengthMm", i.width_mm AS "widthMm", i.height_mm AS "heightMm"
    FROM dictionary_items i JOIN dictionaries d ON d.id = i.dictionary_id
    WHERE d.code = 'booth_size' AND d.enabled AND i.enabled AND i.length_mm > 0 AND i.width_mm > 0 AND i.height_mm > 0
    ORDER BY i.sort_order, i.id`);
  const catalog = await loadCatalog(pool);
  const { candidates } = await loadCandidatePool(pool, catalog);
  return summarizeCoverage(catalog, sizes.rows, candidates);
}
