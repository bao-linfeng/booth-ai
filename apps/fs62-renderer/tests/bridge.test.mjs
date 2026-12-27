import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

test('bridge admission, replay, cancellation, timeout and restart', { timeout: 30_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'bridge-test-'));
  const token = randomBytes(32).toString('hex');
  const tokenPath = join(root, 'token');
  await writeFile(tokenPath, token);
  const assets = createServer((request, response) => {
    if (request.url === '/busy') response.statusCode = 503;
    response.end('fake data');
  });
  const origin = 'http://127.0.0.1:' + await listen(assets);
  const probe = createServer();
  const port = await listen(probe);
  await new Promise(resolve => probe.close(resolve));
  const address = 'http://127.0.0.1:' + port;

  // Keep a real process boundary and IPC, substitute only the Blender executable.
  const fake = join(root, 'fake.cjs');
  await writeFile(fake, `
    const fs = require('node:fs');
    const path = require('node:path');
    const dir = process.argv[2];
    const config = JSON.parse(fs.readFileSync(path.join(dir,'config.json')));
    if (config.layout.slow) {
      fs.writeFileSync(path.join(process.env.FS62_BRIDGE_DATA_DIR,path.basename(dir)+'.pid'),String(process.pid));
      setTimeout(() => {}, 10000);
    }
    else {
      const data = Buffer.alloc(24);
      data.write('glTF'); data.writeUInt32LE(2,4); data.writeUInt32LE(data.length,8);
      fs.writeFileSync(path.join(dir,'structure.glb'),data);
    }
  `);
  const hook = join(root, 'inject.mjs');
  await writeFile(hook, `
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const spawn = cp.spawn;
    cp.spawn = (exe, args, options) => args[0] === '--background'
      ? spawn(process.execPath, [${JSON.stringify(fake)}, args.at(-1)], options)
      : spawn(exe, args, options);
    syncBuiltinESMExports();
  `);
  let bridge;
  const stop = async () => {
    if (bridge?.exitCode === null && bridge.signalCode === null) {
      const exit = once(bridge, 'exit');
      bridge.kill('SIGKILL');
      await exit;
    }
  };
  t.after(async () => {
    await stop();
    assets.close();
    assets.closeAllConnections();
    await rm(root, { force: true, recursive: true, maxRetries: 5 });
  });
  const start = async () => {
    bridge = spawn(process.execPath, ['--import', pathToFileURL(hook).href,
      fileURLToPath(new URL('../fs62-render-bridge.mjs', import.meta.url))], {
      windowsHide: true,
      env: { ...process.env, BLENDER_EXE: process.execPath, BLENDER_PROCESS_TIMEOUT_MS: '1200',
        BLENDER_MAX_CONCURRENCY: '1', FS62_BRIDGE_PORT: String(port), FS62_BRIDGE_HOST: '127.0.0.1',
        FS62_BRIDGE_ASSET_ORIGINS: origin, FS62_BRIDGE_TOKEN_FILE: tokenPath, FS62_BRIDGE_DATA_DIR: root },
    });
    await Promise.race([once(bridge.stdout, 'data'), once(bridge, 'exit').then(() => assert.fail('bridge startup failed'))]);
  };

  const call = (path, method = 'GET', id, body) => fetch(address + path, {
    method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json',
      ...(id ? { 'x-execution-id': id } : {}) }, body: body && JSON.stringify(body),
  });
  const status = async path => (await call(path)).json();
  const render = (id, body) => call('/render', 'POST', id, body);
  const finish = async id => {
    for (let i = 0; i < 100; ++i) {
      const job = await status('/jobs/' + id);
      if (job.state !== 'running' && (await status('/capacity')).free === 1) return job;
      await wait(50);
    }
    assert.fail('render did not finish');
  };
  const payload = {
    layout: { walls: [{}], columns: [], doors: [], fixtures: [] },
    structureOnly: true, rendererAssets: { scene: origin + '/scene', 'parts-library': origin + '/library' },
  };
  const slow = { ...payload, layout: { ...payload.layout, slow: true } };
  const [first, second, third, interrupted] = Array.from({ length: 4 }, () => randomBytes(16).toString('hex'));
  await start();
  assert.equal((await fetch(address + '/health')).status, 401);
  assert.equal((await call('/health/ready')).status, 200);
  assert.equal((await render('invalid', payload)).status, 422);
  assert.equal((await render(first, { ...payload, rendererAssets: { scene: address } })).status, 422);
  const replies = await Promise.all([render(first, slow), render(first, slow)]);
  for (const reply of replies) assert.deepEqual(await reply.json(), { id: first });
  assert.equal((await render(first, payload)).status, 409);
  assert.equal((await render(second, payload)).status, 429);
  assert.equal((await status('/metrics')).accepted, 1);
  const cancelled = await call('/jobs/' + first, 'DELETE');
  assert.equal((await cancelled.json()).errorCode, 'FS62_RENDER_CANCELLED');
  assert.equal((await render(second, slow)).status, 202);
  assert.equal((await finish(second)).errorCode, 'FS62_RENDER_TIMEOUT');
  assert.equal((await render(third, payload)).status, 202);
  assert.equal((await finish(third)).state, 'done');
  assert.equal((await status('/metrics')).completed, 1);
  assert.equal((await render(interrupted, slow)).status, 202);
  let pid;
  for (let i = 0; i < 100 && !pid; ++i) {
    await wait(40);
    pid = Number(await readFile(join(root, interrupted + '.pid'), 'utf8').catch(() => ''));
  }
  assert.ok(pid > 0);
  await stop();
  for (let i = 0; i < 100; ++i) {
    try { process.kill(pid, 0); } catch { break; }
    await wait(40);
  }
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await start();
  assert.equal((await finish(interrupted)).errorCode, 'FS62_RENDER_INTERRUPTED');
  assert.equal((await render(third, { ...payload, rendererAssets: { ...payload.rendererAssets,
    scene: origin + '/scene?renewed=1' } })).status, 202);
  assert.equal((await status('/metrics')).accepted, 0);
  assert.equal((await call('/jobs/' + third + '/structure.glb')).status, 200);
  const index = await readFile(join(root, 'fs62-render-bridge-' + port, third, 'status.json'), 'utf8');
  assert.equal(index.includes(origin), false);
  const failed = await render(undefined, { ...payload, rendererAssets: { scene: origin + '/busy' } });
  assert.equal((await finish((await failed.json()).id)).errorCode, 'FS62_RENDER_DOWNLOAD_TRANSIENT');
});

