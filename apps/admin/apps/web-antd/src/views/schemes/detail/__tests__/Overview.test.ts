import type { SchemeListRow } from '#/api/core/schemes';

import { createApp, h, nextTick, ref } from 'vue';

import { expect, it, vi } from 'vitest';

import Overview from '../Overview.vue';

vi.mock('ant-design-vue', () => ({
  Button: 'button',
  Image: 'img',
  ImagePreviewGroup: 'div',
  Tag: 'span',
}));

it.each([true, false])(
  '空关键词不影响字典标签和概览展示，允许操作 %s',
  async (allowed) => {
    const scheme = ref<Partial<SchemeListRow>>({
      industryIds: ['trade'],
      zoneIds: [],
      featureIds: [],
      keywords: null,
      blockers: allowed ? [] : null,
    });
    const root = document.createElement('div');
    const app = createApp({
      render: () =>
        h(Overview, {
          allowed: () => allowed,
          scheme: scheme.value as SchemeListRow,
          assets: [],
          options: {
            industry: [{ id: 'trade', label: '贸易', itemValue: 'trade' }],
          },
        }),
    });
    app.mount(root);
    try {
      expect(root.textContent).toContain('贸易');
      expect(root.textContent).toContain(
        allowed ? '无阻断项' : '无发布检查权限',
      );
      scheme.value.keywords = ['展会'];
      await nextTick();
      expect(root.textContent).toContain('展会');
    } finally {
      app.unmount();
    }
  },
);
