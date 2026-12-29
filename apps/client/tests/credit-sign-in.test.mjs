import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { statSync, readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { parse, compileScript, registerTS } from '@vue/compiler-sfc'
import ts from 'typescript'
import { createServer, transformWithEsbuild } from 'vite'

const window = new Window({ url: 'http://localhost/' })
for (const name of ['window', 'document', 'navigator', 'history', 'localStorage', 'sessionStorage', 'Storage', 'Document', 'DocumentFragment', 'ShadowRoot', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLAnchorElement', 'HTMLSelectElement', 'SVGElement', 'Node', 'NodeFilter', 'Event', 'CustomEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'FocusEvent', 'MutationObserver', 'ResizeObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? window : ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(name) ? window[name].bind(window) : window[name] })
}
window.localStorage.setItem('app-locale', 'zh')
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
    name: 'test-check-in', enforce: 'pre',
    resolveId(id) {
      const path = id.replaceAll('\\', '/').replace(/\.ts$/, '')
      if (id === 'virtual:test-vue') return '\0test-vue'
      if (path.endsWith('/lib/api-client')) return '\0test-api'
      if (path.endsWith('/stores/auth')) return '\0test-auth'
    },
    load(id) {
      if (id === '\0test-vue') return "export { createApp, h, reactive, nextTick } from 'vue'; export { createRouter, createMemoryHistory } from 'vue-router'"
      if (id === '\0test-api') return "export const getVisitorId = () => 'test'; export const apiFetch = (...args) => globalThis.__credits.apiFetch(...args)"
      if (id === '\0test-auth') return 'export const useAuthStore = () => globalThis.__credits.auth'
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
after(async () => {
  delete globalThis.__credits
  await server.close()
  await window.happyDOM.close()
})
const { createApp, h, reactive, nextTick, createRouter, createMemoryHistory } = await server.ssrLoadModule('virtual:test-vue')
const { default: UserAvatar } = await server.ssrLoadModule('/src/components/navbar/UserAvatar.vue')
const { default: CreditSignIn } = await server.ssrLoadModule('/src/components/ui/CreditSignIn.vue')
const settle = async () => { await new Promise(resolve => setImmediate(resolve)); await nextTick() }
const today = {
  businessDate: '2026-12-29', enabled: true, signedInToday: false,
  serverTime: '2026-12-29T15:50:00Z', nextRefreshAt: '2026-12-29T16:00:00Z',
}

async function mount(t, state) {
  const calls = []
  const timers = new Map()
  const originalTimeout = window.setTimeout.bind(window)
  const originalClear = window.clearTimeout.bind(window)
  t.mock.method(window, 'setTimeout', (fn, delay, ...args) => {
    if (delay < 600_000 || !delay) return originalTimeout(fn, delay, ...args)
    timers.set(fn, delay)
    return fn
  })
  t.mock.method(window, 'clearTimeout', id => {
    if (!timers.delete(id)) originalClear(id)
  })
  const auth = reactive({ currentUser: { id: 'user-1' }, isLoggedIn: true, displayName: 'User' })
  globalThis.__credits = {
    auth,
    apiFetch: async (url, { method }) => {
      calls.push(method + ' ' + url)
      if (method === 'POST') {
        if (state.reason) throw { data: { error: { reason: state.reason } } }
        state.status.signedInToday = true
      } else if (state.offline) throw Error('offline')
      const balance = state.status.signedInToday ? 105 : 100
      return { code: 0, data: { balance, reserved: 0, available: balance, signIn: { ...state.status }, amount: 5 } }
    },
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/profile', component: CreditSignIn }] })
  await router.push('/profile')
  const app = createApp({ render: () => [h(UserAvatar), h(CreditSignIn)] })
  const container = document.body.appendChild(document.createElement('div'))
  app.use(router).mount(container)
  t.after(() => {
    app.unmount()
    container.remove()
    assert.equal(timers.size, 0)
  })
  await settle()
  const [avatar, button] = container.querySelectorAll('button')
  return { calls, timers, avatar, button, auth }
}

test('UTC 15:50 签到后按上海零点刷新，两入口共用一次查询和一个计时器', async t => {
  localStorage.setItem('booth-ai:last-sign-in:user-1', new Date().toLocaleDateString())
  const state = { status: { ...today } }
  const { avatar, button, calls, timers } = await mount(t, state)
  assert.deepEqual(calls, ['GET /api/v1/client/credits/balance'])
  assert.match(avatar.textContent, /签到/)
  button.click()
  button.click()
  await settle()
  assert.deepEqual(calls.slice(1), ['POST /api/v1/client/credits/sign-in'])
  assert.match(button.textContent, /今日已签到/)
  assert.equal(button.disabled, true)
  assert.match(avatar.textContent, /105 积分/)
  assert.doesNotMatch(avatar.textContent, /签到/)
  assert.deepEqual([...timers.values()], [600_000])
  state.status = {
    ...today, businessDate: '2026-12-30', serverTime: '2026-12-29T16:10:00Z', nextRefreshAt: '2026-12-30T16:00:00Z',
  }
  await [...timers.keys()][0]()
  await settle()
  assert.deepEqual([...timers.values()], [85_800_000])
  assert.match(avatar.textContent, /签到/)
  assert.equal(button.disabled, false)
  button.click()
  await settle()
  assert.match(button.textContent, /今日已签到/)
})

test('前台同步另一端签到和停发，提交时开关变化及同日冲突均以重新查询结果为准', async t => {
  const state = { status: { ...today } }
  const { avatar, button, calls } = await mount(t, state)
  state.status.signedInToday = true
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
  await settle()
  assert.equal(calls.length, 2)
  assert.match(button.textContent, /今日已签到/)
  state.status = { ...today, enabled: false }
  window.dispatchEvent(new Event('focus'))
  await settle()
  assert.match(button.textContent, /签到奖励已暂停/)
  assert.equal(button.disabled, true)
  assert.doesNotMatch(avatar.textContent, /签到/)
  for (const reason of ['SIGN_IN_DISABLED', 'ALREADY_SIGNED_IN']) {
    state.status = { ...today }
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    state.reason = reason
    state.status.enabled = reason !== 'SIGN_IN_DISABLED'
    state.status.signedInToday = reason === 'ALREADY_SIGNED_IN'
    button.click()
    await settle()
    assert.deepEqual(calls.slice(-2), ['POST /api/v1/client/credits/sign-in', 'GET /api/v1/client/credits/balance'])
    assert.match(button.textContent, state.status.enabled ? /今日已签到/ : /签到奖励已暂停/)
    assert.equal(button.disabled, true)
  }
})

test('状态查询失败只重试查询，签到失败可重试，切换账号清除旧状态', async t => {
  const state = { status: { ...today }, offline: true }
  const { button, calls, auth } = await mount(t, state)
  assert.match(button.textContent, /查询失败/)
  state.offline = false
  button.click()
  await settle()
  assert.equal(calls.at(-1), 'GET /api/v1/client/credits/balance')
  state.reason = 'REQUEST_FAILED'
  button.click()
  await settle()
  assert.match(button.textContent, /签到失败/)
  state.reason = null
  button.click()
  await settle()
  assert.match(button.textContent, /今日已签到/)
  state.status = { ...today }
  auth.currentUser = { id: 'user-2' }
  await settle()
  assert.match(button.textContent, /每日签到/)
  assert.equal(button.disabled, false)
})
