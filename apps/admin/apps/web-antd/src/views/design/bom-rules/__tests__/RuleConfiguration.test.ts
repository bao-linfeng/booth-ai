import type { DesignBomRuleSettings } from '../fs62/types';

import { createApp, h, nextTick, ref } from 'vue';

import { expect, it, vi } from 'vitest';

import RuleConfiguration from '../fs62/RuleConfiguration.vue';

const compact = ref(false);
vi.mock('@vueuse/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useMediaQuery: () => compact,
}));
vi.mock('#/adapter/form', () => ({ useVbenForm: () => ['div', {}] }));
vi.mock('../material-options', () => ({
  useMaterialOptions: () => () => ({}),
}));
vi.mock('../fs62/ConnectionRules.vue', () => ({ default: 'div' }));
vi.mock('../fs62/FrameSplitting.vue', () => ({ default: 'div' }));
vi.mock('../fs62/SpecificationGrid.vue', () => ({ default: 'div' }));
vi.mock('../fs62/SupplementalRules.vue', () => ({ default: 'div' }));

it('立柱截面与下料示例在宽屏、窄屏和切回宽屏后始终独占一行', async () => {
  const root = document.createElement('div');
  const settings = {
    topCaps: 1,
    bottomCaps: 1,
    columnCapExposureMm: 5,
    fixtureUnits: {},
  } as DesignBomRuleSettings;
  const app = createApp(() =>
    h(RuleConfiguration, {
      modelValue: settings,
      tab: 'columns',
      disabled: false,
    }),
  );
  app.mount(root);
  try {
    for (const narrow of [false, true, false]) {
      compact.value = narrow;
      await nextTick();
      const rows = root.querySelectorAll('.ant-descriptions-row');
      expect(rows).toHaveLength(2);
      expect(rows[0]?.textContent).toContain('立柱截面');
      expect(rows[1]?.textContent).toContain('下料示例');
    }
  } finally {
    app.unmount();
  }
});
