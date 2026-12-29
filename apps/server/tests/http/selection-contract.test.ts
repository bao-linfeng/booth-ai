import assert from 'node:assert/strict';
import test from 'node:test';
import { registerMatchRoutes } from '../../src/http/client/match/index.js';
import { catalogRouteSchema, matchRouteSchema, parseRouteSchema } from '../../src/http/client/match/schema.js';
import { emptyRequirement, type Candidate, type Catalog } from '../../src/modules/match/domain.js';
import { matchSchemes } from '../../src/modules/match/records/match.js';
import { parseRequirement } from '../../src/modules/match/requirements/parse.js';
import { contractApp } from '../helpers/http-app.js';

// 智选结果结构复杂，直接把纯函数的真实输出经过路由响应 schema 序列化，response-guard 会在字段被丢弃或改类型时失败
const catalog: Catalog = {
  boothSpaces: [{ id: 'size', label: '6 × 3 × 3.5 m', lengthMm: 6000, widthMm: 3000, heightMm: 3500 }],
  openingCounts: [
    {
      id: '2',
      value: '2',
      label: '2面开口',
      labels: { 'zh-CN': '2面开口', en: 'Two sides open' },
      aliases: [{ locale: 'en', text: 'corner' }],
    },
  ],
  productSystems: [{ id: 'fs62', label: 'FS62' }],
  styles: [{ id: 'tech', label: '科技感' }],
  industries: [],
  budgetTiers: [],
  zones: [{ id: 'storage', label: '储藏间' }],
  features: [],
};
const candidate: Candidate = {
  code: 'BOOTH-1',
  specifications: {
    lengthMm: 6000,
    widthMm: 3000,
    heightMm: 3500,
    areaM2: 18,
    openingCount: 2,
    productSystemId: 'fs62',
    productSystemLabel: 'FS62',
  },
  images: [{ assetId: 'asset-1', objectKey: 'renderings/1.png', renditions: null, order: 1, width: 1600, height: 900 }],
  styleId: 'tech',
  industryIds: [],
  budgetTierId: null,
  zoneIds: [],
  featureIds: [],
  keywords: [],
  description: '科技感展台',
};
const identity = { attemptId: 'attempt-1', visitorId: 'v_visitor', dictionaryVersion: 'dict-1' };

async function serialize(response: object, data: unknown) {
  const app = contractApp();
  app.get('/serialize', { schema: { response } }, async () => ({ code: 0, data }));
  const reply = await app.inject('/serialize');
  await app.close();
  assert.equal(reply.statusCode, 200, reply.body);
  return reply.json().data;
}

test('catalog, parse and match responses keep every field the selection module produces', async () => {
  const fullCatalog = { ...catalog, rulesVersion: 'rules-1', dictionaryVersion: 'dict-1' };
  assert.deepEqual(await serialize(catalogRouteSchema.response, fullCatalog), fullCatalog);

  for (const text of ['6×3米，科技感，必须有储藏间', '6×3', '需要奇特舞台']) {
    const parsed = parseRequirement(text, emptyRequirement(), catalog);
    const data = {
      ...parsed,
      parser: 'rules',
      dictionaryVersion: 'dict-1',
      attemptId: 'attempt-1',
      parseId: 'parse-1',
      visitorId: 'v_visitor',
    };
    assert.deepEqual(await serialize(parseRouteSchema.response, data), JSON.parse(JSON.stringify(data)), text);
  }

  const requirement = {
    ...emptyRequirement(),
    boothSpaceId: 'size',
    lengthMm: 6000,
    widthMm: 3000,
    areaM2: 18,
    maxHeightMm: 4000,
    openingCount: 2,
  };
  const rotated = { ...candidate, code: 'ROTATED', specifications: { ...candidate.specifications, lengthMm: 3000, widthMm: 6000 } };
  for (const result of [
    matchSchemes([candidate, rotated], requirement, 'filtered', false, undefined, catalog.boothSpaces),
    matchSchemes([candidate], { ...requirement, boothSpaceId: null, lengthMm: 7000, areaM2: 21 }, 'filtered', true),
    matchSchemes([candidate], emptyRequirement(), 'filtered', false),
    matchSchemes([candidate], emptyRequirement(), 'random', false),
    matchSchemes([], requirement, 'filtered', false, undefined, catalog.boothSpaces),
  ]) {
    const items = result.items.map(item => ({
      ...item,
      images: item.images.map(({ objectKey, renditions: _renditions, ...image }) => ({
        ...image,
        thumbnailUrl: `https://s3.example/${objectKey}/thumb`,
        previewUrl: `https://s3.example/${objectKey}/preview`,
        originalUrl: `https://s3.example/${objectKey}`,
      })),
    }));
    const data = { ...result, items, ...identity, matchId: 'search-1' };
    assert.deepEqual(await serialize(matchRouteSchema.response, data), JSON.parse(JSON.stringify(data)), result.status);
  }
});

test('rule parse replies can be submitted unchanged to the match route and invalid areas or conflicts never reach matching', async t => {
  const app = contractApp();
  t.after(() => app.close());
  const records: unknown[][] = [];
  const parseId = '00000000-0000-4000-8000-000000000088';
  const pool = {
    async query(sql: string, params: unknown[]) {
      if (sql.includes('INSERT INTO match_attempts') || sql.includes('SELECT id FROM match_attempts')) return { rows: [{ id: params[0] }] };
      if (sql.includes('INSERT INTO match_requirement_parses')) return { rows: [{ id: parseId }] };
      if (sql.includes('INSERT INTO match_records')) {
        records.push(params);
        return { rows: [{ id: 'match-1' }] };
      }
      if (sql.includes('FROM dictionaries d JOIN dictionary_items')) {
        return {
          rows: [
            { type: 'functional_zone', id: 'storage', label: '储藏间' },
            { type: 'key_feature', id: 'led', label: '灯箱' },
          ],
        };
      }
      return { rows: [] };
    },
  };
  await registerMatchRoutes(app, pool as never, { eval: async () => 1 } as never, {} as never, {} as never);
  const visitorId = 'visitor_match_contract';
  const headers = { 'x-visitor-id': visitorId };
  const parse = async (text: string) => {
    const response = await app.inject({
      method: 'POST',
      url: '/match/requirements/parse',
      headers,
      payload: { text, form: emptyRequirement() },
    });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().data;
  };
  const match = (requirement: object, attemptId?: string, text = '') =>
    app.inject({
      method: 'POST',
      url: '/match/records',
      headers,
      payload: { attemptId, parseId, requirement, mode: 'filtered', inputContext: { textProvided: !!text, text, degradedParse: true } },
    });

  for (const [text, areaM2] of [
    ['面积18.1平方米', 18.1],
    ['长宽 5*3.62', 18.1],
    ['面积18平方米', 18],
    ['长宽 6×3，灯光要有科技感', 18],
  ] as const) {
    const parsed = await parse(text);
    assert.equal(parsed.status, text.includes('灯光') ? 'needs_clarification' : 'ready');
    assert.equal(parsed.requirement.areaM2, areaM2);
    assert.equal(parsed.parseId, parseId);
    const response = await match(parsed.requirement, parsed.attemptId, text);
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json().data.requirement, parsed.requirement);
    assert.deepEqual(records.at(-1)?.slice(0, 8), [
      parsed.attemptId,
      parseId,
      visitorId,
      null,
      'filtered',
      'no_match',
      text,
      parsed.requirement,
    ]);
  }
  for (const areaM2 of [0, -1, 1000001, 18.0000001]) {
    const parsed = await parse(`面积${areaM2}平方米`);
    assert.equal(parsed.status, 'needs_clarification');
    assert.equal(parsed.requirement.areaM2, null);
    assert.equal(parsed.clarifications[0].field, 'areaM2');
    assert.equal((await match({ ...emptyRequirement(), areaM2 })).statusCode, 400);
  }
  assert.equal((await match({ ...emptyRequirement(), lengthMm: 5000, widthMm: 3620, areaM2: 18.100001 })).statusCode, 400);
  for (const label of ['储藏间', '灯箱']) {
    const parsed = await parse(`必须${label}，不要${label}`);
    assert.equal(parsed.status, 'needs_clarification');
    assert.equal((await match(parsed.requirement)).statusCode, 400);
  }
  assert.equal(records.length, 4);
});
