import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import type pg from 'pg';
import type { Queue } from 'bullmq';
import type { createStorage } from '../../infra/storage.js';
import { calculateFs62Bom, type Fs62Layout } from './bom.js';
import { assertFixtureModelsAvailable, getFixtureBlendUrls } from '../fixture-models/service.js';
import { listFs62RendererAssetObjectKeys, listFs62RendererAssetUrls } from '../fs62-renderer-assets/service.js';

type Storage = Pick<ReturnType<typeof createStorage>, 'putBuffer' | 'deleteObject' | 'signDownload' | 'getBuffer'>;
type RenderConfig = {
  blenderExecutable: string;
  assetsDirectory: string;
  bridgeUrl: string;
  bridgeTokenFile: string;
  enabled: boolean;
};
type Fs62ModelJobStatus = 'pending' | 'queued' | 'running' | 'succeeded' | 'failed';
type RenderLayout = Fs62Layout & {
  structureOnly?: boolean;
  cornerParts?: Record<string, string>;
  connections?: unknown[];
  surfaceOptions?: Record<string, unknown>;
  previewFaces?: Record<string, string>;
  artworkFiles?: Record<string, string>;
};
type ModelJob = {
  id: string;
  userId: string;
  designId: string;
  layout: RenderLayout;
  status: string;
  structureOnly: boolean;
};

const notFound = () => Object.assign(new Error('FS62 model job not found'), { statusCode: 404, reason: 'RESOURCE_NOT_FOUND' });
const unavailable = () =>
  Object.assign(new Error('FS62 Blender renderer is not configured'), { statusCode: 503, reason: 'FS62_RENDERER_UNAVAILABLE' });

function requiredStockCodes(layout: RenderLayout): Set<string> {
  const codes = new Set(
    calculateFs62Bom(layout)
      .rows.map(row => row.sku.replaceAll('×', 'x'))
      .filter(Boolean),
  );
  for (const code of ['FS62-496x496', 'FS62-496x992', 'FS62-992x992', 'FS62-992x2480', 'FS62-AC0001']) codes.add(code);
  for (const door of layout.doors) codes.add(`FS62-992x${door.height}M`);
  for (const wall of layout.walls) for (const arch of wall.arches ?? []) codes.add(`FS62-4Y992×${arch.span}`);
  return codes;
}

async function downloadRendererAssets(storage: Storage, assetKeys: Record<string, string>, work: string) {
  const assetsDirectory = join(work, 'renderer-assets');
  await mkdir(assetsDirectory, { recursive: true });
  const paths: Record<string, string> = {};
  for (const [key, objectKey] of Object.entries(assetKeys)) {
    const filename = key === 'scene' ? 'scene.blend' : key === 'parts-library' ? 'parts-library.blend' : `${key.slice(4)}.STL`;
    const path = join(assetsDirectory, filename);
    const data = await storage.getBuffer(objectKey, 100 * 1024 * 1024);
    if (!data.length) throw Object.assign(new Error('FS62_RENDERER_ASSET_INVALID'), { code: 'FS62_RENDERER_ASSET_INVALID' });
    await writeFile(path, data);
    paths[key] = path;
  }
  return paths;
}

async function renderWithHostBlender(
  config: RenderConfig,
  layout: RenderLayout,
  work: string,
  blendUrls: Record<string, string>,
  rendererAssets: Record<string, string>,
) {
  const token = (await readFile(config.bridgeTokenFile, 'utf8')).trim();
  if (!token) throw new Error('FS62_RENDER_BRIDGE_TOKEN_MISSING');
  const baseUrl = config.bridgeUrl.replace(/\/$/, '');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const response = await fetch(`${baseUrl}/render`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      structureOnly: layout.structureOnly === true,
      layout: {
        width: layout.width,
        depth: layout.depth,
        height: layout.height,
        walls: layout.walls.map(wall => ({ ...wall, finish: wall.bare ? 'bare' : 'purple', arches: wall.arches ?? [] })),
        columns: layout.columns,
        doors: layout.doors,
        fixtures: layout.fixtures.map(fixture => ({ ...fixture, kind: fixture.kind ?? 'other' })),
        ...(layout.cornerParts ? { cornerParts: layout.cornerParts } : {}),
        ...(layout.surfaceOptions ? { surfaceOptions: layout.surfaceOptions } : {}),
      },
      preview_faces: layout.previewFaces ?? {},
      artworkFiles: layout.artworkFiles ?? {},
      ...(Object.keys(blendUrls).length ? { blendUrls } : {}),
      rendererAssets,
      fixtureModels: layout.fixtures,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`FS62_RENDER_BRIDGE_HTTP_${response.status}`);
  const created = (await response.json()) as { id?: unknown };
  if (typeof created.id !== 'string' || !/^[0-9a-f]{32}$/.test(created.id)) throw new Error('FS62_RENDER_BRIDGE_INVALID_JOB');
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    const statusResponse = await fetch(`${baseUrl}/jobs/${created.id}`, { headers, signal: AbortSignal.timeout(10_000) });
    if (!statusResponse.ok) throw new Error(`FS62_RENDER_BRIDGE_HTTP_${statusResponse.status}`);
    const status = (await statusResponse.json()) as { state?: string; error?: string; errorCode?: string };
    if (status.state === 'error') {
      const code = status.errorCode && /^FS62_[A-Z0-9_]+$/.test(status.errorCode) ? status.errorCode : 'FS62_RENDER_FAILED';
      throw Object.assign(new Error('FS62_RENDER_FAILED'), { code });
    }
    if (status.state !== 'done') continue;
    for (const filename of layout.structureOnly ? ['structure.glb'] : ['model.glb', 'front.png', 'left.png', 'right.png']) {
      const asset = await fetch(`${baseUrl}/jobs/${created.id}/${filename}`, { headers, signal: AbortSignal.timeout(60_000) });
      if (!asset.ok) throw new Error(`FS62_RENDER_BRIDGE_HTTP_${asset.status}`);
      await writeFile(join(work, filename), Buffer.from(await asset.arrayBuffer()));
    }
    return;
  }
  throw new Error('FS62_RENDER_BRIDGE_TIMEOUT');
}

export async function createFs62ModelJob(
  pool: pg.Pool,
  userId: string,
  designId: string,
  sourceHash: string,
  layout: RenderLayout,
  config: RenderConfig,
  artwork: { previewFaces: Record<string, string>; artworkFiles: Record<string, string> },
) {
  if (!config.enabled || (!config.bridgeUrl && (!config.blenderExecutable || !config.assetsDirectory))) throw unavailable();
  if (config.bridgeUrl) {
    try {
      const token = (await readFile(config.bridgeTokenFile, 'utf8')).trim();
      if (token.length < 48) throw new Error('Invalid FS62 bridge token');
    } catch {
      throw unavailable();
    }
  }
  if (!layout.walls.length && !layout.columns.length)
    throw Object.assign(new Error('Add a wall or column before generating a model'), { statusCode: 400, reason: 'REQUEST_ERROR' });
  const artworkEntries = Object.entries(artwork.artworkFiles);
  if (
    artworkEntries.length > 56 ||
    artworkEntries.reduce((size, [face, encoded]) => size + face.length + encoded.length, 0) > 10_000_000 ||
    artworkEntries.some(([face, encoded]) => !/^w\d{1,2}-(front|back)$/.test(face) || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) ||
    Object.entries(artwork.previewFaces).some(([face, label]) => !/^w\d{1,2}-(front|back)$/.test(face) || label.length > 200)
  ) {
    throw Object.assign(new Error('Artwork payload is invalid or too large'), { statusCode: 400, reason: 'REQUEST_ERROR' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO fs62_bom_designs(id, user_id) VALUES($1, $2) ON CONFLICT DO NOTHING', [designId, userId]);
    const design = await client.query('SELECT id FROM fs62_bom_designs WHERE id = $1 AND user_id = $2 FOR UPDATE', [designId, userId]);
    if (!design.rowCount) throw notFound();
    let fixtureKinds = new Map<string, string>();
    if (!layout.structureOnly) {
      const fixtureModelIds = layout.fixtures.map(fixture => fixture.modelId).filter((id): id is string => Boolean(id));
      fixtureKinds = await assertFixtureModelsAvailable(client, fixtureModelIds);
    }
    // 框架渲染只依赖结构。画面、展具和设计说明均不参与复用判断，也无需交给渲染器。
    const storedLayout = layout.structureOnly
      ? {
          structureOnly: true,
          width: layout.width,
          depth: layout.depth,
          height: layout.height,
          walls: layout.walls,
          columns: layout.columns,
          doors: layout.doors,
          cornerParts: layout.cornerParts,
          fixtures: [],
        }
      : {
          ...layout,
          structureOnly: false,
          fixtures: layout.fixtures.map(fixture => ({
            ...fixture,
            ...(fixture.modelId && fixtureKinds.has(fixture.modelId) ? { kind: fixtureKinds.get(fixture.modelId)! } : {}),
          })),
          previewFaces: artwork.previewFaces,
          artworkFiles: artwork.artworkFiles,
        };
    const params = [userId, designId, layout.structureOnly === true, sourceHash, JSON.stringify(storedLayout)];
    // sourceHash 用于客户端查找，不能替代对实际渲染输入的校验。仅复用 latest 接口会返回的同一条记录。
    const existing = await client.query<{ id: string; status: Fs62ModelJobStatus; matches: boolean }>(
      `SELECT id, status, layout = $5::jsonb AS matches FROM fs62_model_jobs
       WHERE user_id = $1 AND design_id = $2 AND structure_only = $3 AND source_hash = $4
       ORDER BY created_at DESC, id DESC LIMIT 1`,
      params,
    );
    const latest = existing.rows[0];
    if (latest?.matches && latest.status !== 'failed') {
      await client.query('COMMIT');
      return { id: latest.id, status: latest.status };
    }
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO fs62_model_jobs(user_id, design_id, structure_only, source_hash, layout, content_hash)
       VALUES($1, $2, $3, $4, $5::jsonb, encode(sha256(convert_to($5::jsonb::text, 'UTF8')), 'hex')) RETURNING id`,
      params,
    );
    await client.query('INSERT INTO fs62_model_job_outbox(job_id) VALUES($1)', [rows[0]!.id]);
    await client.query('COMMIT');
    return { id: rows[0]!.id, status: 'pending' };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function getFs62ModelJob(pool: pg.Pool, storage: Storage, id: string, userId?: string) {
  const { rows } = await pool.query<{
    id: string;
    designId: string;
    sourceHash: string;
    status: Fs62ModelJobStatus;
    structureOnly: boolean;
    errorCode: string | null;
    errorMessage: string | null;
    modelKey: string | null;
    previewKeys: Record<string, string> | null;
    createdAt: Date;
    completedAt: Date | null;
  }>(
    `SELECT id, design_id AS "designId", source_hash AS "sourceHash", status, error_code AS "errorCode", error_message AS "errorMessage",
        model_key AS "modelKey", preview_keys AS "previewKeys", structure_only AS "structureOnly", created_at AS "createdAt", completed_at AS "completedAt"
     FROM fs62_model_jobs WHERE id = $1 AND ($2::uuid IS NULL OR user_id = $2)`,
    [id, userId ?? null],
  );
  const job = rows[0];
  if (!job) throw notFound();
  return {
    id: job.id,
    designId: job.designId,
    sourceHash: job.sourceHash,
    status: job.status,
    errorCode: job.errorCode,
    errorMessage: job.errorMessage,
    modelUrl: job.modelKey ? await storage.signDownload(job.modelKey, 900) : null,
    structureOnly: job.structureOnly,
    previews: job.structureOnly
      ? null
      : job.previewKeys
        ? Object.fromEntries(
            await Promise.all(Object.entries(job.previewKeys).map(async ([view, key]) => [view, await storage.signDownload(key, 900)])),
          )
        : null,
    createdAt: job.createdAt,
    completedAt: job.completedAt,
  };
}

export async function getLatestFs62ModelJob(
  pool: pg.Pool,
  storage: Storage,
  designId: string,
  userId: string,
  sourceHash: string,
  structureOnly = false,
) {
  const design = await pool.query<{ ownerId: string }>('SELECT user_id AS "ownerId" FROM fs62_bom_designs WHERE id = $1', [designId]);
  if (design.rows[0] && design.rows[0].ownerId !== userId) throw notFound();
  if (!design.rows[0]) return null;

  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM fs62_model_jobs WHERE design_id = $1 AND user_id = $2 AND structure_only = $3 AND source_hash = $4
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [designId, userId, structureOnly, sourceHash],
  );
  if (!rows[0]) return null;
  return getFs62ModelJob(pool, storage, rows[0].id, userId);
}

export async function listAdminFs62ModelJobs(
  pool: pg.Pool,
  query: { page: number; pageSize: number; username?: string; jobId?: string; designId?: string; structureOnly?: boolean; status?: string },
) {
  const username = query.username?.trim() || null;
  const jobId = query.jobId?.trim() || null;
  const designId = query.designId?.trim() || null;
  const status = query.status || null;
  const condition = `WHERE ($1::text IS NULL OR strpos(lower(u.username), lower($1)) > 0)
      AND ($2::text IS NULL OR strpos(lower(j.id::text), lower($2)) > 0)
      AND ($3::text IS NULL OR strpos(lower(j.design_id::text), lower($3)) > 0)
      AND ($4::text IS NULL OR j.status = $4) AND ($5::boolean IS NULL OR j.structure_only = $5)`;
  const [items, count] = await Promise.all([
    pool.query<{
      id: string;
      designId: string;
      structureOnly: boolean;
      status: Fs62ModelJobStatus;
      errorCode: string | null;
      createdAt: Date;
      completedAt: Date | null;
      username: string | null;
    }>(
      `SELECT j.id, j.design_id AS "designId", j.structure_only AS "structureOnly", j.status, j.error_code AS "errorCode", j.created_at AS "createdAt",
         j.completed_at AS "completedAt", u.username
       FROM fs62_model_jobs j JOIN users u ON u.id = j.user_id ${condition}
       ORDER BY j.created_at DESC, j.id DESC LIMIT $6 OFFSET $7`,
      [username, jobId, designId, status, query.structureOnly ?? null, query.pageSize, (query.page - 1) * query.pageSize],
    ),
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM fs62_model_jobs j JOIN users u ON u.id = j.user_id ${condition}`, [
      username,
      jobId,
      designId,
      status,
      query.structureOnly ?? null,
    ]),
  ]);
  return { items: items.rows, total: count.rows[0]?.total ?? 0, page: query.page, pageSize: query.pageSize };
}

export async function processFs62ModelJob(pool: pg.Pool, storage: Storage, config: RenderConfig, id: string) {
  const claimed = await pool.query<ModelJob>(
    `UPDATE fs62_model_jobs SET status = 'running', started_at = COALESCE(started_at, now()), updated_at = now()
     WHERE id = $1 AND (status IN ('pending', 'queued') OR (status = 'running' AND updated_at < now() - interval '30 minutes'))
       RETURNING id, user_id AS "userId", design_id AS "designId", layout, structure_only AS "structureOnly", status`,
    [id],
  );
  const job = claimed.rows[0];
  if (!job) return;
  const work = await mkdtemp(join(tmpdir(), 'fs62-model-'));
  const objectKeys: string[] = [];
  try {
    // 计算有 S3 blend 文件的 modelIds 对应的 presigned URL
    const modelIds = job.structureOnly
      ? []
      : (job.layout.fixtures as { modelId?: string }[])
          .map(f => f.modelId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0);
    const blendUrls = modelIds.length ? await getFixtureBlendUrls(pool, storage, modelIds) : {};
    const allRendererAssetKeys = await listFs62RendererAssetObjectKeys(pool);
    const requiredCodes = requiredStockCodes(job.layout);
    const selectedRendererAssetKeys = Object.fromEntries(
      Object.entries(allRendererAssetKeys).filter(
        ([key]) => !key.startsWith('stl:') || requiredCodes.has(key.slice(4).replaceAll('×', 'x')),
      ),
    );
    if (!selectedRendererAssetKeys['scene'] || !selectedRendererAssetKeys['parts-library']) {
      throw Object.assign(new Error('FS62 renderer assets are not configured'), { code: 'FS62_RENDERER_ASSETS_MISSING' });
    }
    const rendererAssetUrls = config.bridgeUrl
      ? await listFs62RendererAssetUrls(pool, storage, Object.keys(selectedRendererAssetKeys))
      : {};
    const selectedRendererAssetUrls = Object.fromEntries(Object.keys(selectedRendererAssetKeys).map(key => [key, rendererAssetUrls[key]!]));
    const rendererAssetPaths = config.bridgeUrl
      ? selectedRendererAssetUrls
      : await downloadRendererAssets(storage, selectedRendererAssetKeys, work);

    if (config.bridgeUrl) {
      await renderWithHostBlender(config, job.layout, work, blendUrls, selectedRendererAssetUrls);
    } else {
      const wrappedLayout = {
        width: job.layout.width,
        depth: job.layout.depth,
        height: job.layout.height,
        walls: job.layout.walls.map(wall => ({ ...wall, finish: wall.bare ? 'bare' : 'purple', arches: wall.arches ?? [] })),
        columns: job.layout.columns,
        doors: job.layout.doors,
        fixtures: job.layout.fixtures.map(fixture => ({ ...fixture, kind: fixture.kind ?? 'other' })),
        ...(job.layout.cornerParts ? { cornerParts: job.layout.cornerParts } : {}),
        ...(job.layout.surfaceOptions ? { surfaceOptions: job.layout.surfaceOptions } : {}),
      };

      // 下载 blend 文件到 work 目录，写入 blend_assets 供 Python 读取
      const blendAssets: Record<string, { path: string; height: number }> = {};
      for (const [modelId, url] of Object.entries(blendUrls)) {
        const resp = await fetch(url, { signal: AbortSignal.timeout(60_000) });
        if (!resp.ok) {
          throw Object.assign(new Error('FS62_BLEND_DOWNLOAD_FAILED'), { code: 'FS62_BLEND_DOWNLOAD_FAILED' });
        }
        const data = Buffer.from(await resp.arrayBuffer());
        if (data.length < 12) throw Object.assign(new Error('FS62_BLEND_INVALID'), { code: 'FS62_BLEND_INVALID' });
        const dest = join(work, `${modelId}.blend`);
        await writeFile(dest, data);
        const fixtureHeight = job.layout.fixtures.find((f: { modelId?: string; height?: number }) => f.modelId === modelId)?.height;
        blendAssets[modelId] = { path: dest, height: typeof fixtureHeight === 'number' ? fixtureHeight : 1000 };
      }

      const configPath = join(work, 'config.json');
      await writeFile(
        configPath,
        JSON.stringify({
          layout: wrappedLayout,
          structure: job.structureOnly,
          renderer_assets: rendererAssetPaths,
          fixture_models: job.layout.fixtures,
          preview_faces: job.layout.previewFaces ?? {},
          artwork: null,
          ...(Object.keys(blendAssets).length ? { blend_assets: blendAssets } : {}),
        }),
        'utf8',
      );
      const renderer = config.assetsDirectory;
      const scene = rendererAssetPaths['scene']!;
      const script = join(renderer, 'render_layout_server.py');
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          config.blenderExecutable,
          ['--background', scene, '--disable-autoexec', '--python-exit-code', '1', '--python', script, '--', work],
          { cwd: renderer, stdio: 'ignore', timeout: 900_000, windowsHide: true },
        );
        child.once('error', reject);
        child.once('close', code => (code === 0 ? resolve() : reject(new Error(`Blender exited with code ${code ?? 'unknown'}`))));
      });
    }
    const jobPrefix = `booth-designs/${job.userId}/fs62-models/${job.designId}/${job.id}`;
    const model = await readFile(join(work, job.structureOnly ? 'structure.glb' : 'model.glb'));
    const modelKey = `${jobPrefix}/${job.structureOnly ? 'structure.glb' : 'model.glb'}`;
    objectKeys.push(modelKey);
    await storage.putBuffer(modelKey, model, 'model/gltf-binary');
    const previews: Record<string, string> = {};
    for (const view of job.structureOnly ? [] : ['front', 'left', 'right']) {
      const key = `${jobPrefix}/${view}.png`;
      objectKeys.push(key);
      await storage.putBuffer(key, await readFile(join(work, `${view}.png`)), 'image/png');
      previews[view] = key;
    }
    await pool.query(
      `UPDATE fs62_model_jobs SET status = 'succeeded', model_key = $2, preview_keys = $3,
         error_code = NULL, error_message = NULL, completed_at = now(), updated_at = now() WHERE id = $1`,
      [id, modelKey, job.structureOnly ? null : JSON.stringify(previews)],
    );
  } catch (error) {
    await Promise.all(objectKeys.map(key => storage.deleteObject(key).catch(() => {})));
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'FS62_RENDER_FAILED';
    await pool.query(
      `UPDATE fs62_model_jobs SET status = 'failed', model_key = NULL, preview_keys = NULL,
         error_code = $2, error_message = '三维模型生成失败，请稍后重试。',
         completed_at = now(), updated_at = now() WHERE id = $1`,
      [id, code],
    );
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function dispatchFs62ModelJobs(pool: pg.Pool, queue: Pick<Queue, 'add'>) {
  const client = await pool.connect();
  const queued: string[] = [];
  try {
    await client.query('BEGIN');
    const pending = await client.query<{ id: string }>(
      `SELECT o.job_id AS id FROM fs62_model_job_outbox o JOIN fs62_model_jobs j ON j.id = o.job_id
       WHERE o.picked_at IS NULL AND j.status IN ('pending', 'queued') ORDER BY o.created_at LIMIT 5 FOR UPDATE OF o, j SKIP LOCKED`,
    );
    for (const { id } of pending.rows) {
      await queue.add('fs62-render.generate', { jobId: id }, { jobId: id, attempts: 1 });
      await client.query('UPDATE fs62_model_job_outbox SET picked_at = now() WHERE job_id = $1', [id]);
      await client.query("UPDATE fs62_model_jobs SET status = 'queued', updated_at = now() WHERE id = $1 AND status = 'pending'", [id]);
      queued.push(id);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return queued.length;
}

export async function failStaleFs62ModelJobs(pool: pg.Pool) {
  const result = await pool.query(
    `UPDATE fs62_model_jobs
     SET status = 'failed', error_code = 'FS62_RENDER_INTERRUPTED',
         error_message = '三维模型生成中断，请重新提交任务。', completed_at = now(), updated_at = now()
     WHERE status = 'running' AND updated_at < now() - interval '30 minutes'`,
  );
  return result.rowCount ?? 0;
}

export async function failFs62ModelJob(pool: pg.Pool, id: string, code: string) {
  await pool.query(
    `UPDATE fs62_model_jobs SET status = 'failed', model_key = NULL, preview_keys = NULL,
       error_code = $2, error_message = '三维模型生成失败，请稍后重试。', completed_at = now(), updated_at = now()
     WHERE id = $1 AND status NOT IN ('succeeded', 'failed')`,
    [id, code],
  );
}
