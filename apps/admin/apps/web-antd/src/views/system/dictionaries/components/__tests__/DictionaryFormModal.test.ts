import { createApp, h, ref } from 'vue';

import { expect, it, vi } from 'vitest';

import DictionaryFormModal from '../DictionaryFormModal.vue';

const { form, modal } = await vi.hoisted(async () => {
  const { createFakeForm, createFakeModal } =
    await import('#/views/projects/__tests__/fake-vben');
  return { form: createFakeForm(), modal: createFakeModal() };
});
const api = vi.hoisted(() => ({
  createDictionaryApi: vi.fn(),
  updateDictionaryApi: vi.fn(),
}));
vi.mock('#/adapter/form', () => ({ useVbenForm: form.useVbenForm }));
vi.mock('@vben/common-ui', () => ({ useVbenModal: modal.useVbenModal }));
vi.mock('ant-design-vue', () => ({ message: { success: vi.fn() } }));
vi.mock('#/api/core/dictionaries', () => api);

it('编辑仅提交可修改字段，重新新建时恢复编码和类型', async () => {
  const dialog = ref<InstanceType<typeof DictionaryFormModal>>();
  const reload = vi.fn();
  const app = createApp({
    render: () => h(DictionaryFormModal, { ref: dialog, onReload: reload }),
  });
  app.mount(document.createElement('div'));
  try {
    const fields = {
      name: '名称',
      description: null,
      enabled: false,
      sortOrder: 3,
    };
    const identity = { code: 'demo', type: '示例' };
    if (!dialog.value) throw new Error('字典弹窗未挂载');
    await dialog.value.open({
      ...fields,
      ...identity,
      id: 'd',
      createdAt: '',
      updatedAt: '',
      name: '旧名称',
    });
    for (const key of ['code', 'type'])
      expect(form.field(key).componentProps?.disabled).toBe(true);
    form.edit(fields);
    await modal.confirm();
    expect(api.updateDictionaryApi).toHaveBeenCalledWith('d', fields);
    expect(reload).toHaveBeenCalledOnce();
    await dialog.value.open();
    for (const key of ['code', 'type'])
      expect(form.field(key).componentProps?.disabled).toBe(false);
    form.edit({ ...fields, ...identity });
    await modal.confirm();
    expect(api.createDictionaryApi).toHaveBeenCalledWith({
      ...fields,
      ...identity,
    });
  } finally {
    app.unmount();
  }
});
