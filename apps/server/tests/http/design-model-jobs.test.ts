import assert from 'node:assert/strict';
import test from 'node:test';
import type pg from 'pg';
import { registerAdminDesignBomRoutes } from '../../src/http/admin/design/bom/index.js';
import type { createStorage } from '../../src/infra/storage.js';
import { listAdminDesignModelJobs } from '../../src/modules/design/models/model-jobs.js';
import { contractApp } from '../helpers/http-app.js';

const jobId = '00000000-0000-4000-8000-000000000001';
const designId = '00000000-0000-4000-8000-000000000002';

test('listAdminDesignModelJobs filters by username, jobId, designId and status separately', async () => {
  const queries: { args: unknown[]; sql: string }[] = [];
  const pool = {
    query: async (sql: string, args: unknown[]) => {
      queries.push({ sql, args });
      return sql.includes('count(*)')
        ? { rows: [{ total: 1 }] }
        : {
            rows: [
              {
                id: jobId,
                designId,
                status: 'succeeded',
                errorCode: null,
                createdAt: new Date('2026-12-16T00:00:00Z'),
                completedAt: new Date('2026-12-16T00:01:00Z'),
                username: 'baolf',
              },
            ],
          };
    },
  } as unknown as pg.Pool;

  const result = await listAdminDesignModelJobs(pool, {
    page: 2,
    pageSize: 10,
    username: '  baolf ',
    modelJobId: ` ${jobId.slice(0, 8)} `,
    designId: ` ${designId} `,
    status: 'succeeded',
  });

  assert.equal(queries.length, 2);
  assert.deepEqual(queries[0]?.args, ['baolf', jobId.slice(0, 8), designId, 'succeeded', null, 10, 10]);
  assert.deepEqual(queries[1]?.args, ['baolf', jobId.slice(0, 8), designId, 'succeeded', null]);
  assert.match(queries[0]?.sql ?? '', /strpos\(lower\(u\.username\), lower\(\$1\)\) > 0/);
  assert.match(queries[0]?.sql ?? '', /strpos\(lower\(j\.id::text\), lower\(\$2\)\) > 0/);
  assert.match(queries[0]?.sql ?? '', /strpos\(lower\(j\.design_id::text\), lower\(\$3\)\) > 0/);
  assert.equal(result.total, 1);
  assert.equal(result.items[0]?.id, jobId);
});

test('GET /design/model-jobs accepts split filter parameters and rejects legacy keyword', async t => {
  const queries: unknown[][] = [];
  const pool = {
    query: async (sql: string, args: unknown[]) => {
      queries.push(args);
      return sql.includes('count(*)') ? { rows: [{ total: 0 }] } : { rows: [] };
    },
  } as unknown as pg.Pool;
  const storage = { signDownload: async (key: string) => `https://s3.local/${key}` } as ReturnType<typeof createStorage>;
  const app = contractApp();
  t.after(() => app.close());
  await registerAdminDesignBomRoutes(app, pool, storage);

  const ok = await app.inject(
    `/design/model-jobs?page=1&pageSize=20&username=baolf&modelJobId=${jobId}&designId=${designId}&status=succeeded&modelType=full`,
  );
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(queries[0], ['baolf', jobId, designId, 'succeeded', 'full', 20, 0]);

  const structures = await app.inject('/design/model-jobs?modelType=structure');
  assert.equal(structures.statusCode, 200);
  assert.deepEqual(queries[2], [null, null, null, null, 'structure', 20, 0]);
  assert.deepEqual(queries[3], [null, null, null, null, 'structure']);

  const legacy = await app.inject('/design/model-jobs?keyword=baolf');
  assert.equal(legacy.statusCode, 400);
});
