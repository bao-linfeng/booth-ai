import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { createQueue } from '../../src/infra/queue.js';
import { registerDraftRoutes } from '../../src/http/client/design/drafts/index.js';
import { closeEventStreams } from '../../src/http/sse.js';
import { dispatchLayoutJobs, processLayoutJob } from '../../src/modules/design/layouts/jobs.js';
import type { Principal } from '../../src/modules/identity/principal.js';
import { contractApp } from '../helpers/http-app.js';
import { projectTestPool } from '../helpers/project-fixtures.js';

test(
  'closing the layout stream leaves the queue active and reconnect replays the committed terminal state',
  { skip: !process.env.PROJECT_TEST_DATABASE_URL || !process.env.THEME_TEST_REDIS_URL },
  async t => {
    const pool = await projectTestPool(t);
    const user = randomUUID(),
      asset = randomUUID();
    await pool.query("INSERT INTO users(id,external_user_id,username) VALUES($1,1,'stream-owner')", [user]);
    await pool.query(
      `INSERT INTO design_concept_assets(id,user_id,object_key,filename,mime_type,byte_size,width_px,height_px)
 VALUES($1,$2,'preview','preview.png','image/png',100,10,10)`,
      [asset, user],
    );
    const redis = new Redis(process.env.THEME_TEST_REDIS_URL!, { maxRetriesPerRequest: null });
    const queue = createQueue(redis, 'layout-' + randomUUID());
    const app = contractApp();
    const plan = {
      summary: 'recovered',
      entrance: 'left' as const,
      checks: ['ok'],
      fixtures: [],
      walls: [],
      storageRooms: [],
      topStructures: [],
    };
    let calls = 0;
    const worker = new Worker(
      queue.name,
      job =>
        processLayoutJob(
          pool,
          job.data.jobId,
          async (_input, progress) => {
            calls++;
            await progress('generating');
            return plan;
          },
          async (id, event) => {
            await redis.publish('design-layout-job:' + id, JSON.stringify(event));
          },
        ),
      { connection: redis },
    );
    t.after(async () => {
      closeEventStreams(redis);
      await app.close();
      await worker.close();
      await queue.obliterate({ force: true });
      await queue.close();
      redis.disconnect();
    });
    app.decorateRequest('principal', null);
    app.addHook('onRequest', async request => {
      request.principal = { site: 'client', localId: user } as Principal;
    });
    await registerDraftRoutes(app, pool, redis, false, {
      signDownload: async () => 'https://storage.test/preview',
      signDownloadWithName: async () => 'download',
      putBuffer: async () => {},
      getBuffer: async () => Buffer.alloc(0),
    });
    const base = await app.listen({ host: '127.0.0.1', port: 0 });
    const path = '/design/drafts';
    const headers = { 'x-design-browser': '1', cookie: '' };
    const init = await app.inject({ method: 'POST', url: path + '/browser', headers, payload: {} });
    headers.cookie = init.cookies.map(c => c.name + '=' + c.value).join('; ');
    const response = await app.inject({
      method: 'POST',
      url: path,
      headers,
      payload: {
        requestId: randomUUID(),
        sourceType: 'reference',
        referenceAssetIds: [asset],
        generationInput: { width: 6, depth: 3, height: 3, storageCorner: '' },
      },
    });
    assert.equal(response.statusCode, 200, response.body);
    const { designId, layoutJob } = response.json().data;
    const url = base + path + '/' + designId + '/layout-jobs/' + layoutJob.jobId + '/events';
    async function replay() {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, 200);
      const reader = response.body!.getReader();
      let buffer = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) throw new Error('missing snapshot');
          buffer += Buffer.from(value).toString();
          const data = /event: update\ndata: (.*)\n\n/.exec(buffer);
          if (data) return JSON.parse(data[1]!);
        }
      } finally {
        await reader.cancel();
      }
    }
    assert.equal((await replay()).status, 'pending');
    const completed = once(worker, 'completed', { signal: AbortSignal.timeout(10000) });
    await dispatchLayoutJobs(pool, queue);
    await completed;
    assert.equal(calls, 1);
    assert.equal((await replay()).status, 'succeeded');
    const current = (await app.inject({ method: 'GET', url: path + '/current', headers })).json().data;
    assert.equal(current.designId, designId);
    assert.equal(current.revision, 2);
    assert.deepEqual(current.layoutJob.result, plan);
    assert.deepEqual(current.draft.plan, plan);
  },
);
