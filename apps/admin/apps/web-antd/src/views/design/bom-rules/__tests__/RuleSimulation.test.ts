import type { App } from 'vue';

import type { Simulation } from '#/api/core/design/bom-rules';

import { createApp, h } from 'vue';

import { afterEach, expect, it, vi } from 'vitest';

import RuleSimulation from '../RuleSimulation.vue';

const mocks = vi.hoisted(() => ({
  listBoms: vi.fn(),
  listDesigns: vi.fn(),
  simulate: vi.fn(),
}));

vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: () => true }),
}));
vi.mock('#/api/core/design/bom', () => ({
  listDesignBomVersionsApi: mocks.listBoms,
}));
vi.mock('#/api/core/design/records', () => ({
  listDesigns: mocks.listDesigns,
}));
vi.mock('#/api/core/design/bom-rules', () => ({
  ruleApi: () => ({ simulate: mocks.simulate }),
}));
vi.mock('@vben/common-ui', async () => ({
  Page: 'div',
  VbenCheckbox: 'div',
  ...(await import('./fake-vben')),
}));
vi.mock('#/adapter/vxe-table', () => import('./fake-vben'));
vi.mock('#/adapter/form', async () => {
  const { defineComponent, reactive } = await import('vue');
  return {
    useVbenForm({
      schema,
      handleValuesChange,
    }: {
      schema: Array<{
        fieldName: string;
        defaultValue?: string;
        component: string;
        componentProps: () => { options: { value: string; label: string }[] };
      }>;
      handleValuesChange: (
        values: Record<string, string | undefined>,
        changed: string[],
      ) => void;
    }) {
      const values = reactive(
        Object.fromEntries(
          schema.map((field) => [field.fieldName, field.defaultValue]),
        ),
      );
      function setFieldValue(key: string, value: string) {
        values[key] = value;
        handleValuesChange(values, [key]);
      }
      return [
        defineComponent({
          setup: () => () =>
            h(
              'div',
              schema
                .filter((field) => field.component === 'Select')
                .map((field) =>
                  h(
                    'select',
                    {
                      value: values[field.fieldName],
                      onChange: (event: Event) =>
                        setFieldValue(
                          field.fieldName,
                          (event.target as HTMLSelectElement).value,
                        ),
                    },
                    field
                      .componentProps()
                      .options.map((option) =>
                        h('option', { value: option.value }, option.label),
                      ),
                  ),
                ),
            ),
        }),
        { setFieldValue },
      ];
    },
  };
});
vi.mock('ant-design-vue', async () => {
  const { defineComponent } = await import('vue');
  const wrapper = defineComponent({
    setup: (_, ctx) => () => h('div', ctx.slots.default?.()),
  });
  return {
    Alert: 'div',
    Button: defineComponent({
      props: { loading: Boolean, disabled: Boolean },
      emits: ['click'],
      setup: (props, ctx) => () =>
        h(
          'button',
          {
            disabled: props.disabled,
            'data-loading': String(props.loading),
            onClick: () => ctx.emit('click'),
          },
          ctx.slots.default?.(),
        ),
    }),
    Flex: wrapper,
    Pagination: 'div',
    TabPane: defineComponent({
      props: { tab: String },
      setup: (props, ctx) => () => h('div', [props.tab, ctx.slots.default?.()]),
    }),
    Tabs: wrapper,
    Tag: 'span',
    Tooltip: wrapper,
  };
});

const system = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'FS62布框',
  productSystemCode: 'fs62_fabric',
  initialized: true,
  schemaVersion: 2,
  capabilities: { bomRules: true, simulation: true, model: true },
  cases: [
    { id: '1', name: '单墙' },
    { id: '2', name: '多跨直墙' },
  ],
};

let app: App;
const container = document.createElement('div');
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount() {
  app = createApp(RuleSimulation, {
    system,
    lock: { expectedVersion: 2, expectedRevision: 3 },
    disabled: false,
  });
  app.mount(container);
}

afterEach(() => {
  app.unmount();
  vi.clearAllMocks();
});

it('拉取设计和历史清单选项时携带当前产品体系 ID', async () => {
  mocks.listDesigns.mockResolvedValue({ items: [], total: 0 });
  mocks.listBoms.mockResolvedValue({ items: [], total: 0 });
  mount();
  await flush();

  const sourceSelect = container.querySelectorAll('select')[0];
  if (!sourceSelect) throw new Error('找不到来源选择框');
  sourceSelect.value = 'design';
  sourceSelect.dispatchEvent(new Event('change'));
  await flush();
  expect(mocks.listDesigns).toHaveBeenCalledWith({
    page: 1,
    pageSize: 20,
    keyword: undefined,
    productSystemId: system.id,
  });

  sourceSelect.value = 'bom';
  sourceSelect.dispatchEvent(new Event('change'));
  await flush();
  expect(mocks.listBoms).toHaveBeenCalledWith({
    page: 1,
    pageSize: 20,
    keyword: undefined,
    productSystemId: system.id,
  });
});

it('旧试算请求晚返回时不覆盖新结果，也不提前结束新试算的 loading 状态', async () => {
  const first = Promise.withResolvers<Simulation>();
  const second = Promise.withResolvers<Simulation>();
  mocks.simulate
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  mount();
  await flush();

  const runButton = () => {
    const button = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === '开始试算',
    );
    if (!button) throw new Error('找不到开始试算按钮');
    return button;
  };
  const caseSelect = () => {
    const select = container.querySelectorAll('select')[1];
    if (!select) throw new Error('找不到标准案例选择框');
    return select;
  };

  runButton().click();
  await flush();
  expect(runButton().dataset.loading).toBe('true');

  caseSelect().value = '2';
  caseSelect().dispatchEvent(new Event('change'));
  await flush();
  expect(runButton().dataset.loading).toBe('false');

  runButton().click();
  await flush();
  expect(runButton().dataset.loading).toBe('true');

  first.resolve({
    differences: [
      { kind: 'quantity', label: '旧结果', before: '1', after: '2' },
    ],
    materials: [],
    layout: {},
    current: { rows: [] },
    draft: { rows: [] },
  });
  await flush();
  expect(runButton().dataset.loading).toBe('true');
  expect(container.textContent).not.toContain('旧结果');

  second.resolve({
    differences: [
      { kind: 'quantity', label: '新结果', before: '1', after: '3' },
    ],
    materials: [],
    layout: {},
    current: { rows: [] },
    draft: { rows: [] },
  });
  await flush();
  expect(runButton().dataset.loading).toBe('false');
  expect(container.textContent).toContain('全部变化（1）');
  expect(container.textContent).toContain('新结果');
  expect(container.textContent).not.toContain('旧结果');
});
