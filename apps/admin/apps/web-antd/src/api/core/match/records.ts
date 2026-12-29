import { requestClient } from '#/api/request';

export interface MatchRecord {
  id: string;
  matchDiagnostics: null | {
    reviewedPublished?: number;
    ready?: number;
    invalidTags?: number;
    changedAssets?: number;
    gapReasons?: string[];
    exclusions?: Record<string, number>;
  };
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
  gapDimension?: string;
  gapValue?: string;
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

export interface MatchDetail extends Omit<
  MatchRecord,
  'schemeCodes' | 'username'
> {
  finalRequirement: Record<string, unknown>;
  zeroMatchReasons: string[];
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

export interface MatchGroup {
  dimension: string;
  value: string;
  label: string;
  count: number;
}
export interface MatchRank {
  schemeCode: string;
  recommendations: number;
  trackedRecommendations: number;
  detailClicks: null | number;
  clickRate: null | number;
  brandAdjustments: null | number;
  wonRecommendations: null | number;
  inquiries: null | number;
  conversionRate: null | number;
}
export interface MatchStatistics {
  trackingStartedAt: string;
  ranking: MatchRank[];
  gaps: MatchGroup[];
  coverage: (MatchGroup & { codes: string[] })[];
  overview: {
    clarificationSearches: number;
    searches: number;
    uniqueVisitors: number;
    schemeCount: number;
    matchedSearches: number;
    noMatchSearches: number;
    filteredSearches: number;
    filteredMatches: number;
    randomSearches: number;
    directMatches: number;
    referenceMatches: number;
    randomMatches: number;
    loggedInSearches: number;
    avgDurationMs: number;
    p95DurationMs: number;
    degradedParseRate: number;
    conversionRate: null | number;
  };
  trend: {
    date: string;
    searches: number;
    matched: number;
    noMatch: number;
    loggedIn: number;
    filteredSearches: number;
    filteredMatches: number;
    randomSearches: number;
    direct: number;
    reference: number;
    random: number;
  }[];
  popularTerms: { date: string; term: string; count: number }[];
  conversion: {
    anonymousVisitors: number;
    convertedVisitors: number;
    rate: null | number;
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
  params?: Pick<MatchListParams, 'from' | 'schemeCode' | 'to'> & {
    granularity?: 'date' | 'hour';
  },
) {
  return requestClient.get<MatchStatistics>('/v1/admin/match/analytics', {
    params,
  });
}
