import type { AssetType, SchemeAssetWithImage } from '#/api/core/assets';

import { renderingMaskChecklist } from './resource-checklist';

export const labels = {
  rendering: '效果图',
  mask: '蒙版',
  drawing: '报馆图',
  artwork: '平面素材',
  model: '模型',
  checklist: '清单文件',
};
export interface ResourceGroup {
  title: string;
  issues: string[];
  items: SchemeAssetWithImage[];
  rendering?: null | SchemeAssetWithImage;
  mask?: null | SchemeAssetWithImage;
  type?: AssetType;
}

export function resourceGroups(
  assets: SchemeAssetWithImage[],
  canRead: (type: AssetType) => boolean,
) {
  const groups: ResourceGroup[] = [];
  const visible = assets.filter((a) => a.isActive && canRead(a.type));
  const paired = canRead('rendering') && canRead('mask');
  if (paired) {
    const { slots, extraRenderings } = renderingMaskChecklist(visible);
    const used = new Set<string>();
    for (const { index, rendering, mask, issues } of slots) {
      const items = [rendering, mask].filter(
        (a): a is SchemeAssetWithImage => !!a,
      );
      items.forEach((a) => used.add(a.id));
      groups.push({ title: `视角 ${index}`, issues, items, rendering, mask });
    }
    const remaining = visible.filter(
      (a) => ['mask', 'rendering'].includes(a.type) && !used.has(a.id),
    );
    if (remaining.length > 0)
      groups.push({
        title: '其他视角资源',
        issues: [
          extraRenderings.length > 0
            ? '效果图超过 3 张，请检查多余的图片和对应蒙版'
            : '存在未配对或重复配对的蒙版',
        ],
        items: remaining,
      });
  }
  for (const type of [
    'rendering',
    'mask',
    'model',
    'drawing',
    'artwork',
    'checklist',
  ] as const) {
    if (!canRead(type) || (paired && (type === 'rendering' || type === 'mask')))
      continue;
    const items = visible
      .filter((a) => a.type === type)
      .toSorted((a, b) => a.sortOrder - b.sortOrder);
    groups.push({
      type,
      title: labels[type],
      items,
      issues: items.length > 0 ? [] : [`暂无${labels[type]}`],
    });
  }
  return groups;
}
