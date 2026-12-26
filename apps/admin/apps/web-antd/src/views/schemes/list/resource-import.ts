import type { Resource } from './resource-zip';

import type { BomImportResult } from '#/api/core/bom';

import {
  listMaskPairingCandidatesApi,
  listSchemeAssetsApi,
  uploadAssetApi,
} from '#/api/core/assets';
import {
  commitBomImportApi,
  getBomApi,
  uploadBomImportApi,
} from '#/api/core/bom';
import { getSchemeDetailApi } from '#/api/core/schemes';

import {
  maskSizeError,
  readImageSize,
  versionImageSize,
} from '../../assets/shared/image-spec';

export interface ImportRow {
  code: string;
  items: Resource[];
  impact: string;
  issue: string;
  status: '失败' | '已完成' | '待确认' | '无法导入' | '检查中';
  published?: boolean;
  bom?: BomImportResult;
  schemeId?: string;
}
const norm = (name: string) => name.normalize().toLowerCase();
const stem = (name: string) => norm(name.replace(/\.[^.]+$/, ''));
export async function previewResources(
  row: ImportRow,
  can: (permission: string) => boolean,
) {
  const { code, items } = row;
  const seen = new Set<string>();
  for (const item of items) {
    const id = `${item.type}/${norm(item.name)}`;
    if (seen.has(id)) throw new Error(`重复文件 ${id}`);
    seen.add(id);
    const prefix = item.type === 'bom' ? 'scheme-boms' : `assets-${item.type}s`;
    if (
      !can(`${prefix}.read`) ||
      !can(prefix + (item.type === 'bom' ? '.import' : '.upload'))
    )
      throw new Error(`无查看或上传权限 ${item.type}`);
  }
  const scheme = await getSchemeDetailApi(code).catch(() => {
    throw new Error('未知编号、无权访问或查询失败');
  });
  if (scheme.archived) throw new Error('方案已归档，请先恢复');
  row.schemeId = scheme.id;
  row.published = scheme.publishStatus === 'published';
  row.impact = row.published ? '将下架并重新审核' : '需重新审核';
  const assets = items.some((i) => i.type !== 'bom')
    ? await listSchemeAssetsApi(code)
    : [];
  const candidates = items.some((i) => i.type === 'mask')
    ? await listMaskPairingCandidatesApi(code)
    : [];
  for (const item of items) {
    const name = norm(item.name);
    if (
      assets.some(
        (a) =>
          a.type === item.type &&
          (norm(a.name) === name ||
            stem(a.currentVersion?.originalFilename ?? '') === name),
      )
    )
      throw new Error(`同名资源已存在，禁止覆盖 ${item.file.name}`);
    if (item.type === 'mask') {
      const pair = items.find(
        (i) => i.type === 'rendering' && norm(i.name) === name,
      );
      const matches = candidates.filter(
        (a) =>
          norm(a.name) === name ||
          stem(a.file?.originalFilename ?? '') === name,
      );
      if (!pair) {
        if (matches.length !== 1 || !matches[0] || matches[0].pairedMask)
          throw new Error(`缺少唯一未配对效果图 ${item.file.name}`);
        item.assetId = matches[0].id;
      }
      const issue = maskSizeError(
        await readImageSize(item.file),
        pair
          ? await readImageSize(pair.file)
          : versionImageSize(matches[0]?.file),
      );
      if (issue) throw new Error(`${item.file.name} ${issue}`);
    }
  }
  const bom = items.find((i) => i.type === 'bom');
  if (bom) {
    const current = await getBomApi(code);
    row.bom = await uploadBomImportApi(code, bom.file, current.revision);
    row.impact += current.revision ? ' · 替换 BOM' : ' · 新增 BOM';
    if (!row.bom.canCommit)
      throw new Error(row.bom.errors[0]?.message || '清单校验失败');
    row.impact += ` ${row.bom.items.length} 行`;
    if (row.bom.warnings.length > 0)
      row.impact += ` · ${row.bom.warnings.map((x) => x.message).join('，')}`;
  }
  row.status = '待确认';
}

export async function commitResources(row: ImportRow) {
  const { items, code } = row;
  row.issue = '';
  try {
    const current = await getSchemeDetailApi(code);
    if (
      current.archived ||
      current.id !== row.schemeId ||
      (!row.published && current.publishStatus === 'published')
    )
      throw new Error('方案状态变化，请重新预览');
    const order = (i: Resource) => {
      if (i.type === 'bom') return 2;
      if (i.type === 'mask') return 1;
      return 0;
    };
    for (const item of [...items].toSorted((x, y) => order(x) - order(y))) {
      if (item.done) continue;
      row.issue = item.file.name;
      if (item.type === 'bom') {
        if (!row.bom) throw new Error('请重新预览清单');
        await commitBomImportApi(code, row.bom.importId, {
          expectedRevision: row.bom.baseRevision,
        });
      } else {
        const relatedAssetId =
          item.type === 'mask'
            ? (item.assetId ??
              items.find(
                (i) =>
                  i.type === 'rendering' && norm(i.name) === norm(item.name),
              )?.assetId)
            : undefined;
        if (item.type === 'mask' && !relatedAssetId)
          throw new Error('配对效果图未上传');
        const metadata =
          item.type === 'drawing' &&
          ['front', 'left', 'top'].includes(item.name)
            ? JSON.stringify({ viewCodes: [item.name] })
            : undefined;
        const added = await uploadAssetApi(code, {
          file: item.file,
          type: item.type,
          name: item.name,
          idempotencyKey: item.key,
          relatedAssetId,
          metadata,
        });
        if (item.type === 'rendering') item.assetId = added.id;
      }
      item.done = true;
    }
    row.issue = '';
    row.status = '已完成';
  } catch (error) {
    row.status = '失败';
    row.issue += ` ${error instanceof Error ? error.message : '提交失败'}`;
  }
}
