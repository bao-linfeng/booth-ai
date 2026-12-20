import { requestClient } from '#/api/request';

export interface MatchRecord {
  id: string;
  attemptId: string;
  parseId: null | string;
  visitorId: string;
  loggedIn: boolean;
  username: null | string;
  mode: 'filtered' | 'random';
  status: 'matched' | 'needs_clarification' | 'no_match';
  inputText: string;
  directCount: number;
  referenceCount: number;
  randomCount: number;
  resultCount: number;
  schemeCodes: string[];
  degradedParse: boolean;
  durationMs: number;
  createdAt: string;
}

export interface MatchListParams {
  page?: number;
  pageSize?: number;
  from?: string;
  to?: string;
  status?: MatchRecord['status'];
  mode?: MatchRecord['mode'];
  visitorId?: string;
  userId?: string;
  schemeCode?: string;
}

export interface MatchVisitorOption {
  visitorId: string;
  searchCount: number;
}

export interface MatchListResult {
  data: MatchRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface MatchDetail extends MatchRecord {
  finalRequirement: Record<string, unknown>;
  zeroMatchReasons: string[];
  matchDiagnostics: null | {
    reviewedPublished: number;
    ready: number;
    exclusions: Record<
      | 'dimensions'
      | 'height'
      | 'incompleteAssets'
      | 'invalidData'
      | 'productSystem'
      | 'tags'
      | 'unverifiedChecklist',
      number
    >;
  };
  demandTerms: string[];
  resultSnapshot: Record<string, unknown>[];
  rulesVersion: string;
  dictionaryVersion: string;
  parser?: 'llm' | 'none' | 'rules';
  parseDegraded?: boolean;
  fieldSources?: Record<string, unknown>;
  overrides?: Record<string, unknown>[];
  clarifications?: Record<string, unknown>[];
  unhandledText?: string[];
  warnings?: Record<string, unknown>[];
  parsedAt?: string;
  llmAttempts?: MatchLlmAttempt[] | null;
}

export interface MatchLlmAttempt {
  modelId: string;
  model: string;
  attempt: number;
  durationMs: number;
  outcome:
    | 'invalid_evidence'
    | 'invalid_json'
    | 'invalid_requirement'
    | 'invalid_structure'
    | 'invalid_value'
    | 'ok'
    | 'provider_error'
    | 'timeout';
  httpStatus?: number;
  field?: string;
}

export interface MatchStatistics {
  overview: {
    searches: number;
    uniqueVisitors: number;
    schemeCount: number;
    matchedSearches: number;
    noMatchSearches: number;
    directMatches: number;
    referenceMatches: number;
    randomMatches: number;
    loggedInSearches: number;
    avgDurationMs: number;
    p95DurationMs: number;
    degradedParseRate: number;
    conversionRate: number;
  };
  trend: {
    date: string;
    searches: number;
    matched: number;
    noMatch: number;
    loggedIn: number;
    direct: number;
    reference: number;
    random: number;
  }[];
  popularTerms: { date: string; term: string; count: number }[];
  conversion: {
    anonymousVisitors: number;
    convertedVisitors: number;
    rate: number;
  };
}

export async function getMatchListApi(params?: MatchListParams) {
  return requestClient.get<MatchListResult>('/v1/admin/match/records', {
    params,
  });
}

export async function getMatchDetailApi(matchId: string) {
  return requestClient.get<MatchDetail>(
    `/v1/admin/match/records/${encodeURIComponent(matchId)}`,
  );
}

export async function getMatchVisitorsApi() {
  return requestClient.get<MatchVisitorOption[]>('/v1/admin/match/visitors');
}

export async function getMatchStatisticsApi(
  params?: Pick<MatchListParams, 'from' | 'to'> & {
    granularity?: 'date' | 'hour';
  },
) {
  return requestClient.get<MatchStatistics>('/v1/admin/match/analytics', {
    params,
  });
}
