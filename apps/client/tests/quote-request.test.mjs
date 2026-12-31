import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { assertNoNode, assertSameNode } from './dom-assert.mjs'
import { fileURLToPath } from 'node:url'
import { statSync, readFileSync } from 'node:fs'
import { Window } from 'happy-dom'
import { parse, compileScript, registerTS } from '@vue/compiler-sfc'
import ts from 'typescript'
import { createServer, transformWithEsbuild } from 'vite'

const window = new Window({ url: 'http://localhost/' })
for (const name of ['window', 'document', 'navigator', 'history', 'localStorage', 'sessionStorage', 'Storage', 'StorageEvent', 'Document', 'DocumentFragment', 'ShadowRoot', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'HTMLAnchorElement', 'HTMLSelectElement', 'SVGElement', 'Node', 'NodeFilter', 'Event', 'CustomEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'FocusEvent', 'MutationObserver', 'ResizeObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? window : ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(name) ? window[name].bind(window) : window[name] })
}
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
    name: 'test-quote-request', enforce: 'pre',
    resolveId(id) {
      const path = id.replaceAll('\\', '/').replace(/\.ts$/, '')
      if (id === 'virtual:test-vue') return '\0test-vue'
      if (path.endsWith('/features/selection/SelectionShell.vue')) return '\0test-shell'
      if (path.endsWith('/lib/api-client')) return '\0test-api'
      if (path.endsWith('/stores/auth')) return '\0test-auth'
      if (path.endsWith('/composables/useCredits')) return '\0test-credits'
    },
    load(id) {
      if (id === '\0test-vue') return "export { createApp, h, nextTick } from 'vue'; export { createRouter, createMemoryHistory } from 'vue-router'"
      if (id === '\0test-shell') return "import { h } from 'vue'; export default { setup(_, { slots }) { return () => h('div', slots.default?.()) } }"
      if (id === '\0test-api') return "export const API_BASE_URL = ''; export const apiFetch = (...args) => globalThis.__quoteRequest.apiFetch(...args); export const lingtongPublicFetch = (...args) => globalThis.__quoteRequest.dictionary(...args)"
      if (id === '\0test-auth') return 'export const useAuthStore = () => globalThis.__quoteRequest.auth'
      if (id === '\0test-credits') return "import { ref } from 'vue'; export function useCredits() { return { balance: ref(null), reserved: ref(null), available: ref(null), loading: ref(false), signInStatus: ref(null), fetchBalance: async () => {} } } export const useCreditSignIn = () => ({ balance: ref(null), signedInToday: ref(false), canSignIn: ref(false), disabled: ref(false), label: ref('auth.checkIn'), signIn: async () => {} })"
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
after(async () => { delete globalThis.__quoteRequest; await server.close(); await window.happyDOM.close() })
const { createApp, h, nextTick, createRouter, createMemoryHistory } = await server.ssrLoadModule('virtual:test-vue')
const { default: SchemeQuote } = await server.ssrLoadModule('/src/pages/SchemeQuote.vue')
const { default: SendContextButton } = await server.ssrLoadModule('/src/features/customer-service/SendContextButton.vue')
const cs = await server.ssrLoadModule('/src/features/customer-service/useCustomerService.ts')
const { emptyRequirement } = await server.ssrLoadModule('/src/features/selection/types.ts')
const { writeSelectionSession } = await server.ssrLoadModule('/src/features/selection/session.ts')
const { writeManualHandoff } = await server.ssrLoadModule('/src/features/selection/handoff.ts')
const { getVisitorId } = await server.ssrLoadModule('/src/lib/visitor-id.ts')
const user = { id: 'test-user', username: '测试用户', nickname: '测试用户', city: '上海', email: '', mobile: '', company: '' }
const validForm = { exhibitionName: '上海测试展', countryCode: 'CN', city: '上海', startDate: '2026-11-01', endDate: '2026-11-04', scopeCodes: ['materials'], scopeNotes: '保留范围说明', currency: 'CNY', amount: '30000', customerType: 'individual', company: '', contactName: '王测试', email: 'test@example.com', phone: '', notes: '不能丢失的补充说明' }
const draftKey = (manual, themeJobId = 'standard', artworkJobId = 'pending') => manual ? 'booth:manual-draft' : `booth:quote-draft:SC-6030:${themeJobId}:${artworkJobId}`
async function settle() { for (let i = 0; i < 4; i++) { await nextTick(); await new Promise(resolve => setTimeout(resolve, 5)) } }
async function mount({ manual = false, form = {}, description = '需要科技感展台', restore = false, selection, query = '', respond, themeJob, artworkJob, draft = {},
  auth = { isLoggedIn: true, currentUser: user }, context, failures = {}, dictionary, customerService = false } = {}) {
  if (!restore) {
    sessionStorage.clear()
    sessionStorage.setItem(draftKey(manual, themeJob?.jobId, artworkJob?.jobId), JSON.stringify({ owner: user.id, form: { ...validForm, ...form }, pending: null, ...(manual ? { originalDescription: description } : {}), ...draft }))
    if (selection) writeSelectionSession(selection)
  }
  const calls = []
  let contextReads = 0
  globalThis.__quoteRequest = {
    auth,
    dictionary: dictionary ?? (async path => ({ data: path.endsWith('queryCountries') ? [{ dictKey: 'CN', dictValue: '中国' }] : [{ dictKey: 'SH', dictValue: '上海' }] })),
    apiFetch: async (path, options) => {
      calls.push({ path, method: options?.method ?? 'GET', body: options?.body ? JSON.parse(JSON.stringify(options.body)) : undefined })
      if (failures[path]) throw failures[path]
      if (customerService && path.startsWith('/api/v1/client/customer-service/')) {
        const conversation = { id: 'conversation-1', status: 'active', agentReadSeq: 0 }
        if (path.endsWith('/visitors')) return { code: 0, data: { visitorId: 'visitor-1' } }
        if (path.endsWith('/conversations')) return { code: 0, data: { conversation, contexts: [], agentsOnline: true } }
        if (path.endsWith('/messages')) return { code: 0, data: { items: [], hasMore: false } }
        if (path.endsWith('/events-ticket')) return { code: 0, data: { ticket: 'ticket-1' } }
        if (path.endsWith('/contexts')) return { code: 0, data: { conversation, message: { id: 'context-message-1', seq: 1, conversationId: conversation.id, kind: 'context', context: options.body.context } } }
        throw new Error(`Unexpected customer service request: ${path}`)
      }
      if (path.endsWith('/quote-context')) {
        if (context) await context(++contextReads)
        return { code: 0, data: { schemeCode: 'SC-6030', schemeRevision: 1, bomRevision: 7, drawingRevision: 1, artworkRevision: 1, materialsStatus: { bom: 'available', drawings: 'available', artworks: 'available' } } }
      }
      if (path === '/api/v1/client/schemes/SC-6030') return { code: 0, data: { images: [] } }
      if (themeJob && path === `/api/v1/client/scheme-theme-jobs/${themeJob.jobId}`) return { code: 0, data: structuredClone(themeJob) }
      if (artworkJob && path === `/api/v1/client/scheme-artwork-jobs/${artworkJob.jobId}`) return { code: 0, data: structuredClone(artworkJob) }
      assert.equal(path, manual ? '/api/v1/client/custom-requests' : '/api/v1/client/quote-requests')
      assert.equal(options.method, 'POST')
      if (respond) await respond(calls.filter(call => call.method === 'POST').length)
      return { code: 0, data: { projectId: 'project-1', projectNo: 'PJ-001', requestNo: 'REQ-001', materialsStatus: { artworks: 'available' }, status: 'pending', revision: 1 } }
    },
  }
  const container = document.createElement('div'); document.body.append(container)
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/custom-request', name: 'CustomRequest', component: { render: () => null } },
    { path: '/schemes/:code/quote', name: 'SchemeQuote', component: { render: () => null } },
    { path: '/:pathMatch(.*)*', component: { render: () => null } },
  ] })
  await router.push(manual ? '/custom-request' : `/schemes/SC-6030/quote${query}`); await router.isReady()
  const app = createApp({ render: () => customerService ? h('div', [h(SchemeQuote), h(SendContextButton)]) : h(SchemeQuote) }); app.use(router); app.mount(container); await settle()
  return { container, calls, close: async () => { app.unmount(); container.remove(); await settle() } }
}
function input(container, selector, value) { const e = container.querySelector(selector); assert.ok(e, selector); e.value = value; e.dispatchEvent(new Event('input', { bubbles: true })) }
async function submit(mounted) { mounted.container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await settle() }
const posts = mounted => mounted.calls.filter(call => call.method === 'POST')
for (const manual of [false, true]) {
  test(`${manual ? 'manual guest' : 'quote'} receipt: customer service can send the current project after submission and restoration, and clears it on reset or exit`, async () => {
    const originalEventSource = globalThis.EventSource
    globalThis.EventSource = class { addEventListener() {} close() {} }
    cs.resetCustomerService()
    cs.setPageContext(null)
    const options = { manual, customerService: true, ...(manual ? { auth: { isLoggedIn: false, currentUser: null }, draft: { owner: null } } : {}) }
    let mounted = await mount(options)
    try {
      if (manual) assert.match(mounted.container.textContent, /无需登录即可提交/)
      assertNoNode(mounted.container.querySelector('[data-cs-send-context]'), 'no project before submission')
      await submit(mounted)
      assert.match(mounted.container.textContent, /申请已受理/)
      if (manual) assert.match(mounted.container.textContent, /注册或登录灵通账号后，即可在“我的项目”中查看此申请的跟进进度/)
      assert.match(mounted.container.textContent, /PJ-001/)
      assert.doesNotMatch(mounted.container.textContent, /REQ-001/)
      const button = mounted.container.querySelector('[data-cs-send-context]')
      assert.equal(button?.textContent.trim(), '发送当前项目')
      assert.match(button.title, /PJ-001/)
      await cs.openWith(undefined, 'floating')
      await settle()
      assert.equal(cs.useCustomerService().state.open, true)
      assert.equal(cs.useCustomerService().state.notice, '')
      button.click()
      await settle()
      assert.deepEqual(mounted.calls.find(call => call.path.endsWith('/contexts'))?.body, {
        entryPoint: 'quote_receipt', context: { kind: 'project', projectId: 'project-1' },
      })
      assert.equal(cs.useCustomerService().state.messages.at(-1)?.context.projectId, 'project-1')
      await mounted.close()
      assert.equal(cs.useCustomerService().pageContext.value, null, 'leaving the receipt clears its project')
      cs.resetCustomerService()
      mounted = await mount({ ...options, restore: true })
      assert.equal(mounted.container.querySelector('[data-cs-send-context]')?.textContent.trim(), '发送当前项目')
      assert.equal(cs.useCustomerService().pageContext.value?.context.projectId, 'project-1')
      buttonByText(mounted.container, '填写另一份申请').click()
      await settle()
      assertNoNode(mounted.container.querySelector('[data-cs-send-context]'), 'starting another request removes the button')
      assert.equal(cs.useCustomerService().pageContext.value, null)
    } finally {
      await mounted.close()
      cs.resetCustomerService()
      localStorage.removeItem('booth-ai:cs-visitor')
      if (originalEventSource === undefined) delete globalThis.EventSource
      else globalThis.EventSource = originalEventSource
    }
  })
}
function error(container, selector, errorId) {
  const e = container.querySelector(selector), message = container.querySelector('#' + errorId)
  assert.ok(e); assert.ok(message); assert.equal(message.getAttribute('role'), 'alert')
  assert.equal(e.getAttribute('aria-invalid'), 'true'); assert.equal(e.getAttribute('aria-describedby'), errorId)
  return e
}
function assertPreserved(mounted, manual) {
  for (const [selector, value] of [['#exhibition', validForm.exhibitionName], ['#budget', validForm.amount], ['#contact', validForm.contactName], ['#notes', validForm.notes]]) assert.equal(mounted.container.querySelector(selector).value, value)
  const draft = JSON.parse(sessionStorage.getItem(draftKey(manual)))
  assert.equal(draft.form.exhibitionName, validForm.exhibitionName); assert.equal(draft.form.notes, validForm.notes)
  assert.equal(draft.pending, null); assert.equal(draft.pendingManual, undefined)
}
async function selectDate(container, selector, value) {
  const trigger = container.querySelector(selector)
  assert.equal(trigger.tagName, 'BUTTON')
  trigger.click(); await settle()
  let day = document.querySelector(`[data-radix-vue-calendar-cell-trigger][data-value="${value}"]`)
  const targetMonth = Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1
  for (let i = 0; !day && i < 120; i++) {
    const visibleDay = document.querySelector('[data-radix-vue-calendar-cell-trigger]:not([data-outside-view])')
    assert.ok(visibleDay, 'Visible calendar day must be present')
    const visibleValue = visibleDay.getAttribute('data-value')
    const currentMonth = Number(visibleValue.slice(0, 4)) * 12 + Number(visibleValue.slice(5, 7)) - 1
    const direction = targetMonth < currentMonth ? '‹' : '›'
    const control = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === direction)
    assert.ok(control, `Real calendar ${direction === '‹' ? 'previous' : 'next'}-month control must be present`)
    assert.equal(control.disabled, false, `Calendar month navigation to ${value} must be enabled`)
    control.click(); await settle()
    day = document.querySelector(`[data-radix-vue-calendar-cell-trigger][data-value="${value}"]`)
  }
  assert.ok(day, 'Real calendar day must be present')
  assert.equal(day.hasAttribute('data-disabled'), false)
  day.click()
  await settle()
  assert.notEqual(trigger.getAttribute('data-state'), 'open')
}
const selectionRequirement = { ...emptyRequirement(), lengthMm: 6000, widthMm: 3000, areaM2: 18, styleIds: ['modern-minimal'] }
const selectionText = '6x3 现代简约展台，需要洽谈区'
const selectionDifference = { field: 'maxHeightMm', requested: '4 m', actual: '4.5 m', reason: '高度略高于需求' }
function selectionSession({ code = 'SC-6030', mode = 'filtered', matchId = 'search-1', stale = false } = {}) {
  const item = { code, matchType: mode === 'random' ? 'random' : 'reference', images: [{ assetId: 'front', thumbnailUrl: '/t', previewUrl: '/p', originalUrl: '/o', width: 1600, height: 900, order: 0 }],
    specifications: { lengthMm: 6000, widthMm: 3000, heightMm: 4500, areaM2: 18, openingCount: 2, productSystemId: 'standard', productSystemLabel: '标准模块' },
    reasons: [], differences: mode === 'random' ? [] : [selectionDifference], pendingConfirmations: [], preferenceMisses: [] }
  return { requirement: stale ? { ...selectionRequirement, lengthMm: 9000 } : selectionRequirement, text: selectionText, state: 'results',
    submittedText: selectionText, parseResult: null, parsedText: null, previousForm: {},
    liveMatchData: { status: 'matched', mode, requirement: selectionRequirement, items: [item],
      counts: { direct: 0, reference: mode === 'random' ? 0 : 1, random: mode === 'random' ? 1 : 0, total: 1 },
      diagnostics: { reviewedPublished: 1, ready: 1, exclusions: { unverifiedChecklist: 0, incompleteAssets: 0, invalidData: 0, productSystem: 0, height: 0, tags: 0, dimensions: 0 } },
      reasons: [], suggestions: [], missingFields: [] },
    attemptId: 'attempt-1', visitorId: getVisitorId(), parseId: null, matchId, imagesExpiresAt: 0, activeImageByCode: {} }
}
test('manual: AI selection handoff pre-fills the description, pending questions and contact', async () => {
  sessionStorage.clear()
  writeManualHandoff({ originalDescription: selectionText, confirmedRequirements: selectionRequirement, unresolvedQuestions: ['开口数待确认'] }, { owner: user.id, name: '王测试', contact: '13800000000' })
  const mounted = await mount({ manual: true, restore: true })
  try {
    assert.equal(mounted.container.querySelector('#request-description').value, selectionText)
    assert.match(mounted.container.textContent, /开口数待确认/)
    assert.equal(mounted.container.querySelector('#contact').value, '王测试')
    assert.equal(mounted.container.querySelector('#phone').value, '13800000000')
  } finally { await mounted.close() }
})
test('quote: AI selection context is shown and submitted with the original description and confirmed requirements', async () => {
  const mounted = await mount({ selection: selectionSession(), query: '?entryPoint=scheme_detail&matchId=search-1' })
  try {
    assert.match(mounted.container.textContent, /4 m → 4\.5 m：高度略高于需求/)
    await submit(mounted); assert.equal(posts(mounted).length, 1)
    assert.deepEqual(posts(mounted)[0].body.requirementContext, { originalDescription: selectionText, confirmedRequirements: selectionRequirement })
    assert.match(mounted.container.textContent, /申请已受理/)
  } finally { await mounted.close() }
})
for (const scenario of [
  { name: 'stale requirements', selection: { stale: true }, query: '?matchId=search-1' },
  { name: 'another search', selection: {}, query: '?matchId=search-old' },
  { name: 'scheme outside the results', selection: { code: 'SC-9999' }, query: '?matchId=search-1' },
  { name: 'inspiration results', selection: { mode: 'random' }, query: '?matchId=search-1' },
  { name: 'no AI selection session', query: '' },
  { name: 'route without the source search', selection: {}, query: '?entryPoint=scheme_detail' },
]) {
  test(`quote: ${scenario.name} is not attached and the quote still submits`, async () => {
    const mounted = await mount({ selection: scenario.selection && selectionSession(scenario.selection), query: scenario.query })
    try {
      assert.doesNotMatch(mounted.container.textContent, /高度略高于需求/)
      await submit(mounted); assert.equal(posts(mounted).length, 1)
      assert.equal('requirementContext' in posts(mounted)[0].body, false)
      assert.match(mounted.container.textContent, /申请已受理/)
    } finally { await mounted.close() }
  })
}
function themeJob(matchId) {
  return { jobId: 'theme-1', schemeCode: 'SC-6030', matchId, status: 'succeeded', phase: null, requestedCount: 1, usableCount: 1,
    original: { assetId: 'asset-1', previewUrl: '/original.png' }, results: [{ resultId: 'result-1', previewUrl: '/result.png', width: 1600, height: 900 }],
    selection: { resultId: 'result-1', revision: 2 }, credits: { status: 'settled', reservedCredits: 1, chargedCredits: 1, releasedCredits: 0 }, failure: null, pollAfterMs: null }
}
test('quote: theme result uses the requirements of the search recorded on the theme job', async () => {
  const mounted = await mount({ selection: selectionSession(), themeJob: themeJob('search-1'), query: '?themeJobId=theme-1' })
  try {
    assert.match(mounted.container.textContent, /高度略高于需求/)
    await submit(mounted); assert.equal(posts(mounted).length, 1)
    assert.deepEqual(posts(mounted)[0].body.requirementContext, { originalDescription: selectionText, confirmedRequirements: selectionRequirement })
    assert.deepEqual(posts(mounted)[0].body.themeSelection, { themeJobId: 'theme-1', resultId: 'result-1', selectionRevision: 2 })
  } finally { await mounted.close() }
})
for (const scenario of [
  { name: 'from another search of the same scheme', matchId: 'search-old', query: '?themeJobId=theme-1' },
  { name: 'from another search even when the route names the current one', matchId: 'search-old', query: '?themeJobId=theme-1&matchId=search-1' },
  { name: 'not created from AI selection', matchId: null, query: '?themeJobId=theme-1' },
]) {
  test(`quote: theme result ${scenario.name} does not attach the current selection requirements`, async () => {
    const mounted = await mount({ selection: selectionSession(), themeJob: themeJob(scenario.matchId), query: scenario.query })
    try {
      assert.doesNotMatch(mounted.container.textContent, /高度略高于需求/)
      await submit(mounted); assert.equal(posts(mounted).length, 1)
      assert.equal('requirementContext' in posts(mounted)[0].body, false)
      assert.equal(posts(mounted)[0].body.themeSelection.themeJobId, 'theme-1')
    } finally { await mounted.close() }
  })
}
test('quote: a selection session owned by a previous visitor is discarded', async () => {
  const mounted = await mount({ selection: { ...selectionSession(), visitorId: 'v_previous_visitor' }, query: '?entryPoint=scheme_detail&matchId=search-1' })
  try {
    assert.doesNotMatch(mounted.container.textContent, /高度略高于需求/)
    await submit(mounted); assert.equal(posts(mounted).length, 1)
    assert.equal('requirementContext' in posts(mounted)[0].body, false)
    assert.equal(sessionStorage.getItem('booth-ai:ai-selection'), null)
  } finally { await mounted.close() }
})
for (const manual of [false, true]) {
  const label = manual ? 'manual' : 'quote'
  for (const scenario of [
    { name: 'both dates empty', form: { startDate: '', endDate: '' }, first: 'start', message: '请选择开展日期。' },
    { name: 'end date empty', form: { endDate: '' }, first: 'end', message: '请选择结束日期。' },
    { name: 'impossible start date', form: { startDate: '2026-02-30' }, first: 'start', message: '开展日期无效，请重新选择。' },
    { name: 'malformed end date', form: { endDate: 'not-a-date' }, first: 'end', message: '结束日期无效，请重新选择。' },
    { name: 'end precedes start', form: { endDate: '2026-10-31' }, first: 'end', message: '结束日期不能早于开展日期。' },
  ]) {
    test(`${label}: ${scenario.name} is blocked locally; real calendar repair clears errors, keeps draft and submits`, async () => {
      const mounted = await mount({ manual, form: scenario.form })
      try {
        input(mounted.container, '#notes', validForm.notes); await settle(); await submit(mounted)
        const trigger = error(mounted.container, `#request-${scenario.first}-date`, `request-${scenario.first}-date-error`)
        assert.equal(trigger.tagName, 'BUTTON'); assert.equal(trigger.getAttribute('aria-required'), 'true')
        assert.equal(mounted.container.querySelectorAll(`#request-${scenario.first}-date`).length, 1)
        assert.equal(trigger.parentElement.querySelector(`[for="request-${scenario.first}-date"]`).tagName, 'LABEL')
        assertSameNode(document.activeElement, trigger, "document.activeElement vs trigger")
        assert.equal(mounted.container.querySelector(`#request-${scenario.first}-date-error`).textContent, scenario.message)
        assert.equal(posts(mounted).length, 0); assertPreserved(mounted, manual)
        const draft = JSON.parse(sessionStorage.getItem(draftKey(manual)))
        for (const [field, value] of Object.entries(scenario.form)) assert.equal(draft.form[field], value)
        for (const field of ['start', 'end']) {
          const selector = `#request-${field}-date`
          if (mounted.container.querySelector(`${selector}-error`)) await selectDate(mounted.container, selector, validForm[`${field}Date`])
        }
        for (const field of ['start', 'end']) {
          assertNoNode(mounted.container.querySelector(`#request-${field}-date-error`), "mounted.container.querySelector(`#request-${field}-date-error`)")
          assert.notEqual(mounted.container.querySelector(`#request-${field}-date`).getAttribute('aria-invalid'), 'true')
        }
        assertPreserved(mounted, manual)
        const repaired = JSON.parse(sessionStorage.getItem(draftKey(manual))).form
        assert.equal(repaired.startDate, validForm.startDate); assert.equal(repaired.endDate, validForm.endDate)
        await submit(mounted); assert.equal(posts(mounted).length, 1)
        assert.equal(posts(mounted)[0].body.exhibition.startDate, validForm.startDate)
        assert.equal(posts(mounted)[0].body.exhibition.endDate, validForm.endDate)
        assert.match(mounted.container.textContent, /申请已受理/)
      } finally { await mounted.close() }
    })
  }
  test(`${label}: empty scope is local, first invalid field receives focus, no POST; repair clears error and preserves draft`, async () => {
    const mounted = await mount({ manual, form: { scopeCodes: [] } })
    try {
      input(mounted.container, '#notes', '不能丢失的补充说明'); await settle(); await submit(mounted)
      const field = error(mounted.container, '#request-scopes button', 'request-scopes-error')
      assertSameNode(document.activeElement, field, "document.activeElement vs field"); assert.equal(posts(mounted).length, 0)
      assertPreserved(mounted, manual)
      field.click(); await settle()
      assertNoNode(mounted.container.querySelector('#request-scopes-error'), "mounted.container.querySelector('#request-scopes-error')")
      assert.notEqual(field.getAttribute('aria-invalid'), 'true')
      await submit(mounted); assert.equal(posts(mounted).length, 1)
      assert.deepEqual(posts(mounted)[0].body.scopeCodes, ['materials'])
    } finally { await mounted.close() }
  })
  test(`${label}: guests need email even with a valid phone number`, async () => {
    const mounted = await mount({ manual, customerService: true, auth: { isLoggedIn: false, currentUser: null }, draft: { owner: null }, form: { email: '', phone: '+86 13800000000' } })
    try {
      assert.equal(mounted.container.querySelector('label[for="email"]').textContent, '邮箱 *')
      assert.equal(mounted.container.querySelector('#email').required, true)
      await submit(mounted)
      error(mounted.container, '#email', 'request-contact-error')
      assert.notEqual(mounted.container.querySelector('#phone').getAttribute('aria-invalid'), 'true')
      assert.equal(posts(mounted).length, 0)
      input(mounted.container, '#email', validForm.email); await settle()
      await submit(mounted)
      const path = manual ? '/api/v1/client/custom-requests' : '/api/v1/client/quote-requests'
      const requests = posts(mounted).filter(call => call.path === path)
      assert.equal(requests.length, 1)
      assert.equal(requests[0].body.contact.email, validForm.email)
    } finally { await mounted.close(); localStorage.removeItem('booth-ai:cs-visitor') }
  })
  test(`${label}: clearing the account phone survives draft restoration and submits only email`, async () => {
    const auth = { isLoggedIn: true, currentUser: { ...user, mobile: '13800000000' } }
    const first = await mount({ manual, auth, form: { phone: undefined } })
    try {
      assert.equal(first.container.querySelector('#phone').value, auth.currentUser.mobile)
      input(first.container, '#phone', '')
      await settle()
    } finally { await first.close() }
    const restored = await mount({ manual, auth, restore: true })
    try {
      assert.equal(restored.container.querySelector('#phone').value, '')
      await submit(restored)
      assert.deepEqual(posts(restored)[0].body.contact, { name: validForm.contactName, email: validForm.email })
    } finally { await restored.close() }
  })
  test(`${label}: blank email and phone show associated nearby error; repair removes it without losing other input`, async () => {
    const mounted = await mount({ manual, form: { email: ' ', phone: ' ' } })
    try {
      input(mounted.container, '#notes', validForm.notes); await settle(); await submit(mounted)
      const email = error(mounted.container, '#email', 'request-contact-error')
      assert.equal(email.required, false)
      assert.equal(mounted.container.querySelector('label[for="email"]').textContent, '邮箱（与电话至少一项）')
      error(mounted.container, '#phone', 'request-contact-error')
      assertSameNode(document.activeElement, email, "document.activeElement vs email"); assert.equal(posts(mounted).length, 0); assertPreserved(mounted, manual)
      input(mounted.container, '#phone', '+86 13800000000'); await settle()
      assertNoNode(mounted.container.querySelector('#request-contact-error'), "mounted.container.querySelector('#request-contact-error')")
      assert.notEqual(email.getAttribute('aria-invalid'), 'true')
      await submit(mounted); assert.equal(posts(mounted).length, 1)
      assert.deepEqual(posts(mounted)[0].body.contact, { name: validForm.contactName, phone: '+86 13800000000' })
    } finally { await mounted.close() }
  })
  test(`${label}: other scope with whitespace description is blocked; correcting it clears local error and submits exact value`, async () => {
    const mounted = await mount({ manual, form: { scopeCodes: ['other'], scopeNotes: '   ' } })
    try {
      input(mounted.container, '#notes', validForm.notes); await settle(); await submit(mounted)
      const field = error(mounted.container, '#scope', 'request-scope-notes-error')
      assertSameNode(document.activeElement, field, "document.activeElement vs field"); assert.equal(field.value, '   ')
      assert.equal(posts(mounted).length, 0); assertPreserved(mounted, manual)
      input(mounted.container, '#scope', '需要现场电力配置'); await settle()
      assertNoNode(mounted.container.querySelector('#request-scope-notes-error'), "mounted.container.querySelector('#request-scope-notes-error')")
      await submit(mounted); assert.equal(posts(mounted).length, 1)
      assert.equal(posts(mounted)[0].body.scopeNotes, '需要现场电力配置')
    } finally { await mounted.close() }
  })
  test(`${label}: invalid submission persists changed values; remount restores editable draft and valid submission still calls API`, async () => {
    let mounted = await mount({ manual, form: { email: '', phone: '' } })
    try {
      input(mounted.container, '#notes', '重新挂载后仍保留'); await settle(); await submit(mounted)
      assert.equal(posts(mounted).length, 0); await mounted.close()
      mounted = await mount({ manual, restore: true })
      assert.equal(mounted.container.querySelector('#notes').value, '重新挂载后仍保留')
      assert.equal(mounted.container.querySelector('#exhibition').value, validForm.exhibitionName)
      input(mounted.container, '#email', validForm.email); await settle(); await submit(mounted)
      assert.equal(posts(mounted).length, 1)
      assert.equal(posts(mounted)[0].body.notes, '重新挂载后仍保留')
      assert.deepEqual(posts(mounted)[0].body.exhibition, { name: validForm.exhibitionName, countryCode: 'CN', city: '上海', startDate: validForm.startDate, endDate: validForm.endDate })
      assert.match(mounted.container.textContent, /申请已受理/)
    } finally { await mounted.close() }
  })
}
test('manual: first-error focus follows description > dates > scope > contact; repairs preserve input and submit', async () => {
  const mounted = await mount({ manual: true, description: '   ', form: { startDate: '', endDate: '', scopeCodes: [], email: '', phone: '' } })
  try {
    input(mounted.container, '#notes', validForm.notes); await settle(); await submit(mounted)
    const description = error(mounted.container, '#request-description', 'request-description-error')
    assertSameNode(document.activeElement, description, "document.activeElement vs description"); assert.equal(description.value, '   ')
    assert.equal(posts(mounted).length, 0); assertPreserved(mounted, true)
    input(mounted.container, '#request-description', '需要科技感展台'); await settle()
    assertNoNode(mounted.container.querySelector('#request-description-error'), "mounted.container.querySelector('#request-description-error')")
    await submit(mounted)
    assertSameNode(document.activeElement, error(mounted.container, '#request-start-date', 'request-start-date-error'), "document.activeElement vs error(mounted.container, '#request-start-date', 'request-start-date-error')")
    await selectDate(mounted.container, '#request-start-date', validForm.startDate); await submit(mounted)
    assertSameNode(document.activeElement, error(mounted.container, '#request-end-date', 'request-end-date-error'), "document.activeElement vs error(mounted.container, '#request-end-date', 'request-end-date-error')")
    await selectDate(mounted.container, '#request-end-date', validForm.endDate); await submit(mounted)
    const scope = error(mounted.container, '#request-scopes button', 'request-scopes-error')
    assertSameNode(document.activeElement, scope, "document.activeElement vs scope")
    scope.click(); await settle(); await submit(mounted)
    assertSameNode(document.activeElement, error(mounted.container, '#email', 'request-contact-error'), "document.activeElement vs error(mounted.container, '#email', 'request-contact-error')")
    assert.equal(posts(mounted).length, 0); assertPreserved(mounted, true)
    input(mounted.container, '#email', validForm.email); await settle(); await submit(mounted)
    assert.equal(posts(mounted).length, 1); assert.equal(posts(mounted)[0].body.originalDescription, '需要科技感展台')
  } finally { await mounted.close() }
})
const httpFailure = (status, reason) => Object.assign(new Error(`HTTP ${status}`), { response: { status }, data: { error: { reason } } })
const draftOf = manual => JSON.parse(sessionStorage.getItem(draftKey(manual)))
test('quote: unconfirmed result keeps the pending submission and the retry reuses its request key', async () => {
  const mounted = await mount({ respond: attempt => { if (attempt === 1) throw httpFailure(502) } })
  try {
    await submit(mounted)
    assert.match(mounted.container.textContent, /暂未确认受理结果/)
    const pending = draftOf(false).pending
    assert.equal(pending.requestKey, posts(mounted)[0].body.requestKey)
    assert.equal(mounted.container.querySelector('fieldset').disabled, true)
    await submit(mounted); assert.equal(posts(mounted).length, 2)
    assert.equal(posts(mounted)[1].body.requestKey, pending.requestKey)
    assert.match(mounted.container.textContent, /申请已受理/)
    assert.equal(draftOf(false).pending, null)
  } finally { await mounted.close() }
})
test('quote: version conflict drops the pending submission; refreshing context allows a new request key', async () => {
  const mounted = await mount({ respond: attempt => { if (attempt === 1) throw httpFailure(409, 'SCHEME_REVISION_CHANGED') } })
  try {
    await submit(mounted)
    assert.match(mounted.container.textContent, /方案资料已更新/)
    assert.equal(draftOf(false).pending, null)
    assert.equal(mounted.container.querySelector('button[type="submit"]').disabled, true)
    const refresh = [...mounted.container.querySelectorAll('button')].find(button => button.textContent.includes('刷新'))
    assert.ok(refresh, 'refresh button must be shown on conflict')
    refresh.click(); await settle()
    assert.equal(mounted.container.querySelector('button[type="submit"]').disabled, false)
    await submit(mounted); assert.equal(posts(mounted).length, 2)
    assert.notEqual(posts(mounted)[1].body.requestKey, posts(mounted)[0].body.requestKey)
    assert.match(mounted.container.textContent, /申请已受理/)
  } finally { await mounted.close() }
})
test('manual: a pending submission is kept without resending after the account changes', async () => {
  const mounted = await mount({ manual: true, respond: attempt => { if (attempt === 1) throw httpFailure(503) } })
  try {
    await submit(mounted)
    assert.ok(draftOf(true).pending, 'pending manual request must be kept after an unconfirmed result')
    globalThis.__quoteRequest.auth.currentUser = { ...user, id: 'another-user' }
    await submit(mounted)
    assert.equal(posts(mounted).length, 1)
    assert.match(mounted.container.textContent, /登录账户已变化，请重新确认。/)
    assert.deepEqual(draftOf(true).pending, posts(mounted)[0].body)
    assert.equal(mounted.container.querySelector('fieldset').disabled, true)
  } finally { await mounted.close() }
})
const buttonByText = (container, text) => [...container.querySelectorAll('button')].find(button => button.textContent.trim() === text)
const submitButton = container => container.querySelector('button[type="submit"]')
// 页面代码在调用时才解析全局 sessionStorage，替换全局对象即可注入存储故障
async function withStorage(overrides, run) {
  const real = globalThis.sessionStorage
  const failing = { getItem: key => real.getItem(key), setItem: (key, value) => real.setItem(key, value), removeItem: key => real.removeItem(key), clear: () => real.clear(), ...overrides }
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: failing })
  try { return await run() } finally { Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: real }) }
}
const storageFailure = () => { throw new Error('QuotaExceededError') }
test('quote: storage that cannot be written does not block sending; an unconfirmed result warns and the retry reuses the in-memory request key', async () => {
  const mounted = await mount({ respond: attempt => { if (attempt === 1) throw httpFailure(502) } })
  try {
    await withStorage({ setItem: storageFailure }, async () => {
      await submit(mounted); assert.equal(posts(mounted).length, 1)
      assert.match(mounted.container.textContent, /浏览器无法保存本次提交/)
      await submit(mounted); assert.equal(posts(mounted).length, 2)
      assert.equal(posts(mounted)[1].body.requestKey, posts(mounted)[0].body.requestKey)
      assert.match(mounted.container.textContent, /申请已受理/)
    })
  } finally { await mounted.close() }
})
test('quote: unavailable storage still opens the page and validates locally', async () => {
  sessionStorage.clear()
  await withStorage({ getItem: storageFailure, setItem: storageFailure, removeItem: storageFailure }, async () => {
    const mounted = await mount({ restore: true })
    try {
      await submit(mounted)
      error(mounted.container, '#exhibition', 'request-exhibition-error')
      assert.equal(posts(mounted).length, 0)
    } finally { await mounted.close() }
  })
})
test('quote: a stored draft with an invalid structure is discarded; mistyped form fields are ignored', async () => {
  let mounted = await mount({ draft: { pending: 'broken' } })
  try {
    assert.equal(mounted.container.querySelector('#exhibition').value, '')
    assert.equal(sessionStorage.getItem(draftKey(false)), null)
    assert.equal(mounted.container.querySelector('fieldset').disabled, false)
  } finally { await mounted.close() }
  mounted = await mount({ form: { amount: 30000, scopeCodes: 'materials' } })
  try {
    assert.equal(mounted.container.querySelector('#exhibition').value, validForm.exhibitionName)
    assert.equal(mounted.container.querySelector('#budget').value, '')
    await submit(mounted); assert.equal(posts(mounted).length, 0)
    error(mounted.container, '#budget', 'request-budget-error')
  } finally { await mounted.close() }
})
test('quote: while an anonymous submission is unconfirmed, login is replaced by a hint until the result is confirmed', async () => {
  localStorage.setItem('booth-ai:cs-visitor', '1')
  const mounted = await mount({ auth: { isLoggedIn: false, currentUser: null }, draft: { owner: null }, respond: attempt => { if (attempt === 1) throw httpFailure(502) } })
  try {
    assert.ok(buttonByText(mounted.container, '已有账号？先登录'))
    await submit(mounted)
    assert.match(mounted.container.textContent, /暂未确认受理结果/)
    assert.equal(buttonByText(mounted.container, '已有账号？先登录'), undefined)
    assert.match(mounted.container.textContent, /请先用上方按钮确认本次申请的受理结果/)
    await submit(mounted); assert.equal(posts(mounted).length, 2)
    assert.equal(posts(mounted)[1].body.requestKey, posts(mounted)[0].body.requestKey)
    assert.match(mounted.container.textContent, /申请已受理/)
  } finally { await mounted.close(); localStorage.removeItem('booth-ai:cs-visitor') }
})
test('quote: after logging in, an unconfirmed anonymous submission is neither restored nor resent; the user is pointed to My projects', async () => {
  const mounted = await mount({ draft: { owner: null, pending: { requestKey: 'guest-key', schemeCode: 'SC-6030', schemeRevision: 1 } } })
  try {
    assert.match(mounted.container.textContent, /您登录前提交的申请尚未确认受理结果/)
    assert.ok([...mounted.container.querySelectorAll('a')].some(link => link.getAttribute('href') === '/projects'))
    assert.equal(mounted.container.querySelector('#exhibition').value, '')
    assert.equal(mounted.container.querySelector('fieldset').disabled, false)
    assert.equal(posts(mounted).length, 0)
  } finally { await mounted.close() }
})
test('quote: a failed context read offers an in-page retry and keeps the form', async () => {
  const mounted = await mount({ context: attempt => { if (attempt === 1) throw new Error('network down') } })
  try {
    assert.match(mounted.container.textContent, /方案资料读取失败/)
    assert.equal(submitButton(mounted.container).disabled, true)
    buttonByText(mounted.container, '重新读取方案资料').click(); await settle()
    assert.doesNotMatch(mounted.container.textContent, /方案资料读取失败/)
    assert.equal(buttonByText(mounted.container, '重新读取方案资料'), undefined)
    assert.equal(mounted.container.querySelector('#exhibition').value, validForm.exhibitionName)
    await submit(mounted); assert.equal(posts(mounted).length, 1)
    assert.match(mounted.container.textContent, /申请已受理/)
  } finally { await mounted.close() }
})
for (const scenario of [
  { name: 'an unavailable scheme', options: { context: () => { throw httpFailure(409, 'SCHEME_UNAVAILABLE') } }, message: /方案或选定效果已变化/ },
  { name: 'a theme job that no longer exists', options: { query: '?themeJobId=theme-missing', failures: { '/api/v1/client/scheme-theme-jobs/theme-missing': httpFailure(404) } }, message: /主题结果不可用/ },
]) {
  test(`quote: ${scenario.name} shows its own reason without a pointless retry`, async () => {
    const mounted = await mount(scenario.options)
    try {
      assert.match(mounted.container.textContent, scenario.message)
      assert.doesNotMatch(mounted.container.textContent, /方案资料读取失败/)
      assert.equal(buttonByText(mounted.container, '重新读取方案资料'), undefined)
      assert.equal(submitButton(mounted.container).disabled, true)
    } finally { await mounted.close() }
  })
}
test('quote: a complete four-side artwork is shown as attached, not as pending', async () => {
  const artworkJob = { jobId: 'artwork-1', deliveryStatus: 'ready', schemeCode: 'SC-6030', themeSelection: { themeJobId: 'theme-1', resultId: 'result-1', selectionRevision: 2 } }
  let mounted = await mount({ themeJob: themeJob(null), artworkJob, query: '?themeJobId=theme-1&artworkJobId=artwork-1' })
  try {
    assert.match(mounted.container.textContent, /已附带您生成的完整四面素材/)
    assert.doesNotMatch(mounted.container.textContent, /主题平面素材尚待补充/)
    await submit(mounted); assert.equal(posts(mounted)[0].body.artworkJobId, 'artwork-1')
  } finally { await mounted.close() }
  mounted = await mount({ themeJob: themeJob(null), query: '?themeJobId=theme-1' })
  try {
    assert.match(mounted.container.textContent, /主题平面素材尚待补充/)
    assert.doesNotMatch(mounted.container.textContent, /已附带您生成的完整四面素材/)
  } finally { await mounted.close() }
})
for (const scenario of [
  { name: 'zero budget', form: { amount: '0' }, field: '#budget', errorId: 'request-budget-error', fix: '30000.5', message: '请填写大于 0 的材料预算，最多 6 位小数。' },
  { name: 'blank exhibition name', form: { exhibitionName: '   ' }, field: '#exhibition', errorId: 'request-exhibition-error', fix: '上海测试展', message: '请填写展会名称。' },
  { name: 'blank contact name', form: { contactName: ' ' }, field: '#contact', errorId: 'request-contact-name-error', fix: '王测试', message: '请填写联系人。' },
  { name: 'company without a name', form: { customerType: 'company', company: ' ' }, field: '#company', errorId: 'request-company-error', fix: '示例公司', message: '客户类型为企业时，请填写企业名称。' },
  { name: 'invalid phone', form: { phone: 'call me' }, field: '#phone', errorId: 'request-contact-error', fix: '+86 (21) 5555-0000', message: '电话格式不正确，请填写 7–15 位数字，可包含 +、空格、括号或短横线。' },
  { name: 'invalid email', form: { email: 'not-an-email' }, field: '#email', errorId: 'request-contact-error', fix: 'test@example.com', message: '邮箱格式不正确。' },
  { name: 'missing city', form: { city: '' }, field: '#city', errorId: 'request-city-error', message: '请选择城市。' },
]) {
  test(`quote: ${scenario.name} is blocked locally with a focused field error`, async () => {
    const mounted = await mount({ form: scenario.form })
    try {
      await submit(mounted)
      const field = error(mounted.container, scenario.field, scenario.errorId)
      assertSameNode(document.activeElement, field, 'document.activeElement vs field')
      assert.equal(mounted.container.querySelector(`#${scenario.errorId}`).textContent, scenario.message)
      assert.equal(posts(mounted).length, 0)
      if (!scenario.fix) return
      input(mounted.container, scenario.field, scenario.fix); await settle()
      assertNoNode(mounted.container.querySelector(`#${scenario.errorId}`), 'field error after repair')
      await submit(mounted); assert.equal(posts(mounted).length, 1)
    } finally { await mounted.close() }
  })
}
async function choose(container, selector, label) {
  container.querySelector(selector).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await nextTick(); await nextTick()
  const target = [...document.querySelectorAll('[role="option"]')].find(option => option.textContent.trim() === label)
  assert.ok(target, `Option not found: ${label}`)
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await new Promise(resolve => setTimeout(resolve, 0)); await settle()
}
test('quote: failed country and city lists can be reloaded in place', async () => {
  const reads = { countries: 0, cities: 0 }
  const mounted = await mount({ dictionary: async path => {
    const kind = path.endsWith('queryCountries') ? 'countries' : 'cities'
    if (++reads[kind] === 1) throw new Error('timeout')
    return { data: kind === 'countries' ? [{ dictKey: 'CN', dictValue: '中国' }] : [{ dictKey: 'SH', dictValue: '上海' }] }
  } })
  try {
    assert.match(mounted.container.textContent, /国家列表加载失败/)
    assert.match(mounted.container.textContent, /城市列表加载失败/)
    for (const retry of [...mounted.container.querySelectorAll('button')].filter(button => button.textContent.trim() === '重新加载')) retry.click()
    await settle()
    assert.doesNotMatch(mounted.container.textContent, /列表加载失败/)
    assert.deepEqual(reads, { countries: 2, cities: 2 })
    await submit(mounted); assert.equal(posts(mounted).length, 1)
  } finally { await mounted.close() }
})
test('quote: switching country discards the late city response of the previous country', async () => {
  let releaseChina
  const mounted = await mount({ dictionary: async (path, options) => {
    if (path.endsWith('queryCountries')) return { data: [{ dictKey: 'CN', dictValue: '中国' }, { dictKey: 'US', dictValue: '美国' }] }
    if (options.query.countryCode === 'CN') return new Promise(resolve => { releaseChina = () => resolve({ data: [{ dictKey: 'SH', dictValue: '上海' }] }) })
    return { data: [{ dictKey: 'NY', dictValue: 'New York' }] }
  } })
  try {
    await choose(mounted.container, '#country', 'US · 美国')
    releaseChina(); await settle()
    assert.equal(mounted.container.querySelector('#city').disabled, false)
    await choose(mounted.container, '#city', 'New York')
    await submit(mounted); assert.equal(posts(mounted).length, 1)
    assert.equal(posts(mounted)[0].body.exhibition.countryCode, 'US')
    assert.equal(posts(mounted)[0].body.exhibition.city, 'New York')
  } finally { await mounted.close() }
})

for (const [reason, message, changed] of [
  ['DRAWING_REVISION_CHANGED', /方案资料已更新/, true],
  ['ARTWORK_REVISION_CHANGED', /方案资料已更新/, true],
  ['BOM_REVISION_CHANGED', /清单已更新/, true],
  ['THEME_SELECTION_CHANGED', /主题选择已更新/, true],
  ['DESIGN_RECORD_CONFLICT', /设计或清单已更新/, true],
  ['IDEMPOTENCY_CONFLICT', /核实原提交结果/, false],
  ['UNKNOWN', /申请提交失败/, false],
]) {
  test('quote: ' + reason + ' refreshes only changed materials', async () => {
    const mounted = await mount({ respond() { throw httpFailure(409, reason) } })
    try {
      await submit(mounted)
      assert.match(mounted.container.textContent, message)
      assert.equal(!!buttonByText(mounted.container, '刷新资料并重新确认'), changed)
      assert.equal(submitButton(mounted.container).disabled, changed)
      assert.equal(posts(mounted).length, 1)
      assert.equal(mounted.calls.filter(call => call.path.endsWith('/quote-context')).length, 1)
    } finally { await mounted.close() }
  })
}
for (const guest of [false, true]) {
  test('quote: known first rate limit allows edits, guest=' + guest, async () => {
    const mounted = await mount({ ...(guest ? { auth: { isLoggedIn: false, currentUser: null }, draft: { owner: null } } : {}),
      respond() { throw httpFailure(429, 'RATE_LIMITED') } })
    try {
      await submit(mounted)
      assert.match(mounted.container.textContent, /提交过于频繁，请稍后再提交/)
      assert.equal(mounted.container.querySelector('fieldset').disabled, false)
      assert.equal(draftOf(false).pending, null)
    } finally { await mounted.close() }
  })
}
test('quote: pending and receipt restore without context, previews or jobs, preserving the attached artwork', async () => {
  const artworkJob = { jobId: 'artwork-1', deliveryStatus: 'ready', schemeCode: 'SC-6030', themeSelection: { themeJobId: 'theme-1', resultId: 'result-1', selectionRevision: 2 } }
  const options = { themeJob: themeJob(null), artworkJob, query: '?themeJobId=theme-1&artworkJobId=artwork-1' }
  let mounted = await mount({ ...options, respond() { throw httpFailure(408) } })
  const reads = () => mounted.calls.filter(call => call.method === 'GET' && /schemes|scheme-theme-jobs|scheme-artwork-jobs/.test(call.path)).length
  try {
    assert.equal(reads(), 4)
    await submit(mounted)
    const original = posts(mounted)[0].body
    await mounted.close()
    mounted = await mount({ ...options, restore: true, respond(attempt) { if (attempt === 1) throw httpFailure(429, 'RATE_LIMITED') } })
    assert.equal(reads(), 0)
    await submit(mounted)
    assert.match(mounted.container.textContent, /原申请的受理结果仍未确认/)
    assert.equal(mounted.container.querySelector('fieldset').disabled, true)
    await submit(mounted)
    assert.deepEqual(posts(mounted).map(post => post.body), [original, original])
    assert.equal(reads(), 0)
    await mounted.close()
    mounted = await mount({ ...options, restore: true })
    assert.equal(reads(), 0)
    assert.match(mounted.container.textContent, /四面素材已固定到项目/)
    buttonByText(mounted.container, '填写另一份申请').click()
    await settle()
    assert.equal(reads(), 4)
  } finally { await mounted.close() }
})
test('quote: a rejected restored submission reloads the editable context', async () => {
  let mounted = await mount({ respond() { throw new Error('timeout') } })
  try {
    await submit(mounted)
    const original = posts(mounted)[0].body
    await mounted.close()
    mounted = await mount({ restore: true, respond() { throw httpFailure(400) } })
    await submit(mounted)
    assert.deepEqual(posts(mounted)[0].body, original)
    assert.equal(mounted.calls.filter(call => call.path.endsWith('/quote-context')).length, 1)
    assert.equal(mounted.container.querySelector('fieldset').disabled, false)
    assert.match(mounted.container.textContent, /请核对日期/)
  } finally { await mounted.close() }
})
test('manual: old pending survives new handoff and account switch and replays once', async () => {
  let mounted = await mount({ manual: true, respond() { throw new Error('offline') } })
  try {
    await submit(mounted)
    const original = posts(mounted)[0].body
    const { pending, ...draft } = draftOf(true)
    assert.deepEqual(pending, original)
    assert.equal('pendingManual' in draft, false)
    await mounted.close()
    sessionStorage.setItem(draftKey(true), JSON.stringify({ ...draft, pending: null, pendingManual: pending }))
    writeManualHandoff({ originalDescription: '新需求', confirmedRequirements: emptyRequirement(), unresolvedQuestions: [] }, { owner: 'other', name: '新客户', contact: 'another@example.com' })
    mounted = await mount({ manual: true, restore: true, auth: { isLoggedIn: true, currentUser: { ...user, id: 'other' } } })
    assert.equal(mounted.container.querySelector('#request-description').value, '新需求')
    input(mounted.container, '#notes', '另一个账号'); await settle()
    assert.deepEqual(draftOf(true).pendingManual, original)
    await mounted.close()
    mounted = await mount({ manual: true, restore: true })
    await submit(mounted)
    assert.deepEqual(posts(mounted)[0].body, original)
    assert.equal('pendingManual' in draftOf(true), false)
  } finally { await mounted.close() }
})

const { useRequestDraft } = await server.ssrLoadModule('/src/features/quote-request/useRequestDraft.ts')
for (const [source, fields] of [
  ['scheme', { schemeCode: 'SC-6030', schemeRevision: 1 }],
  ['manual', { entryPoint: 'matching_results', originalDescription: '测试', confirmedRequirements: emptyRequirement() }],
  ['design', { designId: 'design-1', expectedRevision: 1, confirmationToken: 'revision-1', bomVersionId: 'bom-1', confirmed: true }],
]) {
  test(source + ': draft isolation, malformed pending and unavailable storage', async () => {
    sessionStorage.clear()
    const keyFor = owner => source === 'design' ? 'booth:design-quote:' + owner + ':design-1:1' : 'test-draft:' + source
    const key = keyFor(user.id)
    const pending = { requestKey: 'request-1', ...fields }
    const draft = useRequestDraft(source, key, user)
    draft.pending.value = pending
    assert.equal(draft.persist(), true)
    assert.deepEqual(useRequestDraft(source, key, user).pending.value, pending)
    const other = useRequestDraft(source, keyFor('other'), { ...user, id: 'other' })
    assert.equal(other.pending.value, null)
    assert.equal(other.persist(), true)
    assert.deepEqual(useRequestDraft(source, key, user).pending.value, pending)
    sessionStorage.setItem(key, JSON.stringify({ owner: user.id, form: validForm, pending: { requestKey: 'broken' } }))
    assert.equal(useRequestDraft(source, key, user).pending.value, null)
    assert.equal(sessionStorage.getItem(key), null)
    await withStorage({ getItem: storageFailure, setItem: storageFailure, removeItem: storageFailure }, async () => {
      const inMemory = useRequestDraft(source, key, user)
      inMemory.pending.value = pending
      assert.equal(inMemory.persist(), false)
      assert.deepEqual(inMemory.pending.value, pending)
    })
  })
}
