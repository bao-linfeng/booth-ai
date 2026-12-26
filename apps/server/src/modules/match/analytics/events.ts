import type pg from 'pg';
import { matchFilter } from './filters.js';
import type { MatchQuery } from './types.js';

export async function recordMatchEvent(
  pool: pg.Pool,
  matchId: string,
  schemeCode: string,
  kind: 'detail' | 'inquiry',
  userId: string | null,
  visitorId: string | null,
) {
  if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(matchId)) return;
  await pool.query(
    `INSERT INTO match_events(match_id,scheme_code,kind)
     SELECT id,$2,$3 FROM match_records
     WHERE id=$1 AND status='matched' AND created_at <= now() AND created_at > now()-interval '168 hours'
       AND (user_id=$4 OR (user_id IS NULL AND visitor_id=$5))
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(result_snapshot) item WHERE item->>'code'=$2)
     ON CONFLICT DO NOTHING`,
    [matchId, schemeCode, kind, userId, visitorId],
  );
}

interface RankingCounts {
  schemeCode: string;
  recommendations: number;
  trackedRecommendations: number;
  detailClicks: number;
  brandAdjustments: number;
  inquiries: number;
}

export async function getMatchRanking(pool: pg.Pool, query: Pick<MatchQuery, 'from' | 'to' | 'schemeCode'>) {
  const values: unknown[] = [];
  const where = matchFilter(query, values);
  const filter = query.schemeCode ? `AND item->>'code'=$${values.push(query.schemeCode)}` : '';
  const {
    rows: [tracking],
  } = await pool.query<{ started_at: Date }>('SELECT started_at FROM match_tracking');
  const { rows } = await pool.query<RankingCounts>(
    `WITH recommendations AS (
      SELECT DISTINCT s.id, s.created_at, item->>'code' AS code, s.created_at >= t.started_at AS tracked
      FROM match_records s CROSS JOIN match_tracking t CROSS JOIN LATERAL jsonb_array_elements(s.result_snapshot) item
      ${where || 'WHERE true'} AND s.status='matched' AND item->>'code' IS NOT NULL ${filter}
    )
    SELECT r.code AS "schemeCode",count(*)::int AS recommendations,
      count(*) FILTER (WHERE tracked)::int AS "trackedRecommendations",
      count(*) FILTER (WHERE tracked AND d.match_id IS NOT NULL)::int AS "detailClicks",
      count(*) FILTER (WHERE tracked AND EXISTS (
        SELECT 1 FROM scheme_theme_jobs j WHERE j.match_id=r.id AND j.scheme_code=r.code
          AND j.created_at >= r.created_at AND j.created_at < r.created_at+interval '168 hours'
      ))::int AS "brandAdjustments",
      count(*) FILTER (WHERE tracked AND q.match_id IS NOT NULL)::int AS inquiries
    FROM recommendations r
    LEFT JOIN match_events d ON d.match_id=r.id AND d.scheme_code=r.code AND d.kind='detail'
    LEFT JOIN match_events q ON q.match_id=r.id AND q.scheme_code=r.code AND q.kind='inquiry'
    GROUP BY r.code ORDER BY recommendations DESC,r.code`,
    values,
  );
  const ranking = rows.map(row => {
    const total = row.trackedRecommendations;
    const rate = (count: number) => (total ? Number(((100 * count) / total).toFixed(2)) : null);
    return {
      ...row,
      detailClicks: total ? row.detailClicks : null,
      clickRate: rate(row.detailClicks),
      brandAdjustments: total ? row.brandAdjustments : null,
      projectSaves: total ? row.inquiries : null,
      inquiries: total ? row.inquiries : null,
      conversionRate: rate(row.inquiries),
    };
  });
  return { trackingStartedAt: tracking!.started_at.toISOString(), ranking };
}
