import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { compileScript, parse, registerTS } from '@vue/compiler-sfc'
import { Window } from 'happy-dom'
import ts from 'typescript'
import { createServer, transformWithEsbuild } from 'vite'

const window = new Window({ url: 'http://localhost/' })
for (const name of ['window', 'document', 'navigator', 'history', 'localStorage', 'sessionStorage', 'Document', 'DocumentFragment', 'ShadowRoot', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLAnchorElement', 'HTMLButtonElement', 'SVGElement', 'Node', 'NodeFilter', 'Event', 'CustomEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'FocusEvent', 'MutationObserver', 'ResizeObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? window : ['getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'].includes(name) ? window[name].bind(window) : window[name] })
}
Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (_, run) => run() } })
registerTS(() => ts)
const createTestServer = (quoteEnabled = true) => createServer({
  define: { 'import.meta.env.VITE_DESIGN_QUOTE_ENABLED': JSON.stringify(String(quoteEnabled)) },
  root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  resolve: { alias: {
    '@': fileURLToPath(new URL('../src', import.meta.url)),
    'vue-i18n': fileURLToPath(new URL('./mock-i18n.ts', import.meta.url)),
  } },
  plugins: [{
    name: 'design-bom-flow', enforce: 'pre',
    resolveId(id) {
      if (id === 'virtual:app') return '\0app'
      if (id.endsWith('/components/navbar/MainNavigation.vue')) return '\0layout'
      if (id.endsWith('/lib/api-client')) return '\0api'
      if (id.endsWith('/stores/auth')) return '\0auth'
      if (id === '@/components/ui/button') return '\0button'
    },
    load(id) {
      if (id === '\0app') return "export { createApp, h, nextTick, ref } from 'vue'; export { createRouter, createMemoryHistory, RouterView } from 'vue-router'"
      if (id === '\0layout') return "import { h } from 'vue'; export default { setup(_, { slots }) { return () => h('div', slots.default?.()) } }"
      if (id === '\0api') return "export const apiFetch = (...args) => globalThis.__designApi(...args); apiFetch.raw = apiFetch; export const lingtongPublicFetch = async path => ({ data: path.endsWith('queryCountries') ? [{ dictKey: 'CN', dictValue: '中国' }] : [{ dictKey: 'SH', dictValue: '上海' }] })"
      if (id === '\0auth') return "export const useAuthStore = () => ({ isLoggedIn: true, currentUser: { id: 'design-tester' } })"
      if (id === '\0button') return "import { h } from 'vue'; export const Button = { inheritAttrs: false, setup(props, { attrs, slots }) { return () => h('button', { ...attrs, ...props }, slots.default?.()) } }"
    },
    async transform(source, id) {
      if (!id.endsWith('.vue')) return
      const { descriptor } = parse(source, { filename: id })
      const script = compileScript(descriptor, { id, inlineTemplate: true, fs: {
        fileExists: path => { try { return statSync(path).isFile() } catch { return false } }, readFile: path => readFileSync(path, 'utf8'),
      } })
      return transformWithEsbuild(script.content, `${id}.ts`, { loader: 'ts' })
    },
  }],
})
const server = await createTestServer()
after(async () => { delete globalThis.__designApi; await server.close(); await window.happyDOM.close() })

test('disabled client keeps history links on old quote pages without requesting quote data', async t => {
  const disabled = await createTestServer(false)
  t.after(() => disabled.close())
  const { createApp, createRouter, createMemoryHistory } = await disabled.ssrLoadModule('virtual:app')
  const { default: page } = await disabled.ssrLoadModule('/src/pages/DesignQuote.vue')
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/design/:designId/quote', component: page },
    { path: '/projects', component: page }, { path: '/history/designs', component: page },
  ] })
  await router.push('/design/old/quote?revision=1')
  const calls = []
  globalThis.__designApi = async url => { calls.push(url); return { data: [] } }
  const root = document.createElement('div')
  const app = createApp(page)
  app.use(router).mount(root)
  t.after(() => app.unmount())
  assert.match(root.textContent, /自主设计询价暂未开放/)
  assert.ok(Boolean(root.querySelector('a[href="/projects"]')))
  assert.ok(Boolean(root.querySelector('a[href="/history/designs"]')))
  assert.equal(calls.some(url => url.includes('quote')), false)
})

test('editor settings open in a drawer on narrow screens and return inline on desktop', async t => {
  const { createApp, h, nextTick } = await server.ssrLoadModule('virtual:app')
  const { default: Surface } = await server.ssrLoadModule('/src/features/design/DesignControlSurface.vue')
  const root = document.createElement('div')
  document.body.append(root)
  const width = window.innerWidth
  window.happyDOM.setViewport({ width: 1280 })
  const app = createApp({ render: () => h(Surface, { title: '布局设置' }, () => h('div', { 'data-panel': '' }, '构件库')) })
  t.after(() => { app.unmount(); root.remove(); window.happyDOM.setViewport({ width }) })
  app.mount(root)
  await nextTick()
  assert.equal(root.querySelector('[data-panel]')?.textContent, '构件库')
  window.happyDOM.setViewport({ width: 375 })
  await nextTick()
  assert.equal(root.querySelector('button')?.textContent.trim(), '布局设置')
  root.querySelector('button').click()
  await nextTick()
  await nextTick()
  assert.equal(document.querySelector('[role=dialog] [data-panel]')?.textContent, '构件库')
  window.happyDOM.setViewport({ width: 1280 })
  await nextTick()
  assert.equal(root.querySelector('[data-panel]')?.textContent, '构件库')
  assert.equal(document.querySelectorAll('[role=dialog]').length, 0)
})

test('unconfirmed generated walls expose their bound top arches for editing', async t => {
  const { createApp, h, nextTick } = await server.ssrLoadModule('virtual:app')
  const { default: LayoutControls } = await server.ssrLoadModule('/src/features/design/DesignLayoutControls.vue')
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(LayoutControls, {
      width: 6,
      depth: 3,
      height: 2.5,
      wings: 'both',
      stations: 6,
      entities: [{
        id: 'generated-wall-0', name: '识别后墙', kind: 'wall', x: 0, y: 0,
        width: 5952, depth: 62, movable: true, unconfirmed: true,
        arches: [{ span: 496, reach: 992, offset: 0, side: 1 }],
      }],
      selected: {
        id: 'generated-wall-0', name: '识别后墙', kind: 'wall', x: 0, y: 0,
        width: 5952, depth: 62, movable: true, unconfirmed: true,
        arches: [{ span: 496, reach: 992, offset: 0, side: 1 }],
      },
      checks: [],
      summary: '',
      activeTab: 'layout',
      brief: { theme: '', decor: '' },
    }),
  })
  app.mount(root)
  t.after(() => { app.unmount(); root.remove() })
  await nextTick()
  assert.ok(root.textContent.includes('单端拱带（1）'))
  assert.ok(Boolean(root.querySelector('[aria-label="移除拱带 1"]')))
})

test('unconfirmed structure requires valid FS62 dimensions before confirmation', async t => {
  const { createApp, h, nextTick } = await server.ssrLoadModule('virtual:app')
  const { default: LayoutControls } = await server.ssrLoadModule('/src/features/design/DesignLayoutControls.vue')
  const wall = {
    id: 'generated-wall-0', name: '识别后墙', kind: 'wall', x: 0, y: 0,
    width: 5952, depth: 62, movable: true, unconfirmed: true,
  }
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(LayoutControls, {
    width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6,
    entities: [wall], selected: wall, checks: ['墙长 6000 mm，来源及现场尺寸待复核。'], summary: '',
    activeTab: 'layout', brief: { theme: '', decor: '' },
  }) })
  app.mount(root)
  t.after(() => { app.unmount(); root.remove() })
  await nextTick()
  const confirm = [...root.querySelectorAll('button')].find(button => button.textContent.includes('确认构件信息'))
  assert.ok(Boolean(confirm))
  assert.equal(confirm.disabled, true)
  assert.ok(root.textContent.includes('我已核对构件位置、尺寸和规格'))
  assert.equal(confirm.disabled, true)
  const acknowledgement = root.querySelector('.design-review-acknowledgement input')
  acknowledgement.click()
  await nextTick()
  assert.equal(confirm.disabled, false)
})

test('arch reach beyond the booth boundary blocks render generation and explains the invalid wall', async t => {
  const { createApp, h, nextTick } = await server.ssrLoadModule('virtual:app')
  const { default: LayoutControls } = await server.ssrLoadModule('/src/features/design/DesignLayoutControls.vue')
  const wall = {
    id: 'rear-wall', name: '连续主背墙', kind: 'wall', x: 48, y: 2938,
    width: 5952, depth: 62, angle: 0, movable: true,
    unconfirmed: true,
    arches: [{ span: 496, reach: 2976, offset: 0, side: 1 }],
  }
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(LayoutControls, {
    width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6,
    entities: [wall], selected: wall, checks: [], summary: '',
    activeTab: 'art', brief: { theme: '', decor: '' },
  }) })
  app.mount(root)
  t.after(() => { app.unmount(); root.remove() })
  await nextTick()
  const generateButton = [...root.querySelectorAll('button')].find(button => button.textContent.includes('生成效果图'))
  assert.ok(Boolean(generateButton))
  assert.equal(generateButton.disabled, true)
  assert.ok(root.textContent.includes('连续主背墙上的顶部造型超出展位边界'))
})

test('fixture thumbnail refreshes once without changing the selected model', async t => {
  const { createApp, h, nextTick } = await server.ssrLoadModule('virtual:app')
  const { default: Controls } = await server.ssrLoadModule('/src/features/design/DesignLayoutControls.vue')
  const model = { id: 'counter', kind: 'counter', name: 'LT-JDT20', width: 1033, depth: 331, height: 1020, group: '公司展具', thumbnail: '/old.webp' }
  const fixture = { ...model, id: 'item', kind: 'fixture', fixtureKind: model.kind, modelId: model.id, x: 0, y: 0 }
  let requests = 0
  globalThis.__designApi = async () => {
    requests++
    return { code: 0, data: { models: [{ ...model, thumbnail: '/new.webp' }] } }
  }
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(Controls, {
    width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6,
    entities: [fixture], selected: fixture, checks: [], summary: '', activeTab: 'layout',
    brief: { theme: '', decor: '' }, fixtureModels: [model], fixtureModelsState: 'ready',
  }) })
  app.mount(root)
  t.after(() => { app.unmount(); root.remove(); delete globalThis.__designApi })
  await nextTick()
  const image = () => root.querySelector('.design-fixture-thumb--selected')
  assert.equal(image()?.getAttribute('src'), '/old.webp')
  image().dispatchEvent(new window.Event('error'))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(image()?.getAttribute('src'), '/new.webp')
  image().dispatchEvent(new window.Event('error'))
  await nextTick()
  assert.equal(requests, 1)
  assert.equal(Boolean(image()), false)
  assert.ok(root.querySelector('.design-fixture-selected-value').textContent.includes(model.name))
})

test('over-height fixture blocks entry to artwork design and explains how to recover', async t => {
  const { createApp, h, nextTick } = await server.ssrLoadModule('virtual:app')
  const { default: LayoutControls } = await server.ssrLoadModule('/src/features/design/DesignLayoutControls.vue')
  const fixture = {
    id: 'fixture-1', name: '后墙产品陈列架', kind: 'fixture', x: 4330, y: 2330,
    width: 1116, depth: 376, height: 2980, movable: true, modelId: 'dz-11', fixtureKind: 'display',
  }
  const root = document.createElement('div')
  document.body.append(root)
  const requestedTabs = []
  const app = createApp({ render: () => h(LayoutControls, {
    width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6,
    entities: [{ id: 'rear-wall', name: '后墙', kind: 'wall', x: 0, y: 0, width: 6000, depth: 62 }, fixture],
    selected: null, checks: [], summary: '', activeTab: 'layout', brief: { theme: '', decor: '' },
    fixtureModels: [{ id: 'dz-11', kind: 'display', name: 'DZ-11', width: 1116, depth: 376, height: 2980, group: '公司展具' }],
    fixtureModelsState: 'ready',
    'onUpdate:activeTab': value => requestedTabs.push(value),
  }) })
  app.mount(root)
  t.after(() => { app.unmount(); root.remove() })
  await nextTick()
  const artButton = [...root.querySelectorAll('button')].find(button => button.textContent.includes('画面设计'))
  artButton.click()
  assert.equal(root.querySelectorAll('.design-control-panel [role=tab]').length, 4)
  await nextTick()
  assert.deepEqual(requestedTabs, [])
  assert.ok(root.textContent.includes('请更换符合限高的展具型号或提高场馆限高，再进入画面设计。'))
})

function createCanvasPointer(t, coordinates = (clientX, clientY) => ({ clientX, clientY })) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  return (target, type, x, y) => {
    // Vue timestamps the event during SVG capture and skips target listeners
    // attached in the same millisecond, including newly rendered handles.
    t.mock.timers.tick(1)
    target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, pointerId: 1, ...coordinates(x, y) }))
  }
}

test('plan rotation snaps on drag, commits once, cancels and steps all three kinds', async t => {
  const { createApp, h, nextTick, ref } = await server.ssrLoadModule('virtual:app')
  const { default: Canvas } = await server.ssrLoadModule('/src/features/design/DesignPlanCanvas.vue')
  const pointer = createCanvasPointer(t)
  const item = ref(null)
  const rotations = []
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(Canvas, {
    widthMm: 6000, depthMm: 3000, entities: [item.value], selectedId: 'item', entrance: 'bottom',
    onRotate: next => { rotations.push(next.angle); item.value = next },
  }) })
  t.after(() => { app.unmount(); root.remove() })
  item.value = { id: 'item', name: '门', kind: 'door', x: 2504, y: 1469, width: 992, depth: 62, angle: 0 }
  app.mount(root)
  const svg = root.querySelector('svg')
  svg.getScreenCTM = () => ({ inverse: () => ({}) })
  svg.createSVGPoint = () => ({ matrixTransform() { return this } })
  svg.setPointerCapture = () => {}
  svg.hasPointerCapture = () => false
  for (const kind of ['door', 'wall', 'fixture']) {
    item.value = { ...item.value, kind, width: 992, depth: 62, x: 2504, y: 1469, angle: 0 }
    await nextTick()
    rotations.length = 0
    const handle = root.querySelector('.design-plan-rotate')
    pointer(handle, 'pointerdown', 600, 290)
    pointer(svg, 'pointermove', 580, 350)
    await nextTick()
    assert.match(root.querySelector('.design-plan-entity').getAttribute('transform'), /rotate\(45\)/)
    pointer(svg, 'pointercancel', 580, 350)
    assert.deepEqual(rotations, [])
    pointer(handle, 'pointerdown', 600, 290)
    pointer(svg, 'pointermove', 580, 350)
    pointer(svg, 'pointermove', 505, 390)
    pointer(svg, 'pointerup', 505, 390)
    await nextTick()
    assert.deepEqual(rotations, [90])
    assert.equal(item.value.width, kind === 'wall' ? 62 : 992)
    pointer(handle, 'pointerdown', 500, 390)
    pointer(svg, 'pointerup', 500, 390)
    assert.deepEqual(rotations, [90, 135])
    assert.equal(item.value.width, 992)
  }
})

test('wall end handles resize independently at every 45 degree step without rotating or snapping to distant walls', async t => {
  const { createApp, h, nextTick, ref } = await server.ssrLoadModule('virtual:app')
  const { default: Canvas } = await server.ssrLoadModule('/src/features/design/DesignPlanCanvas.vue')
  const { footprint, rotateEntity } = await server.ssrLoadModule('/src/features/design/placement-geometry.ts')
  const pointer = createCanvasPointer(t)
  const initial = { id: 'wall', name: '墙', kind: 'wall', x: 2504, y: 1469, width: 992, depth: 62, angle: 0 }
  const wall = ref(initial)
  const rear = { ...initial, id: 'rear', y: 2800 }
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(Canvas, {
    widthMm: 6000, depthMm: 3000, entities: [wall.value, rear], selectedId: 'wall', entrance: 'bottom',
    onResizeWall: patch => Object.assign(wall.value, patch),
    onRotate: () => assert.fail('resize triggered rotation'),
  }) })
  app.mount(root)
  t.after(() => { app.unmount(); root.remove() })
  const svg = root.querySelector('svg')
  svg.getScreenCTM = () => ({ inverse: () => ({}) })
  svg.createSVGPoint = () => ({ matrixTransform() { return this } })
  svg.setPointerCapture = () => {}
  svg.hasPointerCapture = () => false
  for (let angle = 0; angle < 360; angle += 45) {
    for (const side of [-1, 1]) {
      wall.value = rotateEntity(initial, angle, 6000, 3000)
      await nextTick()
      const ends = root.querySelectorAll('.design-plan-wall-resize')
      assert.equal(ends.length, 2)
      const dx = side * Math.cos(angle * Math.PI / 180)
      const dy = side * Math.sin(angle * Math.PI / 180)
      const before = footprint(wall.value)
      const step = 496 * 820 / 6000
      pointer(ends[side === -1 ? 0 : 1], 'pointerdown', 500 + dx * step, 290 + dy * step)
      pointer(svg, 'pointermove', 500 + dx * step * 2, 290 + dy * step * 2)
      await nextTick()
      assert.equal(Math.max(wall.value.width, wall.value.depth), 1488)
      const after = footprint(wall.value)
      assert.ok(Math.abs(after.cx - before.cx - dx * 248) <= 0.51)
      assert.ok(Math.abs(after.cy - before.cy + dy * 248) <= 0.51)
      pointer(svg, 'pointermove', 500, 290)
      pointer(svg, 'pointerup', 500, 290)
      assert.equal(Math.max(wall.value.width, wall.value.depth), 496)
      assert.equal(wall.value.angle, angle)
    }
  }
})

test('diagonal walls use their actual outline for collisions and stay inside the booth', async () => {
  const { entitiesOverlap, rotateEntity, footprint } = await server.ssrLoadModule('/src/features/design/placement-geometry.ts')
  const wall = { id: 'a', kind: 'wall', x: 0, y: 0, width: 992, depth: 62 }
  const diagonal = rotateEntity(wall, 45, 1000, 1000)
  const bounds = footprint(diagonal)
  assert.equal(diagonal.y, 0)
  assert.ok(diagonal.x + bounds.width <= 1000)
  const box = { kind: 'fixture', x: diagonal.x, y: 0, width: 100, depth: 100 }
  assert.equal(entitiesOverlap(diagonal, box), false)
  assert.equal(entitiesOverlap(diagonal, { ...box, x: bounds.cx, y: bounds.cy }), true)
  assert.equal(rotateEntity(wall, 45, 1000, 500), null)
})

test('top arches move along the wall and resize in stock modules without crossing the booth boundary', async t => {
  const { createApp, h, nextTick, ref } = await server.ssrLoadModule('virtual:app')
  const { default: PlanCanvas } = await server.ssrLoadModule('/src/features/design/DesignPlanCanvas.vue')
  const scale = 820 / 6000
  const pointer = createCanvasPointer(t, (x, y) => ({ clientX: 90 + x * scale, clientY: 85 + y * scale }))
  const wall = ref({
    id: 'right-wall', name: '右侧墙', kind: 'wall', x: 5938, y: 24,
    width: 62, depth: 2976, angle: 90,
    arches: [{ span: 496, reach: 3968, offset: 0, side: 1 }],
  })
  const selectedArch = ref(null)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(PlanCanvas, {
    widthMm: 6000, depthMm: 3000, entities: [wall.value], selectedId: null,
    selectedArch: selectedArch.value, entrance: 'bottom',
    onSelectArch: selection => { selectedArch.value = selection },
    onUpdateArch: ({ index, patch }) => Object.assign(wall.value.arches[index], patch),
    onMove: () => assert.fail('Dragging an arch must not move its host wall'),
  }) })
  app.mount(root)
  t.after(() => { app.unmount(); root.remove() })
  await nextTick()
  const svg = root.querySelector('svg')
  svg.getScreenCTM = () => ({ inverse: () => ({}) })
  svg.createSVGPoint = () => ({ matrixTransform() { return this } })
  svg.setPointerCapture = () => {}
  svg.hasPointerCapture = () => false
  const arch = root.querySelector('[aria-label="右侧墙顶部造型 1"]')
  pointer(arch, 'pointerdown', 5500, 248)
  pointer(svg, 'pointermove', 4500, 748)
  pointer(svg, 'pointerup', 4500, 748)
  await nextTick()
  assert.equal(arch.getAttribute('aria-pressed'), 'true')
  assert.equal(root.querySelectorAll('.design-plan-arch-handle').length, 2)
  assert.deepEqual(wall.value.arches[0], { span: 496, reach: 3968, offset: 496, side: 1 })

  pointer(root.querySelector('.design-plan-arch-handle--span'), 'pointerdown', 3954, 992)
  pointer(svg, 'pointermove', 3954, 2200)
  pointer(svg, 'pointerup', 3954, 2200)
  await nextTick()
  assert.equal(wall.value.arches[0].span, 992)

  pointer(root.querySelector('.design-plan-arch-handle--reach'), 'pointerdown', 1970, 992)
  pointer(svg, 'pointermove', 2500, 992)
  assert.equal(wall.value.arches[0].reach, 3472)
  pointer(svg, 'pointermove', -2000, 992)
  pointer(svg, 'pointerup', -2000, 992)
  assert.equal(wall.value.arches[0].reach, 3968)

  pointer(arch, 'pointerdown', 5500, 992)
  pointer(svg, 'pointermove', 5500, 5000)
  pointer(svg, 'pointerup', 5500, 5000)
  assert.equal(wall.value.arches[0].offset, 1984)
})

test('clicking a plan entity renders its selection highlight and marks pointer focus on the canvas', async t => {
  const { createApp, h, nextTick, ref } = await server.ssrLoadModule('virtual:app')
  const { default: PlanCanvas } = await server.ssrLoadModule('/src/features/design/DesignPlanCanvas.vue')
  const fixture = {
    id: 'fixture-1', name: '中央产品展示台', kind: 'fixture', x: 1000, y: 1000,
    width: 1200, depth: 560, movable: true,
  }
  const pointer = createCanvasPointer(t)
  const selectedId = ref(null)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(PlanCanvas, {
    widthMm: 4000, depthMm: 3000, entities: [fixture], selectedId: selectedId.value,
    selectedArch: null, entrance: 'bottom',
    onSelect: id => { selectedId.value = id },
  }) })
  app.mount(root)
  t.after(() => { app.unmount(); root.remove() })
  await nextTick()

  const svg = root.querySelector('svg.design-plan-svg')
  svg.getScreenCTM = () => ({ inverse: () => ({}) })
  svg.createSVGPoint = () => ({ matrixTransform() { return this } })
  svg.setPointerCapture = () => {}
  svg.hasPointerCapture = () => false

  assert.equal(root.querySelector('.design-plan-entity__selection'), null)
  const entityGroup = root.querySelector('.design-plan-entity')
  pointer(entityGroup, 'pointerdown', 200, 200)
  await nextTick()

  assert.equal(selectedId.value, 'fixture-1')
  assert.ok(entityGroup.classList.contains('is-selected'))
  assert.ok(Boolean(entityGroup.querySelector('.design-plan-entity__selection')))
  assert.ok(svg.classList.contains('is-pointer-focus'))

  svg.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
  await nextTick()
  assert.equal(svg.classList.contains('is-pointer-focus'), false)
})

test('a separately loaded layout module injects the parent design session', async t => {
  const { createApp, createRouter, createMemoryHistory, h } = await server.ssrLoadModule('virtual:app')
  const { provideDesign } = await server.ssrLoadModule('/src/features/design/design.ts')
  const { useDesign } = await server.ssrLoadModule('/src/features/design/design.ts?layout')
  let parent, child
  const Layout = { setup() {
    child = useDesign()
    return () => null
  } }
  const app = createApp({ setup() {
    parent = provideDesign()
    return () => h(Layout)
  } })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: Layout }] })
  await router.push('/')
  app.use(router)
  app.mount(document.createElement('div'))
  t.after(() => app.unmount())
  assert.ok(child && child === parent)
})

test('generated drafts autosave in order, recover offline edits and reject stale tabs', async t => {
  const { createApp, createRouter, createMemoryHistory, nextTick } = await server.ssrLoadModule('virtual:app')
  const { provideDesign } = await server.ssrLoadModule('/src/features/design/design.ts')
  const id = 'generated-draft'
  const key = 'fs62.draft.v3.design-tester.' + id
  const job = { jobId: 'layout-one', status: 'generating', result: null }
  const remote = {
    designId: id, conceptJobId: 'concept-one', revision: 2, updatedAt: new Date().toISOString(),
    generationInput: { width: 7, depth: 4, height: 3.2, storageCorner: '' }, layoutJob: job,
  }
  let offline = false
  let editable = true
  let hold
  const writes = []
  globalThis.__designApi = async (url, options) => {
    assert.equal(url, '/api/v1/client/design/drafts/' + id)
    if (options.method === 'PATCH') {
      writes.push(options.body)
      if (!editable) throw Object.assign(new Error(), { data: { error: { reason: 'DESIGN_DRAFT_NOT_EDITABLE' } } })
      if (offline) throw new Error('offline')
      if (hold) await hold.promise
      if (options.body.revision !== remote.revision) {
        throw Object.assign(new Error(), { statusCode: 409, data: { error: { reason: 'DESIGN_DRAFT_CONFLICT' } } })
      }
      remote.draft = options.body.draft
      remote.revision++
      remote.updatedAt = new Date().toISOString()
    }
    return { code: 0, data: structuredClone(remote) }
  }
  async function open(suffix = '') {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/editor/:designId', component: { render: () => null } }] })
    await router.push('/editor/' + id + suffix)
    let context
    const app = createApp({ setup() {
      context = provideDesign()
      return () => null
    } })
    app.use(router).mount(document.createElement('div'))
    t.after(() => app.unmount())
    await context.load(id)
    return context
  }
  t.after(() => { localStorage.removeItem(key); localStorage.removeItem('fs62.active.v3.design-tester') })
  for (const productSystemCode of [null, 'other']) {
    remote.productSystemCode = productSystemCode
    const unsupported = await open()
    assert.equal(unsupported.ready.value, false)
    assert.match(unsupported.error.value, /产品体系/)
    await assert.rejects(unsupported.sync())
    assert.equal(writes.length, 0)
  }
  remote.productSystemCode = 'fs62_fabric'
  const pending = await open('?generated=1')
  assert.equal(pending.ready.value, false)
  assert.match(pending.error.value, /正在生成/)
  assert.equal(localStorage.getItem(key), null)
  job.status = 'succeeded'
  job.result = {
    summary: '平面初稿', entrance: 'left', checks: ['复核墙长'],
    walls: [{ name: '识别后墙', x: 100, y: 900, width: 800, depth: 10 }],
    topStructures: [], fixtures: [], storageRooms: [],
  }
  const generated = await open('?generated=1')
  assert.equal(generated.ready.value, true)
  const draft = generated.session.draft
  assert.equal(draft.entities.length, 1)
  assert.equal(draft.entities[0].width, 11 * 496)
  assert.equal(draft.entities[0].depth, 62)
  assert.equal(draft.entities[0].unconfirmed, false)
  assert.equal(draft.entrance, 'left')
  assert.equal(draft.config.height, 3.2)
  const stale = await open()
  draft.brief.theme = '输入中'
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 200))
  draft.brief.theme = '保留手工修改'
  await nextTick()
  assert.equal(generated.synced.value, false)
  await new Promise(resolve => setTimeout(resolve, 650))
  assert.equal(writes.length, 0)
  await new Promise(resolve => setTimeout(resolve, 250))
  assert.equal(writes.length, 1)
  assert.equal(generated.synced.value, true)
  assert.equal(writes[0].revision, 2)
  assert.equal(writes[0].draft.layoutJobId, job.jobId)
  assert.equal(writes[0].layout.width, 7000)
  assert.equal(localStorage.getItem(key), null)
  const restored = await open()
  assert.equal(restored.session.draft.brief.theme, '保留手工修改')
  assert.equal(restored.session.conceptJobId, remote.conceptJobId)

  offline = true
  draft.brief.theme = '断网编辑'
  await assert.rejects(generated.sync())
  assert.equal(generated.synced.value, false)
  assert.ok(generated.error.value)
  assert.equal(draft.brief.theme, '断网编辑')
  assert.equal(remote.draft.brief.theme, '保留手工修改')
  offline = false
  hold = Promise.withResolvers()
  const retry = generated.sync()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(writes.length, 3)
  draft.brief.theme = '提交期间继续编辑'
  await nextTick()
  const flush = generated.sync()
  assert.equal(writes.length, 3)
  assert.equal(generated.synced.value, false)
  hold.resolve()
  await Promise.all([retry, flush])
  assert.deepEqual(writes.map(write => write.revision), [2, 3, 3, 4])
  assert.equal(writes[2].draft.brief.theme, '断网编辑')
  assert.equal(remote.draft.brief.theme, '提交期间继续编辑')
  assert.equal(generated.synced.value, true)
  assert.equal(generated.error.value, '')

  stale.session.draft.brief.theme = '旧标签页的修改'
  await assert.rejects(stale.sync())
  assert.equal(stale.blocked.value, true)
  assert.equal(stale.synced.value, false)
  assert.ok(stale.error.value)
  assert.equal(stale.session.draft.brief.theme, '旧标签页的修改')
  assert.equal(writes[4].revision, 2)
  await assert.rejects(stale.sync())
  assert.equal(writes.length, 5)
  assert.equal((await open()).session.draft.brief.theme, '提交期间继续编辑')
  // Committed geometry and confirmed images bypass text input debounce.
  const latest = await open()
  latest.session.draft.entities[0].x += 10
  await nextTick()
  assert.equal(writes.length, 6)
  await latest.sync()
  latest.session.draft.faces = { rear: { image: 'confirmed-image' } }
  await nextTick()
  assert.equal(writes.length, 7)
  await latest.sync()
  assert.equal(remote.draft.faces.rear.image, 'confirmed-image')
  editable = false
  latest.session.draft.brief.theme = '旧页面'
  await assert.rejects(latest.sync())
  assert.equal(latest.blocked.value, true)
  await assert.rejects(latest.sync())
  assert.equal(writes.length, 8)
  job.status = 'failed'
  const invalid = await open()
  assert.equal(invalid.ready.value, false)
  assert.match(invalid.error.value, /尚未生成/)
})

async function mountHistoryEditor(t, { invalidWall = false, quickSave = false } = {}) {
  const { createApp, createRouter, createMemoryHistory, h, nextTick, RouterView } = await server.ssrLoadModule('virtual:app')
  const { default: Editor } = await server.ssrLoadModule('/src/pages/Editor.vue')
  const { default: History } = await server.ssrLoadModule('/src/pages/History.vue')
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', alias: ['/design', '/history/matches', '/history/concepts', '/history/backgrounds', '/background'], component: { render: () => null } },
    { path: '/history/designs', component: History },
    { path: '/design/:designId/quote', name: 'DesignQuote', component: async () => (await server.ssrLoadModule('/src/pages/DesignQuote.vue')).default },
    { path: '/projects/:projectId?', component: async () => (await server.ssrLoadModule('/src/pages/Projects.vue')).default },
    { path: '/editor/:designId', name: 'Editor', component: Editor, meta: { section: 'design', titleKey: 'titles.designWorkbench' } },
  ] })
  const requests = []
  const saves = []
  const { templateEntities, toBomLayout } = await server.ssrLoadModule('/src/features/design/product-system.ts')
  const config = { width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6, carpet: 'gray', outer: true }
  const entities = templateEntities(config)
  if (invalidWall) entities[0].height = 2000
  const original = {
    productSystemCode: 'fs62_fabric', revision: 16,
    quoteState: 'ready',
    designId: crypto.randomUUID(), name: '历史方案', updatedAt: new Date().toISOString(),
    layout: toBomLayout(config, entities, []),
    draft: { config, entities, checks: [], entrance: 'bottom', summary: '', brief: { theme: '', decor: '' } },
  }
  const state = { consultations: [], current: null, edits: [], submissions: [], replacements: [], discards: [], conflict: false, failVersion: false }
  if (quickSave) {
    const plan = {
      summary: '平面初稿', entrance: 'left', checks: [],
      walls: [{ name: '识别后墙', x: 0, y: 0, width: 992, depth: 62 / 3 }],
      topStructures: [], fixtures: [], storageRooms: [],
    }
    Object.assign(original, { layout: null, draft: { plan }, generationInput: config, quoteState: 'review_layout' })
    state.current = { ...structuredClone(original), sourceType: 'concept', revision: 15,
      layoutJob: { jobId: 'layout-job', status: 'succeeded', result: plan } }
  }
  function conflict(reason) {
    throw Object.assign(new Error(reason), { statusCode: 409, data: { error: { reason } } })
  }
  function create(input) {
    state.current = {
      productSystemCode: 'fs62_fabric', referenceUrls: [], referenceAssetIds: [], ...input, designId: crypto.randomUUID(), revision: 1,
      updatedAt: new Date().toISOString(),
    }
    return { code: 0, data: structuredClone(state.current) }
  }
  globalThis.__designApi = async (url, options) => {
    const current = state.current
    const body = options?.body && JSON.parse(JSON.stringify(options.body))
    if (url.endsWith('/customer-service/conversations')) {
      state.consultations.push(body)
      return { code: 0, data: { conversation: { id: 'cs' }, contexts: [], agentsOnline: true } }
    }
    if (url.endsWith('/customer-service/messages')) return { code: 0, data: { items: [], hasMore: false } }
    if (url.includes('/design/records?')) {
      const items = quickSave && !state.submissions.length ? [] : [structuredClone(original)]
      return { code: 0, data: { items, total: items.length } }
    }
    if (url.endsWith('/drafts/browser')) return { code: 0, data: { ready: true } }
    if (url.endsWith('/records/' + original.designId + '/edit')) {
      assert.equal(options.method, 'POST')
      state.edits.push(body)
      return create({ ...structuredClone(original), sourceType: 'history', sourceDesignId: original.designId })
    }
    if (url.endsWith('/drafts')) {
      if (current) conflict('DESIGN_DRAFT_EXISTS')
      return create(body)
    }
    if (url.endsWith('/drafts/current')) return { code: 0, data: structuredClone(current) }
    if (url.endsWith('/drafts/replace')) {
      state.replacements.push(body)
      if (state.failReplace) throw new Error('offline')
      return create(body.next)
    }
    if (url.includes('/design/drafts/')) {
      assert.ok(current && url.includes('/drafts/' + current.designId), url)
      if (options.method === 'PATCH') {
        assert.equal(body.revision, current.revision)
        Object.assign(current, body, { revision: current.revision + 1 })
      }
      if (url.endsWith('/save')) {
        assert.equal(options.method, 'POST')
        state.submissions.push(body)
        if (body.target === 'update' && state.conflict) conflict('DESIGN_RECORD_CONFLICT')
        state.current = null
        if (body.target === 'update') Object.assign(original, { revision: 17, layout: current.layout, quoteState: 'recalculate' })
        return { code: 0, data: { designId: body.target === 'update' ? original.designId : current.designId, revision: quickSave ? original.revision : 17 } }
      }
      if (url.endsWith('/discard')) {
        assert.equal(options.method, 'POST')
        state.discards.push(body)
        state.current = null
        return { code: 0, data: { designId: current.designId } }
      }
      return { code: 0, data: structuredClone(current) }
    }
    if (url.includes('/latest?')) return { code: 0, data: null }
    if (url.endsWith('/bom/versions')) {
      saves.push(body)
      if (state.failVersion) throw new Error('offline')
      original.quoteState = 'ready'
      return { code: 0, data: { id: 'saved', revision: 1, bom: { ruleVersion: 1 } } }
    }
    if (!url.endsWith('/bom/preview')) return { code: 0, data: [] }
    const { layout } = options.body
    requests.push(layout)
    return { code: 0, data: { frames: 7, columns: 2, fixtures: 3, area: layout.width * layout.depth / 1e6, heightMm: 2495, walls: 3, doors: layout.doors.length, arches: 0, ruleVersion: 1, notes: ['核对实际孔位'], rows: layout.doors.map(door => ({ group: '门模块', sku: `FS62-992x${door.height}M`, name: door.name, spec: `992 × ${door.height} mm`, qty: 1, unit: '樘' })) } }
  }
  await router.push('/history/designs')
  const root = document.createElement('div')
  document.body.append(root)
  const { pageKey } = await server.ssrLoadModule('/src/router/page-key.ts')
  const app = createApp({ render: () => h(RouterView, { key: pageKey(router.currentRoute.value) }) })
  app.use(router).mount(root)
  t.after(() => { app.unmount(); root.remove() })
  const until = async predicate => {
    for (let tries = 0; tries < 100; tries++) {
      if (predicate()) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.fail('FS62 interaction did not settle')
  }
  const dialog = () => document.querySelector('[role="dialog"]')
  const click = (text, container = root) => {
    const button = [...container.querySelectorAll('button')].find(item => item.textContent.includes(text))
    assert.ok(Boolean(button), `missing button: ${text}`)
    assert.equal(button.disabled, false, text)
    button.click()
  }
  const confirm = async text => {
    await until(() => dialog()?.textContent.includes(text))
    click(text, dialog())
    await nextTick()
  }
  if (quickSave) {
    await until(() => !!root.querySelector('[data-layout-draft]'))
    click('保存方案', root.querySelector('[data-layout-draft]'))
    await confirm('确认保存')
    await until(() => root.textContent.includes('复核布局后询价'))
    assert.match(root.textContent, /未生成清单/)
    assert.equal(state.submissions[0].target, 'new')
    assert.equal(saves.length, 0)
    assert.equal(root.textContent.includes('申请报价'), false)
    const link = [...root.querySelectorAll('a')].find(item => item.textContent.includes('复核布局后询价'))
    link.click()
  } else {
    await until(() => !!root.querySelector('a[href^="/editor/"]'))
    root.querySelector('a[href^="/editor/"]').click()
  }
  await until(() => Boolean(root.querySelector('.design-booth-settings')))
  assert.equal(state.edits.length, 1)
  assert.ok(state.edits[0].requestId)
  assert.equal(router.currentRoute.value.params.designId, state.current.designId)
  assert.notEqual(original.designId, state.current.designId)
  assert.equal(router.currentRoute.value.query.edit, undefined)
  return { root, router, state, original, saves, requests, nextTick, until, click, dialog, confirm }
}

test('quick-saved AI layout reopens with a standard wall, updates one design and confirms a recalculated quote', async t => {
  const { root, router, state, original, saves, until, click, confirm, nextTick } = await mountHistoryEditor(t, { quickSave: true })
  const layers = [...root.querySelectorAll('.layout-tabs [role=tab]')].find(item => item.textContent.trim() === '图层')
  layers.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await nextTick()
  root.querySelector('.layer .design-component-row').dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }))
  await nextTick()
  assert.equal(Boolean(root.querySelector('.design-review-acknowledgement')), false)
  const previousApi = globalThis.__designApi
  const { designId } = original
  const draftKey = 'booth:design-quote:design-tester:' + designId + ':17'
  const form = { exhibitionName: '上海测试展', city: '上海', startDate: '2030-11-01', endDate: '2030-11-04', amount: '30000', contactName: '王测试', email: 'test@example.com' }
  sessionStorage.setItem(draftKey, JSON.stringify({ owner: 'design-tester', form }))
  t.after(() => { sessionStorage.removeItem(draftKey) })
  const attempts = []
  const receipt = { projectId: 'project-id', projectNo: 'PROJECT-001', requestNo: 'REQUEST-001',
    schemeCode: null, status: 'pending', revision: 1, createdAt: new Date().toISOString() }
  let version = 0
  let reads = 0
  let frozen
  let paused = false
  state.failVersion = true
  globalThis.__designApi = async (url, options) => {
    const base = '/api/v1/client/design/records/' + designId + '/quote-context'
    if (paused && (url.startsWith(base) || url.endsWith('/design-quote-requests'))) {
      throw Object.assign(new Error('disabled'), { response: { status: 404 }, data: { error: { reason: 'ROUTE_NOT_FOUND' } } })
    }
    if (url === base || url === base + '/recalculate') {
      reads++
      assert.equal(state.current, null)
      assert.equal(saves[0].designId, designId)
      if (url.endsWith('/recalculate')) {
        assert.deepEqual(options.body, { expectedRevision: 17 })
        version = 1
      }
      const bomVersionId = version ? 'bom-' + version : null
      frozen = {
        designSnapshot: { designId, title: original.name, revision: original.revision, layout: structuredClone(original.layout), bomRevision: version, bomVersionId, files: [], omissions: ['full:stale'] },
        designBomItems: version ? [{ id: 'item', productName: '框架横梁', productModel: 'A', sourceQuantity: 3, sourceUnit: '件', erpCode: null }] : [],
      }
      return { data: { ...frozen, bomVersionId, issues: [], confirmationToken: version ? 'revision-' + version : null } }
    }
    if (url.endsWith('/design-quote-requests')) {
      attempts.push(JSON.parse(JSON.stringify(options.body)))
      if (attempts.length === 1) {
        version++
        throw Object.assign(new Error('conflict'), { response: { status: 409 }, data: { error: { reason: 'DESIGN_QUOTE_CHANGED' } } })
      }
      if (attempts.length === 2) throw new Error('timeout')
      if (attempts.length === 3) throw Object.assign(new Error('file'), { response: { status: 409 }, data: { error: { reason: 'DESIGN_QUOTE_FILE_FAILED' } } })
      return { data: receipt }
    }
    if (url.startsWith('/api/v1/client/projects?')) {
      assert.equal(new URL(url, 'http://localhost').searchParams.get('designId'), designId)
      return { data: { total: 1, items: [receipt] } }
    }
    if (url.endsWith('/projects/project-id')) {
      const now = new Date().toISOString()
      return { data: { ...receipt, ...frozen, sourceType: 'design_quote', status: 'pending', createdAt: now,
        progress: { timeline: [], updatedAt: now }, request: { exhibition: { name: form.exhibitionName }, contact: {}, scopeCodes: [], unresolvedQuestions: [] } } }
    }
    return previousApi(url, options)
  }
  click('申请报价')
  await confirm('保存并申请报价')
  await until(() => root.textContent.includes('重新算量'))
  assert.deepEqual(state.submissions.map(item => item.target), ['new', 'update'])
  assert.equal(saves.length, 1)
  assert.equal(saves[0].layout.walls[0].name, '识别后墙')
  assert.equal(saves[0].layout.walls[0].length, 5952)
  assert.equal(router.currentRoute.value.params.designId, designId)
  assert.equal(router.currentRoute.value.query.revision, '17')
  assert.match(root.textContent, /清单生成失败/)
  click('重新算量')
  await until(() => root.textContent.includes('框架横梁'))
  assert.match(root.textContent, /待核/)
  assert.match(root.textContent, /已过期/)
  const submit = () => root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  const check = () => root.querySelector('form > div:first-child input[type=checkbox]')
  submit()
  assert.equal(attempts.length, 0)
  check().click()
  await nextTick()
  submit()
  await until(() => root.textContent.includes('设计或清单已更新'))
  assert.equal(attempts[0].bomVersionId, 'bom-1')
  click('刷新资料并重新确认')
  await until(() => !!check())
  assert.equal(check().checked, false)
  assert.equal(root.querySelector('#exhibition').value, form.exhibitionName)
  check().click()
  await nextTick()
  submit()
  await until(() => root.textContent.includes('暂未确认受理结果'))
  const { pending, ...saved } = JSON.parse(sessionStorage.getItem(draftKey))
  assert.deepEqual(pending, attempts[1])
  sessionStorage.setItem(draftKey, JSON.stringify({ ...saved, pending: null, pendingDesign: pending }))
  await router.push('/')
  await router.push('/design/' + designId + '/quote?revision=17')
  await until(() => root.textContent.includes('暂未确认受理结果'))
  const beforeRetry = reads
  paused = true
  submit()
  await until(() => root.textContent.includes('自主设计询价暂未开放'))
  assert.deepEqual(JSON.parse(sessionStorage.getItem(draftKey)).pending, pending)
  assert.ok(Boolean(root.querySelector('a[href="/projects"]')))
  paused = false
  click('重试确认本次申请')
  await until(() => root.textContent.includes('文件保存失败'))
  assert.doesNotMatch(root.textContent, /刷新资料并重新确认/)
  submit()
  await until(() => root.textContent.includes(receipt.projectNo))
  assert.equal(reads, beforeRetry)
  assert.deepEqual(attempts[3], attempts[1])
  assert.deepEqual(attempts[2], attempts[1])
  assert.notEqual(attempts[0].requestKey, attempts[1].requestKey)
  assert.equal(attempts[1].expectedRevision, 17)
  assert.equal(attempts[1].confirmed, true)
  assert.equal(attempts[1].confirmationToken, 'revision-2')
  original.name = '新设计名称'
  original.revision++
  root.querySelector('a[href="/projects/project-id"]').click()
  await until(() => root.textContent.includes('框架横梁'))
  assert.match(root.textContent, /自主设计询价/)
  assert.match(root.textContent, /历史方案 · v17/)
  assert.doesNotMatch(root.textContent, /新设计名称/)
  await router.push('/history/designs')
  await until(() => root.textContent.includes('关联项目'))
  assert.match(root.textContent, /重算清单后询价/)
  const recalculateLink = [...root.querySelectorAll('a')].find(anchor => anchor.textContent.includes('重算清单后询价'))
  assert.equal(recalculateLink?.getAttribute('href'), `/design/${designId}/quote?revision=18&from=designs`)
  click('关联项目')
  await until(() => router.currentRoute.value.path === '/projects/project-id')
  await until(() => root.textContent.includes('历史方案 · v17'))
  const beforeStale = reads
  paused = true
  await router.push('/design/' + designId + '/quote?revision=16')
  await until(() => root.textContent.includes('自主设计询价暂未开放'))
  assert.equal(Boolean(root.querySelector('form')), false)
  paused = false
  click('刷新资料并重新确认')
  await until(() => !!check())
  assert.equal(reads, beforeStale + 1)
  assert.match(root.textContent, /链接中的设计版本已过期/)
  assert.equal(check().checked, false)
  submit()
  assert.equal(attempts.length, 4)
})

test('editor and history consult the saved revision even when BOM archiving fails', async t => {
  const { root, router, original, state, until, click, confirm } = await mountHistoryEditor(t)
  const cs = await server.ssrLoadModule('/src/features/customer-service/useCustomerService.ts')
  t.after(() => cs.resetCustomerService())
  state.failVersion = true
  click('咨询客服')
  await confirm('取消')
  assert.equal(state.submissions.length, 0)
  assert.deepEqual(state.consultations, [])
  click('咨询客服')
  await confirm('保存并咨询')
  await until(() => router.currentRoute.value.path === '/history/designs' && root.textContent.includes('v17'))
  const context = { kind: 'design', designId: original.designId, revision: 17 }
  assert.deepEqual(state.consultations, [{ entryPoint: 'design_editor', context }])
  assert.match(root.textContent, /清单生成失败/)
  cs.closePanel()
  click('咨询客服')
  await until(() => state.consultations.length === 2)
  assert.deepEqual(state.consultations[1], { entryPoint: 'design_history', context })
  assert.equal(state.edits.length, 1)
})

test('after a failed save the editor can start a general chat without sharing the draft', async t => {
  const { state, until, click, confirm, dialog } = await mountHistoryEditor(t)
  const cs = await server.ssrLoadModule('/src/features/customer-service/useCustomerService.ts')
  t.after(() => cs.resetCustomerService())
  state.conflict = true
  click('咨询客服')
  await confirm('保存并咨询')
  await until(() => dialog()?.textContent.includes('原方案已更新'))
  assert.deepEqual(state.consultations, [])
  await confirm('普通咨询')
  await until(() => state.consultations.length === 1)
  assert.deepEqual(state.consultations, [{ entryPoint: 'design_editor' }])
  assert.ok(state.current)
})

test('draft Excel refreshes changed rules and requires another click after showing quantity differences', async t => {
  const { root, state, click, until } = await mountHistoryEditor(t)
  const previousApi = globalThis.__designApi
  const system = crypto.randomUUID()
  const exports = []
  let downloads = 0
  const originalClick = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = () => { downloads++ }
  t.after(() => { HTMLAnchorElement.prototype.click = originalClick })
  globalThis.__designApi = async (url, options) => {
    if (url.endsWith('/bom/preview')) {
      const result = await previousApi(url, options)
      const ruleVersion = exports.length ? 2 : 1
      return { data: { ...result.data, productSystemId: system, productSystemCode: 'fs62_fabric', engineVersion: 'fs62-1',
        ruleVersion, rows: [{ sku: 'T1', group: '框架', name: '横梁', spec: '标准', qty: ruleVersion * 2, unit: '根' }] } }
    }
    if (url.endsWith('/bom/export')) {
      exports.push(options.body)
      if (exports.length === 1) {
        const data = new Blob([JSON.stringify({ error: { reason: 'DESIGN_BOM_PREVIEW_CHANGED' } })], { type: 'application/json; charset=utf-8' })
        throw Object.assign(new Error('conflict'), { statusCode: 409, data })
      }
      return { _data: new Blob(['PK']), headers: new Headers({ 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) }
    }
    return previousApi(url, options)
  }
  click('查看物料清单')
  await until(() => root.textContent.includes('规则 v1'))
  click('下载 Excel')
  await until(() => root.textContent.includes('规则 v2'))
  assert.match(root.textContent, /2 → 4 根/)
  assert.equal(exports.length, 1)
  assert.equal(downloads, 0)
  click('确认并下载 Excel')
  await until(() => downloads === 1)
  await until(() => !root.textContent.includes('尚未导出'))
  assert.deepEqual(exports.map(body => body.expectedRuleVersion), [1, 2])
  assert.equal(exports[0].draftId, state.current.designId)
  assert.equal(exports[0].expectedProductSystemId, system)
  assert.equal(exports[0].expectedEngineVersion, 'fs62-1')
  assert.deepEqual(exports[0].layout, exports[1].layout)
})

test('history edits preserve workbench dimensions, refresh the BOM and save the confirmed revision', async t => {
  const { root, router, state, original, saves, requests, nextTick, until, click, dialog, confirm } = await mountHistoryEditor(t)
  for (const [label, selector] of [['效果预览', '.wb-render-view'], ['360° 查看', '.wb-orbit-stage'], ['结构预览', '.wb-framework-view'], ['物料清单', '.bom-panel']]) {
    click(label)
    await until(() => Boolean(root.querySelector(selector)))
    assert.equal(root.querySelectorAll('.design-control-panel').length, 0)
    assert.equal(root.querySelectorAll('.editor-workspace.is-single .design-preview h2 svg').length, 1)
  }
  click('平面布局')
  await until(() => Boolean(root.querySelector('.design-booth-settings')))
  assert.equal(root.querySelector('.design-control-panel')?.getAttribute('aria-label'), '布局设置')
  assert.equal(root.textContent.includes('新增方向'), false)
  assert.equal(root.querySelectorAll('.design-preview h2 svg').length, 1)
  const { designId } = router.currentRoute.value.params
  assert.notEqual(designId, 'new')
  assert.equal(router.currentRoute.value.query.designId, undefined)
  const activePanel = () => root.querySelector('.layout-tabs [role=tab][aria-selected=true]')?.textContent.trim()
  async function openPanel(name) {
    const tab = [...root.querySelectorAll('.layout-tabs [role=tab]')].find(item => item.textContent.trim() === name)
    tab.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await nextTick()
    assert.equal(activePanel(), name)
  }
  assert.equal(activePanel(), '构件库')
  await openPanel('展台')
  const width = root.querySelector('.design-booth-settings [role="combobox"]')
  assert.ok(Boolean(width))
  width.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  await nextTick()
  const widthOption = [...document.querySelectorAll('[role="option"]')].find(option => option.textContent.trim() === '4 米')
  assert.ok(Boolean(widthOption))
  widthOption.dispatchEvent(new window.Event('pointerup', { bubbles: true }))
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
  await until(() => root.querySelector('.design-layout-page header p')?.textContent.includes('4 × 3 m'))
  click('查看物料清单')
  await until(() => requests.at(-1)?.width === 4000)
  assert.equal(requests.at(-1).width, 4000)
  assert.equal(requests.at(-1).doors.length, 0)
  assert.equal(root.querySelectorAll('.design-control-panel').length, 0)
  click('平面布局')
  await until(() => Boolean(root.querySelector('.design-plan-svg')))
  click('添加成品门')
  await nextTick()
  click('查看物料清单')
  await until(() => root.textContent.includes('FS62-992x2480M'))
  assert.equal(requests.at(-1).doors.length, 1)
  assert.equal(root.querySelector('.preview-header button')?.textContent.trim(), '下载 Excel')
  const summary = root.querySelector('.preview-summary')?.textContent ?? ''
  assert.match(summary, /7 片实体框/)
  assert.match(summary, /2 根立柱/)
  assert.match(summary, /1 樘门/)
  assert.match(summary, /地毯净面积/)
  assert.equal(root.querySelector('.design-preview')?.textContent.match(/件展具/g)?.length, 1)
  assert.equal(router.currentRoute.value.path, `/editor/${designId}`)
  assert.equal(router.currentRoute.value.query.view, 'bom')
  assert.equal(router.currentRoute.value.query.from, 'designs')
  assert.equal(root.querySelector('nav[aria-label="面包屑导航"] a')?.getAttribute('href'), '/history/designs')
  assert.equal(root.querySelectorAll('.design-layout-page header a').length, 0)
  assert.equal(router.currentRoute.value.query.layoutView, 'bom')
  assert.equal(router.currentRoute.value.params.designId, designId)
  assert.ok(!root.textContent.includes('待核对项目'))

  click('平面布局')
  await until(() => Boolean(root.querySelector('.design-plan-svg')))
  const count = () => root.querySelectorAll('.design-plan-entity').length
  const initialCount = count()
  const action = async label => {
    const button = root.querySelector('button[aria-label="' + label + '"]')
    assert.ok(Boolean(button), label)
    button.click()
    await nextTick()
  }
  click('添加成品门')
  await nextTick()
  assert.equal(count(), initialCount + 1)
  assert.equal(activePanel(), '构件库')
  await openPanel('图层')
  const layer = root.querySelector('.layer.active .design-component-row')
  layer.click()
  await nextTick()
  assert.equal(activePanel(), '图层')
  layer.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true }))
  await nextTick()
  assert.equal(activePanel(), '属性')
  await action('复制构件')
  assert.equal(count(), initialCount + 2)
  await action('锁定构件')
  assert.equal(root.querySelector('[aria-label="删除模块"]').disabled, true)
  await action('撤销')
  assert.equal(root.querySelector('[aria-label="删除模块"]').disabled, false)
  await action('撤销')
  assert.equal(count(), initialCount + 1)
  await action('重做')
  assert.equal(count(), initialCount + 2)
  await action('撤销')
  await action('撤销')
  assert.equal(count(), initialCount)
  await action('全屏')
  assert.ok(Boolean(root.querySelector('.is-fullscreen')))
  await action('退出全屏')
  const board = root.querySelector('.design-plan-svg')
  board.getScreenCTM = () => ({ inverse: () => ({}) })
  board.createSVGPoint = () => ({ matrixTransform() { return this } })
  board.setPointerCapture = () => {}
  const dispatch = (target, type, x, y) => target.dispatchEvent(new window.PointerEvent(type, {
    bubbles: true, pointerId: 1, clientX: x, clientY: y, altKey: true,
  }))
  const door = root.querySelector('.design-plan-entity--door')
  const originalTransform = door.getAttribute('transform')
  await new Promise(resolve => setTimeout(resolve, 5))
  const escape = async () => {
    board.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
  }
  await action('全屏')
  for (const cancel of ['Escape', 'pointercancel']) {
    dispatch(door, 'pointerdown', 500, 300)
    await nextTick()
    dispatch(board, 'pointermove', 500, 380)
    await nextTick()
    assert.notEqual(door.getAttribute('transform'), originalTransform)
    if (cancel === 'Escape') await escape()
    else dispatch(board, 'pointercancel', 500, 380)
    await nextTick()
    assert.equal(door.getAttribute('transform'), originalTransform)
    dispatch(board, 'pointermove', 500, 340)
    dispatch(board, 'pointerup', 500, 340)
    await nextTick()
    assert.equal(door.getAttribute('transform'), originalTransform)
    assert.ok(door.classList.contains('is-selected'))
    assert.ok(Boolean(root.querySelector('.is-fullscreen')))
  }
  await escape()
  assert.equal(Boolean(root.querySelector('.is-fullscreen')), false)
  assert.ok(door.classList.contains('is-selected'))
  await escape()
  assert.equal(door.classList.contains('is-selected'), false)
  await openPanel('构件库')
  dispatch(door, 'pointerdown', 500, 300)
  await nextTick()
  assert.equal(activePanel(), '属性')
  for (const y of [340, 380]) {
    dispatch(board, 'pointermove', 500, y)
    await nextTick()
  }
  dispatch(board, 'pointerup', 500, 380)
  await nextTick()
  assert.notEqual(door.getAttribute('transform'), originalTransform)
  await action('撤销')
  assert.equal(door.getAttribute('transform'), originalTransform)
  dispatch(board, 'pointerdown', 0, 0)
  dispatch(board, 'pointerup', 0, 0)
  await nextTick()
  assert.equal(activePanel(), '构件库')
  const host = root.querySelector('[aria-label="依附墙体"]')
  assert.ok(Boolean(host))
  host.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
  await nextTick()
  const rightWall = [...document.querySelectorAll('[role="option"]')].find(option => option.textContent.trim() === '右侧墙')
  assert.ok(Boolean(rightWall))
  rightWall.dispatchEvent(new window.Event('pointerup', { bubbles: true }))
  await until(() => host.textContent.includes('右侧墙'))
  click('添加顶部拱形')
  await until(() => Boolean(root.querySelector('.is-selected .design-plan-arch')))

  assert.equal([...root.querySelectorAll('button')].some(button => button.textContent.trim() === '填写主题与装饰'), false)
  await openPanel('展台')
  const theme = root.querySelector('[aria-label="主题与装饰"] input')
  const decor = root.querySelector('[aria-label="主题与装饰"] textarea')
  const brief = { theme: '新品体验展', decor: '蓝白配色，展台主灯用暖光。' }
  for (const [field, value] of [[theme, brief.theme], [decor, brief.decor]]) {
    assert.ok(Boolean(field))
    field.value = value
    field.dispatchEvent(new window.Event('input', { bubbles: true }))
    await nextTick()
  }
  assert.equal(root.querySelector('h1')?.textContent, brief.theme)
  click('画面设计 →')
  await until(() => router.currentRoute.value.path === `/editor/${designId}` && router.currentRoute.value.query.view === 'art')
  assert.ok(root.querySelector('[aria-label="展台画面预览"]'))
  assert.equal(root.querySelector('.preview-header button')?.textContent.trim(), '下载本面预览稿')
  assert.equal(root.querySelector('.design-control-panel')?.getAttribute('aria-label'), '画面设置')
  assert.equal(root.querySelectorAll('.design-booth-settings').length, 0)
  const activeArtPanel = () => root.querySelector('.layout-tabs [role=tabpanel][data-state=active]')
  assert.equal(activePanel(), '画面设计')
  assert.ok(activeArtPanel().textContent.includes('官方模板'))
  await openPanel('品牌与商品')
  assert.ok(activeArtPanel().textContent.includes('品牌名称'))
  await openPanel('单面画面')
  assert.ok(activeArtPanel().textContent.includes('选择展台表面'))
  await openPanel('画面设计')
  assert.equal(router.currentRoute.value.params.designId, designId)
  assert.equal(root.querySelectorAll('nav[aria-label="展台设计视图"] [aria-pressed="true"]').length, 1)
  assert.equal(root.querySelector('nav[aria-label="展台设计视图"] [aria-pressed="true"] span')?.textContent, '展台画面')
  assert.ok(!root.textContent.includes('识别结果与待核对项'))
  click('平面布局')
  await until(() => router.currentRoute.value.path === `/editor/${designId}` && router.currentRoute.value.query.view === 'layout')
  assert.equal(root.querySelectorAll('nav[aria-label="展台设计视图"] [aria-pressed="true"]').length, 1)
  assert.equal(root.querySelector('nav[aria-label="展台设计视图"] [aria-pressed="true"] span')?.textContent, '平面布局')
  assert.equal(root.querySelector('[aria-label="主题与装饰"] input')?.value, brief.theme)
  assert.equal(root.querySelector('[aria-label="主题与装饰"] textarea')?.value, brief.decor)
  assert.equal(root.querySelectorAll('.design-plan-arch').length, 1)

  assert.equal(router.currentRoute.value.params.designId, designId)
  const draftKey = 'fs62.draft.v3.design-tester.' + designId
  assert.equal(localStorage.getItem(draftKey), null)
  assert.deepEqual(state.current.draft.brief, brief)
  assert.ok(state.current.draft.entities.some(item => item.kind === 'door'))

  // Opening the draft by its own URL restores the server snapshot without creating another copy.
  await router.push('/')
  await router.push({ path: `/editor/${designId}`, query: { view: 'layout' } })
  await until(() => Boolean(root.querySelector('.design-plan-arch')))
  assert.equal(root.querySelector('[aria-label="主题与装饰"] input')?.value, brief.theme)
  assert.equal(state.edits.length, 1)
  assert.equal(localStorage.getItem(draftKey), null)
  const current = state.current
  const latest = root.querySelector('[aria-label="主题与装饰"] textarea')
  brief.decor = '确认保存前最后一次修改'
  latest.value = brief.decor
  latest.dispatchEvent(new window.Event('input', { bubbles: true }))
  await nextTick()
  click('保存方案')
  await until(() => !!dialog()?.querySelector('input'))
  assert.equal(state.submissions.length, 0)
  const field = dialog().querySelector('input:not([type=radio])')
  field.value = '  春季展览  '
  field.dispatchEvent(new window.Event('input', { bubbles: true }))
  await nextTick()
  await confirm('确认保存')
  await until(() => router.currentRoute.value.path === '/history/designs')
  assert.deepEqual(state.submissions, [{ revision: current.revision, target: 'update', name: '春季展览' }])
  assert.deepEqual(current.draft.brief, brief)
  assert.equal(saves.length, 1)
  assert.equal(saves[0].designId, original.designId)
  assert.equal(saves[0].designRevision, 17)
  assert.equal(saves[0].name, '春季展览')
  assert.deepEqual(saves[0].layout.brief, brief)
  assert.deepEqual(saves[0].layout.walls.find(wall => wall.id === 'right-wall').arches, [{ span: 992, reach: 3472, offset: 0 }])
  assert.equal(saves[0].layout.walls.find(wall => wall.id === 'rear-wall').arches, undefined)
})

test('a stale history update can be saved as a new design even if BOM archiving fails', async t => {
  const { root, router, state, saves, until, click, dialog, confirm } = await mountHistoryEditor(t)
  state.conflict = true
  state.failVersion = true
  const current = state.current
  click('保存方案')
  await until(() => !!dialog()?.querySelector('input:not([type=radio])'))
  assert.equal(dialog().querySelector('input:not([type=radio])').value, '历史方案')
  await confirm('确认保存')
  await until(() => !!dialog()?.querySelector('[role="alert"]'))
  assert.equal(state.submissions[0].target, 'update')
  assert.equal(saves.length, 0)
  assert.equal(router.currentRoute.value.params.designId, current.designId)
  await confirm('确认保存')
  await until(() => router.currentRoute.value.path === '/history/designs')
  assert.equal(state.submissions[1].target, 'new')
  assert.equal(saves.length, 1)
  assert.equal(saves[0].designId, current.designId)
  assert.match(root.textContent, /未生成清单|清单.*失败/)
})

test('a blocking wall check allows saving the design without creating a BOM version', async t => {
  const { root, router, state, saves, until, click, confirm } = await mountHistoryEditor(t, { invalidWall: true })
  click('保存方案')
  await confirm('确认保存')
  await until(() => router.currentRoute.value.path === '/history/designs')
  assert.equal(state.submissions.length, 1)
  assert.equal(saves.length, 0)
  assert.match(root.textContent, /墙高/)
})

test('continuing the original draft does not apply the new background selection', async t => {
  const { root, router, state, until, confirm } = await mountHistoryEditor(t)
  const id = state.current.designId
  await router.push({ path: '/editor/new', query: { fresh: '1', view: 'art', backgroundJobId: 'other' } })
  await confirm('继续编辑')
  await until(() => !!root.querySelector('.design-booth-settings'))
  assert.equal(router.currentRoute.value.params.designId, id)
  assert.equal(router.currentRoute.value.query.backgroundJobId, undefined)
  assert.equal(state.replacements.length, 0)
})

test('saving as a copy before starting a template sends one atomic replacement', async t => {
  const { root, router, state, until, dialog, confirm } = await mountHistoryEditor(t)
  const current = state.current
  await router.push({ path: '/editor/new', query: { fresh: '1', view: 'layout' } })
  await confirm('保存后新建')
  await until(() => !!dialog()?.querySelector('input[value="new"]'))
  assert.equal(state.replacements.length, 0)
  dialog().querySelector('input[value="new"]').click()
  await confirm('确认保存')
  await until(() => !!root.querySelector('.design-booth-settings'))
  assert.equal(state.submissions.length, 0)
  assert.equal(state.replacements.length, 1)
  const [request] = state.replacements
  assert.equal(request.designId, current.designId)
  assert.equal(request.revision, current.revision)
  assert.equal(request.action, 'save')
  assert.equal(request.name, '历史方案')
  assert.equal(request.target, 'new')
  assert.equal(request.next.sourceType, 'template')
  assert.equal(router.currentRoute.value.params.designId, state.current.designId)
})

test('replacing an existing draft requires confirmation, retries atomically and allows explicit discard', async t => {
  const { root, router, state, original, until, click, dialog, confirm } = await mountHistoryEditor(t)
  const current = state.current
  const theme = root.querySelector('[aria-label="主题与装饰"] input')
  theme.value = '离开时立即提交'
  theme.dispatchEvent(new window.Event('input', { bubbles: true }))
  await router.push({ path: '/editor/new', query: { fresh: '1', blank: '1', view: 'layout' } })
  await until(() => dialog()?.textContent.includes('放弃并新建'))
  assert.equal(current.draft.brief.theme, '离开时立即提交')
  assert.equal(original.draft.brief.theme, '')
  assert.equal(state.replacements.length, 0)
  click('放弃并新建', dialog())
  state.failReplace = true
  await confirm('确认放弃')
  await until(() => !!dialog()?.querySelector('[role="alert"]'))
  assert.equal(state.current.designId, current.designId)
  assert.equal(state.discards.length, 0)
  state.failReplace = false
  await confirm('确认放弃')
  await until(() => !!root.querySelector('.design-booth-settings'))
  assert.equal(state.replacements.length, 2)
  const [request, retry] = state.replacements
  assert.deepEqual(retry, request)
  assert.equal(request.designId, current.designId)
  assert.equal(request.revision, current.revision)
  assert.equal(request.action, 'discard')
  assert.equal(request.next.sourceType, 'blank')
  assert.ok(request.next.requestId)
  assert.deepEqual(state.current.draft.entities, [])
  assert.equal(router.currentRoute.value.params.designId, state.current.designId)
  assert.equal(router.currentRoute.value.query.blank, undefined)

  // A stale link without a target must not apply a background to the active design.
  const blank = state.current
  await router.push({ path: '/editor/new', query: { view: 'art', backgroundJobId: 'unscoped' } })
  await until(() => root.textContent.includes('选择要应用背景图的展台方案'))
  assert.equal(state.current.designId, blank.designId)
  await router.push({ path: '/editor/' + blank.designId, query: { view: 'layout' } })
  await until(() => !!root.querySelector('.design-booth-settings'))
  click('放弃草稿')
  await until(() => dialog()?.textContent.includes('确认放弃'))
  assert.equal(state.discards.length, 0)
  await confirm('确认放弃')
  await until(() => router.currentRoute.value.path === '/design')
  assert.deepEqual(state.discards, [{ revision: blank.revision }])
  assert.equal(state.submissions.length, 0)
})

test('render gallery previews and downloads a thumbnail independently of the main camera', async t => {
  const { createApp, h, nextTick, ref } = await server.ssrLoadModule('virtual:app')
  const { default: Gallery } = await server.ssrLoadModule('/src/features/design/DesignRenderGallery.vue')
  const root = document.createElement('div')
  document.body.append(root)
  const camera = ref('right')
  const images = ref({ front: '/front.png', left: '/left.png', right: '/right.png' })
  const app = createApp({ render: () => h(Gallery, {
    jobId: 'saved', images: images.value, modelValue: camera.value,
    'onUpdate:images': value => { images.value = value },
    'onUpdate:modelValue': value => { camera.value = value },
  }) })
  app.mount(root)
  t.after(() => { app.unmount(); root.remove() })
  const requested = []
  globalThis.__designApi = async () => ({ data: { previews: { front: '/new-front.png', left: '/new-left.png' } } })
  t.mock.method(globalThis, 'fetch', async url => {
    requested.push(url)
    return new Response(null, { status: 403 })
  })
  assert.equal(root.querySelectorAll('.render-actions button').length, 6)
  root.querySelector('[aria-label="下载左前 45° 低机位效果图"]').click()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(requested, ['/new-left.png'])
  assert.match(root.querySelector('[role="alert"]')?.textContent ?? '', /左前.*下载失败/)
  root.querySelector('[aria-label="预览正面平视原图"]').click()
  await nextTick()
  await nextTick()
  const image = document.querySelector('[role="dialog"] img')
  assert.equal(image?.getAttribute('src'), '/front.png')
  let renewals = 0
  const api = globalThis.__designApi
  globalThis.__designApi = () => { renewals++; return api() }
  image.dispatchEvent(new window.Event('error'))
  const thumbnail = root.querySelector('.render-select img')
  thumbnail.dispatchEvent(new window.Event('error'))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(image.getAttribute('src'), '/new-front.png')
  assert.equal(thumbnail.getAttribute('src'), '/new-front.png')
  thumbnail.dispatchEvent(new window.Event('error'))
  assert.equal(renewals, 1)
  assert.equal(camera.value, 'right')
  assert.equal(root.querySelector('.wb-render-stage img')?.getAttribute('src'), '/right.png')
  document.querySelector('[role="dialog"] button').click()
  await nextTick()
  thumbnail.closest('button').click()
  await nextTick()
  assert.equal(root.querySelector('.wb-render-stage img')?.getAttribute('src'), '/new-front.png')
})
