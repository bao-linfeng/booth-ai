import { createApp } from 'vue';

import { expect, it, vi } from 'vitest';

import { button, flush } from '../../__tests__/fake-vben';
import Bom from '../index.vue';

const form = await vi.hoisted(async () => {
  const { createFakeForm } = await import('../../__tests__/fake-vben');
  return createFakeForm();
});
const api = vi.hoisted(() => ({
  getBomApi: vi.fn(),
  updateBomItemsApi: vi.fn(),
  listSelectableMaterials: vi.fn(),
  confirm: vi.fn<({ onOk }: { onOk: () => Promise<void> }) => void>(),
}));
vi.mock('#/api/core/bom', () => api);
vi.mock('#/api/core/design/promotion', () => api);
vi.mock('#/api/core/dictionaries', () => ({
  getDictionaryListApi: async () => ({
    data: [{ id: 'kinds', code: 'measurementKind' }],
  }),
  getDictionaryItemsApi: async () => [{ itemValue: 'length', enabled: true }],
}));
vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: ([code]: string[]) => code === 'scheme-boms.update',
  }),
}));
vi.mock('@vben/utils', () => ({
  formatDate: String,
  downloadFileFromBlob: vi.fn(),
}));
vi.mock('@vben/common-ui', async () => {
  const { createFakeModal } = await import('../../__tests__/fake-vben');
  return {
    useVbenModal: (
      options: Parameters<
        ReturnType<typeof createFakeModal>['useVbenModal']
      >[0],
    ) => createFakeModal().useVbenModal(options),
  };
});
vi.mock('#/adapter/form', () => form);
vi.mock('#/adapter/vxe-table', async () => {
  const { defineComponent, h } = await import('vue');
  return {
    localGridProxy: (load: () => unknown[]) => load,
    useVbenVxeGrid: ({
      gridOptions,
    }: {
      gridOptions: { proxyConfig?: () => unknown[] };
    }) => [
      defineComponent(
        (_, { slots }) =>
          () =>
            h('div', slots.action?.({ row: gridOptions.proxyConfig?.()[0] })),
      ),
    ],
  };
});
vi.mock('ant-design-vue', async () => {
  const { fakeAntd } = await import('../../__tests__/fake-vben');
  return {
    ...(await fakeAntd()),
    Empty: 'div',
    Descriptions: { Item: 'div' },
    Modal: { confirm: api.confirm },
  };
});

it('confirms the selected SKU, keeps manual pricing and sends only the active system and SKU', async () => {
  const row = {
    id: 'row',
    productName: '原名称',
    productModel: 'old',
    measurementKind: 'length',
    sourceQuantity: '5000',
    sourceUnit: 'mm',
    unitPrice: '82',
    totalPrice: '410',
  };
  api.getBomApi.mockResolvedValue({
    productSystemId: 'fabric',
    revision: 3,
    status: 'pending_verification',
    items: [row],
  });
  api.listSelectableMaterials.mockResolvedValue([
    { sku: 'blocked', enabled: false },
    {
      sku: 'profile',
      measurementKind: 'length',
      sourceUnit: 'mm',
      defaultUnit: 'm',
      referencePrice: '85',
      referenceCurrency: 'CNY',
      referencePriceBasis: 'included',
      erpCode: 'erp',
      productModel: 'model',
    },
  ]);
  const root = document.createElement('div');
  const app = createApp(Bom);
  app.directive('loading', () => {});
  const editor = app.mount(root) as unknown as {
    open: (code: string, mode: string) => void;
  };
  try {
    editor.open('S1', 'edit');
    await flush();
    root.querySelector<HTMLButtonElement>('button[aria-label="编辑"]')?.click();
    await flush();
    expect(api.listSelectableMaterials).toHaveBeenCalledWith('fabric');
    const select = root.querySelector('select');
    if (!select) throw new Error('Missing material selector');
    expect(select.textContent).not.toContain('blocked');
    select.value = 'profile';
    select.dispatchEvent(new Event('change'));
    await flush();
    button(root, '采用档案').click();
    expect(form.state.values.productModel).toBe('old');
    await api.confirm.mock.calls[0]?.[0].onOk();
    expect(root.textContent).toContain('CNY 85/m');
    form.edit({ changeReason: '调整型号' });
    await form.api.validateAndSubmitForm();
    expect(api.updateBomItemsApi).toHaveBeenCalledWith('S1', {
      expectedRevision: 3,
      changeReason: '调整型号',
      items: [
        expect.objectContaining({
          ...row,
          productModel: 'model',
          erpCode: 'erp',
          selectMaterial: { productSystemId: 'fabric', sku: 'profile' },
        }),
      ],
    });
    expect(
      api.updateBomItemsApi.mock.calls[0]?.[1].items[0],
    ).not.toHaveProperty('referencePrice');
  } finally {
    app.unmount();
  }
});
