import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { listConversationsApi } from '#/api/core/customer-service';

import { STALE_MS, useCustomerServiceStore } from '../customer-service';

class FakeEventSource {
  closed = false;
  listeners: Record<string, Array<(event: unknown) => void>> = {};
  addEventListener(type: string, listener: (event: unknown) => void) {
    (this.listeners[type] ??= []).push(listener);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data?: unknown) {
    for (const listener of this.listeners[type] ?? [])
      listener({ data: JSON.stringify(data) });
  }
}

const state = vi.hoisted(() => ({
  setAccessMenus: vi.fn(),
  sources: [] as FakeEventSource[],
}));

vi.mock('@vben/stores', () => ({
  useAccessStore: () => ({
    accessCodes: ['customer-service.read'],
    accessMenus: [{ path: '/customer-service/workbench' }],
    setAccessMenus: state.setAccessMenus,
  }),
  useUserStore: () => ({ userInfo: { userId: 'agent-1' } }),
}));
vi.mock('#/api/core/customer-service', () => ({
  listConversationsApi: vi.fn(async () => ({
    counts: { mine: 0, offline: 0, queue: 0 },
  })),
  openWorkbenchEvents: vi.fn(async () => {
    const source = new FakeEventSource();
    state.sources.push(source);
    return source;
  }),
  setPresenceApi: vi.fn(async () => undefined),
}));

describe('customer service workbench stream', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    state.sources = [];
    vi.clearAllMocks();
  });
  afterEach(() => {
    useCustomerServiceStore().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('drops a stream silent for 45 seconds and reconnects; pings keep it alive', async () => {
    const store = useCustomerServiceStore();
    store.start();
    await vi.advanceTimersByTimeAsync(0);
    const [first] = state.sources;
    expect(first).toBeDefined();
    if (!first) throw new Error('source missing');
    first.emit('open');
    expect(store.connected).toBe(true);

    await vi.advanceTimersByTimeAsync(STALE_MS - 1);
    first.emit('ping', {});
    await vi.advanceTimersByTimeAsync(STALE_MS - 1);
    expect(first.closed).toBe(false);

    // 代理吞掉上游断开时浏览器收不到 error，只能靠看门狗发现
    await vi.advanceTimersByTimeAsync(1);
    expect(first.closed).toBe(true);
    expect(store.connected).toBe(false);

    await vi.advanceTimersByTimeAsync(3000);
    expect(state.sources).toHaveLength(2);
  });

  it('forwards ready to listeners only after a reconnect so the page can resync', async () => {
    const store = useCustomerServiceStore();
    const events: string[] = [];
    store.subscribe((event) => events.push(event.type));
    store.start();
    await vi.advanceTimersByTimeAsync(0);
    const [first] = state.sources;
    if (!first) throw new Error('source missing');
    first.emit('open');
    // 首次连接页面自己会加载，ready 只更新计数
    first.emit('update', {
      counts: { mine: 1, offline: 0, queue: 0 },
      type: 'ready',
    });
    expect(store.counts.mine).toBe(1);
    expect(events).toEqual([]);

    first.emit('error');
    await vi.advanceTimersByTimeAsync(3000);
    const second = state.sources[1];
    if (!second) throw new Error('reconnect missing');
    second.emit('open');
    second.emit('update', {
      counts: { mine: 2, offline: 0, queue: 0 },
      type: 'ready',
    });
    expect(store.counts.mine).toBe(2);
    expect(events).toEqual(['ready']);
  });

  it('asks the page to resync on every degraded poll', async () => {
    const store = useCustomerServiceStore();
    const events: string[] = [];
    store.subscribe((event) => events.push(event.type));
    store.start();
    // 连续断线进入降级轮询
    for (const delay of [0, 3000, 6000]) {
      await vi.advanceTimersByTimeAsync(delay);
      state.sources.at(-1)?.emit('error');
    }
    expect(events).toEqual([]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(events).toEqual(['ready']);
  });

  it('reminds only for customer messages in my active conversations', async () => {
    const hidden = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');
    const store = useCustomerServiceStore();
    store.start();
    await vi.advanceTimersByTimeAsync(0);
    const [source] = state.sources;
    if (!source) throw new Error('source missing');
    const message = (senderType: string, kind: string) => ({
      agentAdminId: 'agent-1',
      conversationId: 'c1',
      kind,
      senderType,
      seq: 1,
      status: 'active',
      type: 'message.created',
    });
    // 客服自己的回复、内部备注、接入等系统消息都不算客户新消息
    for (const [senderType, kind] of [
      ['agent', 'text'],
      ['agent', 'note'],
      ['system', 'event'],
    ] as const)
      source.emit('update', message(senderType, kind));
    expect(store.unseen).toBe(0);
    source.emit('update', message('customer', 'text'));
    expect(store.unseen).toBe(1);
    hidden.mockRestore();
  });

  it('remembers the workbench tab until the stream stops', () => {
    const store = useCustomerServiceStore();
    store.start();
    store.workbenchTab = 'mine';
    expect(store.workbenchTab).toBe('mine');
    // 退出登录或失去权限时回到默认标签，避免下一位用户沿用
    store.stop();
    expect(store.workbenchTab).toBe('queue');
  });
});

describe('queue count ownership', () => {
  const page = (queue: number) => ({
    counts: { queue, mine: 0, offline: 0 },
    items: [],
    total: queue,
  });
  const api = vi.mocked(listConversationsApi);
  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    state.sources = [];
    vi.clearAllMocks();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  });
  afterEach(() => {
    useCustomerServiceStore().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it('updates badge, title, sound and browser notification on a hidden tab', async () => {
    const notify = vi.fn();
    const beep = vi.fn();
    vi.stubGlobal(
      'Notification',
      class {
        static permission = 'granted';
        constructor(title: string, options: NotificationOptions) {
          notify(title, options);
        }
        addEventListener() {}
      },
    );
    vi.stubGlobal(
      'AudioContext',
      class {
        createGain() {
          return {
            gain: {
              setValueAtTime: vi.fn(),
              exponentialRampToValueAtTime: vi.fn(),
            },
          };
        }
        createOscillator() {
          return {
            frequency: { value: 0 },
            connect: () => ({ connect: vi.fn() }),
            start: beep,
            stop: vi.fn(),
            addEventListener: vi.fn(),
          };
        }
      },
    );
    try {
      const store = useCustomerServiceStore();
      api.mockResolvedValueOnce(page(1)).mockResolvedValueOnce(page(2));
      store.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(notify).not.toHaveBeenCalled();
      state.sources[0]?.emit('update', {
        type: 'queue.changed',
        status: 'queued',
        conversationId: 'new',
      });
      await vi.advanceTimersByTimeAsync(300);
      expect(state.setAccessMenus).toHaveBeenLastCalledWith([
        expect.objectContaining({ badge: '2' }),
      ]);
      expect(document.title.startsWith('(1) ')).toBe(true);
      expect(beep).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith(
        '在线客服',
        expect.objectContaining({ body: '有新的客户咨询等待接入' }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('takes the baseline from the list, avoids a second count query and resumes global counting on leave', async () => {
    const store = useCustomerServiceStore();
    const unsubscribe = store.subscribe(() => {});
    store.start();
    api.mockResolvedValueOnce(page(2));
    await store.loadPage({ pageSize: 20 });
    expect(store.unseen).toBe(0);
    const source = state.sources[0];
    if (!source) throw new Error('Expected a customer service stream');
    for (const conversationId of ['A', 'B'])
      source.emit('update', {
        type: 'queue.changed',
        status: 'queued',
        conversationId,
      });
    source.emit('update', {
      type: 'queue.changed',
      status: 'active',
      conversationId: 'other',
    });
    api.mockResolvedValueOnce(page(3));
    await store.loadPage({ pageSize: 20 });
    await vi.advanceTimersByTimeAsync(300);
    expect(api).toHaveBeenCalledTimes(2);
    expect(store.unseen).toBe(2);
    expect(document.title).toMatch(/^\(2\) /);
    unsubscribe();
    source.emit('update', { type: 'message.translated', conversationId: 'A' });
    source.emit('update', { type: 'read', conversationId: 'A' });
    await vi.advanceTimersByTimeAsync(300);
    expect(api).toHaveBeenCalledTimes(2);
    api.mockResolvedValueOnce(page(4));
    source.emit('update', {
      type: 'queue.changed',
      status: 'queued',
      conversationId: 'C',
    });
    await vi.advanceTimersByTimeAsync(300);
    expect(api).toHaveBeenCalledTimes(3);
    expect(api).toHaveBeenLastCalledWith({ tab: 'queue', pageSize: 1 });
    expect(store.unseen).toBe(3);
  });
  it('ignores a stale global count after the stream baseline and calibrates on reconnect', async () => {
    const store = useCustomerServiceStore();
    let resolve!: (value: ReturnType<typeof page>) => void;
    api.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    store.start();
    await vi.advanceTimersByTimeAsync(0);
    const first = state.sources[0];
    if (!first) throw new Error('Expected the initial customer service stream');
    first.emit('update', { type: 'ready', counts: page(2).counts });
    resolve(page(20));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.counts.queue).toBe(2);
    expect(store.unseen).toBe(0);
    first.emit('error');
    await vi.advanceTimersByTimeAsync(3000);
    state.sources[1]?.emit('update', { type: 'ready', counts: page(3).counts });
    expect(store.unseen).toBe(1);
  });
});
