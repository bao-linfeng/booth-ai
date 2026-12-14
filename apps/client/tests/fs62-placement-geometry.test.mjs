import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
})
after(() => server.close())

const { entitiesOverlap, resolveEntityPosition } = await server.ssrLoadModule('/src/features/fs62-layout/placement-geometry.ts')

const fixture = { id: 'table', name: '桌子', kind: 'fixture', x: 100, y: 100, width: 100, depth: 80, movable: true }
const wall = { id: 'wall', name: '墙', kind: 'wall', x: 300, y: 100, width: 200, depth: 40 }

test('touching edges are allowed while intersecting footprints overlap', () => {
  assert.equal(entitiesOverlap(fixture, { ...fixture, x: 200 }), false)
  assert.equal(entitiesOverlap(fixture, { ...fixture, x: 199 }), true)
})

test('blocks furniture overlap and slides along the unobstructed axis', () => {
  assert.deepEqual(resolveEntityPosition(fixture, 250, 120, [fixture, wall], 1000, 1000), { x: 100, y: 120 })
})

test('snaps nearby walls together without introducing another collision', () => {
  assert.deepEqual(resolveEntityPosition(wall, 505, 100, [wall, { ...wall, id: 'anchor', x: 700 }], 1000, 1000), { x: 500, y: 100 })
  assert.deepEqual(resolveEntityPosition(wall, 505, 100, [wall, { ...wall, id: 'anchor', x: 700 }, { ...fixture, id: 'obstacle', x: 500, y: 110 }], 1000, 1000), { x: 505, y: 60 })
})
