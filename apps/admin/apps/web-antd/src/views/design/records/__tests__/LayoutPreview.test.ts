import type { Layout } from '#/api/core/design/records';

import { createApp, h, nextTick, shallowRef } from 'vue';

import { expect, it, vi } from 'vitest';

import LayoutPreview from '../LayoutPreview.vue';

vi.mock('ant-design-vue', () => ({
  Empty: ({ description }: { description: string }) => description,
}));

it('按设计尺寸和坐标预览墙体、展具、柱和门，切换至无布局设计时清除旧图', async () => {
  const layout = shallowRef<Layout | null>({
    width: 6000,
    depth: 3000,
    height: 2500,
    walls: [
      { name: '侧墙', x: 100, y: 200, angle: 90, length: 992, thickness: 62 },
    ],
    fixtures: [
      {
        name: '柜台',
        x: 1000,
        y: 2000,
        width: 800,
        depth: 500,
        angle: 90,
        kind: 'counter',
      },
    ],
    columns: [{ name: '立柱', x: 0, y: 0 }],
    doors: [{ name: '入口', x: 3000, y: 0 }],
  });
  const root = document.createElement('div');
  const app = createApp(() => h(LayoutPreview, { layout: layout.value }));
  app.mount(root);
  try {
    expect(root.querySelector('svg')?.getAttribute('viewBox')).toBe(
      '0 0 1000 580',
    );
    expect(
      root.querySelector('g[data-plan-tone]')?.getAttribute('transform'),
    ).toBe('translate(162 200) rotate(90)');
    expect(
      [...root.querySelectorAll('svg title')].map((el) => el.textContent),
    ).toEqual(['侧墙', '柜台', '立柱', '入口']);
    expect(
      root
        .querySelector('[data-plan-tone="counter"]')
        ?.getAttribute('transform'),
    ).toBe('translate(1500 2000) rotate(90)');
    expect(
      root.querySelector('[data-plan-tone="door"] rect')?.getAttribute('width'),
    ).toBe('992');
    expect(root.querySelector('text.label')?.textContent).toBe('柜台');
    expect(root.textContent).toContain('正面宽');
    layout.value = null;
    await nextTick();
    expect(root.querySelector('svg')).toBeNull();
    expect(root.textContent).toContain('暂无布局');
  } finally {
    app.unmount();
  }
});
