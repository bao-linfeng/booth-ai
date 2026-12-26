import type { DesignArtwork } from '#/api/core/design/records';

import { createApp, nextTick } from 'vue';

import { afterEach, expect, it, vi } from 'vitest';

import ArtworkPreview from '../ArtworkPreview.vue';

vi.mock('ant-design-vue', () => ({
  Alert: 'aside',
  Image: 'img',
  Spin: 'span',
}));

vi.mock('@vben/common-ui', () => ({
  VbenSelect: {
    template:
      "<button @click=\"$emit('update:modelValue', 'back')\">切换</button>",
  },
}));

afterEach(() => vi.restoreAllMocks());

it('没有 AI 任务时按已保存墙面绘制官方模板，切换墙面后使用对应标题', async () => {
  const config: DesignArtwork = {
    source: 'official',
    style: 'coast',
    brand: 'Kiri',
    title: '奶酪',
    subtitle: '草莓味',
    accent: '',
    logo: '',
    product: '',
    activeFace: 'left',
    templates: [],
    faces: [
      { id: 'back', name: '背墙', direction: 'back', title: '背墙标题' },
      { id: 'left', name: '侧墙', direction: 'left' },
    ],
  };
  const fillText = vi.fn();
  const noop = () => {};
  const ctx = {
    fillText,
    fillRect: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    beginPath: noop,
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
    'data:image/png;base64,YQ==',
  );
  const root = document.createElement('div');
  const app = createApp(ArtworkPreview, { config });
  app.mount(root);
  try {
    await vi.waitFor(() =>
      expect(root.querySelector('a')?.download).toBe('侧墙.png'),
    );
    expect(root.textContent).toContain('极简杂志');
    expect(fillText.mock.calls.map(([text]) => text)).toEqual(
      expect.arrayContaining(['Kiri', '奶酪', '草莓味']),
    );
    const button = root.querySelector('button');
    if (!button) throw new Error('未找到画面切换按钮');
    button.click();
    await nextTick();
    await vi.waitFor(() =>
      expect(root.querySelector('a')?.download).toBe('背墙.png'),
    );
    expect(fillText.mock.calls.map(([text]) => text)).toContain('背墙标题');
  } finally {
    app.unmount();
  }
});
