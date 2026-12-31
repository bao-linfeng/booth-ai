import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { assertNoNode } from './dom-assert.mjs'
import { fileURLToPath } from 'node:url'
import { statSync, readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { parse, compileScript, registerTS } from '@vue/compiler-sfc'
import ts from 'typescript'
import { createServer, transformWithEsbuild } from 'vite'

const window = new Window({ url: 'http://localhost/' })
for (const name of ['window', 'document', 'navigator', 'history', 'localStorage', 'sessionStorage', 'Storage', 'StorageEvent', 'Document', 'DocumentFragment', 'ShadowRoot', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLAnchorElement', 'HTMLSelectElement', 'HTMLTextAreaElement', 'SVGElement', 'Node', 'NodeFilter', 'Event', 'CustomEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'FocusEvent', 'MutationObserver', 'ResizeObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? window : ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(name) ? window[name].bind(window) : window[name] })
}
window.localStorage.setItem('app-locale', 'zh')

// EventSource 替身：记录 URL，测试通过 emit 推送事件
class FakeEventSource {
  static instances = []
  constructor(url) { this.url = url; this.listeners = {}; this.closed = false; FakeEventSource.instances.push(this) }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener) }
  emit(type, data) { for (const listener of this.listeners[type] ?? []) listener({ data: JSON.stringify(data) }) }
  close() { this.closed = true }
}
globalThis.EventSource = FakeEventSource

registerTS(() => ts)
const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
  server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('../src', import.meta.url)),
      'vue-i18n': fileURLToPath(new URL('./mock-i18n.ts', import.meta.url)),
    },
  },
  plugins: [{
    name: 'test-customer-service', enforce: 'pre',
    resolveId(id) {
      const path = id.replaceAll('\\', '/').replace(/\.ts$/, '')
      if (id === 'virtual:test-vue') return '\0test-vue'
      if (path.endsWith('/lib/api-client')) return '\0test-api'
      if (path.endsWith('/stores/auth')) return '\0test-auth'
      if (path.endsWith('/components/ui/sheet') || path.endsWith('/components/ui/sheet/index')) return '\0test-sheet'
    },
    load(id) {
      if (id === '\0test-vue') return "export { createApp, h, nextTick, ref } from 'vue'; export { createRouter, createMemoryHistory } from 'vue-router'"
      if (id === '\0test-api') return "export const API_BASE_URL = ''; export const apiFetch = (...args) => globalThis.__cs.apiFetch(...args)"
      if (id === '\0test-auth') return 'export const useAuthStore = () => globalThis.__cs.auth'
      // Sheet 替身：打开时直接渲染内容，保留 dir 等属性
      if (id === '\0test-sheet') return `import { h } from 'vue'
        const pass = tag => ({ inheritAttrs: false, setup(_, { slots, attrs }) { return () => h(tag, attrs, slots.default?.()) } })
        export const Sheet = { props: ['open'], setup(props, { slots }) { return () => (props.open ? h('div', { 'data-sheet': '' }, slots.default?.()) : null) } }
        export const SheetContent = pass('section'); export const SheetHeader = pass('header'); export const SheetTitle = pass('h2'); export const SheetDescription = pass('p')`
    },
    async transform(source, id) {
      if (!id.endsWith('.vue')) return
      const { descriptor } = parse(source, { filename: id })
      const script = compileScript(descriptor, { id, inlineTemplate: true, fs: {
        fileExists: path => { try { return statSync(path).isFile() } catch { return false } }, readFile: path => readFileSync(path, 'utf8'),
      } })
      return transformWithEsbuild(script.content, id + '.ts', { loader: 'ts' })
    },
  }],
})
// 断开最后一条连接：否则看门狗与重连定时器会让进程一直存活
after(async () => { cs.resetCustomerService(); delete globalThis.__cs;delete globalThis.EventSource; await server.close(); await window.happyDOM.close() })
const { createApp, h, nextTick, ref, createRouter, createMemoryHistory } = await server.ssrLoadModule('virtual:test-vue')
const { default: ChatLauncher } = await server.ssrLoadModule('/src/features/customer-service/ChatLauncher.vue')
const timeline = await server.ssrLoadModule('/src/features/customer-service/timeline.ts')
const cs = await server.ssrLoadModule('/src/features/customer-service/useCustomerService.ts')
const { useSchemeCustomerService, useProjectCustomerService, useDesignCustomerService } = await server.ssrLoadModule('/src/features/customer-service/useCustomerServiceContext.ts')
const { STALE_MS } = await server.ssrLoadModule('/src/features/customer-service/useCustomerServiceConnection.ts')
const { appLocale } = await server.ssrLoadModule('/src/plugins/i18n/index.ts')

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function settle() { for (let i = 0; i < 6; i++) { await nextTick(); await sleep(5) } }
const conversationId = '11111111-1111-4111-8111-111111111111'
const conversation = (overrides = {}) => ({ id: conversationId, conversationNo: 'CS-00000001', status: 'queued', agent: null, contactEmail: null,
  hasOfflineMessage: false, lastPublicSeq: null, customerReadSeq: 0, agentReadSeq: 0, awaitingSince: '2026-10-08T00:00:00Z',
  createdAt: '2026-10-08T00:00:00Z', closedAt: null, ...overrides })
const message = (seq, overrides = {}) => ({ id: `m${seq}`, seq, conversationId, conversationNo: 'CS-00000001', senderType: 'customer', senderName: null,
  kind: 'text', body: `body ${seq}`, locale: 'zh', context: null, eventCode: null, eventParams: null, translation: null, clientMessageId: null,
  createdAt: '2026-10-08T00:00:00Z', ...overrides })
const failure = (status, reason) => Object.assign(new Error(reason), { response: { status }, data: { error: { reason } } })

function setup({ loggedIn = false, agentsOnline = true, current = conversation(), messages = [], respond } = {}) {
  const calls = []
  let issued = 0
  globalThis.__cs = {
    auth: { isLoggedIn: loggedIn, currentUser: loggedIn ? { id: 'a', email: 'buyer@example.com' } : null },
    apiFetch: async (path, options = {}) => {
      const call = { path, method: options.method ?? 'GET', body: options.body, query: options.query, headers: options.headers }
      calls.push(call)
      const custom = await respond?.(call, calls)
      if (custom !== undefined) return { code: 0, data: custom }
      if (path.endsWith('/visitors')) return { code: 0, data: { visitorId: `v${++issued}` } }
      if (path.endsWith('/visitors/merge')) return { code: 0, data: { mergedConversations: 1 } }
      if (path.endsWith('/conversations')) return { code: 0, data: { conversation: current, agentsOnline } }
      if (path.endsWith('/conversations/current')) return { code: 0, data: { conversation: current, unreadCount: 0, agentsOnline } }
      if (path.endsWith('/messages') && call.method === 'GET') return { code: 0, data: { items: messages, hasMore: false } }
      if (path.endsWith('/events-ticket')) return { code: 0, data: { ticket: 'ticket-1' } }
      if (path.endsWith('/read')) return { code: 0, data: { customerReadSeq: options.body.seq } }
      if (path.endsWith('/messages')) return { code: 0, data: { message: message(99, { body: options.body.body, clientMessageId: options.body.clientMessageId }), conversation: current } }
      throw new Error(`Unexpected ${path}`)
    },
  }
  return calls
}

async function mount(page, service) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push('/')
  const container = document.createElement('div'); document.body.append(container)
  const app = createApp({ render: () => page ? h('div', [h(page), h(ChatLauncher)]) : h(ChatLauncher) })
  if (service) app.provide(cs.customerServiceKey, service)
  app.use(router); app.mount(container)
  await settle()
  return { container, router, unmount: () => { app.unmount(); container.remove() } }
}

beforeEach(() => {
  cs.resetCustomerService()
  cs.setPageContext(null)
  localStorage.removeItem('booth-ai:cs-visitor')
  FakeEventSource.instances = []
  appLocale.value = 'zh'
})

function idleClock(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  t.after(() => cs.stopIdlePolling())
  cs.startIdlePolling()
  return async (ms = 0) => {
    t.mock.timers.tick(ms)
    await new Promise(resolve => setImmediate(resolve))
  }
}

test('idle badge stops when empty, coalesces wake events and polls until all unread messages clear', async t => {
  let current = null
  let unreadCount = 0
  const calls = setup({ loggedIn: true, respond: call => {
    if (call.path.endsWith('/current')) return { conversation: current, unreadCount, agentsOnline: true }
  } })
  const advance = idleClock(t)
  await advance()
  await advance(180_000)
  assert.equal(calls.length, 1)
  current = conversation()
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
  await advance()
  await advance(29_999)
  window.dispatchEvent(new Event('focus'))
  await advance()
  assert.equal(calls.length, 2)
  current = null
  unreadCount = 1
  await advance(30_001)
  assert.equal(cs.useCustomerService().state.unreadCount, 1)
  unreadCount = 0
  await advance(60_000)
  assert.equal(cs.useCustomerService().state.unreadCount, 0)
  await advance(120_000)
  assert.equal(calls.length, 4)
})

test('login starts badge sync, failed checks retry, hidden pages and unmounted launchers stay idle', async t => {
  let hidden = false
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' })
  t.after(() => { delete document.visibilityState })
  const calls = setup({ respond: (_, requests) => { if (requests.length === 1) throw failure(503) } })
  const advance = idleClock(t)
  await advance()
  assert.equal(calls.length, 0)
  globalThis.__cs.auth.isLoggedIn = true
  await cs.handleCustomerServiceLogin()
  assert.equal(calls.length, 1)
  await advance(60_000)
  assert.equal(calls.length, 2)
  hidden = true
  await advance(60_000)
  assert.equal(calls.length, 2)
  hidden = false
  window.dispatchEvent(new Event('focus'))
  await advance()
  assert.equal(calls.length, 3)
  cs.stopIdlePolling()
  await advance(60_000)
  window.dispatchEvent(new Event('focus'))
  await advance()
  assert.equal(calls.length, 3)
})

test('opening chat invalidates an older empty badge response and closing resumes polling', async t => {
  let resolveCurrent
  const pending = new Promise(resolve => { resolveCurrent = resolve })
  const calls = setup({ loggedIn: true, respond: call => {
    if (call.path.endsWith('/current')) return pending
  } })
  const advance = idleClock(t)
  await advance()
  await cs.openWith(undefined, 'floating')
  resolveCurrent({ conversation: null, unreadCount: 0, agentsOnline: false })
  await advance()
  assert.equal(cs.useCustomerService().state.conversation?.status, 'queued')
  cs.closePanel()
  await advance(60_000)
  assert.equal(calls.filter(call => call.path.endsWith('/current')).length, 2)
  assert.equal(cs.useCustomerService().state.conversation?.status, 'closed')
})

for (const scenario of [
  { name: 'scheme', useContext: useSchemeCustomerService, initial: { schemeCode: 'SC-001' },
    update: { schemeCode: 'SC-002', themeJobId: 'theme-2' }, context: { kind: 'scheme', schemeCode: 'SC-002', themeJobId: 'theme-2' },
    initialContext: { kind: 'scheme', schemeCode: 'SC-001' }, entryPoint: 'scheme_detail', title: '方案 · SC-002', text: '发送当前方案' },
  { name: 'project', useContext: useProjectCustomerService, initial: { projectId: 'project-1', projectNo: 'PJ-001' },
    update: { projectId: 'project-2', projectNo: 'PJ-002' }, context: { kind: 'project', projectId: 'project-2' },
    initialContext: { kind: 'project', projectId: 'project-1' }, entryPoint: 'my_project', title: '项目 · PJ-002', text: '发送当前项目' },
]) {
  test(`${scenario.name} customer service helper: consult and send use the latest data, hide when unavailable and clean up on unmount`, async () => {
    const calls = setup({ loggedIn: true, respond: call => {
      if (call.path.endsWith('/contexts')) return { conversation: conversation(), message: message(10) }
    } })
    const source = ref(null)
    const page = { setup() {
      const { consult } = scenario.useContext(() => source.value)
      return () => h('button', { 'data-consult': '', onClick: consult }, '咨询客服')
    } }
    const { container, unmount } = await mount(page)
    try {
      container.querySelector('[data-consult]').click()
      await settle()
      assert.equal(cs.useCustomerService().state.open, false, 'no request while page data is unavailable')
      source.value = { ...scenario.initial }
      await settle()
      container.querySelector('[data-consult]').click()
      await settle()
      assert.equal(container.querySelector('[data-cs-send-context]')?.textContent.trim(), scenario.text)
      Object.assign(source.value, scenario.update)
      await settle()
      assert.equal(container.querySelector('[data-cs-send-context]')?.title, scenario.title)
      container.querySelector('[data-consult]').click()
      await settle()
      assert.deepEqual(calls.filter(call => call.path.endsWith('/conversations')).map(call => call.body), [
        { entryPoint: scenario.entryPoint, context: scenario.initialContext },
        { entryPoint: scenario.entryPoint, context: scenario.context },
      ])
      container.querySelector('[data-cs-send-context]').click()
      await settle()
      assert.deepEqual(calls.find(call => call.path.endsWith('/contexts'))?.body, { entryPoint: scenario.entryPoint, context: scenario.context })
      source.value = null
      await settle()
      assertNoNode(container.querySelector('[data-cs-send-context]'), 'unavailable data clears the send button')
      source.value = { ...scenario.initial }
      await settle()
    } finally { unmount() }
    assert.equal(cs.useCustomerService().pageContext.value, null, 'unmount clears the registered context')
  })
}

test('lazy project page and launcher share the app service and double click opens only once', async () => {
  const calls = setup({ loggedIn: true })
  const service = cs.useCustomerService()
  const opened = []
  const page = { setup() {
    const { consult } = useProjectCustomerService(() => ({ projectId: 'p-1', projectNo: 'PJ-1' }))
    return () => h('button', { 'data-consult': '', onClick: consult })
  } }
  const { container, unmount } = await mount(page, {
    ...service,
    openWith(context, entry) {
      opened.push(context)
      return service.openWith(context, entry)
    },
  })
  try {
    const button = container.querySelector('[data-consult]')
    button.click()
    button.click()
    await settle()
    assert.equal(opened[0]?.projectId, 'p-1')
    assert.equal(calls.filter(call => call.path.endsWith('/conversations')).length, 1)
    assert.equal(container.querySelector('[data-cs-send-context]')?.title, '项目 · PJ-1')
  } finally { unmount() }
})

test('timeline merges by id, splits rounds, prefers translations and counts unread agent messages', () => {
  const merged = timeline.mergeMessages([message(3), message(1)], [message(2), message(3, { body: 'updated' })])
  assert.deepEqual(merged.map(item => item.seq), [1, 2, 3])
  assert.equal(merged[2].body, 'updated')
  const rounds = timeline.splitRounds([message(1), message(2, { conversationId: 'c2', conversationNo: 'CS-00000002' }), message(3, { conversationId: 'c2', conversationNo: 'CS-00000002' })])
  assert.deepEqual(rounds.map(round => [round.conversationNo, round.messages.length]), [['CS-00000001', 1], ['CS-00000002', 2]])
  const agent = message(4, { senderType: 'agent', body: '你好', translation: { locale: 'en', status: 'done', body: 'Hello' } })
  assert.deepEqual(timeline.displayBody(agent, false), { body: 'Hello', status: 'translated' })
  assert.deepEqual(timeline.displayBody(agent, true), { body: '你好', status: 'original' })
  assert.deepEqual(timeline.displayBody({ ...agent, translation: { locale: 'en', status: 'pending', body: null } }, false), { body: '你好', status: 'pending' })
  assert.deepEqual(timeline.displayBody({ ...agent, translation: { locale: 'en', status: 'failed', body: null } }, false), { body: '你好', status: 'failed' })
  assert.deepEqual(timeline.displayBody(message(5, { translation: { locale: 'zh', status: 'done', body: 'x' } }), false), { body: 'body 5', status: 'original' })
  const unread = [agent, message(6, { senderType: 'agent' }), message(7)]
  assert.equal(timeline.unreadCount(unread, new Map([[conversationId, 4]])), 1)
  assert.deepEqual([...timeline.readTargets(unread)], [[conversationId, 6]])
})

test('visitors are lazily issued (token stays in an HttpOnly cookie), open with context, subscribe after the last seq and fall back when the context is unavailable', async () => {
  const calls = setup({
    messages: [message(1), message(2, { senderType: 'agent' })],
    respond: call => {
      if (call.path.endsWith('/conversations') && call.body.context) throw failure(404, 'CONTEXT_NOT_FOUND')
    },
  })
  const { unmount, container } = await mount()
  await cs.openWith({ kind: 'project', projectId: 'p-1' }, 'quote_receipt')
  await settle()
  assert.equal(localStorage.getItem('booth-ai:cs-visitor'), '1', 'only a non-secret marker is stored locally')
  const opens = calls.filter(call => call.path.endsWith('/conversations'))
  assert.deepEqual(opens.map(call => call.body), [{ entryPoint: 'quote_receipt', context: { kind: 'project', projectId: 'p-1' } }, { entryPoint: 'quote_receipt' }])
  assert.equal(calls.filter(call => call.path.endsWith('/visitors')).length, 1, 'concurrent calls share one issue request')
  assert.match(container.textContent, /无法附带该卡片/)
  assert.equal(FakeEventSource.instances.length, 1)
  assert.match(FakeEventSource.instances[0].url, /\/conversations\/11111111-1111-4111-8111-111111111111\/events\?ticket=ticket-1&after=2$/)
  assert.deepEqual(calls.filter(call => call.path.endsWith('/read')).map(call => call.body), [{ seq: 2 }])
  assertNoNode(container.querySelector('[data-cs-offline]'), 'agents online: chat composer instead of the offline form')
  assert.match(container.querySelector('[data-cs-status]').textContent, /排队中/)
  unmount()
})

test('an invalidated visitor (merged, deleted or cookie lost) is reissued and the request retried once', async () => {
  localStorage.setItem('booth-ai:cs-visitor', '1')
  let rejected = false
  const calls = setup({ respond: call => {
    if (call.path.endsWith('/conversations') && !rejected) { rejected = true; throw failure(401, 'VISITOR_REQUIRED') }
  } })
  await cs.openWith(undefined, 'floating')
  assert.equal(localStorage.getItem('booth-ai:cs-visitor'), '1')
  assert.equal(calls.filter(call => call.path.endsWith('/visitors')).length, 1, 'the marker skipped issuing until the server rejected the visitor')
  assert.equal(calls.filter(call => call.path.endsWith('/conversations')).length, 2)
  assert.equal(cs.useCustomerService().state.notice, '')
})

test('login merges the cookie-held visitor once and clears the marker; without a marker nothing is merged', async () => {
  localStorage.setItem('booth-ai:cs-visitor', '1')
  const calls = setup({ loggedIn: true })
  await cs.handleCustomerServiceLogin()
  const merges = calls.filter(call => call.path.endsWith('/visitors/merge'))
  assert.deepEqual(merges.map(call => [call.method, call.body, call.headers]), [['POST', undefined, undefined]], 'the token is never sent from script')
  assert.equal(localStorage.getItem('booth-ai:cs-visitor'), null)
  await cs.handleCustomerServiceLogin()
  await cs.refreshCurrent()
  assert.equal(calls.filter(call => call.path.endsWith('/visitors/merge')).length, 1)
})

test('a failed visitor merge can only be retried by the first account', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  localStorage.setItem('booth-ai:cs-visitor', '1')
  const owners = []
  setup({ loggedIn: true, respond: call => {
    if (!call.path.endsWith('/visitors/merge')) return
    owners.push(globalThis.__cs.auth.currentUser.id)
    if (owners.length === 1) throw Object.assign(new Error('unavailable'), { status: 503 })
  } })
  async function switchAccount(id) {
    globalThis.__cs.auth = { isLoggedIn: false, currentUser: null }
    cs.resetCustomerService()
    globalThis.__cs.auth = { isLoggedIn: true, currentUser: { id } }
    await cs.handleCustomerServiceLogin()
  }
  await cs.handleCustomerServiceLogin()
  await switchAccount('b')
  t.mock.timers.tick(31_000)
  await cs.refreshCurrent()
  assert.deepEqual(owners, ['a'])
  await switchAccount('a')
  assert.equal(localStorage.getItem('booth-ai:cs-visitor'), null)
  await switchAccount('b')
  assert.deepEqual(owners, ['a', 'a'])
})

test('a failed merge retains the marker, backs off and shares the next attempt', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  localStorage.setItem('booth-ai:cs-visitor', '1')
  let failures = 1
  const calls = setup({ loggedIn: true, respond: call => {
    if (call.path.endsWith('/visitors/merge') && failures-- > 0) throw new TypeError('Failed to fetch')
  } })
  await cs.handleCustomerServiceLogin()
  assert.equal(localStorage.getItem('booth-ai:cs-visitor'), 'pending:a', 'the marker survives a network failure')
  await cs.refreshCurrent()
  assert.equal(calls.filter(call => call.path.endsWith('/visitors/merge')).length, 1)
  t.mock.timers.tick(30_000)
  await Promise.all([cs.refreshCurrent(), cs.refreshCurrent()])
  assert.equal(localStorage.getItem('booth-ai:cs-visitor'), null)
  await cs.refreshCurrent()
  assert.equal(calls.filter(call => call.path.endsWith('/visitors/merge')).length, 2, 'no further merge once it succeeded')
})

test('offline mode replaces the composer, requires a visitor email and sends an offline message', async () => {
  const calls = setup({ agentsOnline: false })
  const { unmount, container } = await mount()
  container.querySelector('[data-cs-launcher]').click()
  await settle()
  const form = container.querySelector('[data-cs-offline]')
  assert.equal(Boolean(form), true)
  assert.match(form.textContent, /客服暂不在线，留言后将通过邮件回复/)
  const textarea = form.querySelector('textarea')
  textarea.value = '请联系我'; textarea.dispatchEvent(new Event('input'))
  await settle()
  form.dispatchEvent(new Event('submit'))
  await settle()
  assert.match(form.textContent, /请输入有效的邮箱/)
  assert.equal(calls.filter(call => call.method === 'POST' && call.path.endsWith('/messages')).length, 0)
  const email = form.querySelector('input')
  email.value = 'Buyer@Example.com'; email.dispatchEvent(new Event('input'))
  await settle()
  form.dispatchEvent(new Event('submit'))
  await settle()
  const sent = calls.find(call => call.method === 'POST' && call.path.endsWith('/messages'))
  assert.deepEqual({ ...sent.body, clientMessageId: typeof sent.body.clientMessageId }, { body: '请联系我', kind: 'offline', contactEmail: 'Buyer@Example.com', clientMessageId: 'string' })
  unmount()
})

test('presence events from the stream heartbeat switch between offline form and composer, keeping the draft', async () => {
  setup({ agentsOnline: false })
  const { unmount, container } = await mount()
  await cs.openWith(undefined, 'floating')
  await settle()
  const textarea = () => container.querySelector('[data-cs-panel] textarea')
  textarea().value = '还在吗'; textarea().dispatchEvent(new Event('input'))
  await settle()

  FakeEventSource.instances[0].emit('update', { type: 'presence', agentsOnline: true })
  await settle()
  assertNoNode(container.querySelector('[data-cs-offline]'), 'an agent coming online replaces the offline form')
  assert.match(container.querySelector('[data-cs-status]').textContent, /排队/)
  assert.equal(textarea().value, '还在吗', 'the draft survives the switch')

  FakeEventSource.instances[0].emit('update', { type: 'presence', agentsOnline: false })
  await settle()
  assert.equal(Boolean(container.querySelector('[data-cs-offline]')), true, 'all agents leaving brings the offline form back')
  assert.equal(textarea().value, '还在吗')
  unmount()
})

test('a queued conversation asks the customer to send a message first and shows the queue once they have spoken', async () => {
  setup({ current: conversation({ awaitingSince: null }), respond: call => {
    if (call.method === 'POST' && call.path.endsWith('/messages')) return { message: message(99, { body: call.body.body }), conversation: conversation() }
  } })
  const { unmount, container } = await mount()
  await cs.openWith(undefined, 'floating')
  await settle()
  assert.match(container.querySelector('[data-cs-status]').textContent, /发送消息后，客服将尽快接入/)
  await cs.send('你好')
  await settle()
  assert.match(container.querySelector('[data-cs-status]').textContent, /排队中/)
  unmount()
})

test('replies arriving while the page is in the background are only marked read once it is visible again', async () => {
  const messages = [message(1), message(2, { senderType: 'agent' })]
  const calls = setup({ messages })
  const { unmount } = await mount()
  await cs.openWith(undefined, 'floating')
  await settle()
  const reads = () => calls.filter(call => call.path.endsWith('/read')).map(call => call.body)
  assert.deepEqual(reads(), [{ seq: 2 }])
  let hidden = true
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') })
  try {
    messages.push(message(3, { senderType: 'agent' }))
    FakeEventSource.instances[0].emit('update', { type: 'message.created', message: messages.at(-1) })
    await sleep(350)
    assert.deepEqual(reads(), [{ seq: 2 }], 'a panel left open in a background tab does not count as read')
    hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    assert.deepEqual(reads(), [{ seq: 2 }, { seq: 3 }], 'coming back to the page marks the reply read')
  } finally {
    delete document.visibilityState
  }
  unmount()
})

test('closing the panel cancels a delayed read; reopening and later replies can still be marked read', async t => {
  const messages = [message(1), message(2, { senderType: 'agent' })]
  const calls = setup({ messages })
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)) }
  const reads = () => calls.filter(call => call.path.endsWith('/read')).map(call => call.body)
  try {
    await cs.openWith(undefined, 'floating')
    await flush()
    assert.deepEqual(reads(), [{ seq: 2 }])

    messages.push(message(3, { senderType: 'agent' }))
    FakeEventSource.instances[0].emit('update', { type: 'message.created', message: messages.at(-1) })
    t.mock.timers.tick(299)
    await flush()
    assert.deepEqual(reads(), [{ seq: 2 }], 'the reply is not read before the delay expires')
    cs.closePanel()
    t.mock.timers.tick(1)
    await flush()
    assert.deepEqual(reads(), [{ seq: 2 }], 'closing before the deadline prevents the delayed read request')

    await cs.openWith(undefined, 'floating')
    await flush()
    assert.deepEqual(reads(), [{ seq: 2 }, { seq: 3 }], 'reopening marks the previously unread reply read')
    messages.push(message(4, { senderType: 'agent' }))
    FakeEventSource.instances.at(-1).emit('update', { type: 'message.created', message: messages.at(-1) })
    t.mock.timers.tick(300)
    await flush()
    assert.deepEqual(reads(), [{ seq: 2 }, { seq: 3 }, { seq: 4 }], 'delayed reads still work while the panel stays open')
  } finally {
    cs.closePanel()
  }
})

test('the read entry point ignores unread replies while the panel is closed', async () => {
  const calls = setup()
  await cs.openWith(undefined, 'floating')
  await settle()
  FakeEventSource.instances[0].emit('update', { type: 'message.created', message: message(1, { senderType: 'agent' }) })
  cs.closePanel()
  await cs.markRead()
  assert.equal(calls.filter(call => call.path.endsWith('/read')).length, 0, 'a queued read callback cannot mark a closed panel read')
})

test('messages render as plain text, agent replies show translations, events and RTL layout', async () => {
  setup({ current: conversation({ status: 'active', agent: { displayName: null } }), messages: [
    message(1, { body: '<b>bold</b><img src=x onerror=alert(1)>' }),
    message(2, { senderType: 'system', kind: 'event', eventCode: 'claimed', eventParams: { agentName: null } }),
    message(4, { senderType: 'system', kind: 'event', eventCode: 'transferred', eventParams: { agentName: null, toQueue: true } }),
    message(5, { senderType: 'system', kind: 'event', eventCode: 'transferred', eventParams: { agentName: null, toQueue: false } }),
    message(3, { senderType: 'agent', body: '您好', translation: { locale: 'en', status: 'pending', body: null } }),
  ] })
  appLocale.value = 'ar'
  const { unmount, container } = await mount()
  await cs.openWith(undefined, 'floating')
  await settle()
  const panel = container.querySelector('[data-cs-panel]')
  assert.equal(panel.getAttribute('dir'), 'rtl')
  assertNoNode(container.querySelector('[data-cs-panel] b'), 'message HTML is not parsed')
  assertNoNode(container.querySelector('[data-cs-panel] img'), 'message HTML is not parsed')
  assert.match(panel.textContent, /<b>bold<\/b>/)
  assert.match(panel.textContent, /客服 已接入/)
  assert.deepEqual(Array.from(panel.querySelectorAll('[data-cs-event]'), el => el.textContent.trim()).slice(-2),
    ['正在为您重新排队', '已为您转接其他客服'])
  assert.match(panel.textContent, /翻译中/)
  assert.match(container.querySelector('[data-cs-status]').textContent, /客服 客服 已接入/)

  FakeEventSource.instances[0].emit('update', { type: 'message.translated', messageId: 'm3', seq: 3, translation: { locale: 'en', status: 'done', body: 'Hello' } })
  await settle()
  assert.match(panel.textContent, /Hello/)
  assert.match(panel.textContent, /查看原文/)
  FakeEventSource.instances[0].emit('update', { type: 'conversation.updated', conversation: conversation({ status: 'closed', closedAt: '2026-10-08T01:00:00Z' }) })
  await settle()
  assert.match(container.querySelector('[data-cs-status]').textContent, /本次会话已结束/)
  unmount()
})

test('sending is idempotent on retry, starts a new round after the conversation closed and disconnects when the panel closes', async () => {
  let failOnce = true
  const calls = setup({ respond: call => {
    if (call.method === 'POST' && call.path.endsWith('/messages') && failOnce) { failOnce = false; throw failure(500, 'INTERNAL') }
  } })
  const { unmount, container } = await mount()
  await cs.openWith(undefined, 'floating')
  await settle()
  const { state, send, retry, closePanel } = cs.useCustomerService()
  assert.equal(await send('  第一条  '), false)
  await settle()
  assert.match(container.querySelector('[data-cs-pending]').textContent, /发送失败/)
  const pending = state.pending[0]
  assert.equal(await retry(pending.clientMessageId), true)
  const posts = calls.filter(call => call.method === 'POST' && call.path.endsWith('/messages'))
  assert.deepEqual(posts.map(call => [call.body.body, call.body.clientMessageId]), [['第一条', pending.clientMessageId], ['第一条', pending.clientMessageId]])
  assert.equal(state.pending.length, 0)

  state.conversation = { ...state.conversation, status: 'closed' }
  await send('新一轮')
  assert.equal(calls.filter(call => call.path.endsWith('/conversations')).length, 2, 'a closed round is reopened before sending')

  closePanel()
  await settle()
  assert.equal(FakeEventSource.instances.every(source => source.closed), true, 'closing the panel disconnects the stream')
  unmount()
})

test('when opening a new round fails, the typed message stays as a failed message and retry reopens the round', async () => {
  let openFails = false
  const calls = setup({ respond: call => {
    if (call.method === 'POST' && call.path.endsWith('/conversations') && openFails) { openFails = false; throw failure(500, 'INTERNAL') }
  } })
  const { unmount, container } = await mount()
  await cs.openWith(undefined, 'floating')
  await settle()
  const { state, retry } = cs.useCustomerService()
  state.conversation = { ...state.conversation, status: 'closed' }
  openFails = true
  const textarea = container.querySelector('[data-cs-panel] textarea')
  textarea.value = '会话结束后再问一句'; textarea.dispatchEvent(new Event('input'))
  await settle()
  container.querySelector('[data-cs-panel] form').dispatchEvent(new Event('submit'))
  await settle()
  const pending = container.querySelector('[data-cs-pending]')
  assert.match(pending.textContent, /会话结束后再问一句/)
  assert.match(pending.textContent, /发送失败/)
  assert.equal(calls.filter(call => call.method === 'POST' && call.path.endsWith('/messages')).length, 0)

  assert.equal(await retry(state.pending[0].clientMessageId), true)
  await settle()
  assert.equal(calls.filter(call => call.path.endsWith('/conversations')).length, 3, 'retry opens the new round again')
  const posts = calls.filter(call => call.method === 'POST' && call.path.endsWith('/messages'))
  assert.deepEqual(posts.map(call => call.body.body), ['会话结束后再问一句'])
  assert.equal(state.pending.length, 0)
  assertNoNode(container.querySelector('[data-cs-pending]'), 'the delivered message leaves the pending list')
  unmount()
})

test('a stream silent for 45 seconds is dropped and reconnected; pings keep it alive', async t => {
  setup()
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)) }
  await cs.openWith(undefined, 'floating')
  await flush()
  const { state, closePanel } = cs.useCustomerService()
  const [first] = FakeEventSource.instances
  assert.equal(FakeEventSource.instances.length, 1)
  first.emit('open')
  assert.equal(state.connection, 'live')
  t.mock.timers.tick(STALE_MS - 1)
  first.emit('ping', {})
  t.mock.timers.tick(STALE_MS - 1)
  assert.equal(first.closed, false, 'a ping resets the watchdog')
  t.mock.timers.tick(1)
  // 代理吞掉上游断开时浏览器收不到 error，只能靠看门狗发现
  assert.equal(first.closed, true)
  assert.equal(state.connection, 'polling')
  t.mock.timers.tick(3000)
  await flush()
  assert.equal(FakeEventSource.instances.length, 2, 'reconnects after the first backoff')
  closePanel()
})

test('translations finished while disconnected are recalibrated on reconnect and on reopening', async t => {
  const pending = { locale: 'en', status: 'pending', body: null }
  let items = [message(1), message(2, { senderType: 'agent', body: '稍等', translation: { locale: 'en', status: 'done', body: 'Wait' } }),
    message(3, { senderType: 'agent', body: '您好', translation: pending }), message(4)]
  const calls = setup({ current: conversation({ status: 'active' }), respond: call => (call.path.endsWith('/messages') && call.method === 'GET'
    ? { items: items.filter(item => call.query.after === undefined || item.seq > call.query.after), hasMore: false } : undefined) })
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)) }
  await cs.openWith(undefined, 'floating')
  await flush()
  const { state, closePanel } = cs.useCustomerService()
  const translation = id => state.messages.find(item => item.id === id).translation
  FakeEventSource.instances[0].emit('open')
  await flush()
  assert.equal(translation('m3').status, 'pending')

  // 断线期间翻译完成：SSE 按 seq 补发拿不到，重连后必须重取
  FakeEventSource.instances[0].onerror()
  items = items.map(item => (item.seq === 3 ? { ...item, translation: { locale: 'en', status: 'done', body: 'Hello' } } : item))
  t.mock.timers.tick(3000)
  await flush()
  assert.equal(FakeEventSource.instances.length, 2)
  assert.match(FakeEventSource.instances[1].url, /after=4$/, 'the stream still resumes after the last known seq')
  FakeEventSource.instances[1].emit('open')
  await flush()
  assert.deepEqual(translation('m3'), { locale: 'en', status: 'done', body: 'Hello' })
  assert.equal(calls.filter(call => call.method === 'GET' && call.path.endsWith('/messages')).at(-1).query.after, 2, 'refetches from the earliest pending translation')

  // 面板关闭期间失败的译文：重新打开（已加载过）也要校准
  items = [...items, message(5, { senderType: 'agent', translation: pending })]
  FakeEventSource.instances[1].emit('update', { type: 'message.created', message: items[4] })
  closePanel()
  items = items.map(item => (item.seq === 5 ? { ...item, translation: { locale: 'en', status: 'failed', body: null } } : item))
  await cs.openWith(undefined, 'floating')
  await flush()
  assert.equal(translation('m5').status, 'failed')
  assert.equal(calls.filter(call => call.method === 'GET' && call.path.endsWith('/messages')).at(-1).query.after, 4)
  closePanel()
})

test('a backlog larger than one page built up while disconnected is fetched page by page until caught up', async t => {
  let items = [message(1), message(2)]
  const calls = setup({ current: conversation({ status: 'active' }), respond: call => {
    if (!call.path.endsWith('/messages') || call.method !== 'GET') return undefined
    const after = call.query.after ?? 0
    const rest = items.filter(item => item.seq > after)
    return { items: rest.slice(0, call.query.limit), hasMore: rest.length > call.query.limit }
  } })
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)) }
  await cs.openWith(undefined, 'floating')
  await flush()
  const { state, closePanel } = cs.useCustomerService()
  FakeEventSource.instances[0].emit('open')
  await flush()

  // 断线期间积压 550 条：超过单页上限（SSE 补发同样有上限），重连后要逐页追平
  FakeEventSource.instances[0].onerror()
  items = Array.from({ length: 552 }, (_, index) => message(index + 1))
  t.mock.timers.tick(3000)
  await flush()
  const before = calls.length
  FakeEventSource.instances[1].emit('open')
  await flush()
  assert.deepEqual(state.messages.map(item => item.seq), items.map(item => item.seq), 'no gaps and no duplicates')
  assert.deepEqual(calls.slice(before).filter(call => call.method === 'GET' && call.path.endsWith('/messages')).map(call => call.query.after), [2, 102, 202, 302, 402, 502])
  closePanel()
})

test('a late pending copy never downgrades a finished translation', () => {
  const done = message(3, { senderType: 'agent', translation: { locale: 'en', status: 'done', body: 'Hello' } })
  const [merged] = timeline.mergeMessages([done], [message(3, { senderType: 'agent', body: 'edited', translation: { locale: 'en', status: 'pending', body: null } })])
  assert.deepEqual([merged.body, merged.translation.status], ['edited', 'done'])
  assert.equal(timeline.syncAfter([message(1), done, message(4, { translation: { locale: 'en', status: 'pending', body: null } }), message(6)]), 3)
  assert.equal(timeline.syncAfter([message(1), done]), 3)
})

test('?cs=open from reply emails opens the panel and removes the query; the launcher shows unread replies', async () => {
  setup({ loggedIn: true, respond: call => (call.path.endsWith('/conversations/current') ? { conversation: conversation(), unreadCount: 3, agentsOnline: true } : undefined) })
  const { unmount, container, router } = await mount()
  assert.equal(container.querySelector('[data-cs-unread]')?.textContent.trim(), '3')
  await router.push('/?cs=open&utm=mail')
  await settle()
  assert.deepEqual(router.currentRoute.value.query, { utm: 'mail' })
  assert.equal(cs.useCustomerService().state.open, true)
  assertNoNode(container.querySelector('[data-cs-unread]'), 'unread badge hidden while the panel is open')
  assert.equal(localStorage.getItem('booth-ai:cs-visitor'), null, 'signed-in users never get a visitor')
  unmount()
})

test('the scheme registered by the page can be sent repeatedly as context cards from above the composer and the offline form', async () => {
  const schemeContext = { id: 'ctx-1', entryPoint: 'scheme_detail', createdAt: '2026-10-08T00:00:00Z', kind: 'scheme', schemeCode: 'BS-001',
    snapshot: { schemeCode: 'BS-001', name: '3×3 单开口', lengthMm: 3000, widthMm: 3000, openingCount: 1 } }
  let seq = 10
  let reject = null
  const calls = setup({ respond: call => {
    if (!call.path.endsWith('/contexts')) return
    if (reject) { const failed = reject; reject = null; throw failed }
    return { message: message(++seq, { senderType: 'system', kind: 'context', context: schemeContext }), conversation: conversation() }
  } })
  const { unmount, container } = await mount()
  await cs.openWith(undefined, 'floating')
  await settle()
  assertNoNode(container.querySelector('[data-cs-send-context]'), 'hidden when the page has no scheme')

  cs.setPageContext({ context: { kind: 'scheme', schemeCode: 'BS-001' }, entryPoint: 'scheme_detail', label: 'BS-001' })
  await settle()
  const form = container.querySelector('[data-cs-panel] form')
  assert.equal(form.firstElementChild?.hasAttribute('data-cs-send-context'), true, 'the button sits above the textarea')
  assert.equal(form.querySelector('[data-cs-send-context]').textContent.trim(), '发送当前方案')
  const cards = () => container.querySelector('[data-cs-panel]').textContent.split('3×3 单开口').length - 1
  for (let n = 0; n < 2; n++) {
    container.querySelector('[data-cs-send-context]').click()
    await settle()
  }
  const posts = calls.filter(call => call.path.endsWith('/contexts'))
  assert.deepEqual(posts.map(call => [call.path, call.body]), Array.from({ length: 2 }, () =>
    [`/api/v1/client/customer-service/conversations/${conversationId}/contexts`, { entryPoint: 'scheme_detail', context: { kind: 'scheme', schemeCode: 'BS-001' } }]))
  assert.equal(cards(), 2, 'every click adds a card')
  const covers = [...container.querySelectorAll('[data-cs-scheme-cover] img')].map(img => img.getAttribute('src'))
  assert.deepEqual(covers, Array(2).fill('/api/v1/client/schemes/BS-001/cover'), 'cards use the stable cover address, never a signed URL')
  container.querySelector('[data-cs-scheme-cover]').click()
  await settle()
  assert.equal([...document.body.querySelectorAll('[role="dialog"] img')].some(img => img.getAttribute('src') === '/api/v1/client/schemes/BS-001/cover'), true,
    'clicking the thumbnail opens the preview')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await settle()
  container.querySelector('[data-cs-scheme-cover] img').dispatchEvent(new Event('error'))
  await settle()
  assert.equal(container.querySelectorAll('[data-cs-scheme-cover]').length, 1, 'a broken cover falls back to the icon')
  assert.equal(container.querySelector('[data-cs-send-context]').disabled, false)
  assert.equal(calls.filter(call => call.path.endsWith('/conversations')).length, 1, 'sending never re-opens with a context')

  reject = failure(409, 'CONVERSATION_CLOSED')
  assert.equal(await cs.sendPageContext(), true)
  assert.deepEqual(calls.filter(call => call.path.endsWith('/conversations')).at(-1).body, { entryPoint: 'floating' }, 'a closed round is reopened before resending')
  assert.equal(calls.filter(call => call.path.endsWith('/contexts')).length, 4)

  reject = failure(429, 'RATE_LIMITED')
  assert.equal(await cs.sendPageContext(), false)
  await settle()
  assert.match(container.textContent, /发送太频繁/)

  const { state } = cs.useCustomerService()
  state.agentsOnline = false
  await settle()
  const offline = container.querySelector('[data-cs-offline]')
  assert.equal(offline.querySelector('[data-cs-send-context] + textarea') !== null, true, 'offline form: the button sits right above the textarea')

  cs.setPageContext(null)
  await settle()
  assertNoNode(container.querySelector('[data-cs-send-context]'), 'cleared when leaving the scheme page')
  unmount()
})

test('a card sent from the theme result page shows its selected effect through the context address and is labelled as AI themed', async () => {
  const card = (id, extra = {}) => ({ id, entryPoint: 'scheme_detail', createdAt: '2026-10-08T00:00:00Z', kind: 'scheme', schemeCode: 'BS-001',
    snapshot: { schemeCode: 'BS-001', name: '3×3 单开口', lengthMm: 3000, widthMm: 3000, openingCount: 1, ...extra } })
  setup({ messages: [
    message(1, { senderType: 'system', kind: 'context', context: card('ctx-plain') }),
    message(2, { senderType: 'system', kind: 'context', context: card('ctx-theme', { themeResultId: 'result-1' }) }),
  ] })
  const { unmount, container } = await mount()
  await cs.openWith(undefined, 'floating')
  await settle()
  const covers = [...container.querySelectorAll('[data-cs-scheme-cover] img')].map(img => img.getAttribute('src'))
  assert.deepEqual(covers, ['/api/v1/client/schemes/BS-001/cover', '/api/v1/client/customer-service/contexts/ctx-theme/theme-cover'])
  const labels = [...container.querySelectorAll('[data-cs-themed]')].map(node => node.textContent.trim())
  assert.deepEqual(labels, ['品牌定制效果'], 'only the themed card is labelled')
  unmount()
})

test('a stale design opens general chat with a reconfirmation notice and keeps the historical snapshot', async () => {
  const designId = '33333333-3333-4333-8333-333333333333'
  const context = { kind: 'design', designId, entryPoint: 'design_history', snapshot: { name: '旧展台', revision: 3 } }
  const calls = setup({ loggedIn: true, messages: [message(1, { senderType: 'system', kind: 'context', context })], respond(call) {
    if (call.path.endsWith('/conversations') && call.body.context) throw failure(409, 'DESIGN_RECORD_CONFLICT')
  } })
  const { container, unmount } = await mount()
  await useDesignCustomerService('design_history').consult({ designId, revision: 4 })
  await settle()
  assert.deepEqual(calls.filter(call => call.path.endsWith('/conversations')).map(call => call.body), [
    { entryPoint: 'design_history', context: { kind: 'design', designId, revision: 4 } },
    { entryPoint: 'design_history' },
  ])
  assert.match(container.textContent, /重新确认版本/)
  assert.match(container.textContent, /展台设计 · v3旧展台/)
  unmount()
})

test('a visitor can consult without attaching a design', async () => {
  const calls = setup()
  await useDesignCustomerService('design_editor').consult({ designId: 'private', revision: 1 })
  assert.deepEqual(calls.find(call => call.path.endsWith('/conversations')).body, { entryPoint: 'design_editor' })
})

test('the project detail registers its project: the panel offers "send this project" and every consult click opens with the project card', async () => {
  const projectId = '33333333-3333-4333-8333-333333333333'
  const projectContext = { id: 'ctx-p', entryPoint: 'my_project', createdAt: '2026-10-08T00:00:00Z', kind: 'project', projectId,
    snapshot: { projectNo: 'PJ-00000076', schemeCode: null, sourceType: 'quote_request', status: 'following', exhibitionName: '常州新能源', city: '天津市' } }
  let seq = 20
  let limited = false
  const calls = setup({ loggedIn: true, respond: call => {
    if (call.path.endsWith('/conversations') && call.body.context) {
      if (limited) throw failure(429, 'RATE_LIMITED')
      return { conversation: conversation(), agentsOnline: true }
    }
    if (call.path.endsWith('/contexts')) return { message: message(++seq, { senderType: 'system', kind: 'context', context: projectContext }), conversation: conversation() }
  } })
  const { unmount, container } = await mount()
  cs.setPageContext({ context: { kind: 'project', projectId }, entryPoint: 'my_project', label: 'PJ-00000076' })
  for (let n = 0; n < 2; n++) await cs.openWith({ kind: 'project', projectId }, 'my_project')
  await settle()
  const opens = calls.filter(call => call.path.endsWith('/conversations'))
  assert.deepEqual(opens.map(call => call.body), Array(2).fill({ entryPoint: 'my_project', context: { kind: 'project', projectId } }),
    'each consult click carries the project so the server appends a card every time')

  const button = container.querySelector('[data-cs-send-context]')
  assert.equal(button.textContent.trim(), '发送当前项目')
  assert.equal(button.getAttribute('title'), '项目 · PJ-00000076')
  button.click()
  await settle()
  assert.deepEqual(calls.filter(call => call.path.endsWith('/contexts')).map(call => call.body), [{ entryPoint: 'my_project', context: { kind: 'project', projectId } }])
  assert.match(container.querySelector('[data-cs-panel]').textContent, /PJ-00000076/)
  assert.match(container.querySelector('[data-cs-panel]').textContent, /常州新能源报价申请 · 天津市 · 跟进中/, 'the card shows the localized project source and status')
  assert.doesNotMatch(container.querySelector('[data-cs-panel]').textContent, /following/)

  limited = true
  await cs.openWith({ kind: 'project', projectId }, 'my_project')
  await settle()
  const { state } = cs.useCustomerService()
  assert.equal(state.open, true, 'a rate-limited card still opens the panel')
  assert.deepEqual(calls.filter(call => call.path.endsWith('/conversations')).at(-1).body, { entryPoint: 'my_project' })
  assert.match(container.textContent, /发送太频繁/)
  unmount()
})

test('responses started before logout and an account switch never restore the previous account', async () => {
  const conversationB = '22222222-2222-4222-8222-222222222222'
  const held = []
  const hold = data => new Promise(resolve => held.push(() => resolve(data)))
  let account = 'A'
  const calls = setup({ loggedIn: true, respond: call => {
    if (account === 'B') {
      if (call.path.endsWith('/conversations')) return { conversation: conversation({ id: conversationB, conversationNo: 'CS-00000002' }), agentsOnline: false }
      if (call.path.endsWith('/messages') && call.method === 'GET') return { items: [message(1, { id: 'b1', conversationId: conversationB, body: 'from B' })], hasMore: false }
      return
    }
    if (call.path.endsWith('/messages') && call.method === 'GET') return hold({ items: [message(5, { senderType: 'agent', body: 'from A' })], hasMore: true })
    if (call.path.endsWith('/conversations/current')) return hold({ conversation: conversation(), unreadCount: 7, agentsOnline: true })
  } })
  const { state } = cs.useCustomerService()
  const openingA = cs.openWith(undefined, 'floating')
  const refreshingA = cs.refreshCurrent()
  await settle()
  assert.equal(held.length, 2, 'A history and current-conversation requests are in flight')

  globalThis.__cs.auth = { isLoggedIn: false, currentUser: null }
  cs.resetCustomerService()
  account = 'B'
  globalThis.__cs.auth = { isLoggedIn: true, currentUser: { email: 'b@example.com' } }
  await cs.handleCustomerServiceLogin()
  await cs.openWith(undefined, 'floating')

  for (const release of held) release()
  await openingA
  await assert.rejects(refreshingA)
  await settle()
  assert.equal(state.conversation.id, conversationB)
  assert.deepEqual(state.messages.map(item => item.body), ['from B'])
  assert.deepEqual([state.hasMore, state.unreadCount, state.agentsOnline, state.busy, state.notice], [false, 0, false, false, ''])
  assert.deepEqual(FakeEventSource.instances.map(source => [source.closed, source.url.includes(conversationB)]), [[false, true]], 'only B is connected')
  assert.equal(calls.filter(call => call.path.endsWith('/read')).length, 0, 'the agent reply of A is never marked read')
})

test('after logout, a response from the previous account leaves the state cleared and opens no stream', async () => {
  let release
  const calls = setup({ loggedIn: true, respond: call => {
    if (call.path.endsWith('/messages') && call.method === 'GET') return new Promise(resolve => { release = () => resolve({ items: [message(1, { senderType: 'agent' })], hasMore: true }) })
  } })
  const { state } = cs.useCustomerService()
  const opening = cs.openWith(undefined, 'floating')
  await settle()
  cs.resetCustomerService()
  release()
  await opening
  await settle()
  assert.deepEqual([state.open, state.conversation, state.messages.length, state.loaded, state.unreadCount, state.connection, state.busy, state.notice],
    [false, null, 0, false, 0, 'idle', false, ''])
  assert.equal(FakeEventSource.instances.length, 0)
  assert.equal(calls.some(call => call.path.endsWith('/events-ticket')), false)
})

test('a stream ticket requested before an account switch does not open a second stream for the merged conversation', async () => {
  let releaseTicket
  setup({ loggedIn: true, respond: call => {
    if (call.path.endsWith('/events-ticket') && !releaseTicket) return new Promise(resolve => { releaseTicket = () => resolve({ ticket: 'ticket-stale' }) })
  } })
  await cs.openWith(undefined, 'floating')
  await cs.handleCustomerServiceLogin()
  // 访客会话合并到账号后，新身份打开的仍是同一个会话 ID
  await cs.openWith(undefined, 'floating')
  await settle()
  releaseTicket()
  await settle()
  assert.deepEqual(FakeEventSource.instances.map(source => source.url.match(/ticket=([^&]+)/)[1]), ['ticket-1'])
})


const flushEvents = () => new Promise(resolve => setImmediate(resolve))

test('empty signed-in first open takes three HTTP requests, and empty or automatic cards do not keep idle polling alive', async t => {
  let current = conversation({ awaitingSince: null })
  const calls = setup({ loggedIn: true, current, respond: call => {
    if (call.path.endsWith('/current')) return { conversation: current, unreadCount: 0, agentsOnline: true }
  } })
  const advance = idleClock(t)
  await advance()
  calls.length = 0
  await cs.openWith(undefined, 'floating')
  await advance()
  const [stream] = FakeEventSource.instances
  stream.emit('open')
  stream.emit('update', { type: 'ready', conversation: current })
  stream.emit('update', { type: 'presence', agentsOnline: true, lastPublicSeq: null })
  await advance()
  assert.deepEqual(calls.map(call => call.path.split('/').at(-1)), ['conversations', 'messages', 'events-ticket'])
  cs.closePanel()
  await advance(180_000)
  assert.equal(calls.length, 3)
  await cs.openWith({ kind: 'scheme', schemeCode: 'S' }, 'scheme_detail')
  cs.closePanel()
  await advance(180_000)
  assert.equal(calls.filter(call => call.path.endsWith('/current')).length, 0)
  current = conversation({ status: 'active', awaitingSince: null })
  window.dispatchEvent(new Event('focus'))
  await advance()
  await advance(60_000)
  assert.equal(calls.filter(call => call.path.endsWith('/current')).length, 2)
})

for (const stage of ['/conversations', '/messages', '/events-ticket']) {
  test('closing during ' + stage + ' invalidates the old response, including after a fast reopen', async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    let release
    const calls = setup({ loggedIn: true, respond: call => {
      if (call.path.endsWith(stage) && !release) return new Promise(resolve => { release = resolve })
    } })
    const old = cs.openWith(undefined, 'floating')
    await flushEvents()
    cs.closePanel()
    await cs.openWith(undefined, 'floating')
    await flushEvents()
    release()
    await old
    await flushEvents()
    assert.equal(FakeEventSource.instances.length, 1)
    const stream = FakeEventSource.instances[0]
    stream.onerror()
    cs.closePanel()
    const before = calls.length
    stream.emit('open')
    stream.emit('update', { type: 'message.created', message: message(17) })
    t.mock.timers.tick(60_000)
    await flushEvents()
    const { state } = cs.useCustomerService()
    assert.deepEqual([state.open, state.connection, state.messages.length, stream.closed], [false, 'idle', 0, true])
    assert.equal(calls.length, before)
  })
}

test('poll and reconnect share one recovery, and a late page after close cannot change messages', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  let release
  const calls = setup({ loggedIn: true, respond: call => {
    if (call.query?.after !== undefined) return new Promise(resolve => { release = resolve })
  } })
  await cs.openWith(undefined, 'floating')
  await flushEvents()
  FakeEventSource.instances[0].onerror()
  t.mock.timers.tick(5000)
  await flushEvents()
  FakeEventSource.instances[1].emit('open')
  await flushEvents()
  assert.equal(calls.filter(call => call.query?.after !== undefined).length, 1)
  cs.closePanel()
  release({ items: [message(2)], hasMore: false })
  await flushEvents()
  assert.equal(cs.useCustomerService().state.messages.length, 0)
  assert.equal(calls.some(call => call.path.endsWith('/current')), false)
})

test('missing public replies are fetched before reads, global gaps are allowed and a failed read remains retryable', async () => {
  const agent = seq => message(seq, { senderType: 'agent' })
  const items = [message(1)]
  let fail = true
  const calls = setup({ loggedIn: true, messages: items, respond: call => {
    if (call.query?.after !== undefined) return { items: items.filter(item => item.seq > call.query.after), hasMore: false }
    if (call.path.endsWith('/read') && fail) throw failure(503)
  } })
  await cs.openWith(undefined, 'floating')
  await flushEvents()
  const { state } = cs.useCustomerService()
  const stream = FakeEventSource.instances[0]
  items.push(agent(3), agent(7))
  for (let i = 0; i < 2; i++) stream.emit('update', { type: 'message.created', message: agent(7) })
  await cs.markRead()
  assert.deepEqual(state.messages.map(m => m.seq), [1, 3, 7])
  assert.deepEqual(calls.slice(-2).map(c => c.query?.after ?? c.body?.seq), [1, 7])
  assert.equal(state.unreadCount, 2)
  fail = false
  await cs.markRead()
  assert.equal(state.unreadCount, 0)
  assert.deepEqual(calls.filter(c => c.path.endsWith('/read')).map(c => c.body.seq), [7, 7])
  items.push(agent(10))
  stream.emit('update', { type: 'presence', agentsOnline: true, lastPublicSeq: 10 })
  await flushEvents()
  assert.equal(state.messages.at(-1).seq, 10)
  assert.equal(calls.at(-1).query.after, 7)
})

test('the oldest unread round is completed before advancing its read position', async () => {
  const reply = seq => message(seq, { senderType: 'agent', conversationId: 'earlier' })
  const calls = setup({ loggedIn: true, respond: call => {
    if (call.query?.before) return { items: [reply(1)], hasMore: false }
    if (call.query?.limit) return { items: [reply(5), message(10)], hasMore: true }
  } })
  await cs.openWith(undefined, 'floating')
  const { state } = cs.useCustomerService()
  assert.deepEqual(state.messages.map(m => m.seq), [1, 5, 10])
  assert.ok(calls.findIndex(c => c.query?.before === 5) < calls.findIndex(c => c.path.endsWith('/earlier/read')))
  assert.equal(state.unreadCount, 0)
})

test('a lost send response replays against the original closed conversation without replacing a newer round', async () => {
  let attempt = 0
  const calls = setup({ loggedIn: true, respond: call => {
    if (call.method === 'POST' && call.path.endsWith('/messages')) {
      if (attempt++ === 0) throw failure(503)
      return { message: message(3, { clientMessageId: call.body.clientMessageId }), conversation: conversation({ status: 'closed' }) }
    }
  } })
  await cs.openWith(undefined, 'floating')
  const { state } = cs.useCustomerService()
  assert.equal(await cs.send('unknown outcome'), false)
  state.conversation = conversation({ id: 'new' })
  assert.equal(await cs.retry(state.pending[0].clientMessageId), true)
  assert.equal(state.conversation.id, 'new')
  assert.equal(state.pending.length, 0)
  const posts = calls.filter(c => c.path.endsWith('/messages') && c.method === 'POST')
  assert.deepEqual(posts.map(c => c.path), Array(2).fill('/api/v1/client/customer-service/conversations/' + conversationId + '/messages'))
})
