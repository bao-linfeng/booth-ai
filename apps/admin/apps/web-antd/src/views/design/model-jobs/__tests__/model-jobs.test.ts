import type { DesignModelJob } from '#/api/core/design/model-jobs';

import { createApp, defineComponent, h } from 'vue';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { flush } from '../../../projects/__tests__/fake-vben';
import DesignModelJobsPage from '../index.vue';
import StructuresPage from '../structures.vue';

const { getJob, listJobs, capturedGridOptions } = vi.hoisted(() => ({
  capturedGridOptions: {
    current: null as null | {
      formOptions?: {
        schema?: Array<{ fieldName: string; label?: string }>;
      };
      gridOptions?: {
        columns?: Array<{ field: string }>;
        proxyConfig?: {
          ajax?: {
            query?: (
              ctx: { page: { currentPage: number; pageSize: number } },
              values?: Record<string, unknown>,
            ) => Promise<unknown>;
          };
        };
      };
    },
  },
  getJob: vi.fn<(id: string) => Promise<DesignModelJob>>(),
  listJobs: vi.fn(),
}));

vi.mock('#/api/core/design/model-jobs', () => ({
  getDesignModelJobApi: getJob,
  listDesignModelJobsApi: listJobs,
}));

vi.mock('#/adapter/vxe-table', async () => {
  const { defineComponent: defComp, h: render } = await import('vue');
  return {
    useVbenVxeGrid: (options: typeof capturedGridOptions.current) => {
      capturedGridOptions.current = options;
      const Grid = defComp(
        (_, { slots }) =>
          () =>
            render('div', [
              slots.action?.({
                row: {
                  completedAt: '2026-12-16T14:31:06Z',
                  createdAt: '2026-12-16T14:29:24Z',
                  designId: 'design-1',
                  errorCode: null,
                  id: 'job-1',
                  status: 'succeeded',
                  username: 'baolf',
                },
              }),
            ]),
      );
      return [Grid];
    },
  };
});

vi.mock('@vben/common-ui', async () => {
  const { defineComponent: defComp, h: render } = await import('vue');
  return {
    Page: defComp(
      (_, { slots }) =>
        () =>
          render('div', slots.default?.()),
    ),
  };
});

vi.mock('../components/DesignModelViewer.vue', async () => {
  const { defineComponent: defComp, h: render } = await import('vue');
  return {
    default: defComp({
      props: { src: { required: true, type: String } },
      setup(props) {
        return () =>
          render('div', { 'data-src': props.src, 'data-test': 'model-viewer' });
      },
    }),
  };
});

vi.mock('ant-design-vue', async () => {
  const { defineComponent: defComp, h: render } = await import('vue');
  const { fakeAntd } = await import('../../../projects/__tests__/fake-vben');
  const base = await fakeAntd();
  return {
    ...base,
    Button: defComp({
      props: {
        disabled: Boolean,
        href: { default: undefined, type: String },
        loading: Boolean,
        target: { default: undefined, type: String },
      },
      setup(props, { slots }) {
        return () =>
          props.href
            ? render(
                'a',
                { href: props.href, target: props.target },
                slots.default?.(),
              )
            : render(
                'button',
                { disabled: props.disabled || props.loading, type: 'button' },
                slots.default?.(),
              );
      },
    }),
    Descriptions: defComp(
      (_, { slots }) =>
        () =>
          render('dl', slots.default?.()),
    ),
    DescriptionsItem: defComp({
      props: { label: { default: '', type: String } },
      setup(props, { slots }) {
        return () =>
          render('div', [
            render('dt', props.label),
            render('dd', slots.default?.()),
          ]);
      },
    }),
    Drawer: defComp({
      props: { open: Boolean, title: { default: '', type: String } },
      setup(props, { slots }) {
        return () =>
          props.open
            ? render('div', { role: 'dialog' }, [
                props.title,
                slots.default?.(),
              ])
            : null;
      },
    }),
    Image: defComp({
      props: {
        alt: { default: '', type: String },
        src: { default: '', type: String },
      },
      setup(props) {
        return () => render('img', { alt: props.alt, src: props.src });
      },
    }),
    Spin: defComp(
      (_, { slots }) =>
        () =>
          render('div', slots.default?.()),
    ),
  };
});

describe('design-model-jobs', () => {
  beforeEach(() => {
    getJob.mockReset();
    listJobs.mockReset();
    capturedGridOptions.current = null;
  });

  it('splits username, modelJobId and designId into three search inputs and forwards them', async () => {
    const host = document.createElement('div');
    const app = createApp(defineComponent(() => () => h(DesignModelJobsPage)));
    app.mount(host);
    try {
      const schema = capturedGridOptions.current?.formOptions?.schema ?? [];
      expect(schema.map((item) => item.fieldName)).toEqual([
        'username',
        'modelJobId',
        'designId',
        'status',
      ]);
      expect(schema.map((item) => item.label)).toEqual([
        '用户名',
        '任务 ID',
        '设计 ID',
        '状态',
      ]);

      listJobs.mockResolvedValueOnce({
        items: [],
        page: 1,
        pageSize: 20,
        total: 0,
      });
      expect(
        capturedGridOptions.current?.gridOptions?.columns?.map((c) => c.field),
      ).not.toContain('modelType');
      await capturedGridOptions.current?.gridOptions?.proxyConfig?.ajax?.query?.(
        { page: { currentPage: 2, pageSize: 50 } },
        {
          designId: ' design-abc ',
          modelJobId: ' job-123 ',
          status: 'succeeded',
          username: ' baolf ',
        },
      );
      expect(listJobs).toHaveBeenCalledWith({
        designId: 'design-abc',
        modelJobId: 'job-123',
        modelType: 'full',
        page: 2,
        pageSize: 50,
        status: 'succeeded',
        username: 'baolf',
      });
    } finally {
      app.unmount();
    }
  });

  it('结构预览按结构类型查询并在抽屉显示模型', async () => {
    const host = document.createElement('div');
    const app = createApp(StructuresPage);
    app.mount(host);
    try {
      expect(
        capturedGridOptions.current?.gridOptions?.columns?.map((c) => c.field),
      ).not.toContain('modelType');
      await capturedGridOptions.current?.gridOptions?.proxyConfig?.ajax?.query?.(
        { page: { currentPage: 1, pageSize: 20 } },
        { designId: ' design-1 ' },
      );
      expect(listJobs).toHaveBeenCalledWith(
        expect.objectContaining({
          designId: 'design-1',
          modelType: 'structure',
        }),
      );
      getJob.mockResolvedValueOnce({
        completedAt: null,
        createdAt: '2026-12-16T14:29:24Z',
        designId: 'design-1',
        errorCode: null,
        id: 'job-1',
        modelUrl: '/structure.glb',
        status: 'succeeded',
        modelType: 'structure',
      });
      host
        .querySelector<HTMLButtonElement>('button[aria-label="预览"]')
        ?.click();
      await flush();
      expect(host.querySelector('[role="dialog"]')?.textContent).toContain(
        '结构预览',
      );
      expect(host.querySelector('[data-src="/structure.glb"]')).toBeTruthy();
    } finally {
      app.unmount();
    }
  });

  it('renders interactive 3D preview directly inside the detail drawer when modelUrl exists', async () => {
    getJob.mockResolvedValueOnce({
      completedAt: '2026-12-16T14:31:06Z',
      createdAt: '2026-12-16T14:29:24Z',
      designId: 'design-1',
      errorCode: null,
      id: 'job-1',
      modelUrl: 'https://s3.local/model.glb',
      previews: {
        front: 'https://s3.local/front.png',
        left: 'https://s3.local/left.png',
        right: 'https://s3.local/right.png',
      },
      status: 'succeeded',
    });

    const host = document.createElement('div');
    const app = createApp(defineComponent(() => () => h(DesignModelJobsPage)));
    app.mount(host);
    try {
      const viewButton = host.querySelector('button');
      expect(viewButton?.getAttribute('aria-label')).toBe('预览');
      viewButton?.click();
      await flush();

      expect(getJob).toHaveBeenCalledWith('job-1');
      const viewer = host.querySelector<HTMLElement>(
        '[data-test="model-viewer"]',
      );
      expect(viewer?.dataset.src).toBe('https://s3.local/model.glb');
      expect(host.textContent).toContain('渲染效果图');
      expect(host.querySelectorAll('figure img')).toHaveLength(3);
      const downloadLink = [...host.querySelectorAll('a')].find((el) =>
        el.textContent?.includes('下载 GLB'),
      );
      expect(downloadLink?.getAttribute('href')).toBe(
        'https://s3.local/model.glb',
      );
    } finally {
      app.unmount();
    }
  });
});
