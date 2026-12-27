import { fork } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual as compareTokens } from 'node:crypto';
import { createServer } from 'node:http';
import { access, constants, lstat, mkdir, open, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const renderer = root;
const previewFiles = ['model.glb', 'front.png', 'left.png', 'right.png'];
const extraImages = ['front-mask.png', 'left-mask.png', 'right-mask.png', 'drawing-top.png', 'drawing-front.png', 'drawing-side.png'];
const outputFiles = new Set(['structure.glb', ...previewFiles, ...extraImages, 'manifest.json']);
const host = process.env.FS62_BRIDGE_HOST || '0.0.0.0';
const port = Number(process.env.FS62_BRIDGE_PORT || 5033);
const tokenFile = resolve(process.env.FS62_BRIDGE_TOKEN_FILE || join(root, '..', '..', '.local', 'fs62-bridge-token'));
const blender = process.env.BLENDER_EXE || process.env.FS62_BLENDER_EXE || 'D:\\Programs\\blender\\blender.exe';
const blenderAvailable = await findBlender();
const jobs = new Map();
const active = new Map();
const metrics = { accepted: 0, replayed: 0, busy: 0, completed: 0, failed: 0, elapsedMs: 0, failures: {} };
const capacity = positiveInteger('BLENDER_MAX_CONCURRENCY', 1, 64);
const processTimeout = positiveInteger('BLENDER_PROCESS_TIMEOUT_MS', 900_000);
const minFreeBytes = positiveInteger('FS62_BRIDGE_MIN_FREE_MB', 512) * 1024 ** 2;
const retentionMs = positiveInteger('FS62_BRIDGE_RETENTION_MS', 30 * 60_000);
const origins = (process.env.FS62_BRIDGE_ASSET_ORIGINS || '').split(',').filter(Boolean).map(url => new URL(url.trim()).origin);
const supervisor = join(root, 'blender-supervisor.mjs');
let shuttingDown = false;
let initialized = false;
let token;

try {
  token = (await readFile(tokenFile, 'utf8')).trim();
} catch {
  throw new Error('FS62 bridge token file is unavailable');
}
if (token.length < 48) throw new Error('FS62 bridge token must contain at least 48 characters');
await access(join(renderer, 'render_layout_server.py'));
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('FS62 bridge port is invalid');
const workRoot = join(resolve(process.env.FS62_BRIDGE_DATA_DIR || tmpdir()), 'fs62-render-bridge-' + port);
await mkdir(workRoot, { recursive: true, mode: 0o700 });
const workspace = await lstat(workRoot);
if (!workspace.isDirectory() || (process.getuid && (workspace.uid !== process.getuid() || (workspace.mode & 0o077)))) {
  throw new Error('FS62 bridge requires a private data directory');
}

function positiveInteger(key, fallback, max = 2_147_483_647) {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error('Invalid ' + key);
  return value;
}

async function ready() {
  if (!initialized || shuttingDown || !blenderAvailable) return false;
  try {
    await access(blenderAvailable, constants.X_OK);
    await access(workRoot, constants.W_OK);
    await Promise.all([supervisor, ...['render_layout_server', 'render_layout', 'render_supplements', 'layout_model', 'layout_bom', 'fixture_catalog']
      .map(script => join(renderer, script + '.py'))].map(path => access(path)));
    const disk = await statfs(workRoot);
    return disk.bavail * disk.bsize >= minFreeBytes;
  } catch {
    return false;
  }
}

async function findBlender() {
  const extensions = process.platform === 'win32' ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  const fromPath = process.env.PATH.split(delimiter).flatMap(directory => extensions.map(extension => join(directory, 'blender' + extension)));
  const candidates = isAbsolute(blender)
    ? [blender, ...fromPath]
    : process.env.PATH.split(delimiter).flatMap(directory => extensions.map(extension => join(directory, `${blender}${extension}`)));
  for (const candidate of candidates) {
    try {
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return '';
}

function respond(response, status, body, contentType = 'application/json; charset=utf-8') {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  response.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(data);
}

function authorized(request) {
  const supplied = request.headers.authorization || '';
  const expected = `Bearer ${token}`;
  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);
  return suppliedBytes.length === expectedBytes.length && compareTokens(suppliedBytes, expectedBytes);
}

async function readJson(request) {
  const declaredLength = Number(request.headers['content-length'] || 0);
  if (!Number.isSafeInteger(declaredLength) || declaredLength <= 0 || declaredLength > 12_000_000)
    throw new Error('INVALID_REQUEST_SIZE');

  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 12_000_000) throw new Error('INVALID_REQUEST_SIZE');
    chunks.push(chunk);
  }
  if (size !== declaredLength) throw new Error('INVALID_REQUEST_SIZE');
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function normalizeRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !body.layout || typeof body.layout !== 'object')
    throw new Error('INVALID_LAYOUT');
  const layout = structuredClone(body.layout);
  if (!Array.isArray(layout.walls) || !Array.isArray(layout.doors) || !Array.isArray(layout.columns) || !Array.isArray(layout.fixtures))
    throw new Error('INVALID_LAYOUT');

  // The common Python entrypoint expands doors and applies finishes in both modes.
  for (const door of layout.doors) {
    if (!door || typeof door.name !== 'string' || !Number.isFinite(door.x) || !Number.isFinite(door.y) || !Number.isInteger(door.height))
      throw new Error('INVALID_LAYOUT');
  }
  if (!layout.walls.length && !layout.columns.length && !layout.doors.length) throw new Error('INVALID_LAYOUT');

  const artworkFiles = body.artworkFiles ?? {};
  const previewFaces = body.preview_faces ?? {};
  if (!artworkFiles || typeof artworkFiles !== 'object' || Array.isArray(artworkFiles) || Object.keys(artworkFiles).length > 56)
    throw new Error('INVALID_ARTWORK');
  if (!previewFaces || typeof previewFaces !== 'object' || Array.isArray(previewFaces)) throw new Error('INVALID_ARTWORK');

  const files = {};
  for (const [face, encoded] of Object.entries(artworkFiles)) {
    if (!/^w\d{1,2}-(?:front|back)$/.test(face) || typeof encoded !== 'string' || encoded.length > 8_000_000 ||
      encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
      throw new Error('INVALID_ARTWORK');
    files[face] = encoded;
  }
  for (const [face, label] of Object.entries(previewFaces)) {
    if (!/^w\d{1,2}-(?:front|back)$/.test(face) || typeof label !== 'string' || label.length > 200)
      throw new Error('INVALID_ARTWORK');
  }

  const blendUrls = body.blendUrls ?? {};
  if (typeof blendUrls !== 'object' || Array.isArray(blendUrls)) throw new Error('INVALID_BLEND_URLS');
  for (const [modelId, url] of Object.entries(blendUrls)) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(modelId) || typeof url !== 'string' || !validAssetUrl(url))
      throw new Error('INVALID_BLEND_URLS');
  }

  const rendererAssets = body.rendererAssets ?? {};
  if (!rendererAssets || typeof rendererAssets !== 'object' || Array.isArray(rendererAssets)) throw new Error('INVALID_RENDERER_ASSETS');
  for (const [key, url] of Object.entries(rendererAssets)) {
    if (!/^(?:scene|parts-library|stl:[A-Za-z0-9_-]+)$/.test(key) || typeof url !== 'string' || !validAssetUrl(url))
      throw new Error('INVALID_RENDERER_ASSETS');
  }
  const fixtureModels = body.fixtureModels ?? [];
  if (!Array.isArray(fixtureModels)) throw new Error('INVALID_FIXTURE_MODELS');

  return { layout, files, previewFaces, structureOnly: body.structureOnly === true, blendUrls, rendererAssets, fixtureModels,
    ...(body.supplements === true && body.structureOnly !== true ? { supplements: true } : {}) };
}

function validAssetUrl(value) {
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
    (!origins.length || origins.includes(url.origin));
}

function fingerprint(normalized) {
  // S3 signatures change between retries. The identity is the object path.
  const assets = items => Object.entries(items).map(([key, value]) => {
    const url = new URL(value);
    return [key, url.origin + url.pathname];
  }).sort();
  const data = { ...normalized, blendUrls: assets(normalized.blendUrls), rendererAssets: assets(normalized.rendererAssets) };
  const canonical = JSON.stringify(data, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
  return createHash('sha256').update(canonical).digest('hex');
}

async function download(url, path, signal, fixture = false) {
  const limit = (fixture ? 20 : 50) * 1024 ** 2;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  const response = await fetch(url, { signal: deadline, redirect: 'manual' })
    .catch(() => { throw new Error('FS62_RENDER_DOWNLOAD_TRANSIENT'); });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    if ([408, 429, 500, 502, 503, 504].includes(response.status)) throw new Error('FS62_RENDER_DOWNLOAD_TRANSIENT');
    throw new Error(fixture ? 'FS62_BLEND_DOWNLOAD_FAILED' : 'FS62_RENDERER_ASSET_DOWNLOAD_FAILED');
  }
  const file = await open(path, 'wx');
  let size = 0;
  try {
    for await (const bytes of response.body) {
      size += bytes.length;
      if (size > limit) throw new Error('FS62_RENDER_ASSET_TOO_LARGE');
      await file.writeFile(bytes);
    }
    if (size < (fixture ? 12 : 1)) throw new Error(fixture ? 'FS62_BLEND_INVALID' : 'FS62_RENDERER_ASSET_INVALID');
  } catch (error) {
    if (deadline.aborted || error instanceof TypeError) throw new Error('FS62_RENDER_DOWNLOAD_TRANSIENT');
    throw error;
  } finally {
    await file.close();
  }
}

function runBlender(directory, signal) {
  signal.throwIfAborted();
  return new Promise((resolveRun, reject) => {
    const child = fork(supervisor, [blenderAvailable, join(renderer, 'render_layout_server.py'), directory, String(processTimeout)],
      { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
    const abort = () => { if (child.connected) child.send('cancel', () => {}); };
    signal.addEventListener('abort', abort, { once: true });
    let failure = 'FS62_RENDER_INTERRUPTED';
    child.once('message', result => { failure = result.errorCode; });
    child.once('error', () => reject(new Error('FS62_BLENDER_START_FAILED')));
    child.once('exit', () => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(signal.reason);
      else if (failure) reject(new Error(failure));
      else resolveRun();
    });
  });
}

function publicJob({ id, state, images, startedAt, updatedAt, error, errorCode }) {
  return { id, state, images, startedAt, updatedAt, error, errorCode };
}

async function persist(job) {
  const directory = join(workRoot, job.id);
  const staging = join(directory, 'status.tmp');
  await writeFile(staging, JSON.stringify({ ...publicJob(job), fingerprint: job.fingerprint }));
  await rename(staging, join(directory, 'status.json'));
}

async function render(job, normalized, signal) {
  const directory = join(workRoot, job.id);
  try {
    const artwork = {};
    for (const [face, encoded] of Object.entries(normalized.files)) {
      signal.throwIfAborted();
      const path = join(directory, `${face}.jpg`);
      const image = Buffer.from(encoded, 'base64');
      if (!image.length || image.length > 4_000_000) throw new Error('INVALID_ARTWORK');
      await writeFile(path, image, { flag: 'wx' });
      artwork[face] = path;
    }

    // 下载 S3 blend 文件到 job 目录
    const blendAssets = {};
    for (const [modelId, url] of Object.entries(normalized.blendUrls ?? {})) {
      signal.throwIfAborted();
      const blendPath = join(directory, 'fixture-' + modelId + '.blend');
      await download(url, blendPath, signal, true);
      const fixture = normalized.layout.fixtures.find(f => f.modelId === modelId);
      blendAssets[modelId] = { path: blendPath, height: fixture?.height ?? 1000, name: fixture?.name ?? modelId };
    }

    const rendererAssets = {};
    for (const [key, url] of Object.entries(normalized.rendererAssets ?? {})) {
      signal.throwIfAborted();
      const filename = key.startsWith('stl:') ? key.slice(4) + '.STL' : key + '.blend';
      const assetPath = join(directory, filename);
      await download(url, assetPath, signal);
      rendererAssets[key] = assetPath;
    }
    if (!rendererAssets.scene || !rendererAssets['parts-library']) throw new Error('FS62_RENDERER_ASSETS_MISSING');
    const config = {
      layout: normalized.layout,
      structure: normalized.structureOnly,
      ...(normalized.supplements ? { supplements: true, executionId: job.id } : {}),
      preview_faces: normalized.previewFaces,
      artwork: Object.keys(artwork).length ? { files: artwork } : null,
      renderer_assets: rendererAssets,
      fixture_models: normalized.fixtureModels,
      ...(Object.keys(blendAssets).length ? { blend_assets: blendAssets } : {}),
    };
    await writeFile(join(directory, 'config.json'), JSON.stringify(config), { flag: 'wx' });
    signal.throwIfAborted();
    await runBlender(directory, signal);
    const files = normalized.structureOnly ? ['structure.glb'] : previewFiles;
    for (const filename of files) await validateOutput(join(directory, filename));
    if (normalized.supplements) {
      for (const filename of extraImages) await validateOutput(join(directory, filename));
      const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
      if (manifest.version !== 1 || manifest.executionId !== job.id ||
        [...previewFiles.slice(1), ...extraImages].some(name => !manifest.files?.[name]))
        throw new Error('FS62_RENDER_OUTPUT_INVALID');
    }
    signal.throwIfAborted();
    job.state = 'done';
  } catch (error) {
    const code = (signal.reason ?? error)?.message;
    job.state = 'error';
    job.error = 'FS62_RENDER_FAILED';
    job.errorCode = /^FS62_[A-Z0-9_]+$/.test(code) ? code : 'FS62_RENDER_FAILED';
    console.error('FS62 render failed', job.id, job.errorCode);
  }
  job.updatedAt = Date.now();
  metrics.elapsedMs += job.updatedAt - job.startedAt;
  if (job.state === 'done') metrics.completed++;
  else {
    metrics.failed++;
    metrics.failures[job.errorCode] = (metrics.failures[job.errorCode] || 0) + 1;
  }
  try {
    await persist(job);
  } finally {
    await cleanupInputs(job);
  }
}

async function validateOutput(path) {
  const file = await open(path, 'r').catch(() => { throw new Error('FS62_RENDER_OUTPUT_INVALID'); });
  try {
    const header = Buffer.alloc(24);
    const { bytesRead } = await file.read(header);
    const { size } = await file.stat();
    const valid = path.endsWith('.glb')
      ? header.toString('ascii', 0, 4) === 'glTF' && header.readUInt32LE(4) === 2 && header.readUInt32LE(8) === size
      : header.toString('hex', 0, 8) === '89504e470d0a1a0a' && header.readUInt32BE(16) && header.readUInt32BE(20);
    if (bytesRead !== header.length || !valid) throw new Error('FS62_RENDER_OUTPUT_INVALID');
  } finally {
    await file.close();
  }
}

async function cleanupInputs(job) {
  const directory = join(workRoot, job.id);
  for (const file of await readdir(directory)) {
    if (file === 'status.json') continue;
    if (job.state === 'done' && outputFiles.has(file)) continue;
    await rm(join(directory, file), { recursive: true, force: true });
  }
}

async function restore() {
  for (const entry of await readdir(workRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9]{32}$/.test(entry.name)) continue;
    const directory = join(workRoot, entry.name);
    let job;
    try {
      job = JSON.parse(await readFile(join(directory, 'status.json'), 'utf8'));
      if (job.id !== entry.name || !['running', 'done', 'error'].includes(job.state)) throw new Error();
    } catch {
      // No acknowledged render starts before status.json is committed.
      console.error('FS62 bridge skipped invalid index', entry.name);
      continue;
    }
    if (job.state === 'running') {
      Object.assign(job, { state: 'error', error: 'FS62_RENDER_FAILED', errorCode: 'FS62_RENDER_INTERRUPTED', updatedAt: Date.now() });
      await persist(job);
    }
    jobs.set(job.id, job);
    await cleanupInputs(job).catch(() => console.error('FS62 bridge cleanup failed', job.id));
  }
  pruneJobs();
  initialized = true;
}

function pruneJobs() {
  for (const [id, job] of jobs) {
    if (job.pruning || active.has(id) || Date.now() - job.updatedAt <= retentionMs) continue;
    job.pruning = true;
    void rm(join(workRoot, id), { recursive: true, force: true })
      .then(() => jobs.delete(id))
      .catch(() => { job.pruning = false; });
  }
}

const cleanupTimer = setInterval(pruneJobs, 60_000);
cleanupTimer.unref();

async function submit(request, response) {
  const id = request.headers['x-execution-id'] ?? randomBytes(16).toString('hex');
  if (!/^[a-f0-9]{32}$/.test(id)) return respond(response, 422, { error: 'Invalid execution id' });
  if (!request.headers['content-type']?.toLowerCase().startsWith('application/json'))
    return respond(response, 415, { error: 'Expected application/json' });
  let normalized;
  try {
    normalized = normalizeRequest(await readJson(request));
  } catch {
    return respond(response, 422, { error: 'Invalid FS62 render request' });
  }
  const hash = fingerprint(normalized);
  const available = await ready();
  const existing = jobs.get(id);
  if (existing) {
    if (existing.pruning || shuttingDown) return respond(response, 503, { error: 'Unavailable' });
    if (existing.fingerprint !== hash) return respond(response, 409, { error: 'Execution id conflict' });
    await active.get(id)?.accepted;
    metrics.replayed++;
    return respond(response, 202, { id });
  }
  if (!available || shuttingDown) return respond(response, 503, { error: 'Blender renderer is unavailable' });
  if (active.size >= capacity) {
    metrics.busy++;
    return respond(response, 429, { error: 'Render capacity exhausted' });
  }
  const now = Date.now();
  const job = { id, state: 'running', images: {}, startedAt: now, updatedAt: now, fingerprint: hash };
  const controller = new AbortController();
  const accepted = mkdir(join(workRoot, id), { mode: 0o700 }).then(() => persist(job));
  const entry = { controller, accepted };
  jobs.set(id, job);
  active.set(id, entry);
  entry.work = accepted.then(async () => {
    metrics.accepted++;
    await render(job, normalized, controller.signal);
  }, () => { jobs.delete(id); })
    .catch(() => console.error('FS62 bridge persistence or cleanup failed', id))
    .finally(() => active.delete(id));
  await accepted;
  return respond(response, 202, { id });
}

async function handle(request, response) {
  if (!authorized(request)) return respond(response, 401, { error: 'Unauthorized' });
  const path = new URL(request.url || '/', 'http://localhost').pathname;
  if (request.method === 'GET' && path === '/health/live') return respond(response, 200, { live: true });
  if (!initialized || shuttingDown) return respond(response, 503, { error: 'Unavailable' });
  if (request.method === 'GET' && ['/health', '/health/ready'].includes(path)) {
    const available = await ready();
    return respond(response, available || path === '/health' ? 200 : 503, { service: 'FS62-render-bridge', available });
  }
  if (request.method === 'GET' && ['/capacity', '/metrics'].includes(path)) {
    const load = { capacity, active: active.size, free: capacity - active.size };
    return respond(response, 200, path === '/metrics' ? { ...load, ...metrics } : load);
  }
  if (request.method === 'POST' && path === '/render') return submit(request, response);
  if (request.method === 'DELETE' && /^\/jobs\/[a-f0-9]{32}$/.test(path)) {
    const id = path.slice(6);
    const job = jobs.get(id);
    if (!job) return respond(response, 404, { error: 'Render job not found' });
    const entry = active.get(id);
    entry?.controller.abort(new Error('FS62_RENDER_CANCELLED'));
    await entry?.work;
    return respond(response, 200, publicJob(job));
  }

  if (request.method === 'GET') {
    const match = /^\/jobs\/([0-9a-f]{32})(?:\/([^/]+))?$/.exec(path);
    if (!match) return respond(response, 404, { error: 'Not found' });
    const [, id, filename] = match;
    if (filename && !outputFiles.has(filename)) return respond(response, 404, { error: 'Not found' });
    const job = jobs.get(id);
    if (!job) return respond(response, 404, { error: 'Render job not found' });
    if (!filename) {
      return respond(response, 200, publicJob(job));
    }
    if (job.state !== 'done') return respond(response, 409, { error: 'Render output is not ready' });
    try {
      const contentType = filename === 'manifest.json' ? 'application/json' : filename.endsWith('.glb') ? 'model/gltf-binary' : 'image/png';
      return respond(response, 200, await readFile(join(workRoot, id, filename)), contentType);
    } catch {
      return respond(response, 404, { error: 'Render output is unavailable' });
    }
  }
  return respond(response, 404, { error: 'Not found' });
}

const server = createServer((request, response) => {
  void handle(request, response).catch(() => {
    if (!response.headersSent) respond(response, 500, { error: 'Internal server error' });
    else response.destroy();
  });
});

server.listen(port, host, async () => {
  await restore();
  console.log('FS62 Blender bridge listening on ' + host + ':' + port);
});

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(cleanupTimer);
  for (const entry of active.values()) entry.controller.abort(new Error('FS62_RENDER_INTERRUPTED'));
  await new Promise(resolveClose => server.close(resolveClose));
  await Promise.all([...active.values()].map(entry => entry.work));
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
