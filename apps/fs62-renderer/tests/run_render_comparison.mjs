import { compare } from './compare.mjs';
import { randomBytes, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, writeFile, mkdir, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { parseEnv } from 'node:util';
import { fs62Renderer } from '../../server/src/modules/design/product-systems/fs62/model.ts';
import { readSupplements, supplementKinds } from '../../server/src/modules/design/models/supplements.ts';
import { defaultFs62BomRules as rules } from '../../server/src/modules/design/product-systems/fs62/bom-rules.ts';
import { createStorage } from '../../server/src/infra/storage.ts';

const renderer = resolve(import.meta.dirname, '..');
const require = createRequire(new URL('../../server/package.json', import.meta.url));
const { Pool } = require('pg');
const sharp = require('sharp');
const env = parseEnv(await readFile(resolve(renderer, '../../.env'), 'utf8'));
const db = new Pool({
  host: '127.0.0.1',
  port: 5432,
  user: 'booth',
  database: 'booth',
  password: env.POSTGRES_PASSWORD,
  options: '-c default_transaction_read_only=on',
});
const endpoint = 'http://127.0.0.1:19000';
const storage = createStorage({
  s3: {
    endpoint,
    publicEndpoint: endpoint,
    region: 'us-east-1',
    bucket: 'booth-assets',
    accessKeyId: env.S3_ACCESS_KEY,
    secretAccessKey: env.S3_SECRET_KEY,
  },
});
const blenderExecutable = process.env.BLENDER_EXE || 'blender';
const version = execFileSync(blenderExecutable, ['--version'], { encoding: 'utf8' }).split(/\r?\n/)[0];
const sha256 = data => createHash('sha256').update(data).digest('hex');
// Freeze the bytes used by both transports. The second leg must never fetch
// a newer resource under the same S3 key after a designer updates the catalogue.
const urls = new Map();
const snapshots = new Map();
const assets = createHttpServer((request, response) => {
  const data = urls.get(request.url);
  if (!data || request.method !== 'GET') return response.writeHead(404).end();
  response.writeHead(200, { 'Content-Length': data.length }).end(data);
});
async function snapshot(key) {
  if (!snapshots.has(key)) {
    const data = await storage.getBuffer(key, 100 * 1024 * 1024);
    const path = '/' + randomBytes(32).toString('hex');
    urls.set(path, data);
    snapshots.set(key, { data, path, digest: sha256(data) });
  }
  return snapshots.get(key);
}
const requested = new Set();
async function asset(key) {
  const item = await snapshot(key);
  requested.add(item.digest);
  return item;
}
const fixedStorage = {
  getBuffer: async key => (await asset(key)).data,
  signDownload: async key => origin + (await asset(key)).path,
};
const output = await mkdtemp(join(tmpdir(), 'fs62-samples-'));
const scratch = await mkdtemp(join(tmpdir(), 'fs62-compare-'));
console.log(version, output);
const tokenFile = join(scratch, 'token');
await writeFile(tokenFile, randomBytes(40).toString('hex'), { mode: 0o600 });
const socket = createServer().listen(0, '127.0.0.1');
await once(socket, 'listening');
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
assets.listen(0, '127.0.0.1');
await once(assets, 'listening');
const origin = 'http://127.0.0.1:' + assets.address().port;
function startBridge() {
  return spawn(process.execPath, [join(renderer, 'fs62-render-bridge.mjs')], {
    cwd: renderer,
    windowsHide: true,
    env: {
      PATH: process.env.PATH,
      PATHEXT: process.env.PATHEXT,
      SystemRoot: process.env.SystemRoot,
      APPDATA: process.env.APPDATA,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      USERPROFILE: process.env.USERPROFILE,
      TMP: scratch,
      TEMP: scratch,
      TMPDIR: scratch,
      FS62_BRIDGE_TOKEN_FILE: tokenFile,
      FS62_BRIDGE_HOST: '127.0.0.1',
      FS62_BRIDGE_PORT: String(port),
      BLENDER_EXE: blenderExecutable,
      FS62_BRIDGE_ASSET_ORIGINS: origin,
      FS62_BRIDGE_DATA_DIR: join(scratch, 'work'),
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}
const wall = (length = 2976) => ({ id: 'w1', name: 'Rear', x: 0, y: 0, length, thickness: 62, angle: 0 });
const sample = { width: 3000, depth: 3000, height: 2495, walls: [wall()], columns: [], doors: [], fixtures: [] };
const samples = {
  R01: sample,
  R02: { ...sample, width: 6000, walls: [wall(5952)] },
  R03: { ...sample, walls: [wall(), { ...wall(1984), id: 'w2', name: 'Side', x: 62, y: 62, angle: 90 }] },
  R04: {
    ...sample,
    artworkFiles: {
      'w1-front': (
        await sharp(
          Buffer.from(
            '<svg width="600" height="500"><rect width="600" height="500" fill="navy"/><path d="M0 0L500 120L150 370Z" fill="orange"/></svg>',
          ),
        )
          .jpeg()
          .toBuffer()
      ).toString('base64'),
    },
  },
  R06: {
    ...sample,
    width: 6000,
    walls: [
      { ...wall(3968), arches: [738, 1622, 2512].map(offset => ({ side: 1, reach: 1984, span: 496, offset })) },
      { ...wall(1984), x: 3968, thickness: 434, id: 'w2', name: 'Side' },
    ],
  },
  R07: { ...sample, structureOnly: true },
  R08: sample,
};
samples.R09 = { ...samples.R04, promotionVersion: 2 };
async function run(id, layout) {
  snapshots.clear();
  urls.clear();
  const result = { id, version, layoutHash: sha256(JSON.stringify(layout)), ruleHash: sha256(JSON.stringify(rules)), modes: {} };
  const dir = join(output, id);
  await mkdir(dir);
  for (const mode of ['direct', 'bridge']) {
    requested.clear();
    const work = join(scratch, id + '-' + mode);
    await mkdir(work);
    const config = {
      executionId: randomBytes(16).toString('hex'),
      blenderExecutable,
      assetsDirectory: renderer,
      enabled: true,
      bridgeTokenFile: tokenFile,
      bridgeUrl: mode === 'bridge' ? 'http://127.0.0.1:' + port : '',
    };
    const start = performance.now();
    try {
      const pool = id === 'R08' ? { query: async () => ({ rows: [] }) } : db;
      await fs62Renderer.render(
        pool,
        fixedStorage,
        config,
        { modelType: layout.structureOnly ? 'structure' : 'full', layout: structuredClone(layout) },
        work,
        async () => rules,
      );
      const dest = join(dir, mode);
      await mkdir(dest);
      const outputs = layout.structureOnly ? ['structure.glb'] : ['model.glb', 'front.png', 'left.png', 'right.png'];
      if (layout.promotionVersion === 2) {
        await readSupplements(work, { execution: config.executionId, id, designId: id, revision: 1 }, new AbortController().signal);
        outputs.push(...supplementKinds.map(kind => kind + '.png'), 'manifest.json');
      }
      for (const name of outputs)
        await copyFile(join(work, name), join(dest, name));
      result.modes[mode] = {
        ms: Math.round(performance.now() - start),
        assetHashes: [...requested].sort(),
      };
    } catch (e) {
      result.modes[mode] = { error: /^[A-Z0-9_]+$/.test(e.code || e.message) ? e.code || e.message : e.name };
      if (id !== 'R08') process.exitCode = 1;
    } finally {
      await rm(work, { recursive: true, force: true });
    }
    console.log(id, mode, result.modes[mode].error ?? result.modes[mode].ms + 'ms');
    await writeFile(join(dir, 'summary.json'), JSON.stringify(result, null, 2));
  }
  if (id === 'R08' || Object.values(result.modes).every(mode => !mode.error)) {
    const report = await compare(dir);
    console.log(id, report.pass ? 'PASS' : 'DIFFERENCE');
    if (!report.pass) process.exitCode = 1;
  }
}
const bridge = startBridge();
try {
  await once(bridge.stdout, 'data', { signal: AbortSignal.timeout(8000) });
  const ids = process.argv.length === 2 ? ['R07', 'R01'] : [...new Set(process.argv.slice(2))];
  if (ids.includes('R05') || ids.includes('R10')) {
    const { rows } = await db.query(`SELECT id AS "modelId",kind,width_mm AS width,depth_mm AS depth,height_mm AS height
      FROM design_fixtures WHERE enabled AND blend_key IS NOT NULL AND width_mm<=1800 AND depth_mm<=1800 AND height_mm<=2400 ORDER BY id LIMIT 2`);
    if (rows.length !== 2) throw new Error('R05 and R10 require two available fixtures');
    samples.R05 = {
      ...sample,
      width: 6000,
      walls: [wall(5952)],
      fixtures: rows.map((item, i) => ({ ...item, x: 300 + 3000 * i, y: 300, name: 'Fixture ' + i, angle: 0 })),
    };
    samples.R10 = { ...samples.R05, walls: [wall(5952), samples.R03.walls[1]], promotionVersion: 2 };
  }
  for (const id of ids) {
    if (!/^R(?:0[1-9]|10)$/.test(id)) throw new Error('Expected R01 to R10');
    await run(id, samples[id]);
  }
} finally {
  bridge.kill();
  if (bridge.exitCode === null && !bridge.signalCode) await once(bridge, 'exit');
  assets.close();
  await db.end();
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 });
}
