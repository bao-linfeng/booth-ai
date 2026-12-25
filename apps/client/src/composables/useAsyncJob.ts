import { onUnmounted } from 'vue'

// 订阅后服务端先补发 update，此后每 15 秒发 ping。仅在首条消息或心跳超时时重新读取并订阅。
const REPLAY_TIMEOUT_MS = 10_000
const HEARTBEAT_TIMEOUT_MS = 45_000

interface AsyncJobOptions<T> {
  fetch: (id: string) => Promise<T>
  createEventsTicket: (id: string) => Promise<string>
  openEvents: (id: string, ticket: string, onUpdate: (event?: MessageEvent) => void, onError: () => void) => EventSource
  shouldRefresh?: (event?: MessageEvent) => boolean
  isPending: (data: T) => boolean
  onData: (data: T) => void
  onError: (error: unknown, initial: boolean) => void
  reconnectDelay?: (error: unknown, initial: boolean) => number | null
}

export function useAsyncJob<T>(options: AsyncJobOptions<T>) {
  let activeId: string | undefined
  let generation = 0
  let events: EventSource | undefined
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let silenceTimer: ReturnType<typeof setTimeout> | undefined
  let connectingGeneration: number | undefined
  let fetchingGeneration: number | undefined
  let refreshRequestedGeneration: number | undefined
  let pending = false
  let refreshWaiters: Array<{ generation: number; resolve: (succeeded: boolean) => void }> = []
  let disposed = false

  function closeEvents() {
    clearTimeout(silenceTimer)
    silenceTimer = undefined
    events?.close()
    events = undefined
  }

  function cancelReconnect() {
    if (reconnectTimer) clearTimeout(reconnectTimer)
    reconnectTimer = undefined
  }

  function stop() {
    generation += 1
    activeId = undefined
    pending = false
    refreshRequestedGeneration = undefined
    refreshWaiters.forEach(waiter => waiter.resolve(false))
    refreshWaiters = []
    closeEvents()
    cancelReconnect()
  }

  function isCurrent(version: number, id: string) {
    return !disposed && generation === version && activeId === id
  }

  function scheduleReconnect(version: number, id: string, delay: number) {
    if (!isCurrent(version, id) || !pending) return
    closeEvents()
    cancelReconnect()
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      void refresh()
    }, delay)
  }

  async function connectEvents(version: number, id: string) {
    if (!isCurrent(version, id) || events || connectingGeneration === version) return
    connectingGeneration = version
    try {
      const ticket = await options.createEventsTicket(id)
      if (!isCurrent(version, id) || !pending) return
      const active = () => isCurrent(version, id) && events === source && pending
      function watchSilence(delay: number) {
        clearTimeout(silenceTimer)
        silenceTimer = setTimeout(() => {
          if (!active()) return
          closeEvents()
          void refresh()
        }, delay)
      }
      let replayed = false
      const source = options.openEvents(id, ticket, event => {
        if (!active()) return
        replayed = true
        watchSilence(HEARTBEAT_TIMEOUT_MS)
        if (!options.shouldRefresh || options.shouldRefresh(event)) void refresh()
      }, () => {
        if (active()) scheduleReconnect(version, id, 3000)
      })
      events = source
      source.addEventListener('ping', () => {
        if (active() && replayed) watchSilence(HEARTBEAT_TIMEOUT_MS)
      })
      watchSilence(REPLAY_TIMEOUT_MS)
    } catch (error) {
      if (!isCurrent(version, id) || !pending) return
      const delay = options.reconnectDelay ? options.reconnectDelay(error, false) : 3000
      if (delay !== null) scheduleReconnect(version, id, delay)
    } finally {
      if (connectingGeneration === version) connectingGeneration = undefined
    }
  }

  async function refresh(initial = false): Promise<boolean> {
    const id = activeId
    const version = generation
    if (!id || !isCurrent(version, id)) return false
    if (fetchingGeneration === version) {
      refreshRequestedGeneration = version
      return new Promise(resolve => refreshWaiters.push({ generation: version, resolve }))
    }
    fetchingGeneration = version
    cancelReconnect()
    let succeeded = false
    try {
      const data = await options.fetch(id)
      if (!isCurrent(version, id)) return false
      options.onData(data)
      succeeded = true
      pending = options.isPending(data)
      if (pending) {
        void connectEvents(version, id)
      } else {
        closeEvents()
        cancelReconnect()
      }
    } catch (error) {
      if (!isCurrent(version, id)) return false
      options.onError(error, initial)
      const delay = options.reconnectDelay ? options.reconnectDelay(error, initial) : 3000
      if (delay !== null && pending) scheduleReconnect(version, id, delay)
      else {
        pending = false
        closeEvents()
        cancelReconnect()
      }
    } finally {
      if (fetchingGeneration === version) fetchingGeneration = undefined
      const shouldRefreshAgain = refreshRequestedGeneration === version && isCurrent(version, id) && pending
      if (refreshRequestedGeneration === version) {
        refreshRequestedGeneration = undefined
      }
      if (shouldRefreshAgain) void refresh()
      else {
        refreshWaiters = refreshWaiters.filter(waiter => {
          if (waiter.generation !== version) return true
          waiter.resolve(succeeded)
          return false
        })
      }
    }
    return succeeded
  }

  function start(id: string, initial = true): Promise<boolean> {
    if (activeId === id) return refresh(initial)
    stop()
    activeId = id
    return refresh(initial)
  }

  function subscribe(id: string) {
    stop()
    activeId = id
    pending = true
    void connectEvents(generation, id)
  }

  function startWithData(id: string, data: T) {
    if (options.isPending(data)) return subscribe(id)
    stop()
    activeId = id
  }

  onUnmounted(() => {
    disposed = true
    stop()
  })

  return { start, startWithData, subscribe, refresh, stop }
}
