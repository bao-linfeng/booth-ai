import type { App } from 'vue';

import type {
  AdminConversation,
  ConversationTab,
  WorkbenchEvent,
} from '#/api/core/customer-service';

import { createApp, defineComponent, h, reactive } from 'vue';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Workbench from '../index.vue';

const api = vi.hoisted(() => ({
  getConversationApi: vi.fn(),
  listConversationsApi: vi.fn(),
}));
/** 会话列表替身：渲染当前条目，并暴露切换页签与翻页的入口 */
const list = vi.hoisted(() => ({
  select: (_id: string) => {},
  update: (_event: WorkbenchEvent) => {},
  setPage: (_page: number) => {},
  setTab: (_tab: ConversationTab) => {},
}));

vi.mock('#/api/core/customer-service', () => api);
vi.mock('#/store', () => ({
  useCustomerServiceStore: () =>
    reactive({
      connected: true,
      counts: {},
      presence: 'online',
      requestNotificationPermission: vi.fn(),
      setPresence: vi.fn(),
      loadPage: api.listConversationsApi,
      subscribe: (listener: (event: WorkbenchEvent) => void) => {
        list.update = listener;
        return () => {};
      },
      workbenchTab: 'queue',
    }),
}));
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: () => true }),
}));
vi.mock('@vben/common-ui', async () => {
  const { defineComponent: define, h: render } = await import('vue');
  return {
    Page: define(
      (_, { slots }) =>
        () =>
          render('div', slots.default?.()),
    ),
  };
});
vi.mock('ant-design-vue', () => ({
  Badge: () => null,
  Button: 'button',
  Switch: () => null,
  Tooltip: () => null,
}));
vi.mock('../components/ConversationList.vue', async () => {
  const { defineComponent: define, h: render } = await import('vue');
  return {
    default: define({
      props: ['items', 'selectedId'],
      emits: ['update:page', 'update:tab', 'select'],
      setup(props: { items: AdminConversation[] }, { emit }) {
        list.select = (id) => emit('select', id);
        list.setPage = (page) => emit('update:page', page);
        list.setTab = (tab) => emit('update:tab', tab);
        return () =>
          render(
            'ul',
            props.items.map((item) => render('li', item.conversationNo)),
          );
      },
    }),
  };
});
vi.mock('../components/ConversationPanel.vue', () => ({
  default: (props: { detail: null | { conversation: AdminConversation } }) =>
    h('article', props.detail?.conversation.conversationNo ?? ''),
}));
vi.mock('../components/ContextPanel.vue', () => ({ default: () => null }));
vi.mock('../components/TransferModal.vue', async () => {
  const { defineComponent: define } = await import('vue');
  return { default: define({ render: () => null }) };
});

interface ListResult {
  counts: Record<string, number>;
  items: AdminConversation[];
  total: number;
}

function result(no: string): ListResult {
  return {
    counts: {},
    items: [{ conversationNo: no, id: no } as AdminConversation],
    total: 1,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function flush() {
  for (let i = 0; i < 3; i++)
    await new Promise((resolve) => setTimeout(resolve, 0));
}

let app: App | undefined;
let container: HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  api.listConversationsApi.mockResolvedValue(result('首屏'));
  container = document.createElement('div');
  document.body.append(container);
  app = createApp(defineComponent({ render: () => h(Workbench) }));
  app.mount(container);
});
afterEach(() => {
  app?.unmount();
  container.remove();
  app = undefined;
});

describe('workbench conversation list', () => {
  it('ignores a slow list response once a newer tab or page was requested', async () => {
    await flush();
    const mine = deferred<ListResult>();
    const second = deferred<ListResult>();
    api.listConversationsApi
      .mockReturnValueOnce(mine.promise)
      .mockReturnValueOnce(second.promise);

    list.setTab('mine');
    await flush();
    list.setPage(2);
    await flush();
    expect(api.listConversationsApi).toHaveBeenLastCalledWith({
      page: 2,
      pageSize: 20,
      tab: 'mine',
    });

    second.resolve(result('我的第 2 页'));
    await flush();
    mine.resolve(result('我的第 1 页'));
    await flush();
    expect(container.textContent).toContain('我的第 2 页');
    expect(container.textContent).not.toContain('我的第 1 页');
  });
});

describe('workbench selection', () => {
  const detail = (id: string, conversationNo = id) => ({
    conversation: { id, conversationNo },
  });
  it('isolates pending selections and ignores a stale A response after A-B-A', async () => {
    const a = deferred<ReturnType<typeof detail>>();
    const b = deferred<ReturnType<typeof detail>>();
    api.getConversationApi
      .mockResolvedValueOnce(detail('initial'))
      .mockReturnValueOnce(a.promise)
      .mockReturnValueOnce(b.promise)
      .mockResolvedValueOnce(detail('A', 'new'));
    list.select('initial');
    await flush();
    expect(container.querySelector('article')?.textContent).toBe('initial');
    list.select('A');
    await flush();
    expect(container.querySelector('article')?.textContent).toBe('');
    list.select('B');
    await flush();
    list.select('A');
    await flush();
    b.resolve(detail('B'));
    a.resolve(detail('A', 'old'));
    await flush();
    expect(container.querySelector('article')?.textContent).toBe('new');
  });
  it.each([403, 404, 503, undefined])(
    'only offers retry for transient errors (%s)',
    async (status) => {
      api.getConversationApi
        .mockRejectedValueOnce({ response: { status } })
        .mockResolvedValueOnce(detail('A'));
      list.select('A');
      await flush();
      const retry = container.querySelector('button');
      const retryable = status !== 403 && status !== 404;
      expect(retry !== null).toBe(retryable);
      expect(container.textContent?.includes('点击重试')).toBe(retryable);
      if (retryable) retry?.click();
      else list.select('A');
      await flush();
      expect(container.querySelector('article')?.textContent).toBe('A');
    },
  );
  it('debounces a queue burst into one list load and ignores translations', async () => {
    await flush();
    api.listConversationsApi.mockClear();
    vi.useFakeTimers();
    try {
      for (const type of [
        'queue.changed',
        'message.created',
        'queue.changed',
        'message.translated',
      ])
        list.update({ conversationId: 'A', type } as WorkbenchEvent);
      await vi.advanceTimersByTimeAsync(300);
      expect(api.listConversationsApi).toHaveBeenCalledTimes(1);
      list.update({
        conversationId: 'A',
        type: 'message.translated',
      } as WorkbenchEvent);
      await vi.advanceTimersByTimeAsync(300);
      expect(api.listConversationsApi).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
