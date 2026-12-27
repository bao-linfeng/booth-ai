import type { SchemeAssetWithImage } from '#/api/core/assets';
import type { SchemeRecord } from '#/api/core/schemes';

import { createApp, h } from 'vue';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { button, flush } from '../../../projects/__tests__/fake-vben';
import Resources from '../Resources.vue';

const state = vi.hoisted(() => ({
  authorized: new Set<string>(),
  confirm: vi.fn(),
  deleteAssetApi: vi.fn(),
  refresh: vi.fn(),
  createRenderReviewApi: vi.fn(),
  getRenderReviewsApi: vi.fn(),
}));
const { form, modal } = await vi.hoisted(async () => {
  const { createFakeForm, createFakeModal } =
    await import('../../../projects/__tests__/fake-vben');
  return { form: createFakeForm(), modal: createFakeModal() };
});
vi.mock('#/api/core/reviews', () => state);
vi.mock('#/adapter/form', () => ({ useVbenForm: form.useVbenForm }));
vi.mock('@vben/common-ui', () => ({ useVbenModal: modal.useVbenModal }));
vi.mock('@vben/utils', () => ({ formatDateTime: (value: string) => value }));
vi.mock('#/api/core/assets', () => ({ deleteAssetApi: state.deleteAssetApi }));
vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: (codes: string[]) =>
      codes.some((code) => state.authorized.has(code)),
  }),
}));
vi.mock('ant-design-vue', () => {
  const wrapper = {
    template: '<div><slot name="title"/><slot name="extra"/><slot/></div>',
  };
  return {
    Alert: { template: '<div><slot name="action"/></div>' },
    Card: wrapper,
    Image: wrapper,
    InputNumber: wrapper,
    Spin: wrapper,
    Tag: wrapper,
    Button: { template: '<button><slot/></button>' },
    Modal: { confirm: state.confirm },
    message: { success: vi.fn(), warning: vi.fn() },
  };
});
vi.mock('../../../assets/artworks/components/UploadModal.vue', () => ({
  default: { render: () => null },
}));
vi.mock('../../../assets/venue-materials/components/UploadModal.vue', () => ({
  default: { render: () => null },
}));
vi.mock('../../../assets/masks/components/UploadModal.vue', () => ({
  default: { render: () => null },
}));
vi.mock('../../../assets/renderings/components/UploadModal.vue', () => ({
  default: { render: () => null },
}));
vi.mock('../../../assets/masks/components/PairModal.vue', () => ({
  default: { render: () => null },
}));
vi.mock('../../../assets/masks/components/MaskOverlayModal.vue', () => ({
  default: { render: () => null },
}));

function mount(publishStatus = 'published') {
  const assets = ['rendering', 'mask', 'drawing'].map((type, i) => ({
    type,
    id: type,
    name: type,
    isActive: true,
    schemeCode: 'S1',
    createdAt: '',
    sortOrder: 0,
    revision: 4,
    currentVersion: { id: `${type}-version`, widthPx: 800, heightPx: 600 },
    relatedAssetId: i === 1 ? 'rendering' : null,
    metadata: type === 'drawing' ? { viewCodes: ['front'] } : {},
  })) as SchemeAssetWithImage[];
  const root = document.createElement('div');
  const app = createApp(() =>
    h(Resources, {
      scheme: { code: 'S1', publishStatus } as SchemeRecord,
      assets,
      onRefresh: state.refresh,
    }),
  );
  app.component('RouterLink', { template: '<a><slot/></a>' });
  app.mount(root);
  afterEachUnmount = () => app.unmount();
  return root;
}
let afterEachUnmount: () => void;
afterEach(() => {
  afterEachUnmount();
  state.authorized.clear();
  vi.clearAllMocks();
});
describe('方案资源操作', () => {
  function prepareReview() {
    for (const code of [
      'schemes.read',
      'schemes.review',
      'assets-masks.read',
      'assets-masks.preview',
      'assets-renderings.read',
      'assets-renderings.preview',
    ])
      state.authorized.add(code);
    const item = {
      type: 'mask',
      assetId: 'mask',
      assetRevision: 4,
      versionId: 'mask-version',
      renderingVersionId: 'rendering-version',
      coverage: 0.25,
      decision: null,
    };
    state.getRenderReviewsApi.mockResolvedValue({
      enabled: true,
      items: [item],
      history: [
        { ...item, decision: 'reject', notes: '漏标', adminName: '王工' },
      ],
    });
    return item;
  }
  it('展示覆盖率和复核历史，驳回必填原因并提交两张图片的当前版本', async () => {
    prepareReview();
    const root = mount('draft');
    await flush();
    expect(root.textContent).toContain('25.00%');
    expect(root.textContent).toContain('王工');
    button(root, '复核').click();
    await flush();
    form.edit({ decision: 'reject', notes: '  ' });
    await modal.confirm();
    expect(state.createRenderReviewApi).not.toHaveBeenCalled();
    form.edit({ notes: ' 遮挡区域错误 ' });
    await modal.confirm();
    expect(state.createRenderReviewApi).toHaveBeenCalledWith('S1', {
      type: 'mask',
      assetId: 'mask',
      assetRevision: 4,
      versionId: 'mask-version',
      renderingVersionId: 'rendering-version',
      decision: 'reject',
      notes: '遮挡区域错误',
    });
    expect(state.refresh).toHaveBeenCalledOnce();
  });
  it('关联效果图版本变化时禁止复核，提示刷新', async () => {
    prepareReview().renderingVersionId = 'old';
    const root = mount('draft');
    await flush();
    expect(root.textContent).toContain('重新加载');
    expect(root.textContent).not.toContain('待复核');
  });
  it('标明自动报馆底稿及缺少视向，按当前图纸版本提交复核', async () => {
    for (const code of [
      'schemes.read',
      'schemes.review',
      'assets-drawings.read',
      'assets-drawings.download',
    ])
      state.authorized.add(code);
    const target = {
      type: 'drawing',
      assetId: 'drawing',
      versionId: 'drawing-version',
      assetRevision: 4,
      renderingVersionId: null,
    };
    state.getRenderReviewsApi.mockResolvedValue({
      enabled: true,
      items: [{ ...target, generated: true, coverage: null, decision: null }],
      history: [],
    });
    const root = mount('draft');
    await flush();
    expect(root.textContent).toContain('报馆底稿');
    expect(root.textContent).toContain('缺少俯视图');
    expect(root.textContent).not.toContain('缺少正视图');
    button(root, '复核').click();
    await flush();
    form.edit({ decision: 'pass' });
    await modal.confirm();
    expect(state.createRenderReviewApi).toHaveBeenCalledWith('S1', {
      ...target,
      decision: 'pass',
      notes: null,
    });
  });
  it('缺少效果图预览权限时只可查看复核状态', async () => {
    prepareReview();
    state.authorized.delete('assets-renderings.preview');
    const root = mount('draft');
    await flush();
    expect(root.textContent).toContain('待复核');
    expect(
      [...root.querySelectorAll('button')].some(
        (el) => el.textContent?.trim() === '复核',
      ),
    ).toBe(false);
  });
  it('删除前说明配对与下线影响，取消不提交，确认后带修订并刷新', async () => {
    for (const type of ['renderings', 'masks'])
      for (const action of ['read', 'delete'])
        state.authorized.add(`assets-${type}.${action}`);
    const root = mount();
    const button = [...root.querySelectorAll('button')].find(
      (el) => el.textContent?.trim() === '删除',
    );
    button?.click();
    expect(state.confirm.mock.calls[0]?.[0].content).toMatch(/蒙版.*下线/);
    state.confirm.mock.calls[0]?.[0].onCancel();
    await flush();
    expect(state.deleteAssetApi).not.toHaveBeenCalled();
    button?.click();
    state.confirm.mock.calls[1]?.[0].onOk();
    await flush();
    expect(state.deleteAssetApi).toHaveBeenCalledWith('S1', 'rendering', 4, {
      withPairedMasks: true,
    });
    expect(state.refresh).toHaveBeenCalledOnce();
  });
  it('受限角色不可查看蒙版、修改图片或进入物料清单', () => {
    state.authorized.add('assets-renderings.read');
    const root = mount();
    expect(root.textContent).toContain('rendering');
    expect(root.textContent).not.toMatch(/mask|删除|替换|物料清单/);
  });
});
