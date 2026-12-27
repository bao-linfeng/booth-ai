import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderDirect, renderViaBridge, fetchRenderAsset } from './render-transport.js';
import type { DesignRenderer, RenderLayout, RenderStorage } from '../../models/types.js';
import { assertFixtureModelsAvailable, getFixtureBlendUrls } from '../../fixtures/service.js';
import { listDesignRendererAssetObjectKeys, listDesignRendererAssetUrls } from '../../renderer-assets/service.js';
import { migrateSettings, schemaVersion } from './migration.js';
import type { Fs62BomRuleVersion } from './bom-rules.js';
import { calculateFs62Bom } from './bom.js';
import { fs62ArchFrameSku } from './dimensions.js';
import { matchesQuoteModel } from './quote-model.js';

type RenderRules = Pick<Fs62BomRuleVersion, 'version' | 'settings'>;

function requiredStockCodes(layout: RenderLayout, rules: RenderRules): Set<string> {
  const codes = new Set(
    calculateFs62Bom(layout, rules)
      .rows.map(row => row.sku.replaceAll('×', 'x'))
      .filter(Boolean),
  );
  for (const code of ['FS62-496x496', 'FS62-496x992', 'FS62-992x992', 'FS62-992x2480', 'FS62-AC0001']) codes.add(code);
  for (const door of layout.doors) codes.add(`FS62-992x${door.height}M`);
  for (const wall of layout.walls) for (const arch of wall.arches ?? []) codes.add(fs62ArchFrameSku(arch.span));
  return codes;
}

async function downloadRendererAssets(storage: RenderStorage, assetKeys: Record<string, string>, work: string, signal: AbortSignal) {
  const assetsDirectory = join(work, 'renderer-assets');
  await mkdir(assetsDirectory, { recursive: true });
  const paths: Record<string, string> = {};
  for (const [key, objectKey] of Object.entries(assetKeys)) {
    const filename = key === 'scene' ? 'scene.blend' : key === 'parts-library' ? 'parts-library.blend' : `${key.slice(4)}.STL`;
    const path = join(assetsDirectory, filename);
    const data = await storage.getBuffer(objectKey, 100 * 1024 * 1024, signal);
    if (!data.length) throw Object.assign(new Error('FS62_RENDERER_ASSET_INVALID'), { code: 'FS62_RENDERER_ASSET_INVALID' });
    await writeFile(path, data, { signal });
    paths[key] = path;
  }
  return paths;
}

function blenderLayout(layout: RenderLayout, rules: RenderRules) {
  const {
    deckMm,
    splitting,
    middleBolt,
    longEdgeThresholdMm,
    columnCapExposureMm,
    topCaps,
    bottomCaps,
    cornerGraphicExtensionMm,
    archOutsideGraphicMm,
    archInsideGraphicMm,
  } = rules.settings;
  return {
    calculation: {
      deckMm,
      splitting,
      middleBolt,
      longEdgeThresholdMm,
      columnCapExposureMm,
      topCaps,
      bottomCaps,
      cornerGraphicExtensionMm,
      archOutsideGraphicMm,
      archInsideGraphicMm,
    },
    width: layout.width,
    depth: layout.depth,
    height: layout.height,
    walls: layout.walls.map(wall => ({ ...wall, finish: wall.bare ? 'bare' : 'purple', arches: wall.arches ?? [] })),
    columns: layout.columns,
    doors: layout.doors,
    fixtures: layout.fixtures.map(fixture => ({ ...fixture, kind: fixture.kind ?? 'other' })),
    ...(layout.cornerParts ? { cornerParts: layout.cornerParts } : {}),
    ...(layout.surfaceOptions ? { surfaceOptions: layout.surfaceOptions } : {}),
  };
}

export const fs62Renderer: DesignRenderer = {
  matchesQuoteModel,
  async prepare(client, layout, artwork, loadRules) {
    if (!layout.walls.length && !layout.columns.length)
      throw Object.assign(new Error('Add a wall or column before generating a model'), { statusCode: 400, reason: 'REQUEST_ERROR' });
    // Pin the published version before deduplication so queued jobs survive subsequent releases.
    const { version: ruleVersion } = await loadRules();
    // 框架渲染只依赖结构。画面、展具和设计说明均不参与复用判断，也无需交给渲染器。
    if (layout.structureOnly)
      return {
        ruleVersion,
        structureOnly: true,
        width: layout.width,
        depth: layout.depth,
        height: layout.height,
        walls: layout.walls,
        columns: layout.columns,
        doors: layout.doors,
        cornerParts: layout.cornerParts,
        fixtures: [],
      };
    const fixtureModelIds = layout.fixtures.map(fixture => fixture.modelId).filter((id): id is string => Boolean(id));
    const fixtureKinds = await assertFixtureModelsAvailable(client, fixtureModelIds);
    return {
      ...layout,
      ruleVersion,
      structureOnly: false,
      fixtures: layout.fixtures.map(fixture => ({
        ...fixture,
        ...(fixture.modelId && fixtureKinds.has(fixture.modelId) ? { kind: fixtureKinds.get(fixture.modelId)! } : {}),
      })),
      previewFaces: artwork.previewFaces,
      artworkFiles: artwork.artworkFiles,
    };
  },
  async render(pool, storage, config, job, work, loadRules) {
    const signal = config.signal ?? AbortSignal.timeout(config.timeoutMs ?? 1_200_000);
    const structureOnly = job.modelType === 'structure';
    const supplements = !structureOnly && job.layout.promotionVersion === 2;
    async function prepareResources() {
      signal.throwIfAborted();
      // 计算有 S3 blend 文件的 modelIds 对应的 presigned URL
      const modelIds =
        job.modelType === 'structure'
          ? []
          : job.layout.fixtures.map(f => f.modelId).filter((id): id is string => typeof id === 'string' && id.length > 0);
      const blendUrls = modelIds.length ? await getFixtureBlendUrls(pool, storage, modelIds) : {};
      const allRendererAssetKeys = await listDesignRendererAssetObjectKeys(pool);
      const { version, settings } = await loadRules(job.layout.ruleVersion);
      const rules = { version, settings: migrateSettings(settings, schemaVersion) };
      const requiredCodes = requiredStockCodes(job.layout, rules);
      const selectedRendererAssetKeys = Object.fromEntries(
        Object.entries(allRendererAssetKeys).filter(
          ([key]) => !key.startsWith('stl:') || requiredCodes.has(key.slice(4).replaceAll('×', 'x')),
        ),
      );
      if (!selectedRendererAssetKeys['scene'] || !selectedRendererAssetKeys['parts-library']) {
        throw Object.assign(new Error('FS62 renderer assets are not configured'), { code: 'FS62_RENDERER_ASSETS_MISSING' });
      }
      return { blendUrls, selectedRendererAssetKeys, rules };
    }
    if (config.bridgeUrl) {
      await renderViaBridge({ ...config, signal, supplements }, work, structureOnly, async () => {
        const { blendUrls, selectedRendererAssetKeys, rules } = await prepareResources();
        const rendererAssets = await listDesignRendererAssetUrls(pool, storage, Object.keys(selectedRendererAssetKeys));
        const { layout } = job;
        return {
          structureOnly,
          ...(supplements ? { supplements } : {}),
          layout: blenderLayout(layout, rules),
          preview_faces: layout.previewFaces ?? {},
          artworkFiles: layout.artworkFiles ?? {},
          ...(Object.keys(blendUrls).length ? { blendUrls } : {}),
          rendererAssets,
          fixtureModels: layout.fixtures,
        };
      });
    } else {
      const { blendUrls, selectedRendererAssetKeys, rules } = await prepareResources();
      const rendererAssetPaths = await downloadRendererAssets(storage, selectedRendererAssetKeys, work, signal);
      // 下载 blend 文件到 work 目录，写入 blend_assets 供 Python 读取
      const blendAssets: Record<string, { path: string; height: number; name: string }> = {};
      for (const [modelId, url] of Object.entries(blendUrls)) {
        const data = await fetchRenderAsset(url, signal);
        if (data.length < 12) throw Object.assign(new Error('FS62_BLEND_INVALID'), { code: 'FS62_BLEND_INVALID' });
        const dest = join(work, `${modelId}.blend`);
        await writeFile(dest, data, { signal });
        const fixture = job.layout.fixtures.find(f => f.modelId === modelId);
        blendAssets[modelId] = { path: dest, height: fixture?.height ?? 1000, name: fixture?.name ?? modelId };
      }

      const files: Record<string, string> = {};
      for (const [face, encoded] of Object.entries(job.layout.artworkFiles ?? {})) {
        if (!/^w\d{1,2}-(front|back)$/.test(face)) throw Object.assign(new Error('INVALID_ARTWORK'), { code: 'FS62_INVALID_ARTWORK' });
        const bytes = Buffer.from(encoded, 'base64');
        if (!bytes.length || bytes.length > 4_000_000) throw Object.assign(new Error('INVALID_ARTWORK'), { code: 'FS62_INVALID_ARTWORK' });
        const path = join(work, face + '.jpg');
        await writeFile(path, bytes, { flag: 'wx', signal });
        files[face] = path;
      }
      const configPath = join(work, 'config.json');
      await writeFile(
        configPath,
        JSON.stringify({
          layout: blenderLayout(job.layout, rules),
          ...(supplements ? { supplements, executionId: config.executionId } : {}),
          structure: job.modelType === 'structure',
          renderer_assets: rendererAssetPaths,
          fixture_models: job.layout.fixtures,
          preview_faces: job.layout.previewFaces ?? {},
          artwork: Object.keys(files).length ? { files } : null,
          ...(Object.keys(blendAssets).length ? { blend_assets: blendAssets } : {}),
        }),
        { encoding: 'utf8', signal },
      );
      await renderDirect({ ...config, signal, supplements }, work, rendererAssetPaths.scene!, structureOnly);
    }
  },
};
