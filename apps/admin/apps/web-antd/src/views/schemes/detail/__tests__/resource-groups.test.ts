import type { AssetType, SchemeAssetWithImage } from '#/api/core/assets';

import { describe, expect, it } from 'vitest';

import { resourceGroups } from '../resource-groups';

function makeAsset(
  type: AssetType,
  id: string,
  sortOrder = 0,
  relatedAssetId: null | string = null,
) {
  return {
    id,
    type,
    sortOrder,
    isActive: true,
    relatedAssetId,
    currentVersion: null,
    createdAt: '',
  } as SchemeAssetWithImage;
}

describe('方案资源分组', () => {
  it('保留超额视角、失配及重复配对蒙版，便于就地修复', () => {
    const assets = [
      ...[1, 2, 3, 4].map((i) => makeAsset('rendering', `r${i}`, i)),
      makeAsset('mask', 'm1', 1, 'r1'),
      makeAsset('mask', 'm4', 4, 'r4'),
      makeAsset('mask', 'dup', 1, 'r1'),
      makeAsset('mask', 'orphan', 1, 'missing'),
    ];
    const groups = resourceGroups(assets, () => true);
    expect(groups[0]?.items.map((a) => a.id)).toEqual(['r1', 'm1']);
    expect(groups[3]?.items.map((a) => a.id)).toEqual([
      'r4',
      'm4',
      'dup',
      'orphan',
    ]);
    expect(groups.flatMap((g) => g.items)).toHaveLength(assets.length);
  });
  it('权限不完整时只展示获准的资源，不推断配对异常', () => {
    const groups = resourceGroups(
      [makeAsset('rendering', 'r1'), makeAsset('mask', 'm1', 1, 'r1')],
      (t) => t === 'mask',
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.issues).toEqual([]);
    expect(groups[0]?.items.map((a) => a.id)).toEqual(['m1']);
  });
  it('分开展示启用中的模型、报馆图、平面素材和清单文件', () => {
    const groups = resourceGroups(
      [
        makeAsset('drawing', 'd', 2),
        makeAsset('drawing', 'd0'),
        { ...makeAsset('artwork', 'a'), isActive: false },
      ],
      () => true,
    );
    expect(groups.slice(3).map((g) => g.type)).toEqual([
      'model',
      'drawing',
      'artwork',
      'checklist',
    ]);
    expect(
      groups
        .slice(3)
        .flatMap((g) => g.items)
        .map((a) => a.id),
    ).toEqual(['d0', 'd']);
  });
});
