import type pg from 'pg';
import { gapBuckets, matchFilter } from '../analytics/filters.js';
import type { MatchQuery } from '../analytics/types.js';

export const gapDimensions = ['size', 'openingCount', 'productSystem', 'style', 'reason'] as const;
const reasonLabels: Record<string, string> = {
  unknown: '未知',
  uncovered: '条件无覆盖',
  invalidTags: '标签失效',
  incompleteAssets: '资源不完整或审核后变更',
  unverifiedChecklist: '清单未核验',
  invalidData: '基础数据无效',
};

export async function listMatchGaps(pool: pg.Pool, query: Pick<MatchQuery, 'from' | 'to'>) {
  const values: unknown[] = [];
  const where = matchFilter({ from: query.from, to: query.to, status: 'no_match' }, values);
  const { rows } = await pool.query<{ dimension: string; value: string; label: string; count: number }>(
    `WITH gaps AS (
       SELECT g.dimension,g.value,count(*)::int AS count
       FROM match_records s CROSS JOIN LATERAL (${gapBuckets}) AS g
       ${where}
       GROUP BY g.dimension,g.value
     )
     SELECT g.*, CASE WHEN g.value='unknown' THEN '未指定' ELSE coalesce(i.item_label,g.value) END AS label
     FROM gaps g LEFT JOIN dictionary_items i ON g.dimension IN ('productSystem','style') AND i.id::text=g.value
     ORDER BY g.dimension,g.count DESC,g.value`,
    values,
  );
  return rows.map(row => (row.dimension === 'reason' ? { ...row, label: reasonLabels[row.value] ?? '未知' } : row));
}
