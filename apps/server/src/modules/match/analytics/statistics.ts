import type pg from 'pg';
import { getCoverage } from './coverage.js';
import { getMatchRanking } from './events.js';
import { listMatchGaps } from '../records/gaps.js';
import { matchFilter } from './filters.js';
import type { MatchQuery } from './types.js';

// 统计请求而非返回结果条数。同一请求可以同时包含直接与参考方案。
const requestCounts = `count(*) FILTER (WHERE mode='filtered')::int AS "filteredSearches",
    count(*) FILTER (WHERE mode='filtered' AND status='matched')::int AS "filteredMatches",
    count(*) FILTER (WHERE mode='random')::int AS "randomSearches"`;
const direct = "count(*) FILTER (WHERE mode='filtered' AND status='matched' AND direct_count>0)::int";
const reference = "count(*) FILTER (WHERE mode='filtered' AND status='matched' AND reference_count>0)::int";
const random = "count(*) FILTER (WHERE mode='random' AND status='matched')::int";

export async function getStatistics(
  pool: pg.Pool,
  query: Pick<MatchQuery, 'from' | 'to' | 'granularity' | 'schemeCode'>,
  canViewProjects = false,
) {
  const values: unknown[] = [];
  const where = matchFilter(query, values);
  const granularity = query.granularity === 'hour' ? 'hour' : 'day';
  const trendFormat = granularity === 'hour' ? 'YYYY-MM-DD HH24:00' : 'YYYY-MM-DD';
  const overview = (
    await pool.query(
      `WITH filtered_searches AS (SELECT s.* FROM match_records s ${where})
    SELECT count(*)::int AS searches,count(DISTINCT visitor_id)::int AS "uniqueVisitors",
    count(*) FILTER (WHERE status='matched')::int AS "matchedSearches",count(*) FILTER (WHERE status='no_match')::int AS "noMatchSearches",
    count(*) FILTER (WHERE status='needs_clarification')::int AS "clarificationSearches",
    ${requestCounts},${direct} AS "directMatches",${reference} AS "referenceMatches",${random} AS "randomMatches",
    count(*) FILTER (WHERE user_id IS NOT NULL)::int AS "loggedInSearches",
    coalesce(round(avg(duration_ms)),0)::int AS "avgDurationMs",coalesce(round(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms)::numeric),0)::int AS "p95DurationMs",
    coalesce(round(avg(CASE WHEN degraded_parse THEN 1.0 ELSE 0.0 END) * 100, 2),0)::float8 AS "degradedParseRate",
    (SELECT count(DISTINCT item->>'code')::int FROM filtered_searches fs
      CROSS JOIN LATERAL jsonb_array_elements(fs.result_snapshot) item) AS "schemeCount"
    FROM filtered_searches s`,
      values,
    )
  ).rows[0];
  const trend = (
    await pool.query(
      `SELECT to_char(date_trunc('${granularity}',s.created_at),'${trendFormat}') AS date,count(*)::int AS searches,
    count(*) FILTER (WHERE status='matched')::int AS matched,count(*) FILTER (WHERE status='no_match')::int AS "noMatch",
    count(*) FILTER (WHERE user_id IS NOT NULL)::int AS "loggedIn",
    ${requestCounts},${direct} AS direct,${reference} AS reference,${random} AS random
    FROM match_records s ${where} GROUP BY 1 ORDER BY 1`,
      values,
    )
  ).rows;
  const popularTerms = (
    await pool.query(
      `WITH daily_terms AS (
      SELECT to_char(date_trunc('day',s.created_at),'YYYY-MM-DD') AS date,term,count(*)::int AS count
      FROM match_records s CROSS JOIN LATERAL unnest(s.demand_terms) term
      ${where ? `${where} AND` : 'WHERE'} s.mode='filtered'
      GROUP BY 1,2
    ), ranked_terms AS (
      SELECT date,term,count,row_number() OVER (PARTITION BY date ORDER BY count DESC,term) AS rank
      FROM daily_terms
    )
    SELECT date,term,count FROM ranked_terms WHERE rank <= 5 ORDER BY date,rank`,
      values,
    )
  ).rows;
  const conversion = (
    await pool.query(
      `SELECT count(DISTINCT visitor_id)::int AS "anonymousVisitors",
    count(DISTINCT visitor_id) FILTER (WHERE user_id IS NOT NULL)::int AS "convertedVisitors"
    FROM match_records s ${where}`,
      values,
    )
  ).rows[0];
  const anonymousVisitors = Number(conversion?.anonymousVisitors ?? 0);
  const convertedVisitors = Number(conversion?.convertedVisitors ?? 0);
  const conversionRate = anonymousVisitors ? Number(((convertedVisitors / anonymousVisitors) * 100).toFixed(2)) : null;
  const [coverage, gaps, ranking] = await Promise.all([
    getCoverage(pool),
    listMatchGaps(pool, { from: query.from, to: query.to }),
    getMatchRanking(pool, query, canViewProjects),
  ]);
  return {
    coverage,
    gaps,
    ...ranking,
    overview: { ...overview, conversionRate },
    trend,
    popularTerms,
    conversion: {
      anonymousVisitors,
      convertedVisitors,
      rate: conversionRate,
    },
  };
}
