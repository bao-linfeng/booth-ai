import assert from 'node:assert/strict';
import test from 'node:test';
import type pg from 'pg';
import { emptyRequirement } from '../../src/modules/match/domain.js';
import {
  getSchemeCoverUrl,
  getMatchCatalog,
  getMatchScheme,
  createMatchRecord,
  parseMatchRequirement,
} from '../../src/modules/match/service.js';

const identity = { visitorId: 'visitor_for_selection_test', userId: 'user-1' };

function selectionPool() {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('INSERT INTO match_attempts')) return { rows: [{ id: params[0] }] };
      if (sql.includes('INSERT INTO match_requirement_parses')) return { rows: [{ id: 'parse-1' }] };
      if (sql.includes('INSERT INTO match_records')) return { rows: [{ id: 'search-1' }] };
      if (sql.includes('FROM dictionaries d JOIN dictionary_items'))
        return {
          rows: [
            { type: 'opening_count', id: 'opening-2', value: '2', label: '双开口' },
            { type: 'product_system', id: 'system-1', value: 'system', label: '标准系统' },
          ],
        };
      return { rows: [] };
    },
  } as unknown as pg.Pool;
  return { pool, calls };
}

test('selection service parses without HTTP and records rule fallback with identity and dictionary version', async () => {
  const { pool, calls } = selectionPool();
  const result = await parseMatchRequirement(
    pool,
    { aiModelEncryptionKey: 'a'.repeat(64) },
    {
      attemptId: 'attempt-1',
      text: '长6米，宽3米',
      form: emptyRequirement(),
    },
    identity,
  );
  assert.equal(result.requirement.lengthMm, 6000);
  assert.equal(result.requirement.widthMm, 3000);
  assert.equal(result.parser, 'rules');
  assert.equal(result.attemptId, 'attempt-1');
  assert.equal(result.parseId, 'parse-1');
  assert.equal(result.visitorId, identity.visitorId);
  const recorded = calls.find(call => call.sql.includes('INSERT INTO match_requirement_parses'));
  assert.ok(recorded);
  assert.deepEqual(recorded.params.slice(0, 4), ['attempt-1', identity.visitorId, identity.userId, '长6米，宽3米']);
  assert.equal(recorded.params[14], result.dictionaryVersion);
  // 未配置模型：没有模型调用记录，也没有提示词快照
  assert.deepEqual(recorded.params.slice(-2), ['null', 'null']);
});

test('selection service records no-match diagnostics and links search to parse and identity', async () => {
  const { pool, calls } = selectionPool();
  const result = await createMatchRecord(
    pool,
    { signDownload: async () => 'signed' },
    {
      attemptId: 'attempt-1',
      parseId: 'parse-1',
      mode: 'filtered',
      inputContext: { textProvided: true, text: '需要六米展台', degradedParse: true },
      requirement: { ...emptyRequirement(), lengthMm: 6000, widthMm: 3000, productSystemId: 'system-1' },
    },
    identity,
  );
  assert.equal(result.status, 'no_match');
  assert.equal(result.matchId, 'search-1');
  assert.equal(result.diagnostics.ready, 0);
  const recorded = calls.find(call => call.sql.includes('INSERT INTO match_records'));
  assert.ok(recorded);
  assert.deepEqual(recorded.params.slice(0, 7), [
    'attempt-1',
    'parse-1',
    identity.visitorId,
    identity.userId,
    'filtered',
    'no_match',
    '需要六米展台',
  ]);
  assert.equal(recorded.params[17], true);
  assert.equal('gapReasons' in result.diagnostics, false);
  assert.deepEqual(JSON.parse(String(recorded.params[19])), {
    ...result.diagnostics,
    invalidTags: 0,
    changedAssets: 0,
    gapReasons: ['uncovered'],
  });
});

test('selection service replaces an attempt owned by another visitor instead of failing on the primary key', async () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('INSERT INTO match_attempts')) return { rows: params[0] === 'attempt-foreign' ? [] : [{ id: params[0] }] };
      if (sql.includes('INSERT INTO match_records')) return { rows: [{ id: 'search-1' }] };
      return { rows: [] };
    },
  } as unknown as pg.Pool;
  const result = await createMatchRecord(
    pool,
    { signDownload: async () => 'signed' },
    {
      attemptId: 'attempt-foreign',
      parseId: 'parse-foreign',
      mode: 'random',
      inputContext: { textProvided: false, text: '', degradedParse: false },
      requirement: emptyRequirement(),
    },
    identity,
  );
  assert.notEqual(result.attemptId, 'attempt-foreign');
  const inserts = calls.filter(call => call.sql.includes('INSERT INTO match_attempts'));
  assert.equal(inserts.length, 2);
  assert.match(inserts[0]!.sql, /ON CONFLICT \(id\) DO NOTHING/);
  const recorded = calls.find(call => call.sql.includes('INSERT INTO match_records'));
  // 旧尝试的解析记录由 SQL 限定在新尝试内而被丢弃，见 selection-parse-attempts-integration
  assert.deepEqual(recorded?.params.slice(0, 2), [result.attemptId, 'parse-foreign']);
  assert.match(recorded!.sql, /\(SELECT id FROM match_requirement_parses WHERE id=\$2::uuid AND attempt_id=\$1\)/);
});

test('selection dependency errors preserve HTTP status semantics and invisible schemes remain unavailable', async () => {
  const unavailable = {
    query: async () => {
      throw new Error('database unavailable');
    },
  } as unknown as pg.Pool;
  await assert.rejects(getMatchCatalog(unavailable), { statusCode: 503 });
  const expected = Object.assign(new Error('invalid input'), { statusCode: 422 });
  const rejected = {
    query: async () => {
      throw expected;
    },
  } as unknown as pg.Pool;
  await assert.rejects(getMatchCatalog(rejected), error => error === expected);
  const { pool } = selectionPool();
  await assert.rejects(getMatchScheme(pool, { signDownload: async () => 'signed' }, 'HIDDEN'), { statusCode: 404 });
});

test('scheme cover signs the first rendering by order and hides schemes outside the public pool', async () => {
  const scheme = {
    id: 'scheme-1',
    code: 'COVER',
    bomVerified: true,
    lengthMm: 6000,
    widthMm: 3000,
    heightMm: 3500,
    areaM2: 18,
    openingCount: 2,
    productSystemId: 'system-1',
    styleId: null,
    industryIds: [],
    budgetTierId: null,
    zoneIds: [],
    featureIds: [],
    keywords: [],
  };
  const assets = [
    ...['model', 'checklist', 'drawing', 'artwork'].map(type => ({
      id: type,
      schemeId: scheme.id,
      type,
      order: 0,
      relatedAssetId: null,
      objectKey: type,
      width: null,
      height: null,
      mime: 'application/octet-stream',
    })),
    ...[2, 0, 1].flatMap(order => [
      {
        id: `r${order}`,
        schemeId: scheme.id,
        type: 'rendering',
        order,
        relatedAssetId: null,
        objectKey: `scheme/r${order}`,
        renditions: {
          thumb: { key: `scheme/r${order}/thumb.webp`, width: 480, height: 270, bytes: 1 },
          preview: { key: `scheme/r${order}/preview.webp`, width: 1600, height: 900, bytes: 1 },
        },
        width: 1600,
        height: 900,
        mime: 'image/png',
      },
      {
        id: `m${order}`,
        schemeId: scheme.id,
        type: 'mask',
        order,
        relatedAssetId: `r${order}`,
        objectKey: `scheme/m${order}`,
        width: 1600,
        height: 900,
        mime: 'image/png',
      },
    ]),
  ];
  const { pool: base } = selectionPool();
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM schemes s')) return { rows: params[0] === 'COVER' ? [scheme] : [] };
      if (sql.includes('JOIN LATERAL')) return { rows: assets.map(asset => ({ ...asset, byteSize: '100' })) };
      return base.query(sql, params);
    },
  } as unknown as pg.Pool;
  const signed: Array<[string, number]> = [];
  const storage = {
    signDownload: async (key: string, expiresIn = 300) => {
      signed.push([key, expiresIn]);
      return `https://assets.example/${key}`;
    },
  };
  assert.equal(await getSchemeCoverUrl(pool, storage, 'COVER', 300), 'https://assets.example/scheme/r0/preview.webp');
  assert.deepEqual(signed, [['scheme/r0/preview.webp', 300]]);
  await assert.rejects(getSchemeCoverUrl(pool, storage, 'HIDDEN', 300), { statusCode: 404 });
});
