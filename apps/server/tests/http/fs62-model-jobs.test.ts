import assert from 'node:assert/strict';
import test from 'node:test';
import type pg from 'pg';
import { registerAdminFs62BomRoutes } from '../../src/http/admin/fs62-bom/index.js';
import type { createStorage } from '../../src/infra/storage.js';
import { listAdminFs62ModelJobs } from '../../src/modules/booth-design/model-jobs.js';
import { contractApp } from '../helpers/http-app.js';

const jobId = '00000000-0000-4000-8000-000000000001';
const designId = '00000000-0000-4000-8000-000000000002';

test('listAdminFs62ModelJobs filters by username, jobId, designId and status separately', async () => {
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

  const result = await listAdminFs62ModelJobs(pool, {
    page: 2,
    pageSize: 10,
    username: '  baolf ',
    jobId: ` ${jobId.slice(0, 8)} `,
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

test('GET /fs62-model-jobs accepts split filter parameters and rejects legacy keyword', async t => {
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
  await registerAdminFs62BomRoutes(app, pool, storage);

  const ok = await app.inject(
    `/fs62-model-jobs?page=1&pageSize=20&username=baolf&jobId=${jobId}&designId=${designId}&status=succeeded&structureOnly=false`,
  );
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(queries[0], ['baolf', jobId, designId, 'succeeded', false, 20, 0]);

  const structures = await app.inject('/fs62-model-jobs?structureOnly=true');
  assert.equal(structures.statusCode, 200);
  assert.deepEqual(queries[2], [null, null, null, null, true, 20, 0]);
  assert.deepEqual(queries[3], [null, null, null, null, true]);

  const legacy = await app.inject('/fs62-model-jobs?keyword=baolf');
  assert.equal(legacy.statusCode, 400);
});
