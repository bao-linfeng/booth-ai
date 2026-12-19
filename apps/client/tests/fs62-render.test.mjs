import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  resolve: {
    alias: {
      '@/lib/api-client': 'virtual:fs62-api',
      '@': fileURLToPath(new URL('../src', import.meta.url)),
    },
  },
  plugins: [{
    name: 'fs62-api',
    resolveId(id) { if (id === 'virtual:fs62-api') return id },
    load(id) {
      if (id === 'virtual:fs62-api') return `
        export async function apiFetch(path) {
          const id = path.split('/').pop()
          const modelUrl = 'https://storage.example/' + id
          return { data: { modelUrl, structureOnly: id === 'framework', previews: { right: modelUrl + '/right.png', left: modelUrl + '/left.png' } } }
        }
      `
    },
  }],
})
after(() => server.close())

const { buildFs62RenderPayload, downloadFs62Glb, downloadFs62Render } = await server.ssrLoadModule('/src/services/api/fs62-render.ts')

function captureDownloads(t) {
  const files = []
  globalThis.document = {
    createElement: () => ({
      click() {
        assert.match(this.href, /^blob:/)
        files.push(this.download)
      },
    }),
  }
  t.after(() => { delete globalThis.document })
  return files
}

test('downloads the selected render as a local PNG without opening the storage URL', async t => {
  const files = captureDownloads(t)
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'omit')
    if (url.endsWith('/left.png')) return new Response('<html>error</html>')
    assert.equal(url, 'https://storage.example/saved/right.png')
    return new Response(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10))
  })
  await downloadFs62Render('saved', 'right')
  await assert.rejects(downloadFs62Render('saved', 'left'), /无效的 PNG/)
  await assert.rejects(downloadFs62Render('saved', 'front'), /尚未就绪/)
  assert.deepEqual(files, ['FS62-right.png'])
})

test('downloads model and framework as local GLB files and rejects invalid responses', async t => {
  const files = captureDownloads(t)
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'omit')
    requests.push(url)
    if (url.endsWith('/invalid')) return new Response('<html>error</html>')
    if (url.endsWith('/failed')) return new Response(null, { status: 403 })
    return new Response(Uint8Array.of(103, 108, 84, 70, 2, 0, 0, 0, 12, 0, 0, 0))
  })
  await downloadFs62Glb('model')
  await downloadFs62Glb('framework')
  assert.deepEqual(requests, ['https://storage.example/model', 'https://storage.example/framework'])
  await assert.rejects(downloadFs62Glb('invalid'), /无效的 GLB/)
  await assert.rejects(downloadFs62Glb('failed'), /模型下载失败/)
  assert.deepEqual(files, ['FS62.glb', 'FS62-framework.glb'])
})

test('includes unconfirmed entities in the FS62 render payload', () => {
  const payload = buildFs62RenderPayload({
    width: 6,
    depth: 6,
    height: 2.5,
    brief: { theme: '新品体验展', decor: '蓝白配色' },
    entities: [
      { id: 'rear-wall', name: '连续后墙', kind: 'wall', x: 0, y: 5938, width: 6000, depth: 62 },
      { id: 'left-wall', name: '左侧墙', kind: 'wall', x: 0, y: 0, width: 62, depth: 6000, angle: 90 },
      { id: 'right-wall', name: '右侧墙', kind: 'wall', x: 5938, y: 0, width: 62, depth: 6000, angle: 90 },
      { id: 'display-1', name: '展柜', kind: 'fixture', x: 500, y: 4200, width: 992, depth: 496, fixtureKind: 'display' },
      { id: 'unknown-wall', name: '待核墙体', kind: 'wall', x: 0, y: 0, width: 992, depth: 62, unconfirmed: true },
      { id: 'unknown-fixture', name: '待核展具', kind: 'fixture', x: 2000, y: 1200, width: 500, depth: 400, unconfirmed: true },
    ],
  })

  assert.equal(payload.layout.width, 6000)
  assert.equal(payload.layout.depth, 6000)
  assert.equal(payload.layout.walls.length, 4)
  assert.deepEqual(payload.layout.walls.map(wall => [wall.id, wall.y, wall.length, wall.angle]), [
    ['rear-wall', 0, 5952, 0],
    ['left-wall', 0, 5952, 90],
    ['right-wall', 0, 5952, 90],
    ['unknown-wall', 5938, 992, 0],
  ])
  assert.deepEqual(payload.layout.walls.map(wall => wall.x), [0, 0, 5938, 0])
  assert.equal(payload.layout.fixtures[0].kind, 'display')
  assert.equal(payload.layout.fixtures[0].y, 1304)
  assert.equal(payload.layout.fixtures.length, 2)
  assert.deepEqual(payload.layout.brief, { theme: '新品体验展', decor: '蓝白配色' })
})

test('preserves model-backed fixture kinds in the FS62 render payload', () => {
  const payload = buildFs62RenderPayload({
    width: 6,
    depth: 3,
    height: 2.5,
    brief: { theme: '', decor: '' },
    entities: [
      { id: 'counter', name: '接待台', kind: 'fixture', x: 0, y: 0, width: 1528, depth: 536, fixtureKind: 'counter', modelId: 'company-zl-jdt005' },
    ],
  })

  assert.equal(payload.layout.fixtures[0].kind, 'counter')
  assert.equal(payload.layout.fixtures[0].modelId, 'company-zl-jdt005')
})

test('maps the rendered artwork onto each wall face', () => {
  const payload = buildFs62RenderPayload({
    width: 3,
    depth: 3,
    height: 2.5,
    brief: { theme: '', decor: '' },
    entities: [{ id: 'rear-wall', name: '主墙', kind: 'wall', x: 496, y: 2938, width: 1984, depth: 62 }],
    artworkImages: { 'rear-wall:front': 'data:image/jpeg;base64,front' },
  })

  assert.deepEqual(payload.preview_faces, {
    'w1-front': 'wall:主墙:front',
    'w1-back': 'wall:主墙:back',
  })
  assert.deepEqual(payload.artworkFiles, { 'w1-front': 'data:image/jpeg;base64,front' })
})

test('automatic artwork alignment follows geometry even with generated IDs and mirrored angles', async () => {
  const { artworkDirection } = await server.ssrLoadModule('/src/features/fs62-layout/arch-geometry.ts')
  const horizontal = { id: 'generated-wall-7', x: 500, y: 0, width: 2976, depth: 62 }
  const vertical = { id: 'arbitrary', x: 0, y: 500, width: 62, depth: 992 }
  assert.equal(artworkDirection(horizontal, 6000, 3000), 'front')
  assert.equal(artworkDirection({ ...horizontal, y: 2938 }, 6000, 3000), 'back')
  for (const angle of [90, -90]) {
    assert.equal(artworkDirection({ ...vertical, angle }, 6000, 3000), 'left')
    assert.equal(artworkDirection({ ...vertical, angle, x: 5938 }, 6000, 3000), 'right')
  }
})

test('model source hash survives draft JSON round-trip', async () => {
  const { fs62SourceHash } = await server.ssrLoadModule('/src/services/api/fs62-render.ts')
  const draft = { faces: { a: { style: undefined } }, entities: [{ id: 'wall', bare: undefined }] }
  assert.equal(await fs62SourceHash(draft), await fs62SourceHash(JSON.parse(JSON.stringify(draft))))
})
