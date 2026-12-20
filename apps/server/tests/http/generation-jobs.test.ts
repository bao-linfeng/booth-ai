import assert from 'node:assert/strict';
import test from 'node:test';
import { contractApp } from '../helpers/http-app.js';
import type pg from 'pg';
import { registerAdminGenerationJobRoutes } from '../../src/http/admin/scheme-generation-jobs/index.js';
import { getGenerationJob, listGenerationJobs } from '../../src/modules/generation/queries.js';

const jobId = '00000000-0000-4000-8000-000000000001';
const userId = '00000000-0000-4000-8000-000000000002';
const resultId = '00000000-0000-4000-8000-000000000003';
const row = {
  id: jobId,
  userId,
  schemeCode: 'SCHEME-001',
  sourceAssetId: jobId,
  offerId: 'offer',
  requestKey: 'key',
  status: 'succeeded',
  phase: null,
  requestedCount: 2,
  usableCount: 2,
  unitCredits: 10,
  cacheMode: 'reuse',
  selectionRevision: 0,
  selectedResultId: null,
  input: { industryId: userId, styleId: resultId, brandColors: [], brandKeywords: '' },
  username: null,
  cacheHit: false,
  creditIssue: null,
  creditIssueAt: null,
  aiModels: [],
  // 选定效果等后续操作会刷新 updatedAt；耗时只看 completedAt。
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:02:00Z'),
  completedAt: new Date('2026-01-01T00:00:05Z'),
};

test('admin generation jobs list applies all filters, pagination and calculated metrics', async () => {
  const queries: { sql: string; args: unknown[] }[] = [];
  const pool = {
    query: async (sql: string, args: unknown[]) => {
      queries.push({ sql, args });
      return sql.includes('count(*)') ? { rows: [{ total: '1' }] } : { rows: [row] };
    },
  } as unknown as pg.Pool;
  const result = await listGenerationJobs(pool, {
    page: 2,
    pageSize: 5,
    jobType: 'theme',
    status: 'succeeded',
    userId,
    schemeCode: 'SCHEME-001',
    from: '2026-01-01',
    to: '2026-01-02',
  });
  assert.deepEqual(queries[0]?.args, ['succeeded', userId, 'SCHEME-001', '2026-01-01', '2026-01-02', 5, 5]);
  assert.deepEqual(queries[1]?.args, ['succeeded', userId, 'SCHEME-001', '2026-01-01', '2026-01-02']);
  assert.match(queries[0]?.sql ?? '', /j\.created_at < \(\$5::date \+ interval '1 day'\)/);
  assert.equal(result.total, 1);
  assert.equal(result.page, 2);
  assert.equal(result.data[0]?.jobType, 'theme');
  assert.equal(result.data[0]?.totalCreditsConsumed, 20);
  assert.equal(result.data[0]?.durationMs, 5000);
  assert.equal(queries.length, 2);
});

test('admin generation list filters jobs by unresolved credit reconciliation issues', async () => {
  const queries: string[] = [];
  const pool = {
    query: async (sql: string) => {
      queries.push(sql);
      return sql.includes('count(*)') ? { rows: [{ total: '1' }] } : { rows: [{ ...row, creditIssue: 'TERMINAL_CHARGE_MISMATCH' }] };
    },
  } as unknown as pg.Pool;
  const result = await listGenerationJobs(pool, { creditIssue: true });
  assert.equal(result.data[0]?.creditIssue, 'TERMINAL_CHARGE_MISMATCH');
  assert.ok(queries.every(sql => sql.includes('WHERE j.credit_issue IS NOT NULL')));
  assert.match(queries[0]!, /credit_issue AS "creditIssue"/);
  await listGenerationJobs(pool, { creditIssue: false });
  assert.match(queries[2]!, /WHERE j\.credit_issue IS NULL/);
});

test('admin artwork list queries real task records and mixed lists include both job types', async () => {
  const queries: string[] = [];
  const pool = {
    query: async (sql: string) => {
      queries.push(sql);
      return sql.includes('count(*)')
        ? { rows: [{ total: '1' }] }
        : { rows: [{ ...row, jobType: 'artwork', requestedCount: 4, usableCount: 3 }] };
    },
  } as unknown as pg.Pool;
  const result = await listGenerationJobs(pool, { jobType: 'artwork' });
  assert.equal(result.data[0]?.jobType, 'artwork');
  assert.equal(result.data[0]?.totalCreditsConsumed, 30);
  assert.ok(queries.every(sql => sql.includes('FROM scheme_artwork_jobs')));
  await listGenerationJobs(pool, {});
  assert.match(queries[2]!, /UNION ALL/);
  // 主题任务取成功尝试的模型（全部失败取最后一次），素材任务取生成快照中的模型；只在分页后的列表查询里计算。
  assert.match(queries[2]!, /scheme_theme_job_provider_attempts a WHERE a\.job_id = j\.id AND a\.status = 'succeeded'/);
  assert.match(queries[2]!, /generation_snapshot->'model'->>'model'/);
  assert.ok(!queries[3]!.includes('scheme_theme_job_provider_attempts'), 'count query must not compute models');
});

test('admin generation job detail loads results, labels and signed thumbnails and previews', async () => {
  const queries: { sql: string; args: unknown[] }[] = [];
  const pool = {
    query: async (sql: string, args: unknown[]) => {
      queries.push({ sql, args });
      if (sql.includes('FROM scheme_theme_jobs')) return { rows: [{ ...row, unitCredits: null, selectedResultId: resultId }] };
      if (sql.includes('FROM scheme_theme_job_results'))
        return {
          rows: [
            {
              id: resultId,
              ordinal: 1,
              assetId: 'asset',
              objectKey: 'result/key',
              renditions: {
                thumb: { key: 'result/thumb', width: 480, height: 270, bytes: 1 },
                preview: { key: 'result/preview', width: 1600, height: 900, bytes: 1 },
              },
              width: null,
              height: null,
              createdAt: row.updatedAt,
            },
          ],
        };
      if (sql.includes('FROM dictionary_items'))
        return {
          rows: [
            { id: userId, label: '行业' },
            { id: resultId, label: '风格' },
          ],
        };
      if (sql.includes('FROM scheme_assets')) return { rows: [{ objectKey: 'original/key', renditions: null }] };
      if (sql.includes('FROM credit_reservations WHERE scheme_theme_job_id'))
        return { rows: [{ status: 'settled', amount: 20, createdAt: row.createdAt, updatedAt: row.updatedAt }] };
      if (sql.includes('FROM credit_transactions WHERE scheme_theme_job_id'))
        return { rows: [{ id: 'charge-id', amount: -20, createdAt: row.updatedAt }] };
      throw new Error(`Unexpected query: ${sql}`);
    },
  } as unknown as pg.Pool;
  const signed: unknown[][] = [];
  const detail = await getGenerationJob(pool, jobId, {
    signDownload: async (...args) => {
      signed.push(args);
      return `https://example.test/${args[0]}`;
    },
  });
  assert.equal(detail.totalCreditsConsumed, null);
  assert.equal(detail.durationMs, 5000);
  assert.equal(detail.isSelected, true);
  assert.equal(detail.results[0]?.id, resultId);
  assert.equal(detail.industryLabel, '行业');
  assert.equal(detail.styleLabel, '风格');
  // 源图还没有衍生图时回退原图
  assert.equal(detail.sourceThumbnailUrl, 'https://example.test/original/key');
  assert.equal(detail.sourcePreviewUrl, 'https://example.test/original/key');
  assert.deepEqual(signed, [
    ['original/key', 300],
    ['original/key', 300],
    ['result/thumb', 300],
    ['result/preview', 300],
  ]);
  assert.equal(detail.results[0]?.thumbnailUrl, 'https://example.test/result/thumb');
  assert.equal(detail.results[0]?.previewUrl, 'https://example.test/result/preview');
  assert.equal(JSON.stringify(detail).includes('renditions'), false);
  assert.match(queries[1]?.sql ?? '', /ORDER BY r\.ordinal ASC,r\.id ASC/);
  assert.match(queries[3]?.sql ?? '', /ORDER BY created_at DESC, id DESC/);
  assert.deepEqual(
    queries.map(query => query.args),
    [[jobId], [jobId], [[userId, resultId]], [jobId], [jobId], [jobId]],
  );
  assert.deepEqual(detail.credits, {
    reservation: { status: 'settled', amount: 20, createdAt: row.createdAt, updatedAt: row.updatedAt },
    charge: { id: 'charge-id', amount: -20, createdAt: row.updatedAt },
  });
});

test('admin cache-hit metrics report zero credits consumed', async () => {
  const pool = {
    query: async (sql: string) => (sql.includes('count(*)') ? { rows: [{ total: '1' }] } : { rows: [{ ...row, cacheHit: true }] }),
  } as unknown as pg.Pool;
  const result = await listGenerationJobs(pool, {});
  assert.equal(result.data[0]?.cacheHit, true);
  assert.equal(result.data[0]?.totalCreditsConsumed, 0);
});

test('admin generation duration is unknown until the job completes', async () => {
  const pool = {
    query: async (sql: string) =>
      sql.includes('count(*)') ? { rows: [{ total: '1' }] } : { rows: [{ ...row, status: 'running', completedAt: null }] },
  } as unknown as pg.Pool;
  const result = await listGenerationJobs(pool, {});
  assert.equal(result.data[0]?.durationMs, null);
});

test('admin generation job detail tolerates missing labels, missing asset and signing failure', async () => {
  let hasAsset = false;
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM scheme_theme_jobs')) return { rows: [{ ...row, input: { industryId: userId } }] };
      if (sql.includes('FROM scheme_assets')) return { rows: hasAsset ? [{ objectKey: 'original/key' }] : [] };
      return { rows: [] };
    },
  } as unknown as pg.Pool;
  const missing = await getGenerationJob(pool, jobId);
  assert.deepEqual(missing.credits, { reservation: null, charge: null });
  assert.equal(missing.industryLabel, null);
  assert.equal(missing.styleLabel, null);
  assert.equal(missing.sourcePreviewUrl, null);
  hasAsset = true;
  const failure = await getGenerationJob(pool, jobId, {
    signDownload: async () => {
      throw new Error('Signing failed');
    },
  });
  assert.equal(failure.sourceThumbnailUrl, null);
  assert.equal(failure.sourcePreviewUrl, null);
});

test('admin generation job detail route forwards storage for original preview', async t => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM scheme_theme_jobs')) return { rows: [row] };
      if (sql.includes('FROM scheme_assets')) return { rows: [{ objectKey: 'original/key' }] };
      return { rows: [] };
    },
  } as unknown as pg.Pool;
  const app = contractApp();
  await registerAdminGenerationJobRoutes(app, pool, {
    signDownload: async (key, expiresIn) => {
      assert.equal(key, 'original/key');
      assert.equal(expiresIn, 300);
      return 'https://example.test/original';
    },
  });
  t.after(() => app.close());
  const response = await app.inject(`/scheme-generation-jobs/${jobId}`);
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().data.sourcePreviewUrl, 'https://example.test/original');
});

test('admin generation job routes validate queries and params, and return 404 for missing jobs', async t => {
  const pool = {
    query: async (sql: string) => (sql.includes('count(*)') ? { rows: [{ total: '0' }] } : { rows: [] }),
  } as unknown as pg.Pool;
  const app = contractApp();
  await registerAdminGenerationJobRoutes(app, pool, { signDownload: async () => 'https://example.test/original' });
  t.after(() => app.close());

  const list = await app.inject('/scheme-generation-jobs?jobType=artwork');
  assert.deepEqual(list.json(), { code: 0, data: { data: [], total: 0, page: 1, pageSize: 20 } });
  assert.equal((await app.inject('/scheme-generation-jobs?pageSize=101')).statusCode, 400);
  assert.equal((await app.inject('/scheme-generation-jobs?from=not-a-date')).statusCode, 400);
  assert.equal((await app.inject('/scheme-generation-jobs?status=unknown')).statusCode, 400);
  assert.equal((await app.inject('/scheme-generation-jobs/not-a-uuid')).statusCode, 400);
  const missing = await app.inject(`/scheme-generation-jobs/${jobId}`);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json().error.reason, 'RESOURCE_NOT_FOUND');
});
