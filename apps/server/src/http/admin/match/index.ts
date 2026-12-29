import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { requirePrincipal } from '../../authentication.js';
import { gapDimensions } from '../../../modules/match/records/gaps.js';
import type { TypeProvider } from '../../type-provider.js';
import { getMatchRecord, listMatchVisitors, listMatchRecords } from '../../../modules/match/analytics/queries.js';
import { getStatistics } from '../../../modules/match/analytics/statistics.js';
import { pageSchema, successResponse } from '../../schemas.js';

const string = { type: 'string' } as const;
const nullableString = { type: ['string', 'null'] } as const;
const integer = { type: 'integer' } as const;
const nullableInteger = { type: ['integer', 'null'] } as const;
const dateTime = { type: 'string', format: 'date-time' } as const;
// 检索与解析时冻结的结构化结果，字段随智选版本变化，原样返回
const recorded = (description: string) => ({ description }) as const;

const searchListItem = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id',
    'attemptId',
    'parseId',
    'visitorId',
    'loggedIn',
    'username',
    'mode',
    'status',
    'inputText',
    'directCount',
    'referenceCount',
    'randomCount',
    'resultCount',
    'schemeCodes',
    'matchDiagnostics',
    'degradedParse',
    'durationMs',
    'createdAt',
  ],
  properties: {
    id: string,
    attemptId: nullableString,
    parseId: nullableString,
    visitorId: string,
    loggedIn: { type: 'boolean' },
    username: nullableString,
    mode: string,
    status: string,
    inputText: string,
    directCount: integer,
    referenceCount: integer,
    randomCount: integer,
    resultCount: integer,
    schemeCodes: { type: 'array', items: nullableString },
    matchDiagnostics: recorded('候选池过滤统计'),
    degradedParse: { type: 'boolean' },
    durationMs: nullableInteger,
    createdAt: dateTime,
  },
} as const;

const searchDetail = {
  type: 'object',
  additionalProperties: false,
  required: [
    'id',
    'attemptId',
    'parseId',
    'visitorId',
    'loggedIn',
    'mode',
    'status',
    'inputText',
    'finalRequirement',
    'directCount',
    'referenceCount',
    'randomCount',
    'resultCount',
    'zeroMatchReasons',
    'matchDiagnostics',
    'demandTerms',
    'resultSnapshot',
    'rulesVersion',
    'dictionaryVersion',
    'degradedParse',
    'durationMs',
    'createdAt',
    'parser',
    'parseDegraded',
    'fieldSources',
    'overrides',
    'clarifications',
    'unhandledText',
    'warnings',
    'parsedAt',
    'llmAttempts',
    'promptSnapshot',
  ],
  properties: {
    id: string,
    attemptId: nullableString,
    parseId: nullableString,
    visitorId: string,
    loggedIn: { type: 'boolean' },
    mode: string,
    status: string,
    inputText: string,
    finalRequirement: recorded('提交匹配时的需求条件'),
    directCount: integer,
    referenceCount: integer,
    randomCount: integer,
    resultCount: integer,
    zeroMatchReasons: recorded('无匹配时的原因'),
    matchDiagnostics: recorded('候选池过滤统计'),
    demandTerms: recorded('从需求中提取的热词'),
    resultSnapshot: recorded('返回给用户的方案列表快照'),
    rulesVersion: nullableString,
    dictionaryVersion: nullableString,
    degradedParse: { type: 'boolean' },
    durationMs: nullableInteger,
    createdAt: dateTime,
    // 以下来自关联的解析记录，没有解析时为 null
    parser: nullableString,
    parseDegraded: { type: ['boolean', 'null'] },
    fieldSources: recorded('各字段的来源'),
    overrides: recorded('文本覆盖表单的字段'),
    clarifications: recorded('需要用户澄清的问题'),
    unhandledText: recorded('规则未识别的文本'),
    warnings: recorded('解析告警'),
    parsedAt: { anyOf: [dateTime, { type: 'null' }] },
    llmAttempts: recorded('每次模型调用的模型、耗时与失败阶段'),
    promptSnapshot: recorded('解析时使用的提示词快照'),
  },
} as const;

const nullableRate = { type: ['number', 'null'] } as const;
const groupFields = { dimension: string, value: string, label: string, count: integer } as const;
const statisticsSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['overview', 'trend', 'popularTerms', 'conversion', 'gaps', 'coverage', 'trackingStartedAt', 'ranking'],
  properties: {
    gaps: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['dimension', 'value', 'label', 'count'], properties: groupFields },
    },
    coverage: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['dimension', 'value', 'label', 'count', 'codes'],
        properties: { ...groupFields, codes: { type: 'array', items: string } },
      },
    },
    trackingStartedAt: dateTime,
    ranking: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'schemeCode',
          'recommendations',
          'trackedRecommendations',
          'detailClicks',
          'clickRate',
          'brandAdjustments',
          'wonRecommendations',
          'inquiries',
          'conversionRate',
        ],
        properties: {
          schemeCode: string,
          recommendations: integer,
          trackedRecommendations: integer,
          detailClicks: nullableInteger,
          clickRate: nullableRate,
          brandAdjustments: nullableInteger,
          wonRecommendations: nullableInteger,
          inquiries: nullableInteger,
          conversionRate: nullableRate,
        },
      },
    },
    overview: {
      type: 'object',
      additionalProperties: false,
      required: [
        'searches',
        'uniqueVisitors',
        'matchedSearches',
        'noMatchSearches',
        'clarificationSearches',
        'filteredSearches',
        'filteredMatches',
        'randomSearches',
        'directMatches',
        'referenceMatches',
        'randomMatches',
        'loggedInSearches',
        'avgDurationMs',
        'p95DurationMs',
        'degradedParseRate',
        'schemeCount',
        'conversionRate',
      ],
      properties: {
        searches: integer,
        uniqueVisitors: integer,
        matchedSearches: integer,
        noMatchSearches: integer,
        clarificationSearches: integer,
        filteredSearches: integer,
        filteredMatches: integer,
        randomSearches: integer,
        directMatches: integer,
        referenceMatches: integer,
        randomMatches: integer,
        loggedInSearches: integer,
        avgDurationMs: integer,
        p95DurationMs: integer,
        degradedParseRate: { type: 'number' },
        schemeCount: integer,
        conversionRate: nullableRate,
      },
    },
    trend: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'date',
          'searches',
          'matched',
          'noMatch',
          'loggedIn',
          'filteredSearches',
          'filteredMatches',
          'randomSearches',
          'direct',
          'reference',
          'random',
        ],
        properties: {
          date: string,
          searches: integer,
          matched: integer,
          noMatch: integer,
          loggedIn: integer,
          filteredSearches: integer,
          filteredMatches: integer,
          randomSearches: integer,
          direct: nullableInteger,
          reference: nullableInteger,
          random: nullableInteger,
        },
      },
    },
    popularTerms: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['date', 'term', 'count'],
        properties: { date: string, term: string, count: integer },
      },
    },
    conversion: {
      type: 'object',
      additionalProperties: false,
      required: ['anonymousVisitors', 'convertedVisitors', 'rate'],
      properties: { anonymousVisitors: integer, convertedVisitors: integer, rate: nullableRate },
    },
  },
} as const;

export async function registerAdminMatchRecordsRoutes(app: FastifyInstance, pool: pg.Pool): Promise<void> {
  const routes = app.withTypeProvider<TypeProvider>();
  routes.get(
    '/match/records',
    {
      config: { permissions: ['match-records.read'] },
      schema: {
        tags: ['admin-match-records'],
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            page: { type: 'integer', minimum: 1 },
            pageSize: { type: 'integer', minimum: 1, maximum: 100 },
            from: { type: 'string', format: 'date' },
            to: { type: 'string', format: 'date' },
            status: { type: 'string', enum: ['matched', 'no_match', 'needs_clarification'] },
            gapDimension: { type: 'string', enum: gapDimensions },
            gapValue: { type: 'string', minLength: 1, maxLength: 200 },
            mode: { type: 'string', enum: ['random', 'filtered'] },
            visitorId: { type: 'string', minLength: 1, maxLength: 128 },
            userId: { type: 'string', format: 'uuid' },
            schemeCode: { type: 'string', minLength: 1, maxLength: 200 },
          },
        },
        response: { 200: successResponse(pageSchema(searchListItem)) },
      },
    },
    async request => {
      const data = await listMatchRecords(pool, {
        ...request.query,
        page: request.query.page ?? 1,
        pageSize: request.query.pageSize ?? 20,
      });
      if (!requirePrincipal(request, 'admin').permissions.includes('match-records.detail')) {
        for (const row of data.data) row.inputText = '';
      }
      return { code: 0, data } as const;
    },
  );

  routes.get(
    '/match/visitors',
    {
      config: { permissions: ['match-records.read'] },
      schema: {
        tags: ['admin-match-records'],
        response: {
          200: successResponse({
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['visitorId', 'searchCount'],
              properties: { visitorId: string, searchCount: integer },
            },
          }),
        },
      },
    },
    async () => ({ code: 0, data: await listMatchVisitors(pool) }) as const,
  );

  routes.get(
    '/match/analytics',
    {
      config: { permissions: ['match-analytics.read'] },
      schema: {
        tags: ['admin-match-records'],
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            from: { type: 'string', format: 'date' },
            to: { type: 'string', format: 'date' },
            granularity: { type: 'string', enum: ['date', 'hour'] },
            schemeCode: { type: 'string', minLength: 1, maxLength: 200 },
          },
        },
        response: { 200: successResponse(statisticsSchema) },
      },
    },
    async request =>
      ({
        code: 0,
        data: await getStatistics(pool, request.query, requirePrincipal(request, 'admin').permissions.includes('projects.read')),
      }) as const,
  );

  routes.get(
    '/match/records/:matchId',
    {
      config: { permissions: ['match-records.detail'] },
      schema: {
        tags: ['admin-match-records'],
        params: {
          type: 'object',
          required: ['matchId'],
          additionalProperties: false,
          properties: { matchId: { type: 'string', format: 'uuid' } },
        },
        response: { 200: successResponse(searchDetail) },
      },
    },
    async request => ({ code: 0, data: await getMatchRecord(pool, request.params.matchId) }) as const,
  );
}
