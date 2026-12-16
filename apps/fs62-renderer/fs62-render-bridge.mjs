import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual as compareTokens } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { createServer } from 'node:http';
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const renderer = root;
const host = process.env.FS62_BRIDGE_HOST || '0.0.0.0';
const port = Number(process.env.FS62_BRIDGE_PORT || 5033);
const tokenFile = resolve(process.env.FS62_BRIDGE_TOKEN_FILE || join(root, '..', '..', '.local', 'fs62-bridge-token'));
const blender = process.env.BLENDER_EXE || process.env.FS62_BLENDER_EXE || 'D:\\Programs\\blender\\blender.exe';
const blenderAvailable = await findBlender();
const jobs = new Map();
const queue = [];
let rendering = false;
let shuttingDown = false;
let queueWork;
let token;

try {
  token = (await readFile(tokenFile, 'utf8')).trim();
} catch {
  throw new Error('FS62 bridge token file is unavailable');
}
if (token.length < 48) throw new Error('FS62 bridge token must contain at least 48 characters');
await access(join(renderer, 'render_layout_server.py'));
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('FS62 bridge port is invalid');
const workRoot = await mkdtemp(join(tmpdir(), 'fs62-render-bridge-'));

async function findBlender() {
  const extensions = process.platform === 'win32' ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  const fromPath = process.env.PATH.split(delimiter).flatMap(directory => extensions.map(extension => join(directory, 'blender' + extension)));
  const candidates = isAbsolute(blender)
    ? [blender, ...fromPath]
    : process.env.PATH.split(delimiter).flatMap(directory => extensions.map(extension => join(directory, `${blender}${extension}`)));
  for (const candidate of candidates) {
    try {
      await access(candidate);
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

  for (const [index, door] of layout.doors.entries()) {
    if (!door || typeof door.name !== 'string' || !Number.isFinite(door.x) || !Number.isFinite(door.y) || !Number.isInteger(door.height))
      throw new Error('INVALID_LAYOUT');
    layout.walls.push({
      id: `door-${index + 1}`,
      name: door.name,
      x: door.x,
      y: door.y,
      length: 992,
      thickness: 62,
      angle: door.angle ?? 0,
      finish: 'bare',
      doorSku: `FS62-992x${door.height}M`,
      height: door.height,
    });
  }
  delete layout.doors;
  for (const wall of layout.walls) wall.finish = wall.bare ? 'bare' : 'purple';
  if (!layout.walls.length && !layout.columns.length) throw new Error('INVALID_LAYOUT');

  const artworkFiles = body.artworkFiles ?? {};
  const previewFaces = body.preview_faces ?? {};
  if (!artworkFiles || typeof artworkFiles !== 'object' || Array.isArray(artworkFiles) || Object.keys(artworkFiles).length > 56)
    throw new Error('INVALID_ARTWORK');
  if (!previewFaces || typeof previewFaces !== 'object' || Array.isArray(previewFaces)) throw new Error('INVALID_ARTWORK');

  const files = {};
  for (const [face, encoded] of Object.entries(artworkFiles)) {
    if (!/^w\d{1,2}-(?:front|back)$/.test(face) || typeof encoded !== 'string' || encoded.length > 8_000_000 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))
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
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(modelId) || typeof url !== 'string' || !/^https?:\/\//.test(url))
      throw new Error('INVALID_BLEND_URLS');
  }

  const rendererAssets = body.rendererAssets ?? {};
  if (!rendererAssets || typeof rendererAssets !== 'object' || Array.isArray(rendererAssets)) throw new Error('INVALID_RENDERER_ASSETS');
  for (const [key, url] of Object.entries(rendererAssets)) {
    if (!/^(?:scene|parts-library|stl:[A-Za-z0-9_-]+)$/.test(key) || typeof url !== 'string' || !/^https?:\/\//.test(url))
      throw new Error('INVALID_RENDERER_ASSETS');
  }
  const fixtureModels = body.fixtureModels ?? [];
  if (!Array.isArray(fixtureModels)) throw new Error('INVALID_FIXTURE_MODELS');

  return { layout, files, previewFaces, structureOnly: body.structureOnly === true, blendUrls, rendererAssets, fixtureModels };
}

function runBlender(child, job) {
  return new Promise((resolveRun, rejectRun) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      job.errorCode = 'FS62_RENDER_TIMEOUT';
      terminateBlender(child);
    }, 900_000);

    child.once('error', error => {
      clearTimeout(timer);
      job.errorCode = 'FS62_BLENDER_START_FAILED';
      rejectRun(Object.assign(error, { code: 'FS62_BLENDER_START_FAILED' }));
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) rejectRun(new Error('FS62_RENDER_TIMEOUT'));
      else if (code === 0) resolveRun();
      else {
        job.errorCode = `FS62_BLENDER_EXIT_${code ?? signal ?? 'UNKNOWN'}`;
        rejectRun(new Error(job.errorCode));
      }
    });
  });
}

function terminateBlender(child) {
  if (process.platform !== 'win32' || !child.pid) {
    child.kill();
    return;
  }
  const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  killer.once('error', () => child.kill());
}

async function render(jobId, normalized) {
  const job = jobs.get(jobId);
  const directory = join(workRoot, jobId);
  job.state = 'running';
  try {
    await mkdir(directory);
    const artwork = {};
    for (const [face, encoded] of Object.entries(normalized.files)) {
      if (shuttingDown) throw new Error('FS62_BRIDGE_SHUTTING_DOWN');
      const path = join(directory, `${face}.jpg`);
      const image = Buffer.from(encoded, 'base64');
      if (!image.length || image.length > 4_000_000) throw new Error('INVALID_ARTWORK');
      await writeFile(path, image, { flag: 'wx' });
      artwork[face] = path;
    }

    // 下载 S3 blend 文件到 job 目录
    const blendAssets = {};
    for (const [modelId, url] of Object.entries(normalized.blendUrls ?? {})) {
      if (shuttingDown) throw new Error('FS62_BRIDGE_SHUTTING_DOWN');
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error('FS62_BLEND_DOWNLOAD_FAILED');
      const data = Buffer.from(await response.arrayBuffer());
      if (data.length < 12) throw new Error('FS62_BLEND_INVALID');
      const blendPath = join(directory, `${modelId}.blend`);
      await writeFile(blendPath, data, { flag: 'wx' });
      const fixture = normalized.layout.fixtures.find(f => f.modelId === modelId);
      blendAssets[modelId] = { path: blendPath, height: fixture?.height ?? 1000, name: fixture?.name ?? modelId };
    }

    const rendererAssets = {};
    for (const [key, url] of Object.entries(normalized.rendererAssets ?? {})) {
      rendererAssets[key] = url;
      if (key.startsWith('stl:')) continue;
      if (shuttingDown) throw new Error('FS62_BRIDGE_SHUTTING_DOWN');
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error('FS62_RENDERER_ASSET_DOWNLOAD_FAILED');
      const data = Buffer.from(await response.arrayBuffer());
      if (!data.length) throw new Error('FS62_RENDERER_ASSET_INVALID');
      const filename = key === 'scene' ? 'scene.blend' : key === 'parts-library' ? 'parts-library.blend' : `${key.slice(4)}.STL`;
      const assetPath = join(directory, filename);
      await writeFile(assetPath, data, { flag: 'wx' });
      rendererAssets[key] = assetPath;
    }
    if (!rendererAssets.scene || !rendererAssets['parts-library']) throw new Error('FS62_RENDERER_ASSETS_MISSING');
    const fixtureModels = {};
    for (const fixture of normalized.fixtureModels ?? []) {
      if (!fixture.modelId) continue;
      const blendAsset = blendAssets[fixture.modelId];
      if (!blendAsset) continue;
      fixtureModels[fixture.modelId] = {
        id: fixture.modelId,
        kind: fixture.kind ?? 'other',
        name: fixture.name ?? fixture.modelId,
        width: fixture.width,
        depth: fixture.depth,
        height: fixture.height ?? blendAsset.height ?? 1000,
        path: blendAsset.path,
      };
    }
    const config = {
      layout: normalized.layout,
      structure: normalized.structureOnly,
      preview_faces: normalized.previewFaces,
      artwork: Object.keys(artwork).length ? { files: artwork } : null,
      renderer_assets: rendererAssets,
      fixture_models: fixtureModels,
      ...(Object.keys(blendAssets).length ? { blend_assets: blendAssets } : {}),
    };
    await writeFile(join(directory, 'config.json'), JSON.stringify(config), { flag: 'wx' });
    if (shuttingDown) throw new Error('FS62_BRIDGE_SHUTTING_DOWN');
    const script = join(renderer, 'render_layout_server.py');
    const logPath = join(directory, 'render.log');
    const log = createWriteStream(logPath, { flags: 'wx' });
    const child = spawn(blenderAvailable, [
      '--background', rendererAssets.scene,
      '--disable-autoexec',
      '--python-exit-code', '1',
      '--python', script,
      '--', directory,
    ], { cwd: renderer, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    job.child = child;
    job.close = new Promise(resolveClose => child.once('close', resolveClose));
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    try {
      await runBlender(child, job);
    } finally {
      log.end();
      await finished(log);
    }
    for (const filename of normalized.structureOnly ? ['structure.glb'] : ['model.glb', 'front.png', 'left.png', 'right.png']) {
      const output = await stat(join(directory, filename));
      if (!output.isFile() || output.size === 0) throw new Error('FS62_RENDER_OUTPUT_INVALID');
    }
    job.state = 'done';
  } catch (error) {
    job.state = 'error';
    job.error = shuttingDown ? 'FS62_RENDER_INTERRUPTED' : 'FS62_RENDER_FAILED';
    job.errorCode = job.errorCode || (error instanceof Error && 'code' in error ? String(error.code) :
      error instanceof Error && /^FS62_[A-Z0-9_]+$/.test(error.message) ? error.message : 'FS62_RENDER_FAILED');
    let diagnostic = '';
    try {
      const log = await readFile(join(directory, 'render.log'), 'utf8');
      diagnostic = log.split(/\r?\n/).filter(Boolean).slice(-12).join('\n');
    } catch {
      diagnostic = '';
    }
    console.error(`FS62 render ${jobId} failed (${job.errorCode})${diagnostic ? `\n${diagnostic}` : ''}`);
  } finally {
    delete job.child;
    delete job.close;
    job.updatedAt = Date.now();
  }
}

function pruneJobs() {
  const now = Date.now();
  const finished = [...jobs.entries()].filter(([, job]) => job.state === 'done' || job.state === 'error');
  finished.sort((left, right) => left[1].updatedAt - right[1].updatedAt);
  const expired = finished.filter(([, job]) => now - job.updatedAt > 30 * 60_000);
  const excess = finished.slice(0, Math.max(0, finished.length - 100));
  for (const [id] of new Map([...expired, ...excess])) {
    jobs.delete(id);
    void rm(join(workRoot, id), { recursive: true, force: true });
  }
}

const cleanupTimer = setInterval(pruneJobs, 60_000);
cleanupTimer.unref();

async function processQueue() {
  if (rendering) return;
  rendering = true;
  queueWork = (async () => {
    while (queue.length && !shuttingDown) {
      const next = queue.shift();
      if (next) await render(next.id, next.normalized);
      pruneJobs();
    }
  })();
  try {
    await queueWork;
  } finally {
    queueWork = undefined;
    rendering = false;
    if (queue.length && !shuttingDown) void processQueue();
  }
}

async function handle(request, response) {
  if (!authorized(request)) return respond(response, 401, { error: 'Unauthorized' });
  const path = new URL(request.url || '/', 'http://localhost').pathname;
  if (request.method === 'GET' && path === '/health')
    return respond(response, 200, { service: 'FS62-render-bridge', available: Boolean(blenderAvailable) });

  if (request.method === 'POST' && path === '/render') {
    if (!request.headers['content-type']?.toLowerCase().startsWith('application/json'))
      return respond(response, 415, { error: 'Expected application/json' });
    let normalized;
    try {
      normalized = normalizeRequest(await readJson(request));
    } catch {
      return respond(response, 422, { error: 'Invalid FS62 render request' });
    }
    if (!blenderAvailable) return respond(response, 503, { error: 'Blender renderer is unavailable' });
    const active = [...jobs.values()].filter(job => job.state === 'queued' || job.state === 'running').length;
    if (active >= 12) return respond(response, 429, { error: 'Render queue is full' });
    const id = randomBytes(16).toString('hex');
    jobs.set(id, { id, state: 'queued', images: {}, updatedAt: Date.now() });
    queue.push({ id, normalized });
    void processQueue();
    return respond(response, 202, { id });
  }

  if (request.method === 'GET') {
    const match = /^\/jobs\/([0-9a-f]{32})(?:\/(front\.png|left\.png|right\.png|model\.glb|structure\.glb))?$/.exec(path);
    if (!match) return respond(response, 404, { error: 'Not found' });
    const [, id, filename] = match;
    const job = jobs.get(id);
    if (!job) return respond(response, 404, { error: 'Render job not found' });
    if (!filename) {
      const { child: _child, close: _close, ...publicJob } = job;
      return respond(response, 200, publicJob);
    }
    if (job.state !== 'done') return respond(response, 409, { error: 'Render output is not ready' });
    try {
      const contentType = filename.endsWith('.glb') ? 'model/gltf-binary' : 'image/png';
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

server.listen(port, host, () => console.log(`FS62 Blender bridge listening on ${host}:${port}`));

async function shutdown() {
  shuttingDown = true;
  queue.length = 0;
  clearInterval(cleanupTimer);
  const activeChildren = [...jobs.values()].filter(job => job.child);
  for (const job of activeChildren) terminateBlender(job.child);
  await new Promise(resolveClose => server.close(resolveClose));
  await Promise.all(activeChildren.map(job => job.close));
  await queueWork;
  await rm(workRoot, { recursive: true, force: true });
  process.exit(0);
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
