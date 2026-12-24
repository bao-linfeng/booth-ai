import type { App } from 'vue';

import { createApp, h } from 'vue';

import { afterEach, expect, it, vi } from 'vitest';

import Page from './index.vue';

const api = vi.hoisted(() => ({
  current: vi.fn(),
  draft: vi.fn(),
  publish: vi.fn(),
  restore: vi.fn(),
  save: vi.fn(),
  validate: vi.fn(),
}));
const codes = vi.hoisted(() => new Set<string>());
vi.mock('#/api/core/design/bom-rules', () => ({ ruleApi: api }));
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
vi.mock('./RuleConfiguration.vue', () => ({ default: 'div' }));
vi.mock('./RuleSimulation.vue', () => ({ default: 'div' }));
vi.mock('./SupplementalRules.vue', () => ({ default: 'div' }));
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
        ? h('div', [ctx.slots.default?.(), ctx.slots.footer?.()])
        : null,
  });
  return {
    Alert: 'div',
    Button: 'button',
    Card: wrapper,
    Checkbox: 'div',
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
    Modal: { confirm: ({ onOk }: { onOk: () => void }) => onOk() },
    Select: 'div',
    Spin: wrapper,
    Table: 'div',
    TabPane: wrapper,
    Tabs: wrapper,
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
async function mount(...permissions: string[]) {
  permissions.forEach((code) => codes.add(`design-bom-rules.${code}`));
  api.current.mockResolvedValue({ version: 2, settings });
  api.draft.mockResolvedValue(draft);
  app = createApp(Page);
  app.mount(container);
  await flush();
}
afterEach(() => {
  app.unmount();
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
    .mockResolvedValueOnce({ errors: ['规格无效'], warnings: [] })
    .mockResolvedValueOnce({ errors: [], warnings: [] });
  await click('发布规则');
  expect(button('确认差异并发布')).toBeUndefined();
  await click('发布规则');
  expect(api.publish).not.toHaveBeenCalled();
  api.publish.mockResolvedValue({ version: 3, settings });
  await click('确认差异并发布');
  expect(api.publish).toHaveBeenCalledWith({ ...lock, expectedRevision: 11 });
  expect(button('发布规则')?.disabled).toBe(true);
});
