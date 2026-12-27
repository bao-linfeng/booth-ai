import type { App } from 'vue';

import type { SchemeListRow } from '#/api/core/schemes';

import { createApp, h } from 'vue';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { button } from '../../../projects/__tests__/fake-vben';
import DesignTemplateStatus from '../DesignTemplateStatus.vue';

const state = vi.hoisted(() => ({
  confirm: vi.fn(),
  confirmDesignTemplateApi: vi.fn(),
  denied: '',
  refresh: vi.fn(),
  success: vi.fn(),
}));
vi.mock('#/api/core/schemes', () => state);
vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: (codes: string[]) =>
      codes.some((code) => code !== state.denied),
  }),
}));
vi.mock('ant-design-vue', async () => {
  const { fakeAntd } = await import('../../../projects/__tests__/fake-vben');
  return {
    ...(await fakeAntd()),
    message: { success: state.success },
    Modal: { confirm: state.confirm },
  };
});

let app: App;
type Info = NonNullable<SchemeListRow['designTemplate']>;
function mount(status: Info['status'] = 'pending') {
  const root = document.createElement('div');
  const info = { revision: 2, schemeRevision: 13, status } as Info;
  app = createApp(() =>
    h(DesignTemplateStatus, {
      code: 'S1',
      disabled: false,
      info,
      onRefresh: state.refresh,
    }),
  );
  app.mount(root);
  return root;
}
afterEach(() => {
  app.unmount();
  state.denied = '';
  vi.resetAllMocks();
});

describe('重新确认设计模板', () => {
  it.each(['confirmed', 'incompatible'] as const)(
    '%s 时不允许提交',
    (status) => {
      expect(mount(status).querySelector('button')).toBeNull();
    },
  );
  it.each([
    'schemes.read',
    'design-records.detail',
    'schemes.promote-from-design',
  ])('缺少 %s 权限时隐藏操作', (code) => {
    state.denied = code;
    expect(mount().querySelector('button')).toBeNull();
  });
  it('确认时核对权限，提交两项版本并刷新', async () => {
    button(mount(), '重新确认模板').click();
    const onOk = state.confirm.mock.calls[0]?.[0]?.onOk;
    state.denied = 'schemes.promote-from-design';
    await onOk();
    expect(state.confirmDesignTemplateApi).not.toHaveBeenCalled();
    state.denied = '';
    await onOk();
    expect(state.confirmDesignTemplateApi).toHaveBeenCalledWith('S1', {
      expectedSchemeRevision: 13,
      expectedTemplateRevision: 2,
    });
    expect(state.refresh).toHaveBeenCalledOnce();
    expect(state.success).toHaveBeenCalledOnce();
  });
  it('版本冲突时刷新状态并保留失败提示', async () => {
    state.confirmDesignTemplateApi.mockRejectedValue(new Error('conflict'));
    button(mount(), '重新确认模板').click();
    await state.confirm.mock.calls[0]?.[0]?.onOk();
    expect(state.refresh).toHaveBeenCalledOnce();
    expect(state.success).not.toHaveBeenCalled();
  });
});
