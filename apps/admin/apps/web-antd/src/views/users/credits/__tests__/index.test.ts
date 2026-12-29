import type { App, Component } from 'vue';

import type { CreditKind, CreditListParams } from '#/api/core/credits';

import { createApp, nextTick } from 'vue';

import { afterEach, expect, it, vi } from 'vitest';

import Backgrounds from '#/views/design/backgrounds/index.vue';
import Concepts from '#/views/design/concepts/index.vue';

import CreditList from '../index.vue';

const jobId = 'c0d33842-4c46-44bd-b5a4-0b346b168d7d';
const mocks = vi.hoisted(() => ({
  getCreditTransactionsApi: vi.fn(),
  getBackgroundJobAdminApi: vi.fn(),
  getDesignConceptJobDetailApi: vi.fn(),
  open: vi.fn(),
  push: vi.fn(),
  permission: '',
  query: {} as { jobId?: string },
}));
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: mocks.query }),
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock('@vben/access', () => ({
  useAccess: () => ({
    hasAccessByCodes: (codes: string[]) => codes.includes(mocks.permission),
  }),
}));
vi.mock('#/api/core/credits', () => mocks);
vi.mock('#/api/core/design/background-jobs', () => mocks);
vi.mock('#/api/core/design/concept-jobs', () => mocks);
vi.mock('#/api/core/user-manage', () => ({
  getUserListApi: async () => ({ data: [] }),
}));
vi.mock('../components/RechargeModal.vue', () => ({ default: () => null }));
vi.mock('../components/SignInConfigModal.vue', () => ({ default: () => null }));
vi.mock('@vben/utils', () => ({
  debounce: (fn: unknown) => fn,
  formatDateTime: (value: string) => value,
}));
vi.mock('ant-design-vue', async () => {
  const { fakeAntd } = await import('#/views/projects/__tests__/fake-vben');
  const components = await fakeAntd();
  return {
    ...components,
    Descriptions: components.Tag,
    DescriptionsItem: components.Tag,
    Spin: components.Tag,
    Image: components.Tag,
  };
});
vi.mock('@vben/common-ui', async () => {
  const { defineComponent, h } = await import('vue');
  const pass = defineComponent(
    (_, { slots }) =>
      () =>
        h('div', slots.default?.()),
  );
  return {
    Page: pass,
    useVbenDrawer: () => [pass, { open: mocks.open }],
  };
});

type Grid = {
  formOptions: {
    schema: Array<{
      fieldName: string;
      componentProps: { options: Array<{ label: string; value: CreditKind }> };
    }>;
  };
  gridOptions: {
    proxyConfig: {
      ajax: {
        query: (
          params: { page: { currentPage: number; pageSize: number } },
          values: Partial<CreditListParams>,
        ) => Promise<{ items: unknown[]; total: number }>;
      };
    };
  };
};
let grid: Grid;
const background = {
  amount: -30,
  kind: 'canvas_artwork_consume',
  jobType: 'canvas_artwork',
  jobId,
};
vi.mock('#/adapter/vxe-table', async () => {
  const { defineComponent, h } = await import('vue');
  return {
    useVbenVxeGrid: (options: Grid) => {
      grid = options;
      return [
        defineComponent(
          (_, { slots }) =>
            () =>
              h(
                'div',
                ['kind', 'amount', 'job'].map((slot) =>
                  slots[slot]?.({ row: background }),
                ),
              ),
        ),
      ];
    },
  };
});

let app: App;
function mount(component: Component) {
  const host = document.createElement('div');
  app = createApp(component);
  app.directive('access', {});
  app.component('RouterLink', () => null);
  app.mount(host);
  return host;
}

afterEach(() => {
  app.unmount();
  mocks.query = {};
  mocks.permission = '';
  vi.clearAllMocks();
});

it('offers all six filters and keeps the linked background debit and task ID', async () => {
  mocks.permission = 'design-backgrounds.detail';
  const host = mount(CreditList);
  const options =
    grid.formOptions.schema.find((field) => field.fieldName === 'kind')
      ?.componentProps.options ?? [];
  expect(options.map(({ value }) => value).toSorted()).toEqual([
    'artwork_consume',
    'booth_concept_consume',
    'canvas_artwork_consume',
    'recharge',
    'sign_in',
    'theme_consume',
  ]);
  for (const { value: kind } of options) {
    const data = kind === background.kind ? [background] : [];
    mocks.getCreditTransactionsApi.mockResolvedValueOnce({
      data,
      total: data.length,
    });
    const result = await grid.gridOptions.proxyConfig.ajax.query(
      { page: { currentPage: 1, pageSize: 20 } },
      { kind, jobId },
    );
    expect(mocks.getCreditTransactionsApi).toHaveBeenLastCalledWith({
      kind,
      jobId,
      page: 1,
      pageSize: 20,
    });
    expect(result.items).toEqual(data);
  }
  expect(host.textContent).toContain('设计背景图');
  expect(host.textContent).toContain('-30');
  host.querySelector('button')?.click();
  expect(mocks.push).toHaveBeenCalledWith({
    name: 'DesignBackgrounds',
    query: { jobId },
  });
});

it('shows only the identifier without the matching detail permission and ignores a direct URL', () => {
  mocks.permission = 'scheme-generation-jobs.detail';
  const host = mount(CreditList);
  expect(host.textContent).toContain(jobId.slice(0, 8));
  expect(host.querySelector('button')).toBeNull();
  app.unmount();
  mocks.query = { jobId };
  mount(Backgrounds);
  expect(mocks.open).not.toHaveBeenCalled();
  expect(mocks.getBackgroundJobAdminApi).not.toHaveBeenCalled();
});

it.each([
  ['design-backgrounds.detail', Backgrounds, mocks.getBackgroundJobAdminApi],
  ['design-concepts.detail', Concepts, mocks.getDesignConceptJobDetailApi],
] as const)(
  'opens a linked task outside the list through %s',
  async (permission, component, getDetail) => {
    mocks.permission = permission;
    mocks.query = { jobId };
    getDetail.mockResolvedValueOnce({
      jobId,
      status: 'succeeded',
      input: {},
      results: [],
      directions: [],
    });
    const host = mount(component);
    await Promise.resolve();
    await nextTick();
    expect(mocks.open).toHaveBeenCalledTimes(1);
    expect(getDetail).toHaveBeenCalledWith(jobId);
    expect(host.textContent).toContain(jobId);
  },
);
