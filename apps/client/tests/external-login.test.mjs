import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Window } from 'happy-dom'
import { createServer } from 'vite'

const window = new Window({ url: 'http://localhost/' })
for (const name of ['window', 'document', 'navigator', 'history', 'location']) {
  Object.defineProperty(globalThis, name, { configurable: true, value: name === 'window' ? window : window[name] })
}
const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)), configFile: false,
  server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  plugins: [{
    name: 'test-external-login', enforce: 'pre',
    resolveId(id) {
      const path = id.replaceAll('\\', '/').replace(/\.ts$/, '')
      if (id === 'virtual:test-router') return '\0test-router'
      if (path.endsWith('/lib/api-client')) return '\0test-api'
      if (path.endsWith('/stores/auth')) return '\0test-auth'
      if (path.endsWith('/plugins/pinia/setup')) return '\0test-pinia'
    },
    load(id) {
      if (id === '\0test-router') return "export { createRouter, createMemoryHistory } from 'vue-router'"
      if (id === '\0test-api') return 'export const apiFetch = (...args) => globalThis.__externalLogin.apiFetch(...args); export const getVisitorId = () => "visitor_test_123456789"'
      if (id === '\0test-auth') return 'export const useAuthStore = () => globalThis.__externalLogin.auth'
      if (id === '\0test-pinia') return 'export default {}'
    },
  }],
})
after(async () => { delete globalThis.__externalLogin; await server.close(); await window.happyDOM.close() })
const { createRouter, createMemoryHistory } = await server.ssrLoadModule('virtual:test-router')
const { externalLoginGuard } = await server.ssrLoadModule('/src/router/external-login.ts')
const { login, syncAuth } = await server.ssrLoadModule('/src/services/api/auth.ts')
let calls
let auth
beforeEach(() => {
  window.history.replaceState(null, '', '/')
  calls = []
  auth = {
    token: 'previous-session', currentUser: { type: 'client' },
    clearAuth() { this.token = null; this.currentUser = null },
    setLoginResult(token, user) { this.token = token; this.currentUser = user },
  }
  globalThis.__externalLogin = {
    auth,
    apiFetch: async (path, options) => {
      calls.push({ path, ...options, urlDuringRequest: window.location.href })
      return { code: 0, data: { accessToken: 'local-session', user: { type: options.body.type } } }
    },
  }
})

const { routes } = await server.ssrLoadModule('/src/router/routes.ts')
const { breadcrumbs } = await server.ssrLoadModule('/src/router/breadcrumbs.ts')
const { pageKey } = await server.ssrLoadModule('/src/router/page-key.ts')

async function navigate(url) {
  const component = { render: () => null }
  const router = createRouter({ history: createMemoryHistory(), routes: routes.map(record => record.redirect ? record : { ...record, component }) })
  router.beforeEach(externalLoginGuard)
  window.history.replaceState(null, '', url)
  await router.push(url)
  return router.currentRoute.value
}

test('homepage SU token passes the type through the real auth service and cleans login parameters', async () => {
  const route = await navigate('/?token=external-token&username=demo&type=su&campaign=expo#selection')
  assert.equal(route.fullPath, '/?campaign=expo#selection')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/api/v1/client/auth/sync')
  assert.deepEqual(calls[0].body, { token: 'external-token', username: 'demo', type: 'su' })
  assert.equal(calls[0].urlDuringRequest, 'http://localhost/?campaign=expo#selection')
  assert.equal(auth.token, 'local-session')
  assert.equal(auth.currentUser.type, 'su')
})

test('homepage token without a type defaults to client', async () => {
  const route = await navigate('/?token=external-token&username=demo')
  assert.equal(route.fullPath, '/')
  assert.equal(calls[0].body.type, 'client')
  assert.equal(auth.currentUser.type, 'client')
})

test('password login explicitly sends client and direct sync defaults to client', async () => {
  await login({ username: 'demo', password: 'test-password' })
  assert.equal(calls[0].path, '/api/v1/client/auth/login')
  assert.deepEqual(calls[0].body, { username: 'demo', password: 'test-password', type: 'client' })
  await syncAuth({ username: 'demo', token: 'external-token' })
  assert.equal(calls[1].body.type, 'client')
})

test('invalid or repeated types and missing credentials return to sign-in without synchronizing', async () => {
  for (const query of ['token=external-token&username=demo&type=admin', 'token=external-token&username=demo&type=su&type=client', 'token=external-token&type=su']) {
    const route = await navigate(`/?${query}&campaign=expo`)
    assert.equal(route.path, '/login')
    assert.equal(route.query.redirect, '/?campaign=expo')
    assert.equal(auth.token, null)
  }
  assert.equal(calls.length, 0)
})

test('failed synchronization cleans the type and credentials before redirecting to sign-in', async () => {
  globalThis.__externalLogin.apiFetch = async () => { throw new Error('Unauthorized') }
  const route = await navigate('/?token=external-token&username=demo&type=su&campaign=expo')
  assert.equal(route.path, '/login')
  assert.equal(route.query.redirect, '/?campaign=expo')
  assert.equal(window.location.href, 'http://localhost/?campaign=expo')
  assert.equal(auth.token, null)
})

test('ordinary homepage and other pages do not trigger external login', async () => {
  assert.equal((await navigate('/?type=su')).fullPath, '/?type=su')
  assert.equal((await navigate('/profile?token=external-token&username=demo&type=su')).path, '/profile')
  assert.equal(calls.length, 0)
  assert.equal(auth.token, 'previous-session')
})

test('client routes resolve to their expected names and sections, and unknown paths fall back to home', async () => {
  for (const [url, expectedPath, name, section] of [
    ['/', '/', 'Home', 'design'],
    ['/match', '/match', 'Match', 'design'],
    ['/design', '/design', 'Design', 'design'],
    ['/background', '/background', 'Background', 'design'],
    ['/editor/d1?view=art#face', '/editor/d1?view=art#face', 'Editor', 'design'],
    ['/custom-request', '/custom-request', 'CustomRequest', 'design'],
    ['/schemes/SC-1', '/schemes/SC-1', 'SchemeDetail', 'design'],
    ['/schemes/SC-1/theme', '/schemes/SC-1/theme', 'SchemeTheme', 'design'],
    ['/schemes/SC-1/artwork', '/schemes/SC-1/artwork', 'SchemeArtwork', 'design'],
    ['/schemes/SC-1/quote', '/schemes/SC-1/quote', 'SchemeQuote', 'design'],
    ['/themes/t', '/themes/t', 'Theme', 'design'],
    ['/artworks/a?projectId=p', '/artworks/a?projectId=p', 'Artwork', 'design'],
    ['/history', '/history/designs', 'HistoryDesigns', 'history'],
    ['/history/designs', '/history/designs', 'HistoryDesigns', 'history'],
    ['/history/matches', '/history/matches', 'HistoryMatches', 'history'],
    ['/history/concepts', '/history/concepts', 'HistoryConcepts', 'history'],
    ['/history/backgrounds', '/history/backgrounds', 'HistoryBackgrounds', 'history'],
    ['/projects', '/projects', 'Projects', 'projects'],
    ['/projects/p', '/projects/p', 'ProjectDetail', 'projects'],
    ['/profile', '/profile', 'Profile', undefined],
    ['/login?redirect=/projects', '/login?redirect=/projects', 'Login', undefined],
    ['/unknown-legacy-route', '/', 'Home', 'design'],
  ]) {
    const route = await navigate(url)
    assert.equal(route.fullPath, expectedPath, url)
    assert.equal(route.name, name, url)
    assert.equal(route.meta.section, section, url)
  }
})

test('editor identity follows the design, while design and background have distinct pages', async () => {
  const key = async url => pageKey(await navigate(url))
  assert.equal(await key('/editor/a?view=layout'), await key('/editor/a?view=art'))
  assert.notEqual(await key('/editor/a'), await key('/editor/b'))
  assert.notEqual(await key('/design'), await key('/background'))
})


test('breadcrumbs follow client navigation across primary pages, tools and record categories', async () => {
  for (const url of ['/', '/history', '/history/designs', '/projects', '/profile', '/login']) {
    assert.deepEqual(breadcrumbs(await navigate(url)), [], url)
  }
  for (const [url, links] of Object.entries({
    '/match': ['/'], '/design': ['/'], '/background': ['/'], '/editor/new': ['/', '/design'],
    '/custom-request': ['/', '/match'], '/schemes/A': ['/', '/match'],
    '/themes/1': ['/', '/match'], '/artworks/1': ['/', '/match'],
    '/history/matches': ['/history'], '/history/concepts': ['/history'], '/history/backgrounds': ['/history'],
    '/projects/1': ['/projects'],
  })) {
    const route = await navigate(url)
    const items = breadcrumbs(route)
    assert.deepEqual(items.slice(0, -1).map(item => item.to), links, url)
    assert.deepEqual(items.at(-1), { titleKey: route.meta.titleKey }, url)
  }
})

test('scheme breadcrumbs preserve detail context and omit task-specific parameters', async () => {
  const router = createRouter({ history: createMemoryHistory(), routes })
  const paths = (url, context) => breadcrumbs(router.resolve(url), context).slice(0, -1).map(item => router.resolve(item.to).fullPath)
  assert.deepEqual(paths('/editor/1?from=designs'), ['/history/designs'])
  assert.deepEqual(paths('/schemes/A?from=matches'), ['/history', '/history/matches'])
  assert.deepEqual(paths('/artworks/2?projectId=p'), ['/projects', '/projects/p'])
  assert.deepEqual(paths('/artworks/2', { themeJobId: 't' }), ['/', '/match', '/themes/t'])
  assert.deepEqual(paths('/schemes/A/theme?image=i', { image: 'new' }), ['/', '/match', '/schemes/A?image=new'])
  for (const step of ['theme', 'artwork', 'quote']) {
    const route = router.resolve('/schemes/A%2FB/' + step + '?matchId=m&image=i&themeJobId=1')
    assert.deepEqual(breadcrumbs(route).map(item => item.to && router.resolve(item.to).fullPath),
      ['/', '/match', '/schemes/A%2FB?matchId=m&image=i', undefined])
  }
})
