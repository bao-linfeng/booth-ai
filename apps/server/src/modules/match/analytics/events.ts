import type pg from 'pg';
import { matchFilter } from './filters.js';
import type { MatchQuery } from './types.js';

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

function eligibleMatchSql(schemeCode: string, userId: string, visitorId: string) {
  return `m.status='matched' AND m.created_at <= now() AND m.created_at > now()-interval '168 hours'
       AND (m.user_id=${userId} OR (m.user_id IS NULL AND m.visitor_id=${visitorId}))
       AND EXISTS (SELECT 1 FROM jsonb_array_elements(m.result_snapshot) item WHERE item->>'code'=${schemeCode})`;
}

export async function recordMatchEvent(
  pool: pg.Pool,
  matchId: string,
  schemeCode: string,
  kind: 'detail' | 'inquiry',
  userId: string | null,
  visitorId: string | null,
) {
  if (!uuid.test(matchId)) return;
  await pool.query(
    `INSERT INTO match_events(match_id,scheme_code,kind)
     SELECT id,$2,$3 FROM match_records m WHERE id=$1 AND ${eligibleMatchSql('$2', '$4', '$5')}
     ON CONFLICT DO NOTHING`,
    [matchId, schemeCode, kind, userId, visitorId],
  );
}

/** 只使用建项事务中确定的客户和方案。无来源、来源不可核验、核验通过分别保存，重放不改变归因。 */
export async function captureMatchAttribution(
  client: pg.PoolClient,
  projectId: string,
  matchId: string | undefined,
  visitorId: string | null,
) {
  await client.query(
    `INSERT INTO project_match_attribution(project_id,scheme_code,match_id,has_reference)
     SELECT p.id,p.scheme_code,m.id,$4 FROM projects p
     LEFT JOIN match_records m ON m.id=$2 AND ${eligibleMatchSql('p.scheme_code', 'p.customer_user_id', '$3')}
     WHERE p.id=$1 AND p.source_type='quote_request'`,
    [projectId, matchId && uuid.test(matchId) ? matchId : null, visitorId, !!matchId],
  );
}

/** 事件与补记标识在同一条语句中提交。使用首次受理时间，补记时无需重新判断 168 小时窗口。 */
export async function publishInquiryEvents(pool: pg.Pool, projectId?: string) {
  await pool.query(
    `WITH pending AS (
       SELECT project_id,match_id,scheme_code,created_at FROM project_match_attribution
       WHERE match_id IS NOT NULL AND recorded_at IS NULL AND ($1::uuid IS NULL OR project_id=$1)
       ORDER BY created_at,project_id LIMIT 100 FOR UPDATE SKIP LOCKED
     ), emitted AS (
       INSERT INTO match_events(match_id,scheme_code,kind,created_at)
       SELECT match_id,scheme_code,'inquiry',created_at FROM pending ORDER BY created_at,project_id
       ON CONFLICT DO NOTHING
     )
     UPDATE project_match_attribution a SET recorded_at=now() FROM pending p WHERE a.project_id=p.project_id`,
    [projectId ?? null],
  );
}

interface RankingCounts {
  schemeCode: string;
  recommendations: number;
  trackedRecommendations: number;
  detailClicks: number;
  brandAdjustments: number;
  inquiries: number;
  wonRecommendations: number | null;
}

export async function getMatchRanking(pool: pg.Pool, query: Pick<MatchQuery, 'from' | 'to' | 'schemeCode'>, canViewProjects = false) {
  const values: unknown[] = [];
  const where = matchFilter(query, values);
  const filter = query.schemeCode ? `AND item->>'code'=$${values.push(query.schemeCode)}` : '';
  const {
    rows: [tracking],
  } = await pool.query<{ started_at: Date }>('SELECT started_at FROM match_tracking');
  const wins = canViewProjects
    ? `count(*) FILTER (WHERE tracked AND EXISTS (
        SELECT 1 FROM project_match_attribution a JOIN projects p ON p.id=a.project_id
        WHERE a.match_id=r.id AND a.scheme_code=r.code AND p.status='won'
      ))::int`
    : 'NULL::int';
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
      count(*) FILTER (WHERE tracked AND (q.match_id IS NOT NULL OR EXISTS (
        SELECT 1 FROM project_match_attribution a WHERE a.match_id=r.id AND a.scheme_code=r.code
      )))::int AS inquiries,
      ${wins} AS "wonRecommendations"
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
      wonRecommendations: total ? row.wonRecommendations : null,
      inquiries: total ? row.inquiries : null,
      conversionRate: rate(row.inquiries),
    };
  });
  return { trackingStartedAt: tracking!.started_at.toISOString(), ranking };
}
