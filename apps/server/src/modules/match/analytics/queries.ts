import type pg from 'pg';
import { matchFilter } from './filters.js';
import type { MatchQuery } from './types.js';

export async function listClientMatchRecords(
  pool: pg.Pool,
  identity: { userId: string } | { visitorId: string },
  query: { page: number; pageSize: number },
): Promise<{
  data: Array<{
    id: string;
    status: string;
    mode: string;
    inputText: string;
    finalRequirement: unknown;
    directCount: number;
    referenceCount: number;
    randomCount: number;
    resultCount: number;
    resultSnapshot: unknown;
    createdAt: string;
  }>;
  total: number;
  page: number;
  pageSize: number;
}> {
  const isUser = 'userId' in identity;
  const ownerColumn = isUser ? 'user_id' : 'visitor_id';
  const ownerId = isUser ? identity.userId : identity.visitorId;
  // 访客查询必须排除已关联用户的记录，防止退出后泄露登录期间的检索
  const userIdFilter = isUser ? '' : ' AND user_id IS NULL';
  const [count, rows] = await Promise.all([
    pool.query<{ total: number }>(
      `SELECT count(*)::int AS total
       FROM match_records
        WHERE ${ownerColumn} = $1 AND status = 'matched'${userIdFilter}`,
      [ownerId],
    ),
    pool.query<{
      id: string;
      status: string;
      mode: string;
      inputText: string;
      finalRequirement: unknown;
      directCount: number;
      referenceCount: number;
      randomCount: number;
      resultCount: number;
      resultSnapshot: unknown;
      createdAt: string;
    }>(
      `SELECT id, status, mode, input_text AS "inputText", final_requirement AS "finalRequirement",
        direct_count AS "directCount", reference_count AS "referenceCount",
        random_count AS "randomCount", result_count AS "resultCount",
        result_snapshot AS "resultSnapshot", created_at AS "createdAt"
       FROM match_records
        WHERE ${ownerColumn} = $1 AND status = 'matched'${userIdFilter}
        ORDER BY created_at DESC, id DESC
       LIMIT $2 OFFSET $3`,
      [ownerId, query.pageSize, (query.page - 1) * query.pageSize],
    ),
  ]);

  return {
    data: rows.rows,
    total: count.rows[0]?.total ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function listMatchVisitors(pool: pg.Pool) {
  const result = await pool.query<{ visitorId: string; searchCount: number }>(`
    SELECT visitor_id AS "visitorId",count(*)::int AS "searchCount"
    FROM match_records
    GROUP BY visitor_id
    ORDER BY count(*) DESC,visitor_id`);
  return result.rows;
}

export async function listMatchRecords(pool: pg.Pool, query: MatchQuery) {
  const values: unknown[] = [];
  const where = matchFilter(query, values);
  const count = await pool.query<{ total: string }>(`SELECT count(*)::text AS total FROM match_records s ${where}`, values);
  values.push(query.pageSize, (query.page - 1) * query.pageSize);
  const rows = await pool.query(
    `SELECT s.id,s.attempt_id AS "attemptId",s.parse_id AS "parseId",s.visitor_id AS "visitorId",
    (s.user_id IS NOT NULL) AS "loggedIn",COALESCE(NULLIF(u.nickname,''),u.username) AS username,s.mode,s.status,s.input_text AS "inputText",s.direct_count AS "directCount",
    s.reference_count AS "referenceCount",s.random_count AS "randomCount",s.result_count AS "resultCount",
    ARRAY(SELECT item->>'code' FROM jsonb_array_elements(s.result_snapshot) AS item) AS "schemeCodes",
    s.match_diagnostics AS "matchDiagnostics",s.degraded_parse AS "degradedParse",s.duration_ms AS "durationMs",s.created_at AS "createdAt"
    FROM match_records s LEFT JOIN users u ON u.id=s.user_id ${where} ORDER BY s.created_at DESC, s.id DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );
  return { data: rows.rows, total: Number(count.rows[0]?.total ?? 0), page: query.page, pageSize: query.pageSize };
}

export async function getMatchRecord(pool: pg.Pool, id: string) {
  const result = await pool.query(
    `SELECT s.id,s.attempt_id AS "attemptId",s.parse_id AS "parseId",s.visitor_id AS "visitorId",
    (s.user_id IS NOT NULL) AS "loggedIn",s.mode,s.status,s.input_text AS "inputText",s.final_requirement AS "finalRequirement",
    s.direct_count AS "directCount",s.reference_count AS "referenceCount",s.random_count AS "randomCount",s.result_count AS "resultCount",
     s.zero_match_reasons AS "zeroMatchReasons",s.match_diagnostics AS "matchDiagnostics",s.demand_terms AS "demandTerms",s.result_snapshot AS "resultSnapshot",
    s.rules_version AS "rulesVersion",s.dictionary_version AS "dictionaryVersion",s.degraded_parse AS "degradedParse",
    s.duration_ms AS "durationMs",s.created_at AS "createdAt",p.parser,p.degraded AS "parseDegraded",p.field_sources AS "fieldSources",
    p.overrides,p.clarifications,p.unhandled_text AS "unhandledText",p.warnings,p.created_at AS "parsedAt",p.llm_attempts AS "llmAttempts",
    p.prompt_snapshot AS "promptSnapshot"
    FROM match_records s LEFT JOIN match_requirement_parses p ON p.id=s.parse_id WHERE s.id=$1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw Object.assign(new Error('Search not found'), { statusCode: 404 });
  return row;
}
