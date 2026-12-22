import { expect, it, vi } from 'vitest';

import { wallTextures } from '../components/wall-textures';

it('只提取 GLB 中的墙面贴图，合并重复分框并保留正反面', async () => {
  const getDependency = vi.fn(async () => new ArrayBuffer(8));
  const json = {
    nodes: [
      { mesh: 0, extras: { fs62_face: 'wall:后墙:front' } },
      { mesh: 1 },
      { mesh: 2 },
    ],
    meshes: [
      { primitives: [{ material: 0 }, { material: 0 }] },
      { primitives: [{ material: 1 }] },
      { primitives: [{ material: 2 }] },
    ],
    materials: ['画面', '展台画面 · w2-back', '桌面'].map((name, index) => ({
      name,
      pbrMetallicRoughness: { baseColorTexture: { index } },
    })),
    textures: [0, 1, 2].map((source) => ({ source })),
    images: [0, 1, 2].map((bufferView) => ({
      bufferView,
      mimeType: 'image/png',
    })),
  };
  const images = await wallTextures({ json, getDependency });
  expect(images.map((item) => item.name)).toEqual([
    '后墙 · 正面',
    '墙体 2 · 背面',
  ]);
  expect(getDependency).toHaveBeenCalledTimes(2);
  expect(images[0]?.blob.type).toBe('image/png');
});
