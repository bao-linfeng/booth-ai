import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { compileScript, parse, registerTS } from '@vue/compiler-sfc'
import { Window } from 'happy-dom'
import ts from 'typescript'
import { createServer, transformWithEsbuild } from 'vite'
import { assertNoNode, assertSameNode } from './dom-assert.mjs'

const window = new Window({ url: 'http://localhost/' })
for (const name of ['window', 'document', 'navigator', 'history', 'localStorage', 'sessionStorage', 'Storage', 'Document', 'DocumentFragment', 'ShadowRoot', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLAnchorElement', 'SVGElement', 'Node', 'NodeFilter', 'Event', 'CustomEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'FocusEvent', 'MutationObserver', 'ResizeObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? window : ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(name) ? window[name].bind(window) : window[name] })
}

Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (_, run) => run() } })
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
    name: 'test-design-concept-flow', enforce: 'pre',
    resolveId(id) {
      const path = id.replaceAll('\\', '/').replace(/\.ts$/, '')
      if (id === 'virtual:test-vue') return '\0test-vue'
      if (path.endsWith('/layouts/MainLayout.vue')) return '\0test-shell'
      if (path.endsWith('/lib/api-client')) return '\0test-api'
      if (path.endsWith('/stores/auth')) return '\0test-auth'
      if (path.endsWith('/plugins/i18n') || path.endsWith('/plugins/i18n/index')) return '\0test-locale'
    },
    load(id) {
      if (id === '\0test-vue') return "export { createApp, h, nextTick } from 'vue'; export { createRouter, createMemoryHistory, RouterView } from 'vue-router'"
      if (id === '\0test-shell') return "import { h } from 'vue'; export default { setup(_, { slots }) { return () => h('div', slots.default?.()) } }"
      if (id === '\0test-api') return 'export const apiFetch = (...args) => globalThis.__fs62ConceptFetch(...args); export const API_BASE_URL = ""; export const getVisitorId = () => "visitor-test"; export const handleUnauthorized = async () => {}'
      if (id === '\0test-auth') return 'export const useAuthStore = () => globalThis.__designAuth ?? ({ isLoggedIn: true, currentUser: { id: globalThis.__designOwner ?? "test-owner" }, token: "test-token" })'
      if (id === '\0test-locale') return 'export const appLocale = { value: "zh" }'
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
  delete globalThis.__fs62ConceptFetch
  await server.close()
  await window.happyDOM.close()
})

const { createApp, h, nextTick, createRouter, createMemoryHistory } = await server.ssrLoadModule('virtual:test-vue')
const { default: Design } = await server.ssrLoadModule('/src/pages/Design.vue')
const originalFetch = globalThis.fetch

async function settle() {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}

function find(root, selector) {
  const node = root.querySelector(selector)
  assert.equal(node !== null, true, `Missing element: ${selector}`)
  return node
}

function fill(root, selector, value) {
  const field = find(root, selector)
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

const dialogSelector = '[role="dialog"]'
const resultsSelector = '.design-task-results'

test('scheme detail creates an independent draft, switches atomically and restores editable entities in the editor', async () => {
  const { RouterView } = await server.ssrLoadModule('virtual:test-vue')
  const { default: SchemeDetail } = await server.ssrLoadModule('/src/pages/SchemeDetail.vue')
  const { default: Editor } = await server.ssrLoadModule('/src/pages/Editor.vue')
  await server.ssrLoadModule('/src/features/design/SchemeDesignAction.vue')
  await server.ssrLoadModule('/src/pages/EditorLayout.vue')
  const base = '/api/v1/client/design'
  const template = {
    productSystemCode: 'fs62_fabric', designId: 'derived', sourceType: 'template', revision: 1, updatedAt: new Date().toISOString(),
    draft: {
      config: { width: 5, depth: 4, height: 2.5, wings: 'none', stations: 0, carpet: 'gray' },
      entities: [{ id: 'back', name: '后墙', kind: 'wall', x: 0, y: 3938, width: 992, depth: 62 }],
      brief: { theme: '', decor: '' }, checks: [], entrance: 'bottom', summary: '',
    },
    layout: { width: 5000, depth: 4000, height: 2500 },
  }
  const calls = []
  const writes = []
  let mode = 'stale'
  globalThis.__fs62ConceptFetch = async (url, options) => {
    if (url === '/api/v1/client/schemes/S-3') return { code: 0, data: {
      code: 'S-3', canDeriveDesign: true, resources: {}, images: [{ assetId: 'front', previewUrl: '/front.png' }],
      specifications: { lengthMm: 5000, widthMm: 4000, heightMm: 2500, areaM2: 20, openingCount: 1, productSystemLabel: 'FS62' },
    } }
    if (url === base + '/drafts/browser') return { data: { ready: true } }
    if (url === base + '/drafts/current') return { data: { ...template, designId: 'previous', revision: 9, name: '原草稿' } }
    if (url === base + '/records/from-scheme/S-3') {
      calls.push(options)
      if (mode === 'stale') throw { data: { error: { reason: 'DESIGN_TEMPLATE_UNAVAILABLE' } } }
      if (mode === 'conflict' && !options.body.previous) throw { data: { error: { reason: 'DESIGN_DRAFT_EXISTS' } } }
      return { data: structuredClone(template) }
    }
    if (url === base + '/drafts/derived') {
      if (options.method === 'PATCH') writes.push(options.body)
      return { data: { ...structuredClone(template), revision: 1 + writes.length } }
    }
    return { data: [] }
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/schemes/:code', name: 'SchemeDetail', component: SchemeDetail },
    { path: '/editor/:designId', name: 'Editor', component: Editor, meta: { section: 'design', titleKey: 'titles.designStudio' } },
    { path: '/:pathMatch(.*)*', component: { render: () => null } },
  ] })
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(RouterView) }).use(router)
  async function click(label) {
    const button = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === label)
    assert.equal(Boolean(button), true, label)
    button.click()
    await settle()
  }
  const detail = '/schemes/S-3?matchId=m1'
  const derive = '进入展台设计器微调'
  try {
    await router.push(detail)
    app.mount(container)
    await settle()
    await click(derive)
    assert.match(container.textContent, /此方案暂时无法用于微调/)
    mode = 'conflict'
    await click(derive)
    await click('放弃并新建')
    await click('取消')
    assert.equal(calls.length, 2)
    assert.equal(router.currentRoute.value.fullPath, detail)
    for (const action of ['discard', 'save', 'create']) {
      mode = action === 'create' ? 'create' : 'conflict'
      await click(derive)
      const start = calls.at(-1)
      assert.equal(start.method, 'POST')
      assert.equal(start.headers['X-Design-Browser'], '1')
      assert.deepEqual(Object.keys(start.body), ['requestId'])
      assert.ok(start.body.requestId)
      if (action !== 'create') {
        await click(action === 'save' ? '保存后新建' : '放弃并新建')
        await click(action === 'save' ? '确认保存' : '确认放弃')
        assert.deepEqual(calls.at(-1).body, {
          requestId: start.body.requestId, previous: { designId: 'previous', revision: 9, action,
            ...(action === 'save' ? { name: '原草稿', target: 'new' } : {}) },
        })
      }
      for (let i = 0; i < 100 && !container.querySelector('.design-plan-svg'); i++) await settle()
      assert.equal(router.currentRoute.value.path, '/editor/derived')
      assert.equal(container.querySelectorAll('.design-plan-entity--wall').length, 1)
      assert.match(find(container, '.design-layout-page header').textContent, /5 × 4 m/)
      assert.equal(writes.length, 0)
      if (action === 'create') await click('添加成品门')
      await router.push(detail)
      await settle()
    }
    assert.equal(writes.length, 1)
    assert.equal(writes[0].revision, 1)
    assert.deepEqual(writes[0].draft.entities.map(entity => entity.kind), ['wall', 'door'])
    assert.equal(template.draft.entities.length, 1)
  } finally {
    app.unmount()
    container.remove()
  }
})

async function submitForm(dialog) {
  assert.equal(find(dialog, 'button[type="submit"]').disabled, false)
  // happy-dom checks fractional steps with floating-point modulo.
  find(dialog, 'form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await settle()
}

async function openGeneration(page) {
  const editor = page === 'editor'
  const component = editor ? (await server.ssrLoadModule('/src/pages/Editor.vue')).default : Design
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/editor/:designId', name: 'Editor', component },
    { path: '/background', name: 'Background', component },
    { path: '/design', component },
    { path: '/:pathMatch(.*)*', component: { render: () => null } },
  ] })
  await router.push(editor ? '/editor/draft1?view=art' : page === 'background' ? '/background' : '/design')
  const container = document.body.appendChild(document.createElement('div'))
  const { RouterView } = await server.ssrLoadModule('virtual:test-vue')
  const app = createApp({ render: () => h(RouterView) }).use(router)
  app.mount(container)
  const close = () => { app.unmount(); container.remove() }
  try {
    await settle()
    if (page === 'concept') {
      find(container, '.design-option--concept button').click()
      await settle()
    }
    if (editor) {
      for (let i = 0; i < 200 && !container.querySelector('.wb-art-settings textarea'); i++) await settle()
    }
    const root = find(document, editor ? '.wb-art-settings' : dialogSelector)
    async function click(text) {
      const button = [...root.querySelectorAll('button')].find(el => el.textContent.trim() === text)
      assert.equal(button?.disabled, false, `Expected enabled button: ${text}. ${root.textContent}`)
      if (button.type === 'submit' && !editor) return submitForm(root)
      button.click()
      await settle()
    }
    return { root, close, click, router }
  } catch (failure) {
    close()
    throw failure
  }
}

test('an unsupported draft never mounts FS62 controls or submits edits', async t => {
  const { default: Editor } = await server.ssrLoadModule('/src/pages/Editor.vue')
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/editor/:designId', name: 'Editor', component: Editor },
  ] })
  const requests = []
  globalThis.__fs62ConceptFetch = async (url, options = {}) => {
    requests.push([url, options.method ?? 'GET'])
    return { data: {
      designId: 'other', productSystemCode: 'other', productSystemLabel: 'FS62布框',
      sourceType: 'blank', revision: 1, updatedAt: new Date().toISOString(),
    } }
  }
  await router.push('/editor/other?view=layout')
  const container = document.body.appendChild(document.createElement('div'))
  const { RouterView } = await server.ssrLoadModule('virtual:test-vue')
  const app = createApp({ render: () => h(RouterView) }).use(router)
  app.mount(container)
  t.after(() => { app.unmount(); container.remove() })
  await settle()
  assert.match(find(container, '[role="alert"]').textContent, /产品体系暂不支持编辑和保存/)
  assertNoNode(container.querySelector('.design-booth-settings'))
  assert.deepEqual(requests, [['/api/v1/client/design/drafts/other', 'GET']])
})

test('restoring an outdated model prompts for a new render without replacing the old preview automatically', async () => {
  let submitted = 0
  const prior = {
    id: 'prior', status: 'succeeded', modelType: 'full', modelUrl: '/prior.glb',
    previews: { right: '/prior.png' }, resourcesChanged: true, resourceVersion: 'v1',
  }
  globalThis.__fs62ConceptFetch = async (url, options = {}) => {
    const ok = data => ({ code: 0, data })
    if (url.endsWith('/drafts/draft1')) return ok({
      productSystemCode: 'fs62_fabric', designId: 'draft1', sourceType: 'blank', revision: 1, updatedAt: new Date().toISOString(),
      draft: {
        config: { width: 5, depth: 4, height: 2.5, wings: 'none', stations: 0, carpet: 'gray' },
        entities: [{ id: 'post', kind: 'column', name: '立柱', width: 62, depth: 62, x: 0, y: 0 }],
        artwork: { source: 'ai' }, brief: { theme: '', decor: '' }, checks: [], entrance: 'bottom', summary: '',
      },
    })
    if (url.endsWith('/canvas-templates')) return ok({ items: [] })
    if (url.endsWith('/fixtures')) return ok({ models: [] })
    if (url.includes('/model-jobs/latest?')) return ok(prior)
    if (url.endsWith('/events-ticket')) return ok({ ticket: 'test' })
    if (url.endsWith('/model-jobs') && options.method === 'POST') {
      submitted++
      return ok({ id: 'new', status: 'succeeded' })
    }
    if (url.endsWith('/model-jobs/new')) return ok({
      ...prior, id: 'new', resourcesChanged: false, resourceVersion: 'v2', previews: { right: '/new.png' },
    })
    return ok(null)
  }
  const view = await openGeneration('editor')
  const original = globalThis.EventSource
  globalThis.EventSource = class extends window.EventTarget {
    constructor() {
      super()
      queueMicrotask(() => this.dispatchEvent(new Event('update')))
    }
    close() {}
  }
  try {
    await view.router.push('/editor/draft1?view=visual')
    const button = () => [...document.querySelectorAll('button')].find(el => el.textContent.trim() === '使用最新资源重新生成')
    for (let n = 0; n < 100 && !button(); n++) await settle()
    assert.match(document.body.textContent, /渲染资源已更新/)
    assert.equal(submitted, 0)
    button().click()
    for (let n = 0; n < 100 && button(); n++) await settle()
    assert.equal(submitted, 1)
    assert.doesNotMatch(document.body.textContent, /渲染资源已更新/)
    assert.match(document.body.textContent, /三维模型和三个视角效果图已生成/)
  } finally {
    globalThis.EventSource = original
    view.close()
  }
})

for (const page of ['concept', 'background', 'editor']) {
  test(`${page} confirms cost and recovers a lost receipt then a failed detail read across reloads`, async () => {
    const concept = page === 'concept'
    const jobs = '/api/v1/client/design/' + (concept ? 'concept' : 'background') + '-jobs'
    const input = { area: 18, height: 2.5, description: '绿色展台' }
    const requests = []
    const reservations = new Map()
    let offers = 0
    let reads = 0
    let balanceReads = 0
    globalThis.__fs62ConceptFetch = async (url, options = {}) => {
      const ok = data => ({ code: 0, data })
      if (url.endsWith('/capabilities')) return ok({ liveGenerationAvailable: true, unitCredits: 10 })
      if (url.endsWith('/credits/balance')) {
        balanceReads++
        return ok({ balance: 100, reserved: 80, available: 20 })
      }
      if (url.endsWith('/background-offers')) return ok({ available: true, offer: {
        id: 'offer' + ++offers, unitCredits: 10, maxCredits: 40, expiresAt: new Date(Date.now() + 60000).toISOString(),
      } })
      if (url.endsWith('/drafts/draft1')) return ok({
        productSystemCode: 'fs62_fabric', designId: 'draft1', sourceType: 'blank', revision: 1, updatedAt: new Date().toISOString(),
        draft: {
          config: { width: 5, depth: 4, height: 2.5, wings: 'none', stations: 0, carpet: 'gray' },
          entities: [], artwork: { source: 'ai' }, brief: { theme: '', decor: '' }, checks: [], entrance: 'bottom', summary: '',
        },
      })
      if (url.endsWith('/canvas-templates')) return ok({ items: [] })
      if (url.endsWith('/fixtures')) return ok({ models: [] })
      if (url === jobs) {
        if (options.method !== 'POST') return ok(concept ? [] : { items: [] })
        const body = structuredClone(options.body)
        requests.push(body)
        if (!reservations.has(body.requestKey)) reservations.set(body.requestKey, 'job' + (1 + reservations.size))
        if (requests.length === 1) throw new Error('Lost receipt')
        return ok({ jobId: reservations.get(body.requestKey) })
      }
      if (url.startsWith(jobs + '/')) {
        if (++reads === 1) throw new Error('Offline after receipt')
        return ok({ jobId: url.split('/').at(-1), input, status: 'failed', directions: [], results: [], createdAt: new Date().toISOString() })
      }
      return ok(null)
    }
    let view
    try {
      view = await openGeneration(page)
      fill(view.root, 'textarea', input.description)
      await settle()
      if (!concept) {
        await view.click('查看生成费用')
        assert.match(view.root.textContent, /共 4 个方向，每个方向 10 积分，最多预占 40 积分。仅按成功生成的方向数结算/)
        await view.click('返回调整')
        assert.equal(requests.length, 0)
        await view.click('查看生成费用')
      }
      assert.match(view.root.textContent, /可用积分\s*20/)
      await view.click('确认积分并生成')
      assert.equal(requests.length, 1)
      assert.match(view.root.textContent, /暂未确认任务/)
      view.close()
      globalThis.__designOwner = 'another-owner'
      view = await openGeneration(page)
      assert.equal(find(view.root, 'textarea').value, '')
      assert.doesNotMatch(view.root.textContent, /重试确认生成|查询原任务/)
      view.close()
      delete globalThis.__designOwner
      view = await openGeneration(page)
      assert.equal(find(view.root, 'textarea').value, input.description)
      await view.click('重试确认生成')
      assert.deepEqual(requests[0], requests[1])
      assert.match(view.root.textContent, /已收到任务编号/)
      view.close()
      view = await openGeneration(page)
      const beforeRead = balanceReads
      await view.click('查询原任务')
      assert.equal(reads, 2)
      assert.equal(requests.length, 2)
      assert.equal(reservations.size, 1)
      assert.equal(offers, concept ? 0 : 2)
      assert.ok(balanceReads > beforeRead, 'failed job refreshes available credits after release')
      view.close()
      view = await openGeneration(page)
      fill(view.root, 'textarea', input.description)
      await settle()
      if (!concept) await view.click('查看生成费用')
      await view.click('确认积分并生成')
      assert.equal(reservations.size, 2)
    } finally {
      view?.close()
      delete globalThis.__designOwner
    }
  })
}

test('concept price changes require another confirmation and a 402 refreshes available credits', async () => {
  let price = 10
  let available = 100
  const requests = []
  globalThis.__fs62ConceptFetch = async (url, options) => {
    const ok = data => ({ code: 0, data })
    if (url.endsWith('/capabilities')) return ok({ liveGenerationAvailable: true, unitCredits: price })
    if (url.endsWith('/credits/balance')) return ok({ balance: 100, reserved: 100 - available, available })
    if (url.endsWith('/concept-jobs')) {
      if (options?.method !== 'POST') return ok([])
      requests.push(options.body)
      if (price !== options.body.expectedUnitCredits) throw { statusCode: 409, data: { error: { reason: 'OFFER_STALE' } } }
      available = 20
      throw { statusCode: 402 }
    }
    return ok(null)
  }
  const view = await openGeneration('concept')
  try {
    assert.match(view.root.textContent, /最多预占 30 积分/)
    price = 20
    await view.click('确认积分并生成')
    assert.deepEqual(requests.map(item => item.expectedUnitCredits), [10])
    assert.match(view.root.textContent, /最多预占 60 积分/)
    assert.match(view.root.textContent, /单价已变更/)
    await view.click('确认积分并生成')
    assert.deepEqual(requests.map(item => item.expectedUnitCredits), [10, 20])
    assert.notEqual(requests[0].requestKey, requests[1].requestKey)
    assert.match(view.root.textContent, /可用积分不足/)
    assert.match(view.root.textContent, /可用积分\s*20/)
  } finally { view.close() }
})

test('FS62 displays out-of-order concepts in fixed slots and hands a usable result to the reference form', async ({ mock }) => {
  mock.timers.enable({ apis: ['setInterval'] })
  const api = '/api/v1/client/design'
  const jobs = `${api}/concept-jobs`
  const jobId = 'concept-1'
  const input = { area: 28, width: 7, height: 3.2, description: '蓝白科技展台' }
  const first = { index: 0, imageUrl: '/concept-first.png', theme: '蓝白' }
  const second = { index: 1, imageUrl: '/concept-second.png?signature=1', theme: '深蓝' }
  const refreshedSecond = { ...second, imageUrl: '/concept-second.png?signature=2' }
  const selectedSecond = { ...second, imageUrl: '/concept-second.png?signature=3' }
  const selectedAssetId = 'asset-selected-second'
  const directions = [0, 1, 2].map(index => ({
    index, status: 'pending', reason: null, imageUrl: null, theme: null,
  }))
  let job = {
    jobId, input, status: 'running', mode: 'generated', directions, results: [], selected: null, selectedAssetId: null,
    createdAt: '2026-01-01T00:00:00.000Z', completedAt: null,
  }
  let jobReads = 0
  let failNextRead = false
  let submission
  let selection
  let planRequest
  const unexpectedCalls = []
  const id = crypto.randomUUID()
  const layoutJobId = crypto.randomUUID()
  const plan = { summary: '展台平面初稿', entrance: 'bottom', checks: [], walls: [], storageRooms: [], fixtures: [], topStructures: [] }
  const finished = () => ({
    productSystemCode: 'fs62_fabric', ...planRequest, designId: id, revision: 2, updatedAt: new Date().toISOString(), referenceUrls: [selectedSecond.imageUrl],
    layoutJob: { jobId: layoutJobId, status: 'succeeded', result: plan, reason: null, stage: null },
  })
  let streams = 0
  globalThis.fetch = async (url, options) => {
    if (url !== `${api}/drafts/${id}/layout-jobs/${layoutJobId}/events`) throw new Error(`Unexpected fetch: ${url}`)
    assert.equal(options.headers.get('X-Design-Browser'), '1')
    streams++
    return new Response('event: update\ndata: {"status":"succeeded"}\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
  }
  globalThis.__fs62ConceptFetch = async (url, { method = 'GET', body } = {}) => {
    const ok = data => ({ code: 0, data })
    switch (`${method} ${url}`) {
      case 'GET /api/v1/client/credits/balance':
        return ok({ balance: 100, reserved: 80, available: 20 })
      case `GET ${api}/capabilities`:
        return ok({ mode: 'generated', liveGenerationAvailable: true, planGenerationAvailable: true, unitCredits: 5, limits: {} })
      case `GET ${jobs}`:
        return ok([])
      case 'GET /api/v1/client/design/background-jobs':
        return ok({ items: [] })
      case `POST ${jobs}`:
        submission = body
        return ok({ jobId, reusedRequest: false })
      case `GET ${jobs}/${jobId}`:
        jobReads++
        if (failNextRead) {
          failNextRead = false
          throw new Error('Temporary polling failure')
        }
        return ok(structuredClone(job))
      case `POST ${jobs}/${jobId}/selection`:
        selection = body
        job = { ...job, selected: body, selectedAssetId, results: [selectedSecond, first] }
        return ok({ jobId, ...body, nextStep: 'client_booth_plan' })
      case `GET ${api}/drafts/current`:
        return ok(null)
      case `POST ${api}/drafts/browser`:
        return ok({ ready: true })
      case `POST ${api}/drafts`:
        planRequest = structuredClone(body)
        return ok({ ...finished(), revision: 1, layoutJob: { jobId: layoutJobId, status: 'pending', result: null } })
      case `GET ${api}/drafts/${id}`:
        return ok(finished())
      default:
        unexpectedCalls.push(`${method} ${url}`)
        throw new Error(`Unexpected API: ${method} ${url}`)
    }
  }

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/editor/:designId', component: { render: () => null } }, { path: '/:pathMatch(.*)*', component: { render: () => null } }],
  })
  await router.push('/design')
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(Design) }).use(router)
  app.mount(container)
  try {
    await settle()
    assert.equal(find(container, '.design-option--blank a').getAttribute('href'), '/editor/new?view=layout&fresh=1&blank=1')
    find(container, '.design-option--concept button').click()
    await settle()
    const conceptDialog = find(document.body, dialogSelector)
    assert.match(conceptDialog.textContent, /AI 生成展台概念图/)
    fill(conceptDialog, 'input[type="number"][max="576"]', '28')
    fill(conceptDialog, 'input[type="number"][max="6"]', '3.2')
    find(conceptDialog, 'details').open = true
    fill(conceptDialog, 'details input[type="number"]', '7')
    fill(conceptDialog, 'textarea', ' 蓝白科技展台 ')
    await nextTick()
    await submitForm(conceptDialog)
    assert.deepEqual(submission?.input, input)
    assert.equal(submission.expectedUnitCredits, 5)
    assert.match(submission.requestKey, /^[0-9a-f-]{36}$/i)
    assertNoNode(document.body.querySelector(dialogSelector), 'concept request dialog after submit')

    const taskTrigger = find(container, '.design-history .task-item__trigger')
    const taskPanel = find(container, `#${taskTrigger.getAttribute('aria-controls')}`)
    const results = find(taskPanel, resultsSelector)
    assert.equal(taskTrigger.getAttribute('aria-expanded'), 'true')
    const slots = () => [...results.querySelectorAll('.design-result')]
    const imageUrls = () => slots().map(slot => slot.querySelector('img')?.getAttribute('src') ?? null)
    const selectionButton = slot => slot.querySelector('.design-result__footer button')
    const initialSlots = slots()
    assert.deepEqual(initialSlots.map(slot => slot.querySelector('.design-result__label')?.textContent.trim()), ['概念图 1', '概念图 2', '概念图 3'])
    assert.equal(results.querySelectorAll('.design-result__placeholder').length, 3)
    assert.match(taskTrigger.textContent, /已生成 0\/3 张/)
    assert.equal(jobReads, 1)

    job = {
      ...job,
      directions: directions.map(direction => direction.index === 1 ? { ...direction, status: 'succeeded', imageUrl: second.imageUrl, theme: second.theme } : direction),
      results: [second],
    }
    mock.timers.tick(2000)
    await settle()
    assert.deepEqual(imageUrls(), [null, second.imageUrl, null])
    assert.match(taskTrigger.textContent, /已生成 1\/3 张/)
    const secondSlot = slots()[1]
    assert.equal(selectionButton(secondSlot)?.disabled, true)
    find(secondSlot, 'img').dispatchEvent(new Event('load'))
    find(secondSlot, 'button[aria-label="放大查看概念图 2"]').click()
    await settle()
    const lightbox = find(document.body, dialogSelector)
    assert.equal(find(lightbox, 'img').getAttribute('src'), second.imageUrl)
    lightbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    assertNoNode(document.body.querySelector(dialogSelector), 'lightbox after Escape')

    failNextRead = true
    mock.timers.tick(2000)
    await settle()
    assert.match(find(results, '[role="alert"]').textContent, /暂时无法加载展台设计任务/)
    assert.deepEqual(imageUrls(), [null, second.imageUrl, null])

    job = { ...job, status: 'partially_succeeded', results: [refreshedSecond, first], completedAt: '2026-01-01T00:00:08.000Z' }
    mock.timers.tick(2000)
    await settle()
    const finalSlots = slots()
    finalSlots.forEach((slot, index) => assertSameNode(slot, initialSlots[index], `concept slot ${index + 1}`))
    assert.deepEqual(imageUrls(), [first.imageUrl, second.imageUrl, null])
    assert.match(taskTrigger.textContent, /部分概念图已生成/)
    assertNoNode(results.querySelector('[role="alert"]'), 'polling error after recovery')
    assert.deepEqual(finalSlots.map(slot => selectionButton(slot)?.disabled ?? null), [false, false, null])
    assert.match(finalSlots[2].textContent, /未生成/)
    const terminalReads = jobReads
    mock.timers.tick(4000)
    await settle()
    assert.equal(jobReads, terminalReads, 'polling stops at the partial terminal state')

    selectionButton(finalSlots[1]).click()
    await settle()
    assert.deepEqual(selection, { round: 0, index: 1 })
    assert.equal(jobReads, terminalReads + 1, 'selection reloads the current job and its asset ID')
    assert.equal(selectionButton(finalSlots[1]).textContent.trim(), '已选中')
    const referenceDialog = find(document.body, dialogSelector)
    assert.match(referenceDialog.textContent, /确认参考图与展位尺寸/)
    assert.equal(find(referenceDialog, 'img').getAttribute('src'), selectedSecond.imageUrl)
    assert.deepEqual([...referenceDialog.querySelectorAll('input[type="number"]')].map(field => field.value), ['7', '4', '3.2'])
    await submitForm(referenceDialog)
    assert.match(planRequest.requestId, /^[0-9a-f-]{36}$/)
    assert.deepEqual(planRequest, {
      sourceType: 'concept', conceptJobId: jobId, requestId: planRequest.requestId, referenceAssetIds: [selectedAssetId],
      generationInput: { width: 7, depth: 4, height: 3.2, storageCorner: '' },
    })
    assert.equal(streams, 1)
    taskTrigger.click()
    await nextTick()
    assert.equal(taskTrigger.getAttribute('aria-expanded'), 'false')
    assert.equal(taskPanel.style.display, 'none')
    assert.equal(taskTrigger.parentElement.querySelectorAll('img[loading="lazy"]').length, 2)
    taskTrigger.click()
    await settle()
    assert.equal(taskTrigger.getAttribute('aria-expanded'), 'true')
    assert.notEqual(taskPanel.style.display, 'none')
    assert.deepEqual(unexpectedCalls, [])
    assert.deepEqual(router.currentRoute.value.query, { view: 'layout' })
    const { designId } = router.currentRoute.value.params
    assert.equal(designId, id)
    assert.equal(sessionStorage.length, 0)
    // A pre-migration tab may still contain a different plan for the same ID.
    const staleKey = 'fs62.generated-plan.v1.test-owner.' + designId
    const stalePlan = JSON.stringify({ plan, width: 3, depth: 3, height: 2.5 })
    sessionStorage.setItem(staleKey, stalePlan)
    await router.replace({ query: { view: 'layout', generated: '1' } })
    const { default: Editor } = await server.ssrLoadModule('/src/pages/Editor.vue')
    await server.ssrLoadModule('/src/pages/EditorLayout.vue')
    const editor = document.body.appendChild(document.createElement('div'))
    const writes = []
    globalThis.__fs62ConceptFetch = async (url, options) => {
      if (options?.method === 'PUT' || options?.method === 'PATCH') writes.push(url)
      if (url === `${api}/drafts/${id}`) return { code: 0, data: finished() }
      return { code: 0, data: [] }
    }
    const workbench = createApp({ render: () => h(Editor) }).use(router)
    workbench.mount(editor)
    try {
      for (let n = 0; n < 100 && !editor.querySelector('.design-plan-svg'); n++) await settle()
      assert.deepEqual(writes, [])
      assert.match(find(editor, '.design-layout-page header').textContent, /7 × 4 m/)
      assert.equal(editor.querySelectorAll('.design-plan-entity').length, 0)
      assert.equal(localStorage.getItem('fs62.draft.v3.test-owner.' + designId), null)
      assert.equal(sessionStorage.getItem(staleKey), stalePlan)
      assert.deepEqual(router.currentRoute.value.query, { view: 'layout' })
    } finally {
      sessionStorage.removeItem(staleKey)
      workbench.unmount()
      editor.remove()
    }
  } finally {
    globalThis.fetch = originalFetch
    app.unmount()
    container.remove()
  }
})

test('upload alone never creates a draft and unconfirmed creation retains inputs and the request ID', async () => {
  const requests = []
  const assets = []
  globalThis.__fs62ConceptFetch = async (url, options) => {
    if (url.endsWith('/capabilities')) return { code: 0, data: { planGenerationAvailable: true } }
    if (url.endsWith('/drafts/current')) return { code: 0, data: null }
    if (url.endsWith('/drafts/browser')) return { code: 0, data: { ready: true } }
    if (url.endsWith('/concept-assets')) {
      const assetId = crypto.randomUUID()
      assets.push(assetId)
      return { code: 0, data: { assetId, previewUrl: '/preview.png' } }
    }
    if (url.endsWith('/drafts')) {
      requests.push(options.body)
      throw new Error('unconfirmed')
    }
    return { code: 0, data: [] }
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/design', component: Design }] })
  await router.push('/design')
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(Design) }).use(router)
  app.mount(container)
  async function upload() {
    find(container, '.design-option--reference button').click()
    await settle()
    const dialog = find(document.body, dialogSelector)
    const input = find(dialog, 'input[type="file"]')
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['data'], 'ref.png', { type: 'image/png' })] })
    input.dispatchEvent(new Event('change'))
    await settle()
    return dialog
  }
  try {
    await settle()
    const first = await upload()
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    assertNoNode(document.body.querySelector(dialogSelector), 'upload dismissed')
    assert.equal(assets.length, 1)
    assert.equal(requests.length, 0)
    const dialog = await upload()
    await submitForm(dialog)
    assert.equal(find(dialog, 'img').getAttribute('src'), '/preview.png')
    await submitForm(dialog)
    assert.equal(requests.length, 2)
    assert.equal(requests[0].sourceType, 'reference')
    assert.deepEqual(requests[0].referenceAssetIds, [assets[1]])
    assert.deepEqual(requests[1], requests[0])
  } finally {
    app.unmount()
    container.remove()
  }
})

test('reference creation handles a competing tab, preserves the form on cancel and replaces only after confirmation', async () => {
  const base = '/api/v1/client/design/drafts'
  const oldId = crypto.randomUUID()
  const newId = crypto.randomUUID()
  let current = null
  const requests = []
  globalThis.__fs62ConceptFetch = async (url, { method = 'GET', body } = {}) => {
    const ok = data => ({ code: 0, data })
    if (url.endsWith('/capabilities')) return ok({ planGenerationAvailable: true })
    if (url === base + '/current') return ok(current)
    if (url === base + '/browser') return ok({ ready: true })
    if (url.endsWith('/concept-assets')) return ok({ assetId: 'image', previewUrl: '/preview.png' })
    if (method === 'GET') return ok([])
    requests.push({ url, body: structuredClone(body) })
    if (url === base) {
      current = {
        productSystemCode: 'fs62_fabric', designId: oldId, revision: 7, referenceAssetIds: ['earlier'], referenceUrls: ['/old.png'],
        sourceType: 'reference', name: '旧参考图方案', generationInput: { width: 4, depth: 3, height: 3 },
        updatedAt: new Date().toISOString(), layoutJob: { jobId: 'old', status: 'failed' },
      }
      throw { statusCode: 409, data: { error: { reason: 'DESIGN_DRAFT_EXISTS' } } }
    }
    if (url === base + '/replace') {
      current = {
        ...body.next, productSystemCode: 'fs62_fabric', designId: newId, revision: 1, referenceUrls: ['/preview.png'], name: '新参考图方案',
        updatedAt: new Date().toISOString(), layoutJob: { jobId: 'new', status: 'failed' },
      }
      return ok(current)
    }
    if (url === base + '/' + newId + '/discard') {
      current = null
      return ok({ designId: newId })
    }
    throw new Error('unexpected request ' + url)
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/design', component: Design }] })
  await router.push('/design')
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(Design) }).use(router)
  app.mount(container)
  const topDialog = () => [...document.querySelectorAll(dialogSelector)].at(-1)
  async function clickButton(root, label) {
    const button = [...root.querySelectorAll('button')].find(node => label.test(node.textContent))
    assert.equal(button?.disabled, false, String(label))
    button.click()
    await settle()
  }
  try {
    await settle()
    find(container, '.design-option--reference button').click()
    await settle()
    const dialog = topDialog()
    const input = find(dialog, 'input[type="file"]')
    Object.defineProperty(input, 'files', { value: [new File(['data'], 'ref.png', { type: 'image/png' })] })
    input.dispatchEvent(new Event('change'))
    await settle()
    assert.equal(requests.length, 0)
    await submitForm(dialog)
    assert.match(topDialog().textContent, /旧参考图方案/)
    assert.equal([...topDialog().querySelectorAll('button')].find(node => node.textContent.includes('保存后新建'))?.disabled, true)
    topDialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    assert.equal(requests.length, 1)
    assert.equal(find(dialog, 'img').getAttribute('src'), '/preview.png')
    await submitForm(dialog)
    await clickButton(topDialog(), /放弃并新建/)
    assert.equal(requests.length, 1)
    await clickButton(topDialog(), /放弃/)
    assert.deepEqual(requests.map(item => item.url), [base, base + '/replace'])
    const replacement = requests[1].body
    assert.equal(replacement.action, 'discard')
    assert.equal(replacement.designId, oldId)
    assert.equal(replacement.revision, 7)
    assert.deepEqual(replacement.next.referenceAssetIds, ['image'])
    assert.equal(replacement.next.sourceType, 'reference')
    assert.match(find(container, '[data-layout-draft]').textContent, /新参考图方案/)
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    await clickButton(find(container, '[data-layout-draft]'), /放弃草稿/)
    assert.equal(requests.length, 2)
    await clickButton(topDialog(), /放弃/)
    assert.deepEqual(requests[2], { url: base + '/' + newId + '/discard', body: { revision: 1 } })
    assertNoNode(container.querySelector('[data-layout-draft]'), 'discarded draft')
  } finally {
    app.unmount()
    container.remove()
  }
})

test('restores a pending draft, reads persisted failure after disconnect and retries in place after cancellation', async () => {
  const id = crypto.randomUUID()
  const base = '/api/v1/client/design/drafts'
  const dimensions = { width: 5, depth: 4, height: 2.5, storageCorner: 'rear-left' }
  const draft = {
    productSystemCode: 'fs62_fabric', designId: id, revision: 1, referenceAssetIds: ['saved-image'], referenceUrls: ['/ref.png'],
    sourceType: 'reference', generationInput: dimensions,
    layoutJob: { jobId: 'first', status: 'pending', stage: null, result: null },
  }
  const retries = []
  let details = 0
  let cancels = 0
  let initialFailure = true
  globalThis.__fs62ConceptFetch = async (url, { body } = {}) => {
    if (url.endsWith('/capabilities')) return { code: 0, data: { planGenerationAvailable: true } }
    if (url.endsWith('/concept-jobs')) return { code: 0, data: [] }
    if (url === base + '/current') {
      if (initialFailure) throw new Error('offline')
      return { code: 0, data: structuredClone(draft) }
    }
    if (url === base + '/' + id) {
      details++
      draft.layoutJob.status = 'failed'
      draft.layoutJob.reason = 'BOOTH_PLAN_PROVIDER_TIMEOUT'
      return { code: 0, data: structuredClone(draft) }
    }
    if (url === base + '/' + id + '/layout-jobs') {
      retries.push(structuredClone(body))
      draft.layoutJob = { jobId: 'again' + retries.length, status: 'pending', result: null }
      draft.revision++
      return { code: 0, data: structuredClone(draft) }
    }
    if (url === base + '/' + id + '/layout-jobs/again1/cancel') {
      assert.deepEqual(body, { revision: 2 })
      cancels++
      draft.layoutJob.status = 'cancelled'
      return { code: 0, data: structuredClone(draft) }
    }
    throw new Error('unexpected request ' + url)
  }
  globalThis.fetch = async url => {
    if (url.endsWith('/first/events')) throw new Error('offline')
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('event: update\ndata: {"status":"generating","stage":"generating"}\n\n'))
    } }))
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/design', component: Design }] })
  await router.push('/design')
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(Design) }).use(router)
  app.mount(container)
  try {
    await settle()
    assert.match(find(container, '[role="alert"]').textContent, /暂时无法读取当前草稿/)
    assert.equal(find(container, '.design-option--reference button').disabled, true)
    initialFailure = false
    find(container, '[role="alert"] + button').click()
    await settle()
    assert.match(find(container, '[data-layout-draft]').textContent, /等待生成/)
    await new Promise(resolve => setTimeout(resolve, 2100))
    await settle()
    assert.equal(details, 1)
    find(container, '.design-option--reference button').click()
    await settle()
    const existing = find(document.body, dialogSelector)
    assert.match(existing.textContent, /生成平面初稿/)
    assert.equal(find(existing, 'button[type="submit"]').disabled, true)
    existing.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    assert.equal(retries.length, 0)
    find(container, '[data-layout-draft] button').click()
    await settle()
    const dialog = find(document.body, dialogSelector)
    assert.equal(find(dialog, 'img').getAttribute('src'), '/ref.png')
    assert.deepEqual([...dialog.querySelectorAll('input[type="number"]')].map(field => field.value), ['5', '4', '2.5'])
    fill(dialog, 'input[type="number"]', '6')
    await nextTick()
    await submitForm(dialog)
    assert.deepEqual(retries[0].generationInput, { ...dimensions, width: 6 })
    assert.equal(retries[0].revision, 1)
    assert.match(find(dialog, '[role="status"]').textContent, /AI 正在分析/)
    const cancel = [...dialog.querySelectorAll('button')].find(button => button.textContent.includes('取消生成'))
    cancel.click()
    await settle()
    assert.equal(cancels, 1)
    assert.match(dialog.textContent, /已取消生成/)
    await submitForm(dialog)
    assert.equal(retries.length, 2)
    assert.notEqual(retries[0].requestId, retries[1].requestId)
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    assert.match(find(container, '[data-layout-draft]').textContent, /查看进度/)
    assert.doesNotMatch(find(container, '[data-layout-draft]').textContent, /重新生成/)
    window.dispatchEvent(new window.StorageEvent('storage', { key: 'auth' }))
    await settle()
    assertNoNode(container.querySelector('[data-layout-draft]'), 'old account draft')
    assertNoNode(document.body.querySelector(dialogSelector), 'old account dialog')
  } finally {
    globalThis.fetch = originalFetch
    app.unmount()
    container.remove()
  }
})

test('FS62 SSE ignores {} ping/empty payloads and keeps succeeded direction loading until results sync', async () => {
  const api = '/api/v1/client/design'
  const jobs = `${api}/concept-jobs`
  const jobId = 'concept-sse-1'
  const input = { area: 12, height: 2.5, description: '紫色科技展台' }
  const first = { index: 0, imageUrl: '/concept-sse-1.png', theme: '方案 1' }
  const second = { index: 1, imageUrl: '/concept-sse-2.png', theme: '方案 2' }
  const third = { index: 2, imageUrl: '/concept-sse-3.png', theme: '方案 3' }
  const baseDirections = [0, 1, 2].map(index => ({
    index, status: 'pending', reason: null, imageUrl: null, theme: null,
  }))
  let currentJob = {
    jobId, input, status: 'running', mode: 'generated', directions: baseDirections, results: [],
    selected: null, selectedAssetId: null, createdAt: '2026-01-01T00:00:00.000Z', completedAt: null,
  }
  let reads = 0
  let releasePendingSync
  let holdNextSync = false
  let controller
  const encoder = new TextEncoder()
  const pushSse = (chunk) => controller.enqueue(encoder.encode(chunk))

  globalThis.fetch = async (url) => {
    if (url !== `${jobs}/${jobId}/events`) throw new Error(`Unexpected fetch: ${url}`)
    const stream = new ReadableStream({
      start(c) {
        controller = c
        pushSse(`event: update\ndata: ${JSON.stringify({ type: 'snapshot', ...currentJob })}\n\n`)
      },
    })
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
  }

  globalThis.__fs62ConceptFetch = async (url, { method = 'GET' } = {}) => {
    const ok = data => ({ code: 0, data })
    switch (`${method} ${url}`) {
      case 'GET /api/v1/client/credits/balance':
        return ok({ balance: 100, reserved: 80, available: 20 })
      case `GET ${api}/capabilities`:
        return ok({ mode: 'generated', liveGenerationAvailable: true, planGenerationAvailable: true, unitCredits: 5, limits: {} })
      case `GET ${api}/drafts/current`:
        return ok(null)
      case `GET ${jobs}`:
        return ok([structuredClone(currentJob)])
      case 'GET /api/v1/client/design/background-jobs':
        return ok({ items: [] })
      case `GET ${jobs}/${jobId}`:
        reads++
        if (holdNextSync) {
          holdNextSync = false
          await new Promise(resolve => { releasePendingSync = resolve })
        }
        return ok(structuredClone(currentJob))
      default:
        throw new Error(`Unexpected API: ${method} ${url}`)
    }
  }

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/editor/:designId', component: { render: () => null } }, { path: '/:pathMatch(.*)*', component: { render: () => null } }],
  })
  await router.push('/design')
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(Design) }).use(router)
  app.mount(container)
  try {
    await settle()
    const taskTrigger = find(container, '.design-history .task-item__trigger')
    const taskPanel = find(container, `#${taskTrigger.getAttribute('aria-controls')}`)
    const results = find(taskPanel, resultsSelector)
    const slots = () => [...results.querySelectorAll('.design-result')]

    holdNextSync = true
    pushSse('event: ping\ndata: {}\n\n')
    pushSse('event: update\ndata: {}\n\n')
    pushSse(`event: update\ndata: ${JSON.stringify({ type: 'direction_updated', direction: { index: 0, status: 'succeeded', reason: null } })}\n\n`)
    pushSse('event: ping\ndata: {}\n\n')
    await settle()

    // While image URL sync is still in flight, slot 1 must stay in loading state rather than 未生成/生成失败
    assert.match(slots()[0].textContent, /生成中/)
    assert.doesNotMatch(slots()[0].textContent, /未生成|生成失败/)
    assertNoNode(results.querySelector('[role="alert"]'), 'no SSE error on {} payloads')

    currentJob = {
      ...currentJob,
      directions: baseDirections.map(d => d.index === 0 ? { ...d, status: 'succeeded', imageUrl: first.imageUrl, theme: first.theme } : d),
      results: [first],
    }
    for (let i = 0; i < 50 && !releasePendingSync; i++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(reads, 1)
    releasePendingSync()
    await settle()

    assert.equal(slots()[0].querySelector('img')?.getAttribute('src'), first.imageUrl)
    assert.match(taskTrigger.textContent, /已生成 1\/3 张/)

    currentJob = {
      ...currentJob,
      status: 'succeeded',
      directions: [first, second, third].map(r => ({ index: r.index, status: 'succeeded', reason: null, imageUrl: r.imageUrl, theme: r.theme })),
      results: [first, second, third],
      completedAt: '2026-01-01T00:01:00.000Z',
    }
    for (const index of [1, 2]) {
      pushSse('event: update\ndata: ' + JSON.stringify({ type: 'direction_updated', direction: { index, status: 'succeeded' } }) + '\n\n')
    }
    pushSse(`event: update\ndata: ${JSON.stringify({ type: 'settled', status: 'succeeded', results: [{ ordinal: 1 }, { ordinal: 2 }, { ordinal: 3 }] })}\n\n`)
    controller.close()
    await settle()
    assert.equal(reads, 2)

    assert.deepEqual(slots().map(s => s.querySelector('img')?.getAttribute('src')), [first.imageUrl, second.imageUrl, third.imageUrl])
    assert.match(taskTrigger.textContent, /三张概念图已生成/)
  } finally {
    globalThis.fetch = originalFetch
    app.unmount()
    container.remove()
  }
})

test('background history and model previews subscribe with tickets, ignore pings and stop on completion', async () => {
  const { useAsyncJob } = await server.ssrLoadModule('/src/composables/useAsyncJob.ts')
  const { modelJobEvents } = await server.ssrLoadModule('/src/services/api/design/job-events.ts')
  const original = globalThis.EventSource
  const streams = new Map()
  globalThis.EventSource = class extends window.EventTarget {
    constructor(url) {
      super()
      streams.set(url, this)
    }
    close() { this.closed = true }
  }
  const base = '/api/v1/client/design/'
  const reads = []
  let balanceReads = 0
  let status = 'running'
  globalThis.__fs62ConceptFetch = async (url, options) => {
    if (url.endsWith('/credits/balance')) {
      balanceReads++
      return { code: 0, data: { balance: 50, reserved: 0, available: 50 } }
    }
    if (url.endsWith('/events-ticket')) {
      assert.equal(options.method, 'POST')
      return { code: 0, data: { ticket: 'a/b' } }
    }
    if (url.endsWith('/background-jobs')) return { code: 0, data: { items: [{ jobId: 'bg', status, createdAt: '2026-01-01' }] } }
    reads.push(url)
    return { code: 0, data: { jobId: 'bg', id: 'model', status, directions: [] } }
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: Design }] })
  await router.push('/')
  const container = document.body.appendChild(document.createElement('div'))
  let model
  const app = createApp({
    setup() {
      model = useAsyncJob({ ...modelJobEvents, onData() {}, onError: assert.fail })
      return () => h(Design, { historyTab: 'art' })
    },
  }).use(router)
  try {
    app.mount(container)
    await model.start('model')
    await settle()
    assert.equal(streams.size, 2)
    const bg = streams.get(base + 'background-jobs/bg/events?ticket=a%2Fb')
    for (const data of [{ status }, { direction: 'front', status: 'submitting' }, { direction: 'front', status: 'generated' }]) {
      bg.dispatchEvent(new window.MessageEvent('update', { data: JSON.stringify(data) }))
      await settle()
    }
    assert.equal(reads.length, 2)
    for (const path of ['background-jobs/bg', 'model-jobs/model']) {
      const stream = streams.get(base + path + '/events?ticket=a%2Fb')
      assert.ok(stream)
      stream.dispatchEvent(new Event('update'))
      await settle()
      stream.dispatchEvent(new Event('ping'))
      await settle()
      assert.equal(reads.filter(url => url === base + path).length, 2)
    }
    status = 'succeeded'
    for (const stream of streams.values()) stream.dispatchEvent(new Event('update'))
    await settle()
    assert.equal(reads.length, 6)
    assert.equal(balanceReads, 1)
    for (const stream of streams.values()) assert.equal(stream.closed, true)
  } finally {
    app.unmount()
    container.remove()
    globalThis.EventSource = original
  }
})

test('render and structure previews read details only on completion or SSE recovery', async t => {
  const { useAsyncJob } = await server.ssrLoadModule('/src/composables/useAsyncJob.ts')
  const { modelJobEvents } = await server.ssrLoadModule('/src/services/api/design/job-events.ts')
  const original = globalThis.EventSource
  let stream, watcher
  globalThis.EventSource = class extends window.EventTarget {
    constructor() { super(); stream = this }
    close() { this.closed = true }
  }
  const reads = []
  let status = 'running'
  globalThis.__fs62ConceptFetch = async url => {
    if (url.endsWith('/events-ticket')) return { data: { ticket: 'test' } }
    reads.push(url.split('/').at(-1))
    return { data: { status } }
  }
  const app = createApp({
    setup() {
      watcher = useAsyncJob({ ...modelJobEvents, onData() {}, onError: assert.fail })
      return () => null
    },
  })
  const flush = () => new Promise(resolve => setImmediate(resolve))
  const update = status => stream.dispatchEvent(new window.MessageEvent('update', { data: JSON.stringify({ status }) }))
  try {
    app.mount(document.createElement('div'))
    t.mock.timers.enable({ apis: ['setTimeout'] })
    watcher.subscribe('render')
    await flush()
    for (const state of ['pending', 'queued', 'running']) {
      update(state)
      await flush()
    }
    t.mock.timers.tick(10_000)
    await flush()
    assert.deepEqual(reads, [])
    status = 'succeeded'
    update(status)
    await flush()
    assert.deepEqual(reads, ['render'])
    assert.equal(stream.closed, true)

    watcher.subscribe('cached-structure')
    await flush()
    status = 'failed'
    update(status)
    await flush()
    assert.deepEqual(reads, ['render', 'cached-structure'])
    assert.equal(stream.closed, true)

    status = 'running'
    watcher.subscribe('recovery')
    await flush()
    t.mock.timers.tick(10_000)
    await flush()
    assert.equal(reads.at(-1), 'recovery')
    stream.onerror()
    status = 'succeeded'
    t.mock.timers.tick(3000)
    await flush()
    assert.deepEqual(reads, ['render', 'cached-structure', 'recovery', 'recovery'])
  } finally {
    app.unmount()
    globalThis.EventSource = original
  }
})

test('background history lets users explicitly target a new, current or saved design', async () => {
  globalThis.__fs62ConceptFetch = async url => {
    if (url.endsWith('/design/drafts/current')) return { data: { designId: 'server-current' } }
    const data = url.endsWith('/design/background-jobs')
      ? { items: [{ jobId: 'background', status: 'succeeded', createdAt: '2026-01-01', prompt: 'Ocean' }] }
      : url.endsWith('/design/background-jobs/background')
        ? { jobId: 'background', status: 'succeeded', directions: [{ direction: 'front', previewUrl: '/art.png' }] }
        : { items: [{ designId: 'saved', name: 'My plan', updatedAt: '2026-01-01' }], total: 1 }
    return { code: 0, data }
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/editor/:designId', component: { render: () => null } }, { path: '/:pathMatch(.*)*', component: { render: () => null } }],
  })
  await router.push('/history/backgrounds')
  localStorage.setItem('fs62.active.v3.test-owner', 'local')
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(Design, { historyTab: 'art' }) }).use(router)
  app.mount(container)
  try {
    await settle()
    assertNoNode(container.querySelector('.design-options'))
    assert.equal(find(container, '.design-canvas-history button[aria-expanded]').getAttribute('aria-expanded'), 'false')
    assert.equal(find(container, '.design-canvas-history img').getAttribute('src'), '/art.png')
    find(container, '.design-canvas-history button[aria-expanded]').click()
    await settle()
    const taskContent = find(container, '#canvas-task-background')
    const grid = find(taskContent, '.design-canvas-grid')
    const footer = find(taskContent, '.design-dialog-footer')
    const contentChildren = [...taskContent.children]
    assert.equal(contentChildren.indexOf(footer) > contentChildren.indexOf(grid), true)
    const apply = [...footer.querySelectorAll('button')].find(button => button.textContent.includes('应用到展台方案'))
    assert.equal(Boolean(apply), true)
    apply.click()
    await settle()
    const dialog = find(document.body, dialogSelector)
    const targets = [...dialog.querySelectorAll('a')].map(link => router.resolve(link.getAttribute('href')))
    assert.deepEqual(targets.map(target => target.path), ['/editor/new', '/editor/server-current', '/editor/saved'])
    assert.deepEqual(targets.map(target => target.query), [
      { fresh: '1', view: 'art', backgroundJobId: 'background', from: 'backgrounds' },
      { view: 'art', backgroundJobId: 'background', from: 'backgrounds' },
      { edit: '1', view: 'art', backgroundJobId: 'background', from: 'backgrounds' },
    ])
  } finally {
    app.unmount()
    container.remove()
    localStorage.removeItem('fs62.active.v3.test-owner')
  }
})

test('workbench prioritizes tasks and opens the paginated design history with the correct design', async () => {
  const { default: Home } = await server.ssrLoadModule('/src/pages/Home.vue')
  const { default: History } = await server.ssrLoadModule('/src/pages/History.vue')
  const { RouterView } = await import('vue-router')
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Home },
      { path: '/history/designs', component: History },
      { path: '/:pathMatch(.*)*', component: { render: () => null } },
    ],
  })
  const requests = []
  let archiveRequests = 0
  globalThis.__fs62ConceptFetch = async (url, options) => {
    requests.push(url)
    if (url.endsWith('/drafts/current')) return { code: 0, data: null }
    if (url.endsWith('/archive')) {
      assert.equal(url, '/api/v1/client/design/records/design-10/archive')
      assert.equal(options.method, 'POST')
      assert.deepEqual(options.body, { expectedRevision: 3 })
      if (++archiveRequests === 1) throw new Error('temporary')
      return { code: 0, data: { archived: true } }
    }
    const { searchParams } = new URL(url, 'http://localhost')
    const size = Number(searchParams.get('pageSize'))
    const start = (Number(searchParams.get('page')) - 1) * size
    const total = archiveRequests === 2 ? 10 : 11
    const items = Array.from({ length: Math.min(size, total - start) }, (_, i) => ({
      revision: 3,
      designId: 'design-' + (i + start), name: '展台 ' + (i + start), updatedAt: '2026-01-01T00:00:00Z',
      preview: { width: 6000, depth: 3000, blocks: [
        { kind: 'wall', x: 0, y: 2938, width: 5952, depth: 62, arches: [{ offset: 0, span: 496, reach: 2480 }] },
        { kind: 'door', x: 5780, y: 1000, width: 992, depth: 62, angle: 90 },
        { kind: 'wall', x: 5890, y: 458, width: 62, depth: 2480, angle: 90, bare: true },
      ] },
    }))
    return { code: 0, data: { items, total } }
  }
  await router.push('/')
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(RouterView) }).use(router)
  app.mount(container)
  try {
    await settle()
    assert.deepEqual(Array.from(container.querySelectorAll('article a'), a => a.getAttribute('href')), [
      '/match', '/design', '/background',
    ])
    assert.equal(container.querySelectorAll('time').length, 3)
    assert.equal(container.querySelectorAll('rect[data-plan-tone="door"]').length, 3)
    assert.equal(find(container, 'rect[data-plan-tone="door"]').getAttribute('transform'), 'translate(5811 1504) rotate(90)')
    assert.equal(find(container, 'rect[data-plan-tone="bare"]').getAttribute('transform'), 'translate(5921 1302) rotate(0)')
    assert.equal(find(container, 'rect[width="496"]').getAttribute('transform'), 'translate(0 62) rotate(0) scale(1 1)')
    assert.match(container.textContent, /6 × 3 m/)
    find(container, 'a[href="/history/designs"]').click()
    await settle()
    assert.equal(container.querySelectorAll('nav a').length, 4)
    assert.equal(container.querySelectorAll('time').length, 10)
    assert.equal(container.querySelectorAll('rect[data-plan-tone="door"]').length, 10)
    Array.from(container.querySelectorAll('button')).find(button => button.textContent.includes('下一页')).click()
    await settle()
    assert.equal(container.querySelectorAll('time').length, 1)
    assert.equal(requests.at(-1), '/api/v1/client/design/records?page=2&pageSize=10')
    const link = find(container, 'a[href^="/editor/design-10"]')
    const target = router.resolve(link.getAttribute('href'))
    assert.deepEqual(target.query, { edit: '1', view: 'layout', from: 'designs' })
    link.click()
    await settle()
    assert.equal(router.currentRoute.value.path, '/editor/design-10')
    await router.push('/history/designs')
    await settle()
    const click = async (root, label) => {
      Array.from(root.querySelectorAll('button')).find(button => button.textContent.trim() === label).click()
      await settle()
    }
    await click(container, '下一页')
    await click(container, '归档')
    const dialog = find(document.body, dialogSelector)
    assert.match(dialog.textContent, /展台 10 · v3/)
    assert.equal(archiveRequests, 0)
    await click(dialog, '确认归档')
    assert.match(dialog.textContent, /归档失败/)
    await click(dialog, '确认归档')
    assert.equal(archiveRequests, 2)
    assert.match(container.textContent, /方案已归档/)
    assert.equal(container.querySelectorAll('time').length, 10)
    assertNoNode(container.querySelector('a[href^="/editor/design-10"]'), 'archived design')
  } finally {
    app.unmount()
    container.remove()
  }
})

test('keeps the server draft separate across pages and refreshes the saved count after saving in history', async () => {
  const { default: History } = await server.ssrLoadModule('/src/pages/History.vue')
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/history/designs', component: History },
    { path: '/:pathMatch(.*)*', component: { render: () => null } },
  ] })
  const draft = {
    productSystemCode: 'fs62_fabric', designId: crypto.randomUUID(), revision: 4, name: '独立草稿', productSystemLabel: 'FS62布框',
    referenceUrls: [], updatedAt: '2026-01-01T00:00:00Z',
    layout: { width: 5000, depth: 4000, height: 3000 },
    draft: { config: { width: 5, depth: 4, height: 3 }, entities: [] },
  }
  let saved
  let reads = 0
  globalThis.__fs62ConceptFetch = async (url, options) => {
    if (url.endsWith('/drafts/current')) {
      reads++
      return { data: saved ? null : draft }
    }
    if (url.endsWith('/' + draft.designId + '/save')) {
      saved = options.body
      return { data: { designId: draft.designId, revision: 5 } }
    }
    if (url.includes('/records?')) return { data: { items: saved ? [draft] : [], total: saved ? 12 : 11 } }
    throw new Error('unexpected request ' + url)
  }
  await router.push('/history/designs')
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(History) }).use(router)
  app.mount(container)
  async function click(root, label) {
    const button = [...root.querySelectorAll('button')].find(el => el.textContent.trim() === label)
    assert.equal(button?.disabled, false, label)
    button.click()
    await settle()
  }
  try {
    await settle()
    const card = find(container, '[data-layout-draft]')
    assert.match(card.textContent, /独立草稿.*FS62布框.*5 × 4 × 3 m.*最近编辑/)
    assert.equal(find(card, 'svg').getAttribute('viewBox'), '0 0 5000 4000')
    assert.match(container.textContent, /正式方案\s*\(11\)/)
    await click(container, '下一页')
    assertSameNode(container.querySelector('[data-layout-draft]'), card)
    assert.equal(reads, 1)
    await click(card, '保存方案')
    await click(find(document.body, dialogSelector), '确认保存')
    assert.deepEqual(saved, { revision: 4, name: draft.name, target: 'new' })
    assertNoNode(container.querySelector('[data-layout-draft]'), 'saved draft')
    assert.match(container.textContent, /方案已保存.*正式方案\s*\(12\).*独立草稿/)
    assert.equal(reads, 2)
    assert.equal([...container.querySelectorAll('button')].find(el => el.textContent.includes('上一页')).disabled, true)
  } finally {
    app.unmount()
    container.remove()
  }
})

test('history retries a failed draft in place and opens the same inputs for changes', async () => {
  const { default: History } = await server.ssrLoadModule('/src/pages/History.vue')
  const { RouterView } = await import('vue-router')
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/history/designs', component: History },
    { path: '/design', component: Design },
    { path: '/:pathMatch(.*)*', component: { render: () => null } },
  ] })
  const draft = {
    productSystemCode: 'fs62_fabric', designId: crypto.randomUUID(), revision: 4, referenceUrls: ['/saved.png'], referenceAssetIds: ['saved'],
    generationInput: { width: 7, depth: 4, height: 3, storageCorner: '' },
    layoutJob: { jobId: 'failed', status: 'failed', reason: 'BOOTH_PLAN_PROVIDER_TIMEOUT' },
  }
  const retries = []
  globalThis.__fs62ConceptFetch = async (url, options) => {
    if (url.endsWith('/drafts/current')) return { data: structuredClone(draft) }
    if (url.endsWith('/' + draft.designId + '/layout-jobs')) {
      retries.push(structuredClone(options.body))
      draft.revision++
      return { data: structuredClone(draft) }
    }
    if (url.endsWith('/capabilities')) return { data: { planGenerationAvailable: true } }
    if (url.endsWith('/concept-jobs')) return { data: [] }
    if (url.includes('/records?')) return { data: { items: [], total: 0 } }
    throw new Error('unexpected request ' + url)
  }
  await router.push('/history/designs')
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(RouterView) }).use(router)
  app.mount(container)
  try {
    await settle()
    const card = find(container, '[data-layout-draft]')
    assert.match(card.textContent, /超时/)
    const retry = [...card.querySelectorAll('button')].find(el => el.textContent.includes('重新生成'))
    retry.click()
    retry.click()
    await settle()
    assert.equal(retries.length, 1)
    assert.deepEqual(retries[0].generationInput, draft.generationInput)
    assert.equal(retries[0].revision, 4)
    ;[...card.querySelectorAll('button')].find(el => el.textContent.includes('修改参数')).click()
    await settle()
    assert.equal(router.currentRoute.value.path, '/design')
    const dialog = find(document.body, dialogSelector)
    assert.equal(find(dialog, 'img').getAttribute('src'), '/saved.png')
    assert.equal(find(dialog, 'input[type="number"]').value, '7')
    assert.equal(retries.length, 1)
  } finally {
    app.unmount()
    container.remove()
  }
})

test('imports one unsynced local design at a time and preserves originals on retry, cancellation and replacement', async () => {
  const { default: History } = await server.ssrLoadModule('/src/pages/History.vue')
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/history/designs', component: History },
    { path: '/:pathMatch(.*)*', component: { render: () => null } },
  ] })
  const config = { width: 6, depth: 3, height: 2.5, stations: 0, wings: 'none', carpet: 'gray' }
  const snapshot = (id, synced = false) => JSON.stringify({
    id, synced, draft: { config, entities: [], brief: { theme: id, decor: '' } },
  })
  const prefix = 'fs62.draft.v3.test-owner.'
  const originals = {
    [prefix + 'first']: snapshot('first'),
    [prefix + 'second']: snapshot('second'),
    [prefix + 'clean']: snapshot('clean', true),
    [prefix + 'broken']: '{',
    'fs62.draft.v3.other.private': snapshot('private'),
    'fs62.active.v2.test-owner': snapshot('second'),
    'fs62.active.v2.guest': snapshot('guest'),
    'fs62.workbench.draft.v1': JSON.stringify({ layout: config, artwork: { title: 'old-art' } }),
  }
  for (const [key, value] of Object.entries(originals)) localStorage.setItem(key, value)
  let current
  const attempts = []
  const replacements = []
  globalThis.__fs62ConceptFetch = async (url, { body } = {}) => {
    if (url.endsWith('/drafts/current')) return { data: current ?? null }
    if (url.includes('/records?')) return { data: { items: [], total: 0 } }
    if (url.endsWith('/browser')) return { data: { ready: true } }
    if (url.endsWith('/drafts')) {
      attempts.push(body)
      if (attempts.length === 1) throw new Error('offline')
      if (current) throw Object.assign(new Error(), { reason: 'DESIGN_DRAFT_EXISTS' })
    } else if (url.endsWith('/replace')) {
      replacements.push(body)
      body = body.next
    } else throw new Error(url)
    current = { productSystemCode: 'fs62_fabric', ...body, revision: 1, designId: crypto.randomUUID(), updatedAt: '2026-01-01' }
    return { data: current }
  }
  const container = document.body.appendChild(document.createElement('div'))
  let app
  async function mount() {
    app?.unmount()
    await router.push('/history/designs')
    app = createApp({ render: () => h(History) }).use(router)
    app.mount(container)
    await settle()
  }
  async function click(label, name) {
    const button = [...document.querySelectorAll('button')].find(el =>
      el.textContent.trim() === label && (!name || el.parentElement.textContent.includes(name)))
    assert.equal(button?.disabled, false, label)
    button.click()
    await settle()
  }
  try {
    await mount()
    assert.doesNotMatch(container.textContent, /private|clean|broken/)
    assert.match(container.textContent, /guest/)
    assert.match(container.textContent, /old-art/)
    assert.equal([...container.querySelectorAll('button')].filter(el => el.textContent.trim() === '导入').length, 4)
    await click('导入', 'first')
    assert.match(container.textContent, /本机原稿已保留/)
    await mount()
    await click('导入', 'first')
    assert.equal(attempts[0].requestId, attempts[1].requestId)
    assert.equal(current.layout.width, 6000)
    assert.equal(router.currentRoute.value.path, '/editor/' + current.designId)
    await mount()
    const first = current
    await click('导入', 'second')
    await click('放弃并新建')
    await click('取消')
    assert.equal(replacements.length, 0)
    await click('导入', 'second')
    await click('放弃并新建')
    await click('确认放弃')
    assert.equal(replacements.length, 1)
    assert.equal(replacements[0].designId, first.designId)
    assert.equal(current.draft.brief.theme, 'second')
    await mount()
    assert.doesNotMatch(container.textContent, /first/)
    assert.equal([...container.querySelectorAll('button')].filter(el => el.textContent.trim() === '导入').length, 2)
    for (const [key, value] of Object.entries(originals)) assert.equal(localStorage.getItem(key), value)
  } finally {
    app?.unmount()
    container.remove()
    for (const key of Object.keys(originals)) {
      localStorage.removeItem(key)
      localStorage.removeItem('design.import.' + key)
    }
  }
})

test('guest can go back from background login to Home or sign in and return to the generator', async () => {
  const { default: Home } = await server.ssrLoadModule('/src/pages/Home.vue')
  const { default: Login } = await server.ssrLoadModule('/src/pages/Login.vue')
  const { RouterView } = await server.ssrLoadModule('virtual:test-vue')
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', component: Home },
    { path: '/background', name: 'Background', component: Design },
    { path: '/login', component: Login },
    { path: '/:pathMatch(.*)*', component: { render: () => null } },
  ] })
  globalThis.__designAuth = {
    isLoggedIn: false, currentUser: null,
    setLoginResult(_, user) { this.isLoggedIn = true; this.currentUser = user },
  }
  globalThis.__fs62ConceptFetch = async url => ({
    code: 0, data: url.endsWith('/auth/login') ? { user: { id: 'user-1' } } : { items: [] },
  })
  await router.push('/')
  const container = document.body.appendChild(document.createElement('div'))
  const app = createApp({ render: () => h(RouterView) }).use(router)
  app.mount(container)
  try {
    for (let i = 0; i < 2; i++) {
      find(container, 'a[href="/background"]').click()
      await settle()
      assert.equal(router.currentRoute.value.path, '/login')
      assert.equal(router.currentRoute.value.query.redirect, '/background')
      if (i === 0) {
        router.back()
        await settle()
        assert.equal(router.currentRoute.value.path, '/')
      }
    }
    fill(container, '#username', 'user-1')
    fill(container, '#password', 'test')
    await nextTick()
    find(container, 'button').click()
    await settle()
    assert.equal(router.currentRoute.value.path, '/background')
    find(document, dialogSelector)
  } finally {
    app.unmount()
    container.remove()
    delete globalThis.__designAuth
  }
})
