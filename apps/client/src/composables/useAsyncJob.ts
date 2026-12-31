import { onUnmounted } from 'vue'

// 订阅后服务端先补发 update，此后每 15 秒发 ping。仅在首条消息或心跳超时时重新读取并订阅。
const REPLAY_TIMEOUT_MS = 10_000
const HEARTBEAT_TIMEOUT_MS = 45_000

interface GenerationProgress {
  status: string
  phase: string | null
  directions?: { direction: string; status: string; reason: string | null }[]
}

const jobSteps = ['pending', 'queued', 'running', 'settling']
const directionSteps = ['pending', 'submitting', 'generated', 'failed']

// SSE 没有序号，只允许进度向前推进。出图、任务终态和未知消息回查完整任务。
export function shouldRefreshGeneration(job: GenerationProgress | null | undefined, event?: MessageEvent) {
  let update
  try {
    update = JSON.parse(event?.data)
  } catch {
    return true
  }
  if (!job || !update || typeof update.status !== 'string') return true
  if (!jobSteps.includes(job.status)) return false
  const { direction, status, phase, reason } = update
  if (direction !== undefined) {
    if (!['front', 'back', 'left', 'right'].includes(direction)) return true
    if (status !== 'submitting' && status !== 'generated' && status !== 'failed') return true
    if (status === 'failed' && typeof reason !== 'string') return true
    const item = job.directions?.find(item => item.direction === direction)
    if (!item || item.status === 'succeeded') return false
    if (directionSteps.indexOf(status) <= directionSteps.indexOf(item.status)) return false
    item.status = status
    item.reason = status === 'failed' ? reason : null
    return false
  }
  if (!jobSteps.includes(status)) return true
  if (jobSteps.indexOf(status) < jobSteps.indexOf(job.status)) return false
  job.status = status
  if (phase === null || typeof phase === 'string') job.phase = phase
  return false
}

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
        // 读取中的快照可能早于本次消息，合并为一次后续回查。
        if (fetchingGeneration === version || !options.shouldRefresh || options.shouldRefresh(event)) void refresh()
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
