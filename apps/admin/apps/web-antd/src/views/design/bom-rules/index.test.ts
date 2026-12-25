import type { App } from 'vue';

import { createApp, h } from 'vue';

import { afterEach, expect, it, vi } from 'vitest';

import Page from './index.vue';
import { editors } from './registry';

const api = vi.hoisted(() => ({
  systems: vi.fn(),
  confirm: vi.fn(({ onOk }: { onOk: () => void }) => onOk()),
  select: vi.fn(),
  current: vi.fn(),
  draft: vi.fn(),
  publish: vi.fn(),
  restore: vi.fn(),
  save: vi.fn(),
  validate: vi.fn(),
}));
const codes = vi.hoisted(() => new Set<string>());
vi.mock('#/api/core/design/bom-rules', () => ({
  listRuleSystems: api.systems,
  ruleApi: api.select,
}));
vi.mock('../records/LayoutPreview.vue', () => ({ default: 'div' }));
vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: ([code]: string[]) => codes.has(code ?? ''),
  }),
}));
vi.mock('@vben/common-ui', () => ({ Page: 'div' }));
vi.mock('@vben/utils', () => ({
  cloneDeep: structuredClone,
  formatDateTime: String,
}));
vi.mock('./fs62/RuleConfiguration.vue', () => ({
  default: {
    props: ['tab'],
    setup: (props: { tab: string }) => () =>
      h('div', { 'data-config-tab': props.tab }, `config:${props.tab}`),
  },
}));
vi.mock('./RuleSimulation.vue', () => ({
  default: {
    props: ['system', 'lock'],
    setup:
      (props: {
        system: { cases: { name: string }[] };
        lock: { expectedRevision: number };
      }) =>
      () =>
        h(
          'div',
          `${props.system.cases.map((c) => c.name).join(',')} · ${
            props.lock.expectedRevision
          }`,
        ),
  },
}));
vi.mock('./fs62/SupplementalRules.vue', () => ({ default: 'div' }));
vi.mock('./RuleVersions.vue', () => ({
  default: {
    props: ['canPublish'],
    emits: ['restore'],
    setup:
      (
        props: { canPublish: boolean },
        { emit }: { emit: (event: string, id: number) => void },
      ) =>
      () =>
        props.canPublish
          ? h('button', { onClick: () => emit('restore', 1) }, '恢复')
          : null,
  },
}));
vi.mock('ant-design-vue', async () => {
  const { defineComponent } = await import('vue');
  const wrapper = defineComponent({
    setup: (_, ctx) => () => h('div', ctx.slots.default?.()),
  });
  const Drawer = defineComponent({
    props: { open: Boolean },
    setup: (props, ctx) => () =>
      props.open
        ? h('div', { 'data-drawer': 'open' }, [
            ctx.slots.default?.(),
            ctx.slots.footer?.(),
          ])
        : null,
  });
  return {
    Alert: defineComponent({
      props: { message: String, description: String },
      setup: (props, ctx) => () =>
        h('div', [
          props.message,
          props.description ? h('div', props.description) : null,
          ctx.slots.description?.(),
          ctx.slots.action?.(),
        ]),
    }),
    Button: 'button',
    Card: wrapper,
    Checkbox: 'div',
    Collapse: wrapper,
    CollapsePanel: defineComponent({
      props: { header: String },
      setup: (props, ctx) => () =>
        h('div', [props.header, ctx.slots.default?.()]),
    }),
    Drawer,
    Flex: wrapper,
    Input: defineComponent({
      props: { value: String },
      emits: ['update:value'],
      setup: (props, ctx) => () =>
        h('input', {
          value: props.value,
          onInput: (e: Event) =>
            ctx.emit('update:value', (e.target as HTMLInputElement).value),
        }),
    }),
    message: { success: vi.fn() },
    Modal: { confirm: api.confirm },
    Select: defineComponent({
      props: {
        value: String,
        options: Array,
      },
      emits: ['change'],
      setup: (props, ctx) => () =>
        h(
          'select',
          {
            value: props.value,
            onChange: (e: Event) =>
              ctx.emit('change', (e.target as HTMLSelectElement).value),
          },
          (
            (props.options as Array<{ label: string; value: string }>) ?? []
          ).map((option) => h('option', { value: option.value }, option.label)),
        ),
    }),
    Spin: wrapper,
    Table: defineComponent({
      props: { dataSource: Array },
      setup: (props) => () =>
        h(
          'div',
          ((props.dataSource as Array<Record<string, unknown>>) ?? [])
            .map((row) => Object.values(row).join('|'))
            .join('\n'),
        ),
    }),
    TabPane: wrapper,
    Tabs: defineComponent({
      props: { activeKey: String },
      emits: ['update:activeKey'],
      setup: (props, ctx) => () =>
        h('div', { 'data-active-tab': props.activeKey }, ctx.slots.default?.()),
    }),
    Tag: 'span',
    Tooltip: wrapper,
  };
});
const settings = {
  frames: [],
  doors: [],
  connections: {},
  splitting: { horizontal: [992, 496] },
  rules: [],
  deckMm: 15,
};
const draft = { baseVersion: 2, revision: 8, settings, description: '测试' };
const lock = { expectedVersion: 2, expectedRevision: 8 };
let app: App;
const container = document.createElement('div');
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const system = {
  id: 'fs',
  productSystemCode: 'fs62_fabric',
  name: '布框',
  capabilities: { bomRules: true, simulation: true },
  initialized: true,
  cases: [{ id: '1', name: '单面标准墙' }],
};
async function mount(...permissions: string[]) {
  permissions.forEach((code) => codes.add(`design-bom-rules.${code}`));
  api.systems.mockResolvedValue([
    system,
    {
      ...system,
      id: 'demo',
      productSystemCode: 'demo',
      cases: [{ id: 'sample', name: '示例' }],
    },
    {
      ...system,
      id: 'unsupported',
      productSystemCode: 'unsupported',
      capabilities: { bomRules: false },
    },
    { ...system, id: 'missing', productSystemCode: 'missing' },
    {
      ...system,
      id: 'pending',
      productSystemCode: 'pending',
      initialized: false,
    },
  ]);
  api.select.mockImplementation((code: string) =>
    code === 'demo'
      ? {
          current: async () => ({ version: 7, settings: { length: 45 } }),
          draft: async () => null,
        }
      : api,
  );
  api.current.mockResolvedValue({ version: 2, settings });
  api.draft.mockResolvedValue(draft);
  app = createApp(Page);
  app.mount(container);
  await flush();
}
afterEach(() => {
  app.unmount();
  editors.delete('demo');
  codes.clear();
  vi.clearAllMocks();
});
function button(label: string) {
  return [...container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label,
  );
}
async function click(label: string) {
  const target = button(label);
  expect(target).toBeDefined();
  target?.click();
  await flush();
}
it('编辑权限仅可保存草稿，冲突后保留编辑内容和并发版本', async () => {
  await mount('write');
  expect(button('发布规则')).toBeUndefined();
  expect(button('恢复')).toBeUndefined();
  const input = container.querySelector<HTMLInputElement>('input');
  if (!input) {
    throw new Error('找不到规则描述输入框');
  }
  input.value = '调整';
  input.dispatchEvent(new Event('input'));
  await flush();
  api.save.mockRejectedValueOnce(new Error('REVISION_CONFLICT'));
  await click('保存草稿');
  expect(api.save).toHaveBeenCalledWith({
    ...lock,
    description: '调整',
    settings,
  });
  expect(container.querySelector('input')?.value).toBe('调整');
  expect(button('保存草稿')?.disabled).toBe(false);
});
it('从历史恢复仅写入草稿，校验通过并确认后发布最新修订', async () => {
  await mount('publish');
  expect(button('保存草稿')).toBeUndefined();
  api.restore.mockResolvedValue({ ...draft, revision: 11 });
  await click('恢复');
  expect(api.restore).toHaveBeenCalledWith(1, lock);
  expect(api.publish).not.toHaveBeenCalled();
  api.validate
    .mockResolvedValueOnce({ errors: [{ message: '规格无效' }], warnings: [] })
    .mockResolvedValueOnce({
      errors: [],
      warnings: [{ message: '请确认启用' }],
      reviewToken: 'review-11',
    });
  await click('发布规则');
  expect(button('确认差异并发布')).toBeUndefined();
  await click('发布规则');
  expect(api.publish).not.toHaveBeenCalled();
  api.publish.mockResolvedValue({ version: 3, settings });
  await click('确认差异并发布');
  expect(api.publish).toHaveBeenCalledWith(
    { ...lock, expectedRevision: 11 },
    'review-11',
  );
  expect(button('发布规则')?.disabled).toBe(true);
});

async function switchTo(id: string) {
  const select = container.querySelector('select');
  if (!select) throw new Error('找不到产品体系选择框');
  select.value = id;
  select.dispatchEvent(new Event('change'));
  await flush();
}
it('按体系重建工作区，隔离迟到的草稿、修订和业务 Tab', async () => {
  editors.set('demo', {
    sections: { demo: '长度' },
    component: () => h('div', '示例组件'),
    labels: {},
    description: '示例流程',
    summaries: (value) => ({ demo: JSON.stringify(value) }),
  });
  const late = Promise.withResolvers<typeof draft>();
  api.draft.mockReturnValueOnce(late.promise);
  await mount('write', 'simulate');
  await switchTo('demo');
  expect(api.select).toHaveBeenLastCalledWith('demo');
  late.resolve(draft);
  await flush();
  expect(container.textContent).toContain('示例 · 0');
  expect(container.textContent).toContain('长度');
  expect(container.textContent).toContain('45');
  expect(container.textContent).not.toContain('框架规格');
  expect(container.textContent).not.toContain('修订号');
  await switchTo('fs');
  expect(container.textContent).toContain('框架规格');
  expect(container.textContent).toContain('单面标准墙 · 8');
  expect(container.textContent).toContain('修订号 8');
  for (const [id, label] of [
    ['unsupported', '暂不支持自动算量'],
    ['missing', '暂不支持编辑'],
    ['pending', '待初始化'],
  ] as const) {
    await switchTo(id);
    expect(container.textContent).toContain(label);
    expect(button('保存草稿')).toBeUndefined();
  }
  expect(api.select).toHaveBeenCalledTimes(3);
});

it('取消切换时保留未保存的修改和当前工作区', async () => {
  await mount('write');
  const field = container.querySelector('input');
  if (!field) throw new Error('找不到规则描述输入框');
  field.value = '保留本地内容';
  field.dispatchEvent(new Event('input'));
  await flush();
  api.confirm.mockImplementationOnce(() => {});
  await switchTo('unsupported');
  expect(api.confirm).toHaveBeenCalledOnce();
  expect(container.querySelector('input')?.value).toBe('保留本地内容');
  expect(container.textContent).toContain('未保存');
  expect(button('保存草稿')?.disabled).toBe(false);
});

it('存在字典映射冲突时优先选中正常体系，切到冲突体系时展示冲突提示', async () => {
  codes.add('design-bom-rules.write');
  editors.set('demo', {
    sections: { demo: '长度' },
    component: () => h('div', '示例组件'),
    labels: {},
    description: '示例流程',
    summaries: (value) => ({ demo: JSON.stringify(value) }),
  });
  api.systems.mockResolvedValue([
    { ...system, id: 'dup-1', name: '布框旧值' },
    { ...system, id: 'dup-2', name: '布框新值' },
    {
      ...system,
      id: 'demo',
      productSystemCode: 'demo',
      name: '正常体系',
      cases: [{ id: 'sample', name: '示例' }],
    },
  ]);
  api.select.mockImplementation(() => ({
    current: async () => ({ version: 7, settings: { length: 45 } }),
    draft: async () => null,
  }));
  app = createApp(Page);
  app.mount(container);
  await flush();
  expect(container.textContent).toContain('长度');
  expect(container.textContent).not.toContain('重复映射');
  await switchTo('dup-1');
  expect(container.textContent).toContain('产品体系字典存在重复映射');
  expect(button('保存草稿')).toBeUndefined();
});

it('发布复核抽屉展示标准案例变更明细，校验错误与警告支持按 path 跳转对应 Tab', async () => {
  await mount('write', 'publish');
  api.validate.mockResolvedValueOnce({
    errors: [
      {
        code: 'FS62_REQUIRED_SKU',
        severity: 'error',
        path: 'graphicSku',
        message: '画面料号不能为空',
      },
    ],
    warnings: [],
    reviewToken: 'blocked',
  });
  await click('校验草稿');
  expect(container.textContent).toContain('画面料号');
  await click('前往「画面尺寸」');
  expect(
    container.querySelector<HTMLElement>('[data-active-tab]')?.dataset
      .activeTab,
  ).toBe('graphics');

  api.validate.mockResolvedValueOnce({
    errors: [],
    warnings: [
      {
        code: 'STANDARD_CASE_CHANGED',
        severity: 'warning',
        sourceId: '1',
        message: '单面标准墙 的算量结果有变化',
        params: {
          differences: [
            {
              kind: 'quantity',
              label: 'FS62-AC0001 大螺栓组合件',
              before: '6套',
              after: '12套',
            },
          ],
        },
      },
      {
        code: 'FS62_FRAME_DISABLED',
        severity: 'warning',
        path: 'frames[0].enabled',
        sku: 'FS62-496x992',
        message: '存在停用的标准框或门规格，请确认适用范围',
      },
    ],
    reviewToken: 'review-diff',
  });
  await click('发布规则');
  const drawer = container.querySelector('[data-drawer="open"]');
  expect(drawer).not.toBeNull();
  expect(drawer?.textContent).toContain('查看变更明细（1 项）');
  expect(drawer?.textContent).toContain('FS62-AC0001 大螺栓组合件');
  expect(drawer?.textContent).toContain('6套');
  expect(drawer?.textContent).toContain('12套');
  expect(drawer?.textContent).toContain('标准框 / #1 / 启用');
  const jumpInDrawer = [...(drawer?.querySelectorAll('button') ?? [])].find(
    (b) => b.textContent?.trim() === '前往「框架规格」',
  );
  expect(jumpInDrawer).toBeDefined();
  jumpInDrawer?.click();
  await flush();
  expect(container.querySelector('[data-drawer="open"]')).toBeNull();
  expect(
    container.querySelector<HTMLElement>('[data-active-tab]')?.dataset
      .activeTab,
  ).toBe('product');
});

it('保存草稿触发 Schema 校验失败时展示 details.errors 并可跳转对应 Tab', async () => {
  await mount('write');
  const input = container.querySelector<HTMLInputElement>('input');
  if (!input) throw new Error('找不到规则描述输入框');
  input.value = '修改说明';
  input.dispatchEvent(new Event('input'));
  await flush();
  api.save.mockRejectedValueOnce({
    response: {
      data: {
        error: {
          reason: 'DESIGN_BOM_RULES_INVALID',
          details: {
            errors: [
              {
                code: 'FS62_SCHEMA_INVALID',
                severity: 'error',
                path: 'capSku',
                message: '封盖料号：不能为空',
              },
            ],
          },
        },
      },
    },
  });
  await click('保存草稿');
  expect(container.textContent).toContain('封盖料号：不能为空');
  await click('前往「立柱与门」');
  expect(
    container.querySelector<HTMLElement>('[data-active-tab]')?.dataset
      .activeTab,
  ).toBe('columns');
});
