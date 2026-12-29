import { createApp, defineComponent, h } from 'vue';

import { expect, it, vi } from 'vitest';

import AnalyticsFunnel from '../analytics-funnel.vue';

const renderEcharts = vi.hoisted(() => vi.fn());
vi.mock('@vben/plugins/echarts', () => ({
  EchartsUI: defineComponent(() => () => h('div')),
  useEcharts: () => ({ renderEcharts }),
}));

it('方案生成与询价客户分别展示人数，不计算跨人群百分比', () => {
  const app = createApp(AnalyticsFunnel, {
    stages: [
      { name: '方案生成用户', value: 2 },
      { name: '询价客户', value: 5 },
    ],
  });
  app.mount(document.createElement('div'));
  try {
    const series = renderEcharts.mock.calls[0]?.[0].series[0];
    expect(series.data).toEqual([2, 5]);
    expect(series.label.formatter).toBe('{c}');
  } finally {
    app.unmount();
  }
});
