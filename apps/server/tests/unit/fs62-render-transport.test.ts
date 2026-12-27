import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import sharp from 'sharp';
import { renderDirect, renderViaBridge } from '../../src/modules/design/product-systems/fs62/render-transport.js';

async function fixture(t: TestContext, respond: (path: string, options: RequestInit) => Response) {
  const work = await mkdtemp(join(tmpdir(), 'test-render-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const bridgeTokenFile = join(work, 'auth');
  await writeFile(bridgeTokenFile, randomBytes(32).toString('hex'));
  const executionId = randomBytes(16).toString('hex');
  const config = {
    bridgeUrl: 'http://bridge.invalid',
    bridgeTokenFile,
    executionId,
    assetsDirectory: work,
    blenderExecutable: join(work, 'missing'),
    enabled: true,
    resume: true,
  };
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push((options.method ?? 'GET') + ' ' + path);
    return respond(path, options);
  });
  return { work, config, calls, endpoint: '/jobs/' + executionId };
}

function glb() {
  const json = JSON.stringify({ asset: { version: '2.0' }, nodes: [{ mesh: 0 }], meshes: [{}], buffers: [{ byteLength: 4 }] });
  const chunk = json.padEnd(Math.ceil(json.length / 4) * 4);
  const body = Buffer.alloc(20 + chunk.length + 12);
  body.write('glTF');
  body.writeUInt32LE(2, 4);
  body.writeUInt32LE(body.length, 8);
  body.writeUInt32LE(chunk.length, 12);
  body.write('JSON' + chunk, 16);
  body.writeUInt32LE(4, 20 + chunk.length);
  body.write('BIN', 24 + chunk.length);
  return body;
}
const unused = async () => assert.fail('recovery must not depend on current input resources');

test('Bridge resumes a completed model and validates all four outputs without another submission', async t => {
  const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } })
    .png()
    .toBuffer();
  const { work, config, calls, endpoint } = await fixture(t, path =>
    path.endsWith('.glb')
      ? new Response(glb())
      : path.endsWith('.png')
        ? new Response(new Uint8Array(image))
        : Response.json({ state: 'done' }),
  );
  await renderViaBridge(config, work, false, unused);
  assert.deepEqual(
    calls,
    ['', '/model.glb', '/front.png', '/left.png', '/right.png'].map(path => 'GET ' + endpoint + path),
  );
  assert.deepEqual(await readFile(join(work, 'model.glb')), glb());
  assert.deepEqual(await readFile(join(work, 'right.png')), image);
});

test('Bridge resubmits a missing job with its original key and rejects a mismatched receipt', async t => {
  let submitted: string | null = null;
  const { work, config, calls, endpoint } = await fixture(t, (path, options) => {
    if (path !== '/render') return new Response(null, { status: 404 });
    submitted = new Headers(options.headers).get('x-execution-id');
    return Response.json({ id: randomBytes(16).toString('hex') });
  });
  await assert.rejects(
    renderViaBridge(config, work, true, async () => ({})),
    { code: 'FS62_RENDER_BRIDGE_INVALID_JOB', retryable: false },
  );
  assert.equal(submitted, config.executionId);
  assert.deepEqual(calls, ['GET ' + endpoint, 'POST /render']);
});

test('Bridge separates capacity, temporary HTTP failure and invalid requests without nested retries', async t => {
  let status = 429;
  const { work, config, calls } = await fixture(t, () => new Response(null, { status }));
  config.resume = false;
  for (const [http, code, retryable] of [
    [429, 'FS62_RENDER_BUSY', false],
    [503, 'FS62_RENDER_BRIDGE_HTTP_503', true],
    [422, 'FS62_RENDER_BRIDGE_HTTP_422', false],
  ] as const) {
    status = http;
    await assert.rejects(
      renderViaBridge(config, work, true, async () => ({})),
      { code, retryable },
    );
  }
  assert.deepEqual(calls, Array(3).fill('POST /render'));
});

test('Bridge lost status response reuses the current execution but interrupted Blender needs a new ID', async t => {
  let disconnected = true;
  const { work, config } = await fixture(t, () => {
    if (disconnected) throw new TypeError('network error');
    return Response.json({ state: 'error', errorCode: 'FS62_RENDER_INTERRUPTED' });
  });
  await assert.rejects(renderViaBridge(config, work, true, unused), { code: 'FS62_RENDER_NETWORK_ERROR', retryable: true, restart: false });
  disconnected = false;
  await assert.rejects(renderViaBridge(config, work, true, unused), { code: 'FS62_RENDER_INTERRUPTED', retryable: true, restart: true });
});

test('Bridge cancels a timed out execution but does not cancel on loss of lease', async t => {
  let controller = new AbortController();
  let reason = new Error('lease lost');
  const { work, config, endpoint, calls } = await fixture(t, () => {
    controller.abort(reason);
    return Response.json({ state: 'running' });
  });
  await assert.rejects(renderViaBridge({ ...config, signal: controller.signal }, work, true, unused), reason);
  assert.deepEqual(calls, ['GET ' + endpoint]);
  controller = new AbortController();
  reason = new DOMException('expired', 'TimeoutError');
  await assert.rejects(renderViaBridge({ ...config, signal: controller.signal }, work, true, unused), { code: 'FS62_RENDER_TIMEOUT' });
  assert.deepEqual(calls, ['GET ' + endpoint, 'GET ' + endpoint, 'DELETE ' + endpoint]);
});

test('Bridge rejects a truncated model before storing it', async t => {
  const { work, config } = await fixture(t, path => (path.endsWith('.glb') ? new Response('glTF') : Response.json({ state: 'done' })));
  await assert.rejects(renderViaBridge(config, work, true, unused), { code: 'FS62_RENDER_OUTPUT_INVALID', retryable: false });
  await assert.rejects(readFile(join(work, 'structure.glb')), { code: 'ENOENT' });
});

test('direct renderer reports missing Blender and respects cancellation before spawn', async t => {
  const { work, config } = await fixture(t, () => assert.fail());
  await assert.rejects(renderDirect(config, work, 'scene.blend', true), { code: 'FS62_BLENDER_START_FAILED' });
  const reason = new Error('expired lease');
  await assert.rejects(renderDirect({ ...config, signal: AbortSignal.abort(reason) }, work, 'scene.blend', true), reason);
});

test('Bridge status loss after acceptance is retryable with the same execution key', async t => {
  const { work, config, endpoint, calls } = await fixture(t, (path, options) =>
    path === '/render' ? Response.json({ id: new Headers(options.headers).get('x-execution-id') }) : new Response(null, { status: 404 }),
  );
  await assert.rejects(
    renderViaBridge({ ...config, resume: false }, work, true, async () => ({})),
    { code: 'FS62_RENDER_BRIDGE_JOB_MISSING', retryable: true, restart: false },
  );
  assert.deepEqual(calls, ['POST /render', 'GET ' + endpoint]);
});
