import { spawn } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { supplementKinds } from '../../models/supplements.js';
import sharp from 'sharp';
import { checkModel } from '../../../../infra/glb.js';
import type { RenderConfig } from '../../models/types.js';

function failure(code: string, retryable = false, restart = false) {
  return Object.assign(new Error(code), { code, retryable, restart });
}
function outputs(structureOnly: boolean, supplements = false) {
  if (!structureOnly && supplements)
    return ['model.glb', 'front.png', 'left.png', 'right.png', ...supplementKinds.map(kind => kind + '.png'), 'manifest.json'];
  return structureOnly ? ['structure.glb'] : ['model.glb', 'front.png', 'left.png', 'right.png'];
}
function maxSize(name: string) {
  if (name === 'manifest.json') return 65536;
  return (name.endsWith('.glb') ? 256 : 32) * 1024 * 1024;
}
async function validateOutput(name: string, data: Buffer) {
  try {
    if (name === 'manifest.json') {
      JSON.parse(data.toString());
      return;
    }
    if (name.endsWith('.glb')) return checkModel(data);
    const image = sharp(data, { failOn: 'warning', limitInputPixels: 64_000_000 });
    if ((await image.metadata()).format !== 'png') throw new Error();
    await image.stats();
  } catch {
    throw failure('FS62_RENDER_OUTPUT_INVALID');
  }
}

// Only HTTP failures are classified here. Disk and input errors must not consume network retries.
async function request<T>(
  url: string,
  signal: AbortSignal,
  timeout: number,
  options: RequestInit,
  read: (response: Response) => Promise<T>,
  allowMissing = false,
) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  try {
    const response = await fetch(url, { ...options, signal: deadline, redirect: 'error' });
    if (!response.ok && !(allowMissing && response.status === 404)) {
      await response.body?.cancel();
      const status = response.status;
      if (status === 429 && options.method === 'POST') throw failure('FS62_RENDER_BUSY');
      const code = options.headers ? 'FS62_RENDER_BRIDGE_HTTP_' + status : 'FS62_BLEND_DOWNLOAD_FAILED';
      throw failure(code, [408, 429, 500, 502, 503, 504].includes(status));
    }
    return await read(response);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && 'retryable' in error) throw error;
    if (error instanceof SyntaxError) throw failure('FS62_RENDER_BRIDGE_INVALID_JOB');
    throw failure(deadline.aborted ? 'FS62_RENDER_NETWORK_TIMEOUT' : 'FS62_RENDER_NETWORK_ERROR', true);
  }
}

export function fetchRenderAsset(url: string, signal: AbortSignal, headers?: Record<string, string>, limit = 100 * 1024 * 1024) {
  return request(url, signal, 60_000, { headers }, async response => {
    if (!response.body) throw failure('FS62_RENDER_OUTPUT_INVALID');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) throw failure('FS62_RENDER_ASSET_TOO_LARGE');
        chunks.push(value);
      }
      return Buffer.concat(chunks, size);
    } finally {
      await reader.cancel().catch(() => {});
    }
  });
}

type Status = { id?: string; state?: string; errorCode?: string };
export async function renderViaBridge(config: RenderConfig, work: string, structureOnly: boolean, prepare: () => Promise<object>) {
  const signal = config.signal ?? AbortSignal.timeout(config.timeoutMs ?? 1_200_000);
  const token = (await readFile(config.bridgeTokenFile, { encoding: 'utf8', signal })).trim();
  if (!token) throw failure('FS62_RENDER_BRIDGE_TOKEN_MISSING');
  const base = config.bridgeUrl.replace(/\/$/, '');
  const headers = { Authorization: `Bearer ${token}` };
  const invalid = () => failure('FS62_RENDER_BRIDGE_INVALID_JOB');
  let id = config.executionId;
  if (id !== undefined && !/^[0-9a-f]{32}$/.test(id)) throw invalid();
  const endpoint = () => `${base}/jobs/${id}`;
  const query = () =>
    request(
      endpoint(),
      signal,
      10_000,
      { headers },
      async response => {
        if (response.status === 404) {
          await response.body?.cancel();
          return null;
        }
        const status: Status = await response.json();
        if (
          !status ||
          (status.id !== undefined && status.id !== id) ||
          !['running', 'queued', 'done', 'error'].includes(status.state ?? '')
        )
          throw invalid();
        return status;
      },
      true,
    );
  try {
    // Reattach before resolving new signed URLs or touching mutable resource configuration.
    let status = config.resume && id ? await query() : null;
    if (!status) {
      const body = JSON.stringify(await prepare());
      const created = await request(
        `${base}/render`,
        signal,
        15_000,
        {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json', ...(id ? { 'x-execution-id': id } : {}) },
          body,
        },
        async response => (await response.json()) as { id?: string },
      );
      if (typeof created?.id !== 'string' || !/^[0-9a-f]{32}$/.test(created.id) || (id && created.id !== id)) throw invalid();
      id = created.id;
    }
    while (status?.state !== 'done') {
      if (status?.state === 'error') {
        const code =
          typeof status.errorCode === 'string' && /^FS62_[A-Z0-9_]{1,80}$/.test(status.errorCode) ? status.errorCode : 'FS62_RENDER_FAILED';
        const restart = ['FS62_RENDER_INTERRUPTED', 'FS62_RENDER_DOWNLOAD_TRANSIENT'].includes(code);
        throw failure(code, restart, restart);
      }
      await sleep(1500, undefined, { signal });
      status = await query();
      // Keep the same key on a lost status. The next delivery will check again before resubmission.
      if (!status) throw failure('FS62_RENDER_BRIDGE_JOB_MISSING', true);
    }
    for (const name of outputs(structureOnly, config.supplements)) {
      const data = await fetchRenderAsset(endpoint() + '/' + name, signal, headers, maxSize(name));
      await validateOutput(name, data);
      await writeFile(join(work, name), data, { signal });
    }
  } catch (error) {
    // A lease handoff must leave the original render alive for the next owner.
    if (signal.aborted && signal.reason?.name === 'TimeoutError') {
      if (id)
        await fetch(endpoint(), { method: 'DELETE', headers, signal: AbortSignal.timeout(5000), redirect: 'error' })
          .then(res => res.body?.cancel())
          .catch(() => {});
      throw failure('FS62_RENDER_TIMEOUT');
    }
    signal.throwIfAborted();
    throw error;
  }
}

export async function renderDirect(config: RenderConfig, work: string, scene: string, structureOnly: boolean) {
  const signal = AbortSignal.any([...(config.signal ? [config.signal] : []), AbortSignal.timeout(config.processTimeoutMs ?? 900_000)]);
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const script = join(config.assetsDirectory, 'render_layout_server.py');
    const child = spawn(
      config.blenderExecutable,
      ['--background', scene, '--disable-autoexec', '--python-exit-code', '1', '--python', script, '--', work],
      { cwd: config.assetsDirectory, stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' },
    );
    const stop = () => {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        killer.once('error', () => child.kill());
        killer.once('exit', code => {
          if (code !== 0) child.kill();
        });
      } else {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    };
    signal.addEventListener('abort', stop, { once: true });
    child.once('error', () => reject(failure('FS62_BLENDER_START_FAILED')));
    child.once('close', code => {
      signal.removeEventListener('abort', stop);
      if (signal.aborted) reject(signal.reason?.name === 'TimeoutError' ? failure('FS62_RENDER_TIMEOUT') : signal.reason);
      else if (code === 0) resolve();
      else reject(failure('FS62_BLENDER_EXIT_' + (code ?? 'UNKNOWN')));
    });
  });
  for (const name of outputs(structureOnly, config.supplements)) {
    const path = join(work, name);
    const file = await stat(path).catch(() => null);
    if (!file?.isFile() || file.size > maxSize(name)) throw failure('FS62_RENDER_OUTPUT_INVALID');
    await validateOutput(name, await readFile(path, { signal: config.signal }));
  }
}
