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
      '@/lib/api-client': fileURLToPath(new URL('./mocks/api-client.mjs', import.meta.url)),
      '@': fileURLToPath(new URL('../src', import.meta.url)),
    },
  },
})
after(() => server.close())

const { buildFs62RenderPayload } = await server.ssrLoadModule('/src/services/api/fs62-render.ts')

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
