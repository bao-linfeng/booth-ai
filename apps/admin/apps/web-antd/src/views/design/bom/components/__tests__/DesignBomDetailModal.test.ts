import type { DesignBomDetail } from '#/api/core/design/bom';

import { createApp, defineComponent, h, nextTick, ref } from 'vue';

import { expect, it, vi } from 'vitest';

import DesignBomDetailModal from '../DesignBomDetailModal.vue';

const { getVersion, resetForm } = vi.hoisted(() => ({
  getVersion: vi.fn<(id: string) => Promise<DesignBomDetail>>(),
  resetForm: vi.fn(),
}));

vi.mock('#/api/core/design/bom', () => ({
  getDesignBomVersionApi: getVersion,
}));

vi.mock('#/adapter/form', async () => {
  const { defineComponent, h } = await import('vue');
  return {
    useVbenForm: () => [
      defineComponent(() => () => h('form')),
      { reset: resetForm },
    ],
  };
});

vi.mock('#/adapter/vxe-table', () => ({
  useVbenVxeGrid: () => [
    defineComponent({
      props: { tableData: Array },
      setup: (props) => () => h('div', JSON.stringify(props.tableData)),
    }),
  ],
}));

vi.mock('@vben/common-ui', async () => {
  const { defineComponent, h } = await import('vue');
  return {
    useVbenModal: ({
      onOpenChange,
    }: {
      onOpenChange: (open: boolean) => void;
    }) => [
      defineComponent(
        (_, { slots }) =>
          () =>
            h('div', [
              h('button', { onClick: () => onOpenChange(false) }, '关闭'),
              slots.default?.(),
            ]),
      ),
      { open: () => onOpenChange(true) },
    ],
  };
});

vi.mock('ant-design-vue', async () => {
  const { fakeAntd } = await import('../../../../projects/__tests__/fake-vben');
  return { ...(await fakeAntd()), Spin: 'span' };
});

function version(id: string, revision: number): DesignBomDetail {
  return {
    bom: {
      area: 12,
      fixtures: 2,
      frames: 3,
      heightMm: 2500,
      notes: ['核对备注'],
      rows: [
        {
          group: '展具',
          location: '入口',
          name: id,
          qty: 1,
          sku: 'A',
          spec: '1200 mm',
          unit: '件',
        },
      ],
      ruleVersion: 4,
    },
    createdAt: '2026-12-12T00:00:00Z',
    designId: 'design',
    id,
    layout: { depth: 3000, height: 3000, width: 4000 },
    name: '测试设计',
    revision,
    username: '测试用户',
  };
}

it('ignores an earlier request when the detail modal is closed and reopened for another version', async () => {
  const previous = Promise.withResolvers<DesignBomDetail>();
  getVersion
    .mockReturnValueOnce(previous.promise)
    .mockResolvedValueOnce(version('当前版本', 2));

  const modal = ref<InstanceType<typeof DesignBomDetailModal>>();
  const host = document.createElement('div');
  const app = createApp(
    defineComponent(() => () => h(DesignBomDetailModal, { ref: modal })),
  );
  app.mount(host);

  try {
    const detailModal = modal.value;
    if (!detailModal) throw new Error('Detail modal did not mount');
    const pending = detailModal.open('previous');
    await nextTick();
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    host.querySelector('button')?.click();

    await detailModal.open('current');
    previous.resolve(version('之前版本', 1));
    await pending;

    expect(resetForm).toHaveBeenCalledExactlyOnceWith({
      values: {
        boothSize: '4000 × 3000 mm',
        designId: 'design',
        heights: '2500 / 3000 mm',
        name: '测试设计',
        username: '测试用户',
        versions: 'v2 / v4',
      },
    });
    expect(host.textContent).not.toContain('核对备注');
    expect(host.textContent).toContain('当前版本');
    expect(host.textContent).not.toContain('之前版本');
  } finally {
    app.unmount();
  }
});
