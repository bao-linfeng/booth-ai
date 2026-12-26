import type { App } from 'vue';

import type { SchemeRecord } from '#/api/core/schemes';

import { createApp, h, shallowRef } from 'vue';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { flush } from '../../../projects/__tests__/fake-vben';
import Basic from '../Basic.vue';

const form = await vi.hoisted(async () => {
  const { createFakeForm } =
    await import('../../../projects/__tests__/fake-vben');
  return createFakeForm();
});
const api = vi.hoisted(() => ({
  getSchemeOptionsApi: vi.fn(async () => ({
    opening_count: [{ itemValue: '2', label: '双开' }],
  })),
  createSchemeApi: vi.fn(),
  updateSchemeApi: vi.fn(),
}));
const leave = vi.hoisted(() => vi.fn());
vi.mock('vue-router', () => ({
  onBeforeRouteLeave: leave,
  onBeforeRouteUpdate: vi.fn(),
}));
vi.mock('#/api/core/schemes', () => api);
vi.mock('#/adapter/form', () => ({
  useVbenForm: form.useVbenForm,
  z: { string: () => ({ trim: () => ({ min: () => ({}) }) }) },
}));
vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: () => true }),
}));
vi.mock('ant-design-vue', async () => {
  const { fakeAntd } = await import('../../../projects/__tests__/fake-vben');
  return {
    ...(await fakeAntd()),
    Spin: { template: '<div><slot/></div>' },
    Modal: { confirm: ({ onCancel }: { onCancel: () => void }) => onCancel() },
  };
});
let app: App;
const initial = {
  code: 'A1',
  name: '原名',
  editRevision: 2,
  industryIds: ['x'],
  areaM2: '12.00',
} as SchemeRecord;
const created = vi.fn();
const dirty = vi.fn();
const scheme = shallowRef<SchemeRecord>();
async function mount(detail?: SchemeRecord) {
  scheme.value = detail;
  app = createApp(() =>
    h(Basic, { scheme: scheme.value, onCreated: created, onDirty: dirty }),
  );
  app.mount(document.createElement('div'));
  await flush();
}
afterEach(() => {
  app.unmount();
  vi.clearAllMocks();
});
describe('方案信息统一编辑', () => {
  it('字典回填与新建草稿，同一次提交只创建一次', async () => {
    await mount();
    expect(form.options('openingCount')).toEqual([{ label: '双开', value: 2 }]);
    form.edit({ code: 'A1', name: '新方案', industryIds: ['foo', 'bar'] });
    api.createSchemeApi.mockResolvedValue(initial);
    await Promise.all([
      form.api.validateAndSubmitForm(),
      form.api.validateAndSubmitForm(),
    ]);
    expect(api.createSchemeApi).toHaveBeenCalledTimes(1);
    expect(api.createSchemeApi).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'A1', industryIds: ['foo', 'bar'] }),
    );
    expect(created).toHaveBeenCalledWith('A1');
  });
  it('其他标签刷新与冲突保留输入和原修订号，离开可取消', async () => {
    await mount(initial);
    expect(form.state.values.areaM2).toBe(12);
    form.edit({ name: '正在修改', industryIds: ['x', 'y'] });
    scheme.value = { ...initial, name: '其他人修改', editRevision: 3 };
    await flush();
    expect(dirty).toHaveBeenLastCalledWith(true);
    api.updateSchemeApi.mockRejectedValueOnce({ response: { status: 409 } });
    await form.api.validateAndSubmitForm();
    expect(api.updateSchemeApi).toHaveBeenCalledWith('A1', {
      name: '正在修改',
      industryIds: ['x', 'y'],
      editRevision: 2,
    });
    expect(form.state.values.name).toBe('正在修改');
    expect(await leave.mock.calls[0]?.[0]()).toBe(false);
  });
  it('保存后采用新修订号并解除离开提醒', async () => {
    await mount(initial);
    form.edit({ notes: '新备注' });
    api.updateSchemeApi.mockResolvedValue({
      ...initial,
      notes: '新备注',
      editRevision: 3,
    });
    await form.api.validateAndSubmitForm();
    expect(await leave.mock.calls[0]?.[0]()).toBe(true);
    form.edit({ notes: '再修改' });
    await form.api.validateAndSubmitForm();
    expect(api.updateSchemeApi).toHaveBeenLastCalledWith('A1', {
      notes: '再修改',
      editRevision: 3,
    });
  });
});
