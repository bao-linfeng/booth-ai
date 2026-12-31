import type { App } from 'vue';

import { createApp, h } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { button, flush } from '../../../projects/__tests__/fake-vben';
import PromoteDesign from '../PromoteDesign.vue';

const { form, modal } = await vi.hoisted(async () => {
  const { createFakeForm, createFakeModal } =
    await import('../../../projects/__tests__/fake-vben');
  return { form: createFakeForm(), modal: createFakeModal() };
});
const state = vi.hoisted(() => ({
  getPromotionOptions: vi.fn(),
  promoteDesign: vi.fn(),
  push: vi.fn(),
  codes: new Set<string>(),
}));

vi.mock('#/adapter/form', () => ({ useVbenForm: form.useVbenForm }));
vi.mock('@vben/common-ui', () => ({ useVbenModal: modal.useVbenModal }));
vi.mock('ant-design-vue', async () => {
  const { fakeAntd } = await import('../../../projects/__tests__/fake-vben');
  return {
    ...(await fakeAntd()),
    message: { success: vi.fn(), warning: vi.fn() },
  };
});
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: state.push, hasRoute: () => true }),
}));
vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: (codes: string[]) =>
      codes.some((code) => state.codes.has(code)),
  }),
}));
vi.mock('#/api/core/design/promotion', () => state);
vi.mock('#/api/core/projects', () => ({
  poolReasonLabels: {},
  projectEventLabels: {},
  statusLabels: {},
}));
vi.mock('@vben/utils', () => ({ formatDateTime: (s: string) => s }));

let app: App;
let root: HTMLElement;
beforeEach(async () => {
  vi.resetAllMocks();
  state.codes.clear();
  state.codes.add('schemes.promote-from-design');
  state.getPromotionOptions.mockResolvedValue({
    revision: 42,
    fullModelJobId: 'full',
    structureModelJobId: 'structure',
    bomVersionId: 'bom',
  });
  root = document.createElement('div');
  app = createApp(() => h(PromoteDesign, { designId: 'design' }));
  app.mount(root);
  button(root, '转为标准方案').click();
  await flush();
  form.edit({ authorizationBasis: '授权文件 123' });
});
afterEach(() => {
  vi.useRealTimers();
  app.unmount();
});

describe('设计转正', () => {
  it('列明缺失的渲染资源和上传位置，补齐后沿用原请求重试', async () => {
    state.promoteDesign
      .mockRejectedValueOnce({
        response: {
          data: {
            error: {
              reason: 'DESIGN_PROMOTION_RENDER_ASSETS_MISSING',
              details: { missingAssets: ['scene', 'parts-library'] },
            },
          },
        },
      })
      .mockResolvedValueOnce({ status: 'completed', schemeCode: 'B' });
    await modal.confirm();
    expect(root.textContent).toContain('缺少默认场景、实体零件库');
    expect(root.textContent).toContain('渲染资源」上传对应的 .blend 文件');
    expect(modal.api.setState).toHaveBeenCalledWith({
      confirmText: '重试创建草稿',
    });
    await modal.confirm();
    expect(state.promoteDesign.mock.calls[1]).toEqual(
      state.promoteDesign.mock.calls[0],
    );
    expect(root.textContent).not.toContain('缺少默认场景');
    expect(modal.state.open).toBe(false);
  });
  it('具有两类上传权限时默认自动补图，渲染失败重试换键，成功后进入方案资源', async () => {
    state.codes.add('assets-masks.upload');
    state.codes.add('assets-drawings.upload');
    state.codes.add('schemes.read');
    button(root, '转为标准方案').click();
    await flush();
    expect(form.state.values.supplements).toBe(true);
    form.edit({
      authorizationBasis: '授权文件 123',
      mode: 'full',
      authorizedScope: '模型及全部视图',
    });
    state.promoteDesign
      .mockRejectedValueOnce({
        response: {
          data: { error: { reason: 'DESIGN_PROMOTION_RENDER_FAILED' } },
        },
      })
      .mockResolvedValueOnce({ status: 'completed', schemeCode: 'B' });
    await modal.confirm();
    await modal.confirm();
    const [first, second] = state.promoteDesign.mock.calls;
    expect(first?.[1]).toMatchObject({ supplements: true, mode: 'full' });
    expect(second?.[1].requestKey).not.toBe(first?.[1].requestKey);
    expect(state.push).toHaveBeenCalledWith({
      name: 'SchemeDetail',
      params: { code: 'B' },
      query: { tab: 'assets' },
    });
  });
  it('缺少报馆图上传权限时不得提交自动补图', async () => {
    state.codes.add('assets-masks.upload');
    form.edit({ supplements: true });
    await modal.confirm();
    expect(state.promoteDesign).not.toHaveBeenCalled();
  });
  it('结构转正轮询沿用请求键和设计版本，不传私有模型，成功后按权限跳转', async () => {
    state.codes.add('schemes.read');
    state.promoteDesign
      .mockResolvedValueOnce({
        status: 'rendering',
        fullModelJobId: 'replacement',
      })
      .mockResolvedValueOnce({ status: 'completed', schemeCode: 'A' });
    vi.useFakeTimers();
    const pending = modal.confirm();
    await vi.advanceTimersByTimeAsync(3000);
    await pending;
    expect(state.promoteDesign.mock.calls[0]).toEqual([
      'design',
      {
        requestKey: expect.any(String),
        expectedRevision: 42,
        bomVersionId: 'bom',
        mode: 'structure',
        authorizationBasis: '授权文件 123',
      },
    ]);
    expect(state.promoteDesign.mock.calls[1]).toEqual(
      state.promoteDesign.mock.calls[0],
    );
    expect(state.push).toHaveBeenCalledWith({
      name: 'SchemeDetail',
      params: { code: 'A' },
    });
  });
  it('完整转正要求授权范围，重试复用请求键，改动后换键，无方案查看权限不跳转', async () => {
    form.edit({ mode: 'full', includeStructure: true });
    expect(form.resolved('authorizedScope').rules).toBe('required');
    await modal.confirm();
    expect(state.promoteDesign).not.toHaveBeenCalled();
    form.edit({ authorizedScope: '模型及效果图' });
    state.promoteDesign
      .mockRejectedValueOnce(new Error('timeout'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ status: 'completed', schemeCode: 'B' });
    await modal.confirm();
    await modal.confirm();
    form.edit({ includeStructure: false });
    await modal.confirm();
    const [first, second, third] = state.promoteDesign.mock.calls;
    expect(first?.[1]).toMatchObject({
      mode: 'full',
      fullModelJobId: 'full',
      structureModelJobId: 'structure',
      authorizedScope: '模型及效果图',
    });
    expect(second).toEqual(first);
    expect(third?.[1].requestKey).not.toBe(first?.[1].requestKey);
    expect(third?.[1]).not.toHaveProperty('structureModelJobId');
    expect(state.push).not.toHaveBeenCalled();
  });
  it('权限撤销时阻止提交', async () => {
    state.codes.clear();
    await modal.confirm();
    expect(state.promoteDesign).not.toHaveBeenCalled();
  });
});
