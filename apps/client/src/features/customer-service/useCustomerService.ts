import { hasInjectionContext, inject, reactive, shallowRef, watch, type InjectionKey } from 'vue'
import { randomUuid } from '@/lib/random-uuid'
import { useAuthStore } from '@/stores/auth'
import {
  errorReason, getCurrentConversation, listMessages, markRead as markReadApi, openConversation, postContext, postMessage,
  type ContextInput, type ConversationDto, type CustomerEvent, type EntryPoint, type MessageDto, type OpenResult,
} from '@/services/api/customer-service'
import { applyTranslation, maxSeq, mergeMessages, minSeq, readTargets, syncAfter, unreadCount } from './timeline'
import { useCustomerServiceConnection, type ConnectionState } from './useCustomerServiceConnection'
import { clearVisitor, ensureVisitor, hasVisitor, mergePendingVisitor, resetVisitorMerge } from './visitor'

export interface PendingMessage { conversationId?: string; clientMessageId: string; body: string; kind: 'text' | 'offline'; contactEmail?: string; status: 'sending' | 'failed' }

/**
 * 在线客服全局状态（不持久化）。用模块级响应式单例而不是 Pinia store：
 * 入口分散在多个页面，页面测试不安装 Pinia，单例可直接在测试中驱动。
 */
const state = reactive({
  open: false,
  conversation: null as ConversationDto | null,
  messages: [] as MessageDto[],
  pending: [] as PendingMessage[],
  hasMore: false,
  loaded: false,
  agentsOnline: false,
  connection: 'idle' as ConnectionState,
  unreadCount: 0,
  /** 一次性提示：contextUnavailable（上下文不可用）/ openFailed / rateLimited（发送太频繁） */
  notice: '' as '' | 'contextUnavailable' | 'designChanged' | 'openFailed' | 'rateLimited',
  busy: false,
})
/** 当前页面可一键发给客服的上下文（方案详情页登记方案、项目详情页登记项目），离开时清除；不随会话状态重置 */
/** label：按钮提示里显示的方案编号或项目编号 */
export interface PageContext { context: Exclude<ContextInput, { kind: 'design' }>; entryPoint: EntryPoint; label: string }
const pageContext = shallowRef<PageContext | null>(null)
const readSeqs = new Map<string, number>()
let idleTimer: ReturnType<typeof setTimeout> | undefined
let idleEnabled = false
let idleRequest: symbol | undefined
let lastIdleCheck = -Infinity
let readTimer: ReturnType<typeof setTimeout> | undefined
/**
 * 关闭面板、退出或切换账号时递增。每个异步流程开始时记下版本（epoch），
 * 请求返回时版本已变就抛 StaleError，旧账号的响应和后续步骤都不能再写回状态或建立连接。
 */
let generation = 0
class StaleError extends Error {}

function ensureCurrent(epoch: number) {
  if (epoch !== generation) throw new StaleError('Customer service identity changed')
}

function loggedIn() {
  return Boolean(useAuthStore().isLoggedIn)
}

/** 请求前后都校验版本：期间退出或切换了账号就丢弃结果，成功和失败一样 */
async function request<T>(epoch: number, run: () => Promise<T>): Promise<T> {
  ensureCurrent(epoch)
  try {
    const result = await run()
    ensureCurrent(epoch)
    return result
  } catch (failure) {
    ensureCurrent(epoch)
    throw failure
  }
}

/**
 * 登录时先补做上次失败的访客合并（失败不阻断请求）；未登录时先确保已签发访客，
 * 令牌失效（已合并、已删除、Cookie 丢失）时清除标记后重新签发并重试一次
 */
async function withSubject<T>(epoch: number, run: () => Promise<T>): Promise<T> {
  if (loggedIn()) {
    await request(epoch, () => mergePendingVisitor(useAuthStore().currentUser?.id))
    return request(epoch, run)
  }
  await request(epoch, ensureVisitor)
  try {
    return await request(epoch, run)
  } catch (failure) {
    const { status, reason } = errorReason(failure)
    if (status !== 401 || reason !== 'VISITOR_REQUIRED' || loggedIn()) throw failure
    clearVisitor()
    await request(epoch, ensureVisitor)
    return request(epoch, run)
  }
}

// HTTP 分页确认的公开时间线位置。实时推送和发送回执可先展示，但无法证明之前的消息都已收到。
let confirmedSeq = 0
let syncing: Promise<void> | undefined
let recovering: Promise<void> | undefined
let reading: Promise<void> | undefined

const connection = useCustomerServiceConnection({
  after: () => confirmedSeq,
  onState: value => { state.connection = value },
  onEvent: handleEvent,
  poll: recover,
  onReconnected: () => { void recover().catch(() => undefined) },
})

// 无论打开、重新发言、发卡或从其他标签页切换轮次，都由同一个入口决定连接。
watch(() => [state.open, state.loaded, state.conversation?.id, state.busy] as const,
  ([open, loaded, id, busy], previous) => {
    if (!open || !id || previous[2] !== id) connection.close()
    if (open && loaded && id && !busy) connection.open(id)
  }, { flush: 'sync' })

function recover() {
  const epoch = generation
  recovering ??= fetchNewer(epoch)
    .then(() => refresh(epoch))
    .then(() => markReadFor(epoch))
    .finally(() => { if (generation === epoch) recovering = undefined })
  return recovering
}

function applyConversation(conversation: ConversationDto) {
  state.conversation = conversation
  readSeqs.set(conversation.id, Math.max(readSeqs.get(conversation.id) ?? 0, conversation.customerReadSeq))
}

function calibrate(lastPublicSeq: number | null) {
  // 即便 Redis 漏掉最后一条发布，心跳也会暴露服务端进度。全局 seq 跳号本身不表示缺失。
  if ((lastPublicSeq ?? 0) > confirmedSeq || state.messages.some(m => m.translation?.status === 'pending')) {
    void fetchNewer(generation).catch(() => undefined)
  }
}

function handleEvent(event: CustomerEvent) {
  if (event.type === 'message.created') {
    addMessages([event.message])
  } else if (event.type === 'message.translated') {
    state.messages = applyTranslation(state.messages, event.messageId, event.translation)
  } else if ((event.type === 'conversation.updated' || event.type === 'ready') && event.conversation) {
    if (event.conversation.id !== state.conversation?.id) return
    applyConversation(event.conversation)
    if (event.type === 'ready') calibrate(event.conversation.lastPublicSeq)
  } else if (event.type === 'read' && state.conversation) {
    state.conversation = { ...state.conversation, agentReadSeq: event.agentReadSeq }
  } else if (event.type === 'presence') {
    state.agentsOnline = event.agentsOnline
    calibrate(event.lastPublicSeq)
    if (state.unreadCount) scheduleMarkRead()
  }
}

function addMessages(messages: MessageDto[]) {
  // 重取的已有消息（校准译文、SSE 与补拉重复）不重复计入未读
  const known = new Set(state.messages.map(message => message.id))
  const added = messages.filter(message => !known.has(message.id))
  state.messages = mergeMessages(state.messages, messages)
  const delivered = new Set(messages.map(message => message.clientMessageId).filter(Boolean))
  state.pending = state.pending.filter(item => !delivered.has(item.clientMessageId))
  if (added.some(message => message.senderType === 'agent')) {
    state.unreadCount = Math.max(state.unreadCount, unreadCount(state.messages, readSeqs))
    if (state.open && !state.busy) scheduleMarkRead()
  }
}

/** 补拉新消息；有译文未完成的消息时从最早那条起重取，顺带把断线期间完成的译文校准为 done/failed */
function fetchNewer(epoch: number) {
  if (!state.loaded || epoch !== generation) return Promise.resolve()
  syncing ??= catchUp(epoch).finally(() => { if (epoch === generation) syncing = undefined })
  return syncing
}

async function catchUp(epoch: number) {
  let after = Math.min(confirmedSeq, syncAfter(state.messages))
  for (;;) {
    const page = await withSubject(epoch, () => listMessages({ after, limit: 100 }))
    ensureCurrent(epoch)
    addMessages(page.items)
    const next = maxSeq(page.items)
    confirmedSeq = Math.max(confirmedSeq, next)
    if (!page.hasMore || next <= after) return
    after = next
  }
}

async function loadLatest(epoch: number) {
  const page = await withSubject(epoch, () => listMessages({ limit: 30 }))
  ensureCurrent(epoch)
  confirmedSeq = maxSeq(page.items)
  addMessages(page.items)
  state.hasMore = page.hasMore
  state.loaded = true
}

export async function loadOlder() {
  const epoch = generation
  const before = minSeq(state.messages)
  if (before === undefined || !state.hasMore) return
  let page
  try {
    page = await withSubject(epoch, () => listMessages({ before, limit: 30 }))
    ensureCurrent(epoch)
  } catch (failure) {
    if (failure instanceof StaleError) return
    throw failure
  }
  addMessages(page.items)
  state.hasMore = page.hasMore
}

/** 读取当前未结束会话、未读数与坐席在线；未结束会话消失说明本轮已结束 */
export function refreshCurrent() {
  return refresh(generation)
}

async function refresh(epoch: number, idleId?: symbol) {
  const current = await withSubject(epoch, getCurrentConversation)
  // 打开面板后，旧的角标查询不能覆盖刚创建的会话。
  if (idleId && idleId !== idleRequest) return
  ensureCurrent(epoch)
  state.unreadCount = current.unreadCount
  state.agentsOnline = current.agentsOnline
  if (current.conversation) {
    applyConversation(current.conversation)
  } else if (state.conversation && state.conversation.status !== 'closed') {
    state.conversation = { ...state.conversation, status: 'closed' }
  }
}

function applyOpen(epoch: number, result: OpenResult) {
  ensureCurrent(epoch)
  applyConversation(result.conversation)
  state.agentsOnline = result.agentsOnline
}

async function openRound(epoch: number, entryPoint: EntryPoint, context?: ContextInput) {
  try {
    applyOpen(epoch, await withSubject(epoch, () => openConversation(entryPoint, context)))
  } catch (failure) {
    // 上下文不存在或无权使用、或发卡片太频繁时仍打开面板，只是不附带上下文
    const { status, reason } = errorReason(failure)
    const changed = context?.kind === 'design' && reason === 'DESIGN_RECORD_CONFLICT'
    if (!context || (!changed && status !== 429 && reason !== 'CONTEXT_NOT_FOUND')) throw failure
    state.notice = changed ? 'designChanged' : status === 429 ? 'rateLimited' : 'contextUnavailable'
    applyOpen(epoch, await withSubject(epoch, () => openConversation(entryPoint)))
  }
}

/** 打开面板：复用未结束会话，带上下文时每次都追加一张卡片；绝不会创建项目 */
export async function openWith(context: ContextInput | undefined, entryPoint: EntryPoint) {
  if (state.open && state.busy) return
  const epoch = generation
  cancelIdleCheck()
  state.busy = true
  state.open = true
  state.notice = ''
  try {
    await openRound(epoch, entryPoint, context)
    if (!state.loaded) await loadLatest(epoch)
    else await fetchNewer(epoch)
  } catch {
    if (epoch === generation) state.notice = 'openFailed'
    return
  } finally {
    if (epoch === generation) state.busy = false
  }
  await markReadFor(epoch)
}

export function setPageContext(value: PageContext | null) {
  pageContext.value = value
}

/** 用户手动把当前页面的方案或项目作为卡片发到会话，可重复发送；会话已结束时先开启新一轮再发 */
export async function sendPageContext() {
  const current = pageContext.value
  if (!current || state.busy) return false
  const epoch = generation
  const post = () => withSubject(epoch, () => postContext(state.conversation!.id, current.entryPoint, current.context))
  state.notice = ''
  state.busy = true
  try {
    if (!state.conversation || state.conversation.status === 'closed') await openRound(epoch, 'floating')
    let result
    try {
      result = await post()
    } catch (failure) {
      if (errorReason(failure).reason !== 'CONVERSATION_CLOSED') throw failure
      await openRound(epoch, 'floating')
      result = await post()
    }
    ensureCurrent(epoch)
    applyConversation(result.conversation)
    if (state.loaded) addMessages([result.message])
    else await loadLatest(epoch)
    return true
  } catch (failure) {
    if (epoch !== generation) return false
    const { status, reason } = errorReason(failure)
    state.notice = status === 429 ? 'rateLimited' : reason === 'CONTEXT_NOT_FOUND' ? 'contextUnavailable' : 'openFailed'
    return false
  } finally {
    if (epoch === generation) state.busy = false
  }
}

function invalidatePanel() {
  generation++
  syncing = recovering = reading = undefined
  state.open = false
  state.busy = false
  clearTimeout(readTimer)
  readTimer = undefined
}

export function closePanel() {
  invalidatePanel()
  if (state.unreadCount || state.pending.length || state.notice === 'openFailed') void checkIdle()
  else scheduleIdleCheck()
}

function scheduleMarkRead() {
  clearTimeout(readTimer)
  readTimer = setTimeout(() => { void markRead() }, 300)
}

export function markRead() {
  return markReadFor(generation)
}

/** 只在面板打开且页面可见时标记已读：页面在后台不算读到，服务端据此照常发送回复提醒邮件；切回前台时再补标 */
function markReadFor(epoch: number) {
  if (epoch !== generation || !state.open || document.visibilityState !== 'visible') return Promise.resolve()
  reading ??= confirmReads(epoch)
    .catch(() => { /* 保留未确认位置，下一次心跳或回到前台再试 */ })
    .finally(() => { if (generation === epoch) reading = undefined })
  return reading
}

async function confirmReads(epoch: number) {
  // 有推送先于分页到达时，从上一次确认位置校准后才能越过它上报已读。
  if (state.messages.some(m => m.senderType === 'agent' && m.seq > confirmedSeq)) await fetchNewer(epoch)
  ensureCurrent(epoch)
  const targets = readTargets(state.messages.filter(message => message.seq <= confirmedSeq))
  for (const [conversationId, seq] of targets) {
    const previous = readSeqs.get(conversationId) ?? 0
    if (seq <= previous) continue
    // 首屏可能从未读回复中间截断。只补齐目标轮次的未读范围，不能提前取消旧轮次提醒。
    while (state.hasMore && state.messages[0]?.conversationId === conversationId && state.messages[0].seq > previous) {
      const before = state.messages[0].seq
      const page = await withSubject(epoch, () => listMessages({ before, limit: 100 }))
      ensureCurrent(epoch)
      if (!page.items.length || minSeq(page.items)! >= before) return
      state.messages = mergeMessages(state.messages, page.items)
      state.hasMore = page.hasMore
    }
    if (document.visibilityState !== 'visible') return
    try {
      const { customerReadSeq } = await withSubject(epoch, () => markReadApi(conversationId, seq))
      ensureCurrent(epoch)
      const count = state.messages.filter(m => m.conversationId === conversationId && m.senderType === 'agent'
        && m.seq > previous && m.seq <= customerReadSeq).length
      readSeqs.set(conversationId, Math.max(previous, customerReadSeq))
      state.unreadCount = Math.max(0, state.unreadCount - count)
    } catch (failure) {
      if (failure instanceof StaleError) return
    }
  }
}

async function deliver(epoch: number, item: PendingMessage) {
  item.status = 'sending'
  function post() {
    // 响应丢失后仍先向原会话重放。服务端会先检查幂等键，再判断会话是否已结束。
    const id = item.conversationId ??= state.conversation!.id
    return withSubject(epoch, () => postMessage(id, { clientMessageId: item.clientMessageId, body: item.body,
      kind: item.kind, ...(item.contactEmail ? { contactEmail: item.contactEmail } : {}) }))
  }
  try {
    // 会话不存在或已结束时先开启新一轮；开启失败与发送失败一样留在待发送列表中，重试时再开启
    if (!item.conversationId && (!state.conversation || state.conversation.status === 'closed')) await openRound(epoch, 'floating')
    let result
    try {
      result = await post()
    } catch (failure) {
      // 本轮已被结束：开启新一轮后用同一个 clientMessageId 重发（幂等键按会话区分）
      if (errorReason(failure).reason !== 'CONVERSATION_CLOSED') throw failure
      item.conversationId = undefined
      await openRound(epoch, 'floating')
      result = await post()
    }
    ensureCurrent(epoch)
    if (result.conversation.id === state.conversation?.id) applyConversation(result.conversation)
    addMessages([result.message])
    return true
  } catch {
    item.status = 'failed'
    return false
  }
}

/** 先登记待发送消息再开启会话或发送，任何一步失败输入内容都保留在失败消息里可重试 */
function enqueue(body: string, kind: 'text' | 'offline', contactEmail?: string) {
  const text = body.trim()
  if (!text) return Promise.resolve(false)
  state.pending.push({ clientMessageId: randomUuid(), body: text, kind, ...(contactEmail ? { contactEmail } : {}), status: 'sending' })
  return deliver(generation, state.pending.at(-1)!)
}

export function send(body: string) {
  return enqueue(body, 'text')
}

export function sendOffline(body: string, contactEmail: string) {
  return enqueue(body, 'offline', contactEmail.trim())
}

export function retry(clientMessageId: string) {
  const item = state.pending.find(pending => pending.clientMessageId === clientMessageId)
  return item?.status === 'failed' ? deliver(generation, item) : Promise.resolve(false)
}

function cancelIdleCheck() {
  clearTimeout(idleTimer)
  idleRequest = undefined
  lastIdleCheck = -Infinity
}

function scheduleIdleCheck(retry = false) {
  clearTimeout(idleTimer)
  const conversation = state.conversation
  const active = conversation?.status === 'active' ||
    (conversation?.status === 'queued' && (conversation.awaitingSince || conversation.hasOfflineMessage))
  if (idleEnabled && !state.open && (retry || active || state.unreadCount > 0 || (loggedIn() && hasVisitor(useAuthStore().currentUser?.id)))) {
    idleTimer = setTimeout(checkIdle, 60_000)
  }
}

async function checkIdle() {
  if (!idleEnabled || state.open || idleRequest || document.visibilityState !== 'visible') return
  if (!loggedIn() && !hasVisitor()) return
  clearTimeout(idleTimer)
  lastIdleCheck = Date.now()
  const id = idleRequest = Symbol()
  let retry = false
  try {
    await refresh(generation, id)
  } catch {
    // 查询失败时会话状态未知，保留下一次重试。
    retry = true
  } finally {
    if (idleRequest === id) {
      idleRequest = undefined
      scheduleIdleCheck(retry)
    }
  }
}

function onWake() {
  if (document.visibilityState !== 'visible') return
  if (state.open) void markRead()
  else if (Date.now() - lastIdleCheck >= 30_000) void checkIdle()
}

/** 首次挂载和回到前台时同步角标，只有活跃会话或仍有未读时才持续轮询。 */
export function startIdlePolling() {
  stopIdlePolling()
  idleEnabled = true
  document.addEventListener('visibilitychange', onWake)
  window.addEventListener('focus', onWake)
  void checkIdle()
}

export function stopIdlePolling() {
  idleEnabled = false
  document.removeEventListener('visibilitychange', onWake)
  window.removeEventListener('focus', onWake)
  cancelIdleCheck()
}

/** 退出登录或切换账号：让进行中的请求与定时回调失效，断开连接并清空本地会话状态 */
export function resetCustomerService() {
  invalidatePanel()
  cancelIdleCheck()
  resetVisitorMerge()
  confirmedSeq = 0
  readSeqs.clear()
  Object.assign(state, {
    open: false, conversation: null, messages: [], pending: [], hasMore: false, loaded: false,
    agentsOnline: false, unreadCount: 0, notice: '', busy: false,
  })
}

/** 登录成功后：把访客会话合并到账号并重新加载 */
export async function handleCustomerServiceLogin() {
  resetCustomerService()
  // 可见时 checkIdle 经 withSubject 合并访客后查询，避免重复合并。
  if (idleEnabled && document.visibilityState === 'visible') await checkIdle()
  else await mergePendingVisitor(useAuthStore().currentUser?.id)
}

const customerService = {
  state, pageContext, setPageContext, openWith, closePanel, send, sendOffline, sendPageContext, retry, loadOlder, markRead, refreshCurrent,
  startIdlePolling, stopIdlePolling,
}

export const customerServiceKey: InjectionKey<typeof customerService> = Symbol.for('booth-ai:customer-service')

export function useCustomerService() {
  return hasInjectionContext() ? inject(customerServiceKey, customerService) : customerService
}
