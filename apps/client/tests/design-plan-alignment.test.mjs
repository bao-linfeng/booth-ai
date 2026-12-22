import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
})
after(() => server.close())

const { alignPlacement } = await server.ssrLoadModule('/src/features/design/plan-alignment.ts')
const { positionIsClear, footprint } = await server.ssrLoadModule('/src/features/design/placement-geometry.ts')
const fixture = { id: 'desk', kind: 'fixture', x: 100, y: 200, width: 400, depth: 300 }

test('alignment returns the snapped floor centre and both guide locations', () => {
  const item = { ...fixture, x: 2810, y: 1330 }
  assert.deepEqual(alignPlacement(item, [item], 6000, 3000),
    { x: 2800, y: 1350, guideX: 3000, guideY: 1500 })
})

test('parallel fixtures use equal gaps with neighbours on both sides', () => {
  const left = { ...fixture, id: 'left' }
  const right = { ...fixture, id: 'right', x: 1500 }
  const item = { ...fixture, x: 818 }
  const result = alignPlacement(item, [left, right], 6000, 3000)
  assert.equal(result.x, 800)
  assert.equal(result.guideX, 1000)
  assert.equal(result.x - left.x - left.width, right.x - result.x - item.width)
})

test('a diagonal wall can align to a post edge without overlapping or leaving the booth', () => {
  const wall = { id: 'wall', kind: 'wall', angle: 45, x: 1020, y: 820, width: 992, depth: 62 }
  const post = { id: 'post', kind: 'column', x: 938, y: 800, width: 62, depth: 62 }
  const result = alignPlacement(wall, [post], 6000, 3000)
  assert.equal(result.x, 1000)
  assert.equal(result.guideX, 1000)
  assert.equal(positionIsClear(wall, result.x, result.y, [post]), true)
  const edge = alignPlacement({ ...wall, x: 5240, y: 2240 }, [], 6000, 3000)
  assert.ok(edge.x + footprint(wall).width <= 6000)
  assert.ok(edge.y + footprint(wall).depth <= 3000)
})

test('a centre guide must not pull a fixture into a nearby object', () => {
  const obstacle = { ...fixture, id: 'other', x: 2420, y: 1350 }
  const item = { ...fixture, x: 2830, y: 1350 }
  const result = alignPlacement(item, [obstacle], 6000, 3000)
  assert.equal(result.x, 2820)
  assert.equal(positionIsClear(item, result.x, result.y, [obstacle]), true)
})
