import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyRequirement, type Catalog } from '../../src/modules/match/domain.js';
import { mergeExtraction, parseWithModels, requestExtraction } from '../../src/modules/match/requirements/llm.js';
import { parseRequirement } from '../../src/modules/match/requirements/parse.js';
import { matchSchemes } from '../../src/modules/match/records/match.js';
import type { ActiveAiModel } from '../../src/infra/ai/types.js';
import { activeModel } from '../helpers/ai-fixtures.js';

const catalog: Catalog = {
  boothSpaces: [],
  openingCounts: [{ id: '2', label: '两面开口' }],
  productSystems: [],
  industries: [],
  budgetTiers: [],
  styles: [{ id: 'modern', label: '现代简约' }],
  zones: [{ id: 'storage', label: '储藏间' }],
  features: [],
};
const models: ActiveAiModel[] = ['qwen', 'deepseek'].map((name, index) =>
  activeModel('openai', 'match_parse', { model: name, position: index + 1, apiKey: 'test-key' }),
);

test('model output ignores standalone separators but keeps unsupported requirements', () => {
  const result = mergeExtraction('长6米、宽3米，旋转舞台', emptyRequirement(), catalog, {
    fields: {},
    unhandledText: ['、', '旋转舞台'],
  });
  assert.deepEqual(result.unhandledText, ['旋转舞台']);
  assert.equal(result.status, 'needs_clarification');
});

const fullCatalog: Catalog = {
  ...catalog,
  boothSpaces: [{ id: '6000-3000-4000', label: '6 × 3 × 4 m', lengthMm: 6000, widthMm: 3000, heightMm: 4000 }],
  productSystems: [{ id: 'system', label: '铝型材体系' }],
  industries: [{ id: 'medical', label: '医疗器械' }],
  budgetTiers: [{ id: 'budget', label: '材料购买预算 3万至5万元' }],
  zones: [...catalog.zones, { id: 'talk', label: '洽谈区' }],
  features: [{ id: 'screen', label: 'LED屏幕' }],
};

test('request sends the live sidebar dictionaries and structured extraction contract', async t => {
  const raw = { fields: {}, unhandledText: [] };
  const signal = new AbortController().signal;
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as {
      messages: { role: string; content: string }[];
      response_format: { type: string };
      max_completion_tokens: number;
      max_tokens?: number;
    };
    assert.equal(init.signal, signal);
    assert.equal(body.response_format.type, 'json_object');
    const system = body.messages.find(message => message.role === 'system')!.content;
    for (const field of Object.keys(emptyRequirement()).filter(field => field !== 'keywords')) assert.ok(system.includes(field), field);
    const input = JSON.parse(body.messages.find(message => message.role === 'user')!.content);
    assert.equal(input.text, '测试需求');
    for (const group of [
      'boothSpaces',
      'openingCounts',
      'productSystems',
      'styles',
      'industries',
      'budgetTiers',
      'zones',
      'features',
    ] as const) {
      assert.deepEqual(input.dictionaries[group], fullCatalog[group]);
    }
    assert.ok(body.max_completion_tokens >= 2000);
    assert.equal(body.max_tokens, undefined);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(raw) } }] }));
  });
  assert.deepEqual(await requestExtraction(models[0]!, '测试需求', fullCatalog, signal), raw);
});

test('model extracts grounded synonym and leaves form constraints intact', () => {
  const form = { ...emptyRequirement(), widthMm: 3000 };
  const result = mergeExtraction('想要简洁现代的展台', form, catalog, {
    fields: { styleIds: { value: ['modern'], evidence: '简洁现代' } },
    unhandledText: [],
  });
  assert.equal(result.parser, 'llm');
  assert.equal(result.degraded, false);
  assert.deepEqual(result.requirement.styleIds, ['modern']);
  assert.equal(result.fieldSources.styleIds?.evidence, '简洁现代');
  assert.equal(result.requirement.widthMm, 3000);
  assert.equal(result.status, 'ready');
});

test('invalid model enum or fabricated evidence never reaches matching', () => {
  for (const entry of [
    { value: ['fake'], evidence: '简洁现代' },
    { value: ['modern'], evidence: '不存在的证据' },
  ]) {
    assert.throws(() => mergeExtraction('简洁现代', emptyRequirement(), catalog, { fields: { styleIds: entry }, unhandledText: [] }));
  }
});

test('model cannot silently reverse explicit negation; conflict requires confirmation', () => {
  const result = mergeExtraction('不要储藏间', emptyRequirement(), catalog, {
    fields: { zoneIds: { value: ['storage'], evidence: '储藏间' } },
    unhandledText: [],
  });
  assert.equal(result.status, 'needs_clarification');
  assert.deepEqual(result.requirement.excludedZoneIds, ['storage']);
  assert.deepEqual(result.requirement.zoneIds, []);
});

test('negative evidence including the whole phrase cannot become a positive preference', () => {
  const result = mergeExtraction('不要储藏间', emptyRequirement(), fullCatalog, {
    fields: { zoneIds: { value: ['storage'], evidence: '不要储藏间' } },
    unhandledText: [],
  });
  assert.equal(result.status, 'needs_clarification');
  assert.deepEqual(result.requirement.zoneIds, []);
  assert.deepEqual(result.requirement.excludedZoneIds, ['storage']);
});

test('negation in a previous clause does not block a separate positive preference', () => {
  const result = mergeExtraction('不要储藏间，洽谈区', emptyRequirement(), fullCatalog, {
    fields: { zoneIds: { value: ['talk'], evidence: '洽谈区' }, excludedZoneIds: { value: ['storage'], evidence: '不要储藏间' } },
    unhandledText: [],
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.requirement.zoneIds, ['talk']);
  assert.deepEqual(result.requirement.excludedZoneIds, ['storage']);
});

test('natural language produces the same requirement and matching as sidebar values', () => {
  const text =
    '长六米，宽300厘米，限高四米，双面开口，采用铝型材体系，简洁现代，我们做医疗器械，材料购买预算 3万至5万元，希望有个地方和客户坐下聊，必须有LED屏幕，不要储藏间';
  const result = mergeExtraction(text, emptyRequirement(), fullCatalog, {
    fields: {
      lengthMm: { value: 6000, evidence: '长六米' },
      widthMm: { value: 3000, evidence: '宽300厘米' },
      maxHeightMm: { value: 4000, evidence: '限高四米' },
      openingCount: { value: 2, evidence: '双面开口' },
      productSystemId: { value: 'system', evidence: '采用铝型材体系' },
      styleIds: { value: ['modern'], evidence: '简洁现代' },
      industryIds: { value: ['medical'], evidence: '我们做医疗器械' },
      budgetTierId: { value: 'budget', evidence: '材料购买预算 3万至5万元' },
      zoneIds: { value: ['talk'], evidence: '希望有个地方和客户坐下聊' },
      requiredFeatureIds: { value: ['screen'], evidence: '必须有LED屏幕' },
      excludedZoneIds: { value: ['storage'], evidence: '不要储藏间' },
    },
    unhandledText: [],
  });
  const expected = {
    ...emptyRequirement(),
    lengthMm: 6000,
    widthMm: 3000,
    maxHeightMm: 4000,
    areaM2: 18,
    openingCount: 2,
    productSystemId: 'system',
    styleIds: ['modern'],
    industryIds: ['medical'],
    budgetTierId: 'budget',
    zoneIds: ['talk'],
    requiredFeatureIds: ['screen'],
    excludedZoneIds: ['storage'],
  };
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.requirement, expected);
  assert.deepEqual(result.unhandledText, []);
  assert.equal(result.fieldSources.areaM2?.source, 'derived');
  const candidate = {
    code: 'matching',
    specifications: {
      lengthMm: 6000,
      widthMm: 3000,
      heightMm: 4000,
      areaM2: 18,
      openingCount: 2,
      productSystemId: 'system',
      productSystemLabel: '铝型材体系',
    },
    images: [],
    styleId: 'modern',
    industryIds: ['medical'],
    budgetTierId: 'budget',
    zoneIds: ['talk'],
    featureIds: ['screen'],
    keywords: [],
    description: '',
  };
  const pool = [candidate, { ...candidate, code: 'excluded', zoneIds: ['talk', 'storage'] }];
  const match = matchSchemes(pool, result.requirement, 'filtered', true);
  assert.deepEqual(match, matchSchemes(pool, expected, 'filtered', false));
  assert.deepEqual(
    match.items.map(item => item.code),
    ['matching'],
  );
});

test('model completes partial dictionary matches and ignores multi-select ordering', () => {
  for (const value of [
    ['storage', 'talk'],
    ['talk', 'storage'],
  ]) {
    const result = mergeExtraction('需要储藏间和一个跟客户坐下聊的地方', emptyRequirement(), fullCatalog, {
      fields: { zoneIds: { value, evidence: '需要储藏间和一个跟客户坐下聊的地方' } },
      unhandledText: [],
    });
    assert.equal(result.status, 'ready');
    assert.deepEqual(result.requirement.zoneIds, value);
    assert.deepEqual(result.unhandledText, []);
  }
  const result = mergeExtraction('储藏间和洽谈区', emptyRequirement(), fullCatalog, {
    fields: { zoneIds: { value: ['talk', 'storage'], evidence: '储藏间和洽谈区' } },
    unhandledText: [],
  });
  assert.equal(result.status, 'ready');
});

test('fields outside the sidebar requirement are rejected', () => {
  const text = '场馆不允许吊挂';
  assert.throws(
    () =>
      mergeExtraction(text, emptyRequirement(), fullCatalog, {
        fields: { applicabilityAnswers: { value: { hanging: false }, evidence: text } },
        unhandledText: [],
      }),
    /Invalid extraction/,
  );
});

test('ambiguous dimensions do not discard reliable model fields or get silently assigned', () => {
  const result = mergeExtraction('6×3米，简洁现代', emptyRequirement(), fullCatalog, {
    fields: {
      lengthMm: { value: 6000, evidence: '6×3米' },
      widthMm: { value: 3000, evidence: '6×3米' },
      styleIds: { value: ['modern'], evidence: '简洁现代' },
    },
    unhandledText: ['6×3米'],
  });
  assert.equal(result.parser, 'llm');
  assert.equal(result.status, 'needs_clarification');
  assert.equal(result.requirement.lengthMm, null);
  assert.equal(result.requirement.widthMm, null);
  assert.equal(result.clarifications.length, 1);
  assert.deepEqual(result.requirement.styleIds, ['modern']);
  assert.ok(result.clarifications.some(item => item.field === 'lengthMm'));
});

test('unknown requirements survive recognized evidence and are deduplicated', () => {
  const result = mergeExtraction('简洁现代，需要旋转舞台', emptyRequirement(), fullCatalog, {
    fields: { styleIds: { value: ['modern'], evidence: '简洁现代' } },
    unhandledText: ['需要旋转舞台'],
  });
  assert.equal(result.status, 'needs_clarification');
  assert.deepEqual(result.unhandledText, ['需要旋转舞台']);
});

test('model doubts about fragments the rules already recognized do not force clarification', () => {
  // 实测模型按旧模板把已标明顺序的“长宽 6*3”当作方向不明
  const result = mergeExtraction('长宽 6*3，需要旋转舞台', emptyRequirement(), fullCatalog, {
    fields: {},
    unhandledText: ['长宽 6*3', '需要旋转舞台'],
  });
  assert.deepEqual([result.requirement.lengthMm, result.requirement.widthMm], [6000, 3000]);
  assert.deepEqual(result.unhandledText, ['需要旋转舞台']);
  const recognized = mergeExtraction('长宽 6*3', emptyRequirement(), fullCatalog, { fields: {}, unhandledText: ['长宽 6*3'] });
  assert.equal(recognized.status, 'ready');
});

test('conflicting scalar extraction and area do not silently override explicit dimensions', () => {
  const result = mergeExtraction('长6米，宽3米，面积20平方米', emptyRequirement(), fullCatalog, {
    fields: { lengthMm: { value: 9000, evidence: '长6米' } },
    unhandledText: [],
  });
  assert.equal(result.status, 'needs_clarification');
  assert.equal(result.requirement.lengthMm, 6000);
  assert.equal(result.requirement.areaM2, 18);
  assert.ok(result.clarifications.some(item => item.field === 'lengthMm'));
  assert.ok(result.clarifications.some(item => item.field === 'areaM2'));
});

test('primary failure switches to backup and both failures degrade to rules', async () => {
  const calls: string[] = [];
  const { result, attempts } = await parseWithModels('简洁现代', emptyRequirement(), catalog, models, async model => {
    calls.push(model.model);
    if (model.model === 'qwen') throw Object.assign(new Error('Model unavailable'), { status: 429 });
    return { fields: { styleIds: { value: ['modern'], evidence: '简洁现代' } }, unhandledText: [] };
  });
  assert.deepEqual(calls, ['qwen', 'deepseek']);
  assert.equal(result.parser, 'llm');
  assert.deepEqual(
    attempts.map(({ model, attempt, outcome, httpStatus }) => ({ model, attempt, outcome, httpStatus })),
    [
      { model: 'qwen', attempt: 1, outcome: 'provider_error', httpStatus: 429 },
      { model: 'deepseek', attempt: 1, outcome: 'ok', httpStatus: undefined },
    ],
  );
  assert.ok(attempts.every(item => item.modelId === models.find(model => model.model === item.model)!.id && item.durationMs >= 0));
  const degraded = await parseWithModels('简洁现代', emptyRequirement(), catalog, models, async () => {
    throw new Error('invalid');
  });
  assert.equal(degraded.result.parser, 'rules');
  assert.equal(degraded.result.degraded, true);
  assert.equal(degraded.attempts.length, 4);
});

test('each failed attempt records the stage where extraction broke', async () => {
  const outcomes = async (fail: () => unknown) =>
    (
      await parseWithModels('简洁现代', emptyRequirement(), catalog, models.slice(0, 1), async () => {
        const raw = fail();
        if (raw instanceof Error) throw raw;
        return raw;
      })
    ).attempts.map(({ outcome, field }) => (field ? `${outcome}:${field}` : outcome));
  const timeout = Object.assign(new Error('aborted'), { name: 'TimeoutError' });
  // 超时不重试同一模型
  assert.deepEqual(await outcomes(() => timeout), ['timeout']);
  assert.deepEqual(await outcomes(() => ({ fields: [] })), ['invalid_structure', 'invalid_structure']);
  assert.deepEqual(await outcomes(() => ({ fields: {}, unhandledText: ['原文没有'] })), [
    'invalid_evidence:unhandledText',
    'invalid_evidence:unhandledText',
  ]);
  assert.deepEqual(await outcomes(() => ({ fields: { styleIds: { value: ['modern'], evidence: '现代简约' } }, unhandledText: [] })), [
    'invalid_evidence:styleIds',
    'invalid_evidence:styleIds',
  ]);
  assert.deepEqual(await outcomes(() => ({ fields: { styleIds: { value: ['classic'], evidence: '简洁现代' } }, unhandledText: [] })), [
    'invalid_value:styleIds',
    'invalid_value:styleIds',
  ]);
  assert.deepEqual(await outcomes(() => ({ fields: { colors: { value: ['red'], evidence: '简洁' } }, unhandledText: [] })), [
    'invalid_structure:colors',
    'invalid_structure:colors',
  ]);
});

test('request reports non-JSON model output and provider HTTP status separately', async t => {
  const signal = new AbortController().signal;
  const fetch = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(JSON.stringify({ choices: [{ message: { content: '好的：{' } }] })),
  );
  await assert.rejects(requestExtraction(models[0]!, '测试需求', fullCatalog, signal), { stage: 'invalid_json' });
  fetch.mock.mockImplementation(async () => new Response('{"error":"secret detail"}', { status: 401 }));
  await assert.rejects(requestExtraction(models[0]!, '测试需求', fullCatalog, signal), { message: 'Model unavailable', status: 401 });
});

test('each request scans dictionaries once and failed model overrides never reach the next attempt or fallback', async t => {
  const text = '长宽 5*3.62，简洁现代，舞台';
  const form = { ...emptyRequirement(), lengthMm: 6000 };
  const counted = { ...catalog, styles: [...catalog.styles] };
  const scans = t.mock.fn(() => catalog.styles.values());
  counted.styles[Symbol.iterator] = scans;
  const baseline = parseRequirement(text, form, counted);
  assert.equal(scans.mock.callCount(), 1);
  const good = { fields: { styleIds: { value: ['modern'], evidence: '简洁现代' } }, unhandledText: ['舞台'] };
  const bad = {
    fields: { maxHeightMm: { value: 3500, evidence: '舞台' }, styleIds: { value: ['fake'], evidence: '简洁现代' } },
    unhandledText: [],
  };
  const primary = await parseWithModels(text, form, counted, models, async () => good);
  assert.equal(scans.mock.callCount(), 2);
  assert.equal(primary.result.parser, 'llm');
  assert.equal(primary.result.fieldSources.styleIds?.evidence, '简洁现代');
  assert.equal(primary.result.fieldSources.areaM2?.source, 'derived');
  assert.deepEqual(
    primary.result.overrides.map(item => item.field),
    ['lengthMm', 'widthMm', 'styleIds'],
  );
  assert.deepEqual(primary.result.unhandledText, ['舞台']);
  assert.deepEqual(
    primary.result.clarifications.map(item => item.field),
    ['text'],
  );
  const backup = await parseWithModels(text, form, counted, models, async model => (model === models[0] ? bad : good));
  assert.equal(scans.mock.callCount(), 3);
  assert.deepEqual(backup.result, primary.result);
  const failed = await parseWithModels(text, form, counted, models, async () => bad);
  assert.equal(scans.mock.callCount(), 4);
  assert.deepEqual(failed.result, baseline);
  assert.equal(failed.attempts.length, 4);
  assert.ok(failed.attempts.every(item => item.outcome === 'invalid_value'));
});

test('authorization and rate limits skip retries, with or without a backup, while 503 allows one retry', async () => {
  for (const status of [401, 403, 429, 503]) {
    for (const pool of [models.slice(0, 1), models]) {
      const calls: string[] = [];
      const { result, attempts } = await parseWithModels('面积18.1平方米', emptyRequirement(), catalog, pool, async model => {
        calls.push(model.model);
        throw Object.assign(new Error('unavailable'), { status });
      });
      assert.deepEqual(
        calls,
        pool.flatMap(model => (status === 503 ? [model.model, model.model] : [model.model])),
      );
      assert.deepEqual(
        attempts.map(item => item.model),
        calls,
      );
      assert.ok(attempts.every(item => item.outcome === 'provider_error' && item.httpStatus === status));
      assert.equal(result.parser, 'rules');
      assert.equal(result.requirement.areaM2, 18.1);
    }
  }
});

test('model calls share a 20 s budget and use at most 10 s each before falling back', async t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const deadlines: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    deadlines.push(ms);
    return new AbortController().signal;
  });
  const { result, attempts } = await parseWithModels('长宽5*3.62', emptyRequirement(), catalog, models, async model => {
    if (model === models[0]) {
      now += 10005;
      throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
    }
    now += 10000;
    throw Object.assign(new Error('unavailable'), { status: 503 });
  });
  assert.deepEqual(deadlines, [10000, 9995]);
  assert.deepEqual(
    attempts.map(item => [item.model, item.outcome]),
    [
      ['qwen', 'timeout'],
      ['deepseek', 'provider_error'],
    ],
  );
  assert.equal(result.parser, 'rules');
  assert.equal(result.requirement.areaM2, 18.1);
});

test('model and rules agree on area precision and a one square millimetre conflict', () => {
  const modelArea = (value: number) =>
    mergeExtraction('长宽 5*3.62，所需面积', emptyRequirement(), catalog, {
      fields: { areaM2: { value, evidence: '所需面积' } },
      unhandledText: [],
    });
  assert.equal(modelArea(18.1).status, 'ready');
  assert.equal(modelArea(18.100001).clarifications[0]?.field, 'areaM2');
  assert.throws(() => modelArea(18.1000001), { stage: 'invalid_value', field: 'areaM2' });
});
