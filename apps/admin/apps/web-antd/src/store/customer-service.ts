import type {
  ConversationCounts,
  ConversationTab,
  WorkbenchEvent,
} from '#/api/core/customer-service';

import { ref, watch } from 'vue';

import { useAccessStore, useUserStore } from '@vben/stores';

import { defineStore } from 'pinia';

import {
  listConversationsApi,
  openWorkbenchEvents,
  setPresenceApi,
} from '#/api/core/customer-service';

const PRESENCE_KEY = 'booth-admin:cs-presence';
const WORKBENCH_PATH = '/customer-service/workbench';
const MAX_FAILURES = 3;
/** 服务端每 15 秒发一次 ping；连续 45 秒收不到任何事件就视为断线（代理吞掉上游断开时浏览器收不到 error） */
export const STALE_MS = 45_000;

type Listener = (event: WorkbenchEvent) => void;

/** 客服工作台全局状态：事件流、在线状态、待接入数、提醒（标题、提示音、浏览器通知、菜单角标） */
export const useCustomerServiceStore = defineStore('customer-service', () => {
  const accessStore = useAccessStore();
  const userStore = useUserStore();
  const connected = ref(false);
  const presence = ref<'away' | 'online'>(
    sessionStorage.getItem(PRESENCE_KEY) === 'away' ? 'away' : 'online',
  );
  const counts = ref<ConversationCounts>({ mine: 0, offline: 0, queue: 0 });
  /** 工作台当前标签：页面切走会被卸载，记在常驻 store 里以便切回时恢复 */
  const workbenchTab = ref<ConversationTab>('queue');
  /** 未查看的提醒数，标签页重新可见后清零 */
  const unseen = ref(0);
  const listeners = new Set<Listener>();
  let source: EventSource | undefined;
  let failures = 0;
  let running = false;
  let session = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let countsTimer: ReturnType<typeof setTimeout> | undefined;
  let staleTimer: ReturnType<typeof setTimeout> | undefined;
  /** 连接中断或建立失败过：下一次收到 ready 时需要通知页面全量校准 */
  let lost = false;
  let baseTitle = '';

  const canReply = () =>
    accessStore.accessCodes.includes('customer-service.reply');

  let countVersion = 0;
  let baseline = false;
  let dirty = false;
  // 同一个防抖窗口可能既入队又抢接，仅比较总数会漏掉仍在排队的新咨询。
  const queued = new Set<string>();

  async function loadPage(params: Parameters<typeof listConversationsApi>[0]) {
    const version = ++countVersion;
    const page = await listConversationsApi(params);
    if (version === countVersion) applyCounts(page.counts);
    return page;
  }

  async function refreshCounts() {
    try {
      await loadPage({ tab: 'queue', pageSize: 1 });
    } catch {
      // 轮询失败时保持上次计数
    }
  }

  function applyCounts(next: ConversationCounts) {
    const growth = Math.max(
      next.queue - counts.value.queue,
      Math.min(next.queue, queued.size),
    );
    const shouldRemind = baseline && growth > 0;
    baseline = true;
    dirty = false;
    queued.clear();
    counts.value = next;
    if (shouldRemind) remind('有新的客户咨询等待接入', growth);
  }

  function subscribe(listener: Listener) {
    clearTimeout(countsTimer);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (running && listeners.size === 0 && dirty) void refreshCounts();
    };
  }

  function notify(event: WorkbenchEvent) {
    for (const listener of listeners) listener(event);
  }

  function poll() {
    if (listeners.size > 0) notify({ counts: counts.value, type: 'ready' });
    else void refreshCounts();
  }

  function handle(event: WorkbenchEvent) {
    if (event.type === 'ready') {
      ++countVersion;
      applyCounts(event.counts);
      if (lost) {
        lost = false;
        notify(event);
      }
      return;
    }
    if (
      event.type === 'message.created' &&
      event.senderType === 'customer' &&
      event.agentAdminId === userStore.userInfo?.userId &&
      event.status === 'active'
    ) {
      remind('我的会话有新消息');
    }
    if (
      event.type === 'queue.changed' ||
      event.type === 'conversation.updated' ||
      (event.type === 'message.created' && event.kind === 'offline')
    ) {
      ++countVersion;
      dirty = true;
      if (event.type === 'queue.changed' && event.status === 'queued')
        queued.add(event.conversationId);
      else if (event.status !== 'queued') queued.delete(event.conversationId);
      if (listeners.size === 0) {
        clearTimeout(countsTimer);
        countsTimer = setTimeout(refreshCounts, 300);
      }
    }
    notify(event);
  }

  function fail(next: EventSource) {
    next.close();
    if (source !== next) return;
    clearTimeout(staleTimer);
    source = undefined;
    connected.value = false;
    scheduleReconnect();
  }

  function arm(next: EventSource) {
    if (source !== next) return;
    clearTimeout(staleTimer);
    staleTimer = setTimeout(() => fail(next), STALE_MS);
  }

  async function connect() {
    if (!running) return;
    const version = session;
    try {
      const next = await openWorkbenchEvents();
      if (!running || version !== session) {
        next.close();
        return;
      }
      source = next;
      arm(next);
      next.addEventListener('ping', () => arm(next));
      next.addEventListener('update', (message) => {
        if (source !== next) return;
        arm(next);
        try {
          handle(JSON.parse((message as MessageEvent<string>).data));
        } catch {
          // 忽略无法解析的事件
        }
      });
      next.addEventListener('open', () => {
        if (source !== next) return;
        arm(next);
        connected.value = true;
        failures = 0;
        stopPolling();
      });
      next.addEventListener('error', () => fail(next));
    } catch {
      if (version === session) scheduleReconnect();
    }
  }

  function scheduleReconnect() {
    if (!running) return;
    lost = true;
    failures++;
    if (failures >= MAX_FAILURES) startPolling();
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, Math.min(3000 * failures, 30_000));
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(poll, 10_000);
  }

  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = undefined;
  }

  async function setPresence(status: 'away' | 'online') {
    await setPresenceApi(status);
    presence.value = status;
    sessionStorage.setItem(PRESENCE_KEY, status);
  }

  function beep() {
    try {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = 880;
      gain.gain.setValueAtTime(0.15, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.4);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.4);
      oscillator.addEventListener('ended', () => context.close());
    } catch {
      // 浏览器未允许音频时静默
    }
  }

  function remind(text: string, amount = 1) {
    beep();
    if (document.visibilityState === 'hidden') {
      unseen.value += amount;
      if ('Notification' in window && Notification.permission === 'granted') {
        try {
          const notification = new Notification('在线客服', {
            body: text,
            tag: 'booth-cs',
          });
          notification.addEventListener('click', () => window.focus());
        } catch {
          // 部分浏览器不支持直接构造通知，仍需更新列表与标题。
        }
      }
    }
  }

  /** 浏览器通知需在用户交互中申请授权（工作台首次点击时调用） */
  function requestNotificationPermission() {
    if ('Notification' in window && Notification.permission === 'default') {
      void Notification.requestPermission();
    }
  }

  function onVisibility() {
    if (document.visibilityState === 'visible') unseen.value = 0;
  }

  watch(unseen, (count) => {
    const current = document.title.replace(/^\(\d+\) /, '');
    baseTitle = current;
    document.title = count > 0 ? `(${count}) ${baseTitle}` : baseTitle;
  });

  // 菜单角标：待接入数；菜单重新生成后重新标注
  function applyBadge() {
    const badge = counts.value.queue > 0 ? String(counts.value.queue) : '';
    let changed = false;
    const menus = accessStore.accessMenus.map(function mark(menu): typeof menu {
      const children = menu.children?.map((child) => mark(child));
      if (menu.path === WORKBENCH_PATH && (menu.badge ?? '') !== badge) {
        changed = true;
        return { ...menu, badge, badgeType: 'normal', children };
      }
      return children ? { ...menu, children } : menu;
    });
    if (changed) accessStore.setAccessMenus(menus);
  }
  watch(
    () => [counts.value.queue, accessStore.accessMenus] as const,
    applyBadge,
  );

  function start() {
    if (running) return;
    running = true;
    failures = 0;
    lost = false;
    document.addEventListener('visibilitychange', onVisibility);
    if (canReply()) void setPresenceApi(presence.value).catch(() => undefined);
    if (listeners.size === 0) void refreshCounts();
    void connect();
  }

  function stop() {
    running = false;
    ++session;
    ++countVersion;
    baseline = false;
    dirty = false;
    queued.clear();
    source?.close();
    source = undefined;
    connected.value = false;
    clearTimeout(reconnectTimer);
    clearTimeout(countsTimer);
    clearTimeout(staleTimer);
    stopPolling();
    document.removeEventListener('visibilitychange', onVisibility);
    unseen.value = 0;
    workbenchTab.value = 'queue';
  }

  /** 退出登录时由 resetAllStores 调用：setup store 不实现 $reset 时 Pinia 开发模式会直接抛错 */
  function $reset() {
    stop();
    lost = false;
    counts.value = { mine: 0, offline: 0, queue: 0 };
    // 在线状态属于上一位客服，换人登录时回到默认在线
    presence.value = 'online';
    sessionStorage.removeItem(PRESENCE_KEY);
  }

  return {
    $reset,
    connected,
    counts,
    loadPage,
    presence,
    refreshCounts,
    requestNotificationPermission,
    setPresence,
    start,
    stop,
    subscribe,
    unseen,
    workbenchTab,
  };
});
