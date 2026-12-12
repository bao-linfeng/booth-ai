import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { compileScript, parse, registerTS } from '@vue/compiler-sfc'
import { Window } from 'happy-dom'
import ts from 'typescript'
import { createServer, transformWithEsbuild } from 'vite'

const window = new Window({ url: 'http://localhost/' })
for (const name of ['window', 'document', 'navigator', 'history', 'localStorage', 'sessionStorage', 'Element', 'HTMLElement', 'SVGElement', 'Node', 'Event', 'MouseEvent', 'ResizeObserver']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? window : window[name] })
}
registerTS(() => ts)
const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  plugins: [{
    name: 'fs62-bom-flow', enforce: 'pre',
    resolveId(id) {
      if (id === 'virtual:app') return '\0app'
      if (id.endsWith('/layouts/MainLayout.vue')) return '\0layout'
      if (id.endsWith('/lib/api-client')) return '\0api'
      if (id.endsWith('/stores/auth')) return '\0auth'
      if (id === '@/components/ui/button') return '\0button'
    },
    load(id) {
      if (id === '\0app') return "export { createApp, h, nextTick } from 'vue'; export { createRouter, createMemoryHistory, RouterView } from 'vue-router'"
      if (id === '\0layout') return "import { h } from 'vue'; export default { setup(_, { slots }) { return () => h('div', slots.default?.()) } }"
      if (id === '\0api') return 'export const apiFetch = (...args) => globalThis.__fs62Api(...args)'
      if (id === '\0auth') return 'export const useAuthStore = () => ({ currentUser: null })'
      if (id === '\0button') return "import { h } from 'vue'; export const Button = { setup(_, { slots }) { return () => h('button', slots.default?.()) } }"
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
after(async () => { delete globalThis.__fs62Api; await server.close(); await window.happyDOM.close() })

test('workbench dimensions reach the layout editor and adding a door refreshes its BOM in place', async t => {
  const { createApp, createRouter, createMemoryHistory, h, nextTick, RouterView } = await server.ssrLoadModule('virtual:app')
  const { default: Workbench } = await server.ssrLoadModule('/src/pages/FS62Workbench.vue')
  const { default: Layout } = await server.ssrLoadModule('/src/pages/FS62Layout.vue')
  const path = '/ai-workbench/fs62'
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: `${path}/workbench`, component: Workbench }, { path: `${path}/layout`, component: Layout },
  ] })
  const requests = []
  globalThis.__fs62Api = async (url, options) => {
    if (!url.endsWith('/bom/preview')) return { code: 0, data: [] }
    const { layout } = options.body
    requests.push(layout)
    return { code: 0, data: { frames: 7, columns: 2, fixtures: 3, area: layout.width * layout.depth / 1e6, heightMm: 2495, walls: 3, doors: layout.doors.length, arches: 0, ruleVersion: 1, notes: ['核对实际孔位'], rows: layout.doors.map(door => ({ group: '门模块', sku: `FS62-992x${door.height}M`, name: door.name, spec: `992 × ${door.height} mm`, qty: 1, unit: '樘' })) } }
  }
  await router.push(`${path}/workbench`)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(RouterView) })
  app.use(router).mount(root)
  t.after(() => { app.unmount(); root.remove() })
  await nextTick()
  const width = root.querySelector('select')
  assert.ok(Boolean(width))
  width.value = '4'
  width.dispatchEvent(new window.Event('change', { bubbles: true }))
  await nextTick()
  const click = text => {
    const button = [...root.querySelectorAll('button')].find(item => item.textContent.includes(text))
    assert.ok(Boolean(button), `missing button: ${text}`)
    button.click()
  }
  const until = async predicate => {
    for (let tries = 0; tries < 100; tries++) {
      if (predicate()) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.fail('FS62 interaction did not settle')
  }
  click('我想自己画平面')
  await until(() => root.querySelector('h1')?.textContent === '平面布局')
  click('查看方案清单')
  await until(() => requests.length > 0)
  assert.equal(requests.at(-1).width, 4000)
  assert.equal(requests.at(-1).doors.length, 0)
  click('添加成品门')
  await until(() => root.textContent.includes('FS62-992x2480M'))
  assert.equal(requests.at(-1).doors.length, 1)
  assert.equal(router.currentRoute.value.query.view, 'bom')
  assert.ok(root.textContent.includes('待核对项目（1）'))
})
