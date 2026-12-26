import type { MatchQuery } from './types.js';

// 聚合与反查复用同一组维度，去重后同一次请求在每个值下只计一次。
export const gapBuckets = `
  SELECT 'size' AS dimension, CASE
    WHEN s.final_requirement->>'lengthMm' IS NULL AND s.final_requirement->>'widthMm' IS NULL THEN 'unknown'
    ELSE concat(coalesce(s.final_requirement->>'lengthMm','?'), ' × ', coalesce(s.final_requirement->>'widthMm','?'), ' mm')
  END AS value
  UNION SELECT 'openingCount', coalesce(s.final_requirement->>'openingCount','unknown')
  UNION SELECT 'productSystem', coalesce(s.final_requirement->>'productSystemId','unknown')
  UNION SELECT 'style', value FROM jsonb_array_elements_text(
    CASE WHEN jsonb_array_length(s.final_requirement->'styleIds') > 0 THEN s.final_requirement->'styleIds'
    ELSE '["unknown"]'::jsonb END)
  UNION SELECT 'reason', value FROM jsonb_array_elements_text(
    CASE WHEN jsonb_array_length(s.match_diagnostics->'gapReasons') > 0 THEN s.match_diagnostics->'gapReasons'
    ELSE '["unknown"]'::jsonb END)
`;

export function matchFilter(query: Omit<MatchQuery, 'page' | 'pageSize'>, values: unknown[]): string {
  const filters: string[] = [];
  if (query.from) {
    values.push(query.from);
    filters.push(`s.created_at >= $${values.length}::timestamptz`);
  }
  if (query.to) {
    values.push(query.to);
    filters.push(`s.created_at < ($${values.length}::date + interval '1 day')`);
  }
  if (query.status) {
    values.push(query.status);
    filters.push(`s.status = $${values.length}`);
  }
  if (query.mode) {
    values.push(query.mode);
    filters.push(`s.mode = $${values.length}`);
  }
  if (query.visitorId) {
    values.push(query.visitorId);
    filters.push(`s.visitor_id = $${values.length}`);
  }
  if (query.userId) {
    values.push(query.userId);
    filters.push(`s.user_id = $${values.length}`);
  }
  if (query.schemeCode) {
    values.push(query.schemeCode);
    // 与 selection_searches_scheme_codes_idx 的表达式一致才能走索引
    filters.push(`jsonb_path_query_array(s.result_snapshot, '$[*].code') @> jsonb_build_array($${values.length}::text)`);
  }
  if (query.gapDimension || query.gapValue) {
    if (!query.gapDimension || !query.gapValue) throw Object.assign(new Error('Incomplete gap filter'), { statusCode: 400 });
    values.push(query.gapDimension, query.gapValue);
    filters.push(
      `s.status = 'no_match' AND EXISTS (SELECT FROM (${gapBuckets}) AS g WHERE g.dimension = $${values.length - 1} AND g.value = $${values.length})`,
    );
  }
  return filters.length ? `WHERE ${filters.join(' AND ')}` : '';
}
