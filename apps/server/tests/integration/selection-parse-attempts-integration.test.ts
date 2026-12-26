import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { emptyRequirement, type Catalog } from '../../src/modules/match/domain.js';
import type { ExtractionAttempt } from '../../src/modules/match/requirements/llm.js';
import { listMatchGaps } from '../../src/modules/match/records/gaps.js';
import { getMatchRecord, listMatchRecords } from '../../src/modules/match/analytics/queries.js';
import { ensureAttempt, recordParse, recordMatch } from '../../src/modules/match/analytics/recording.js';

const catalog: Catalog = {
  boothSpaces: [],
  openingCounts: [],
  productSystems: [],
  industries: [],
  budgetTiers: [],
  styles: [],
  zones: [],
  features: [],
};

test(
  'model attempts recorded with a parse are returned by the admin search detail',
  { skip: !process.env.SELECTION_TEST_DATABASE_URL },
  async t => {
    const schema = `selection_attempts_${randomUUID().replaceAll('-', '')}`;
    const adminPool = new pg.Pool({ connectionString: process.env.SELECTION_TEST_DATABASE_URL });
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({ connectionString: process.env.SELECTION_TEST_DATABASE_URL, options: `-c search_path=${schema}` });
    t.after(async () => {
      await pool.end();
      await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
      await adminPool.end();
    });
    const names = (await readdir(new URL('../../migrations/', import.meta.url))).filter(name => /^\d+_.+\.sql$/.test(name)).sort();
    for (const name of names) await pool.query(await readFile(new URL(`../../migrations/${name}`, import.meta.url), 'utf8'));

    const identity = { visitorId: 'visitor_attempts_integration', userId: null };
    const attemptId = await ensureAttempt(pool, undefined, identity);
    const result = {
      requirement: emptyRequirement(),
      degraded: true,
      fieldSources: {},
      overrides: [],
      clarifications: [],
      unhandledText: [],
      warnings: [],
      rulesVersion: 'rules',
      dictionaryVersion: 'dictionary',
    };
    const attempts: ExtractionAttempt[] = [
      { modelId: randomUUID(), model: 'primary', attempt: 1, durationMs: 1800, outcome: 'timeout' },
      { modelId: randomUUID(), model: 'backup', attempt: 1, durationMs: 420, outcome: 'invalid_evidence', field: 'styleIds' },
    ];
    const record = async (llmAttempts: ExtractionAttempt[] | null) => {
      const parseId = await recordParse(pool, {
        attemptId,
        identity,
        inputText: '简洁现代',
        formRequirement: emptyRequirement(),
        result: { ...result, parser: llmAttempts ? 'rules' : 'none' },
        durationMs: 2300,
        llmAttempts,
      });
      const matchId = await recordMatch(pool, {
        attemptId,
        parseId,
        identity,
        mode: 'filtered',
        inputText: '简洁现代',
        catalog,
        result: {
          status: 'no_match',
          requirement: emptyRequirement(),
          counts: { direct: 0, reference: 0, random: 0, total: 0 },
          reasons: [],
          diagnostics: { reviewedPublished: 0, ready: 0, exclusions: {} } as never,
          items: [],
          rulesVersion: 'rules',
          dictionaryVersion: 'dictionary',
        },
        degradedParse: true,
        durationMs: 10,
      });
      return (await getMatchRecord(pool, matchId)) as { llmAttempts: unknown };
    };

    assert.deepEqual((await record(attempts)).llmAttempts, attempts);
    assert.equal((await record(null)).llmAttempts, null);

    await t.test('zero matches group and drill down using the same request dimensions and recorded causes', async () => {
      const requirement = { ...emptyRequirement(), styleIds: ['a', 'a', 'b'], lengthMm: 9000, widthMm: 3000, openingCount: 2 };
      await pool.query(
        `UPDATE match_records SET final_requirement=$1,match_diagnostics=$2
        WHERE id=(SELECT id FROM match_records LIMIT 1)`,
        [requirement, { gapReasons: ['invalidTags', 'incompleteAssets'] }],
      );
      const rows = await listMatchGaps(pool, {});
      assert.deepEqual(
        rows.filter(row => row.dimension === 'reason').map(row => [row.value, row.count]),
        [
          ['incompleteAssets', 1],
          ['invalidTags', 1],
          ['unknown', 1],
        ],
      );
      assert.equal(rows.find(row => row.dimension === 'style' && row.value === 'a')?.count, 1);
      assert.equal(rows.find(row => row.dimension === 'size' && row.value === '9000 × 3000 mm')?.count, 1);
      for (const row of rows) {
        const records = await listMatchRecords(pool, { page: 1, pageSize: 10, gapDimension: row.dimension, gapValue: row.value });
        assert.equal(records.total, row.count);
        assert.ok(records.data.every(record => record.matchDiagnostics));
      }
      assert.deepEqual(await listMatchGaps(pool, { to: '2000-01-01' }), []);
    });
  },
);

test(
  'searches only link parses from the same attempt and ignore foreign or missing parse IDs',
  { skip: !process.env.SELECTION_TEST_DATABASE_URL },
  async t => {
    const schema = `selection_parse_owner_${randomUUID().replaceAll('-', '')}`;
    const adminPool = new pg.Pool({ connectionString: process.env.SELECTION_TEST_DATABASE_URL });
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({ connectionString: process.env.SELECTION_TEST_DATABASE_URL, options: `-c search_path=${schema}` });
    t.after(async () => {
      await pool.end();
      await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
      await adminPool.end();
    });
    const names = (await readdir(new URL('../../migrations/', import.meta.url))).filter(name => /^\d+_.+\.sql$/.test(name)).sort();
    for (const name of names) await pool.query(await readFile(new URL(`../../migrations/${name}`, import.meta.url), 'utf8'));

    const owner = { visitorId: 'visitor_parse_owner_a', userId: null };
    const other = { visitorId: 'visitor_parse_owner_b', userId: null };
    const ownerAttempt = await ensureAttempt(pool, undefined, owner);
    const otherAttempt = await ensureAttempt(pool, undefined, other);
    const parseId = await recordParse(pool, {
      attemptId: ownerAttempt,
      identity: owner,
      inputText: '简洁现代',
      formRequirement: emptyRequirement(),
      result: {
        requirement: emptyRequirement(),
        parser: 'none',
        degraded: false,
        fieldSources: {},
        overrides: [],
        clarifications: [],
        unhandledText: [],
        warnings: [],
        rulesVersion: 'rules',
        dictionaryVersion: 'dictionary',
      },
      durationMs: 5,
    });
    const search = async (attemptId: string, identity: typeof owner, parse: string | null) => {
      const matchId = await recordMatch(pool, {
        attemptId,
        parseId: parse,
        identity,
        mode: 'random',
        inputText: '',
        catalog,
        result: {
          status: 'no_match',
          requirement: emptyRequirement(),
          counts: { direct: 0, reference: 0, random: 0, total: 0 },
          reasons: [],
          diagnostics: { reviewedPublished: 0, ready: 0, exclusions: {} } as never,
          items: [],
          rulesVersion: 'rules',
          dictionaryVersion: 'dictionary',
        },
        degradedParse: false,
        durationMs: 1,
      });
      return (await pool.query<{ parseId: string | null }>('SELECT parse_id AS "parseId" FROM match_records WHERE id=$1', [matchId]))
        .rows[0]!.parseId;
    };

    assert.equal(await search(ownerAttempt, owner, parseId), parseId);
    assert.equal(await search(otherAttempt, other, parseId), null);
    assert.equal(await search(ownerAttempt, owner, randomUUID()), null);
    assert.equal(await search(ownerAttempt, owner, null), null);
  },
);
