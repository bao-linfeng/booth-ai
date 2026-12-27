import type { App } from 'vue';

import { createApp, h } from 'vue';

import { afterEach, expect, it, vi } from 'vitest';

import { flush } from '../../../projects/__tests__/fake-vben';
import MaterialMappings from '../index.vue';

const { form, modal } = await vi.hoisted(async () => {
  const { createFakeForm, createFakeModal } =
    await import('../../../projects/__tests__/fake-vben');
  return { form: createFakeForm(), modal: createFakeModal() };
});
const state = vi.hoisted(() => ({
  writable: true,
  saveMaterialMapping: vi.fn(),
  listMaterialMappings: vi.fn(async () => ({
    items: [],
    pending: [{ sku: 'P1', productName: '框架', sourceUnit: '组' }],
  })),
}));

vi.mock('../CatalogImport.vue', () => ({ default: { template: '<div />' } }));
vi.mock('#/adapter/form', () => ({ useVbenForm: form.useVbenForm }));
vi.mock('@vben/common-ui', () => ({
  Page: { template: '<div><slot /></div>' },
  useVbenModal: modal.useVbenModal,
}));
vi.mock('#/adapter/vxe-table', async () => {
  const { ref } = await import('vue');
  const rows = ref<unknown[]>([]);
  return {
    useVbenVxeGrid: () => [
      {
        setup: () => ({ rows }),
        template:
          '<div><slot name="toolbar-actions"/><div v-for="row in rows"><slot name="pending" :row="row"/><slot name="action" :row="row"/></div></div>',
      },
      {
        setGridOptions: ({ data }: { data: unknown[] }) => {
          rows.value = data;
        },
      },
    ],
  };
});
vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: () => state.writable }),
}));
vi.mock('ant-design-vue', async () => {
  const { fakeAntd } = await import('../../../projects/__tests__/fake-vben');
  return {
    ...(await fakeAntd()),
    message: { success: vi.fn(), warning: vi.fn() },
  };
});
vi.mock('#/api/core/design/promotion', () => state);
vi.mock('#/api/core/dictionaries', () => ({
  getDictionaryListApi: async () => ({
    data: [{ id: 'dictionary', code: 'product_system' }],
  }),
  getDictionaryItemsApi: async () => [
    { id: 'fs', enabled: true, itemLabel: 'FS62' },
  ],
}));

let app: App;
async function mount(writable: boolean) {
  state.writable = writable;
  const root = document.createElement('div');
  app = createApp(() => h(MaterialMappings));
  app.mount(root);
  await flush();
  return root;
}
afterEach(() => {
  app.unmount();
  vi.clearAllMocks();
});

it('从待处理计量行回填 SKU 和原单位，仅允许填写完整正数换算规则并在保存后刷新', async () => {
  const root = await mount(true);
  expect(state.listMaterialMappings).toHaveBeenCalledWith('fs');
  root
    .querySelector<HTMLButtonElement>('button[aria-label="处理计量"]')
    ?.click();
  await flush();
  expect(form.state.values).toMatchObject({ sku: 'P1', sourceUnit: '组' });
  form.edit({
    erpCode: 'A',
    productModel: 'B',
    measurementKind: 'length',
    factor: 0,
  });
  await modal.confirm();
  expect(state.saveMaterialMapping).not.toHaveBeenCalled();
  form.edit({ factor: 1.5 });
  await modal.confirm();
  expect(state.saveMaterialMapping).toHaveBeenCalledWith('fs', {
    createOnly: true,
    productName: '框架',
    enabled: true,
    defaultUnit: null,
    referencePrice: null,
    referenceCurrency: null,
    referencePriceBasis: null,
    remark: null,
    sku: 'P1',
    erpCode: 'A',
    productModel: 'B',
    measurementKind: 'length',
    sourceUnit: '组',
    factor: 1.5,
  });
  expect(state.listMaterialMappings).toHaveBeenCalledTimes(2);
});
it('只读账号可以查看待处理计量，隐藏编辑和新增入口', async () => {
  const root = await mount(false);
  expect(root.textContent).toContain('框架');
  expect(root.textContent).not.toContain('新增档案');
  expect(root.textContent).not.toContain('批量导入');
  expect(root.querySelector('button[aria-label="处理计量"]')).toBeNull();
});
