import type { SchemeAssetWithImage } from '#/api/core/assets';
import type { SchemeRecord } from '#/api/core/schemes';

import { createApp, h } from 'vue';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { flush } from '../../../projects/__tests__/fake-vben';
import Resources from '../Resources.vue';

const state = vi.hoisted(() => ({
  authorized: new Set<string>(),
  confirm: vi.fn(),
  deleteAssetApi: vi.fn(),
  refresh: vi.fn(),
}));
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
    Alert: wrapper,
    Card: wrapper,
    Image: wrapper,
    InputNumber: wrapper,
    Spin: wrapper,
    Tag: wrapper,
    Button: { template: '<button><slot/></button>' },
    Modal: { confirm: state.confirm },
    message: { success: vi.fn() },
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

function mount() {
  const assets = ['rendering', 'mask'].map((type, i) => ({
    type,
    id: type,
    name: type,
    isActive: true,
    schemeCode: 'S1',
    createdAt: '',
    sortOrder: 0,
    revision: 4,
    currentVersion: null,
    relatedAssetId: i ? 'rendering' : null,
  })) as SchemeAssetWithImage[];
  const root = document.createElement('div');
  const app = createApp(() =>
    h(Resources, {
      scheme: { code: 'S1', publishStatus: 'published' } as SchemeRecord,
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
