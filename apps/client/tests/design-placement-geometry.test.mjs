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

const { entitiesOverlap, resolveEntityPosition, nearestPlacement, footprint } = await server.ssrLoadModule('/src/features/design/placement-geometry.ts')

const { templateEntities } = await server.ssrLoadModule('/src/features/design/product-system.ts')
const { useLayoutEditing, placementError } = await server.ssrLoadModule('/src/features/design/useLayoutEditing.ts')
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

const base = { width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6, carpet: 'gray' }

function editor(items = []) {
  const config = { ...base }
  const entities = { value: items }
  const selectedId = { value: items[0]?.id ?? null }
  return { config, entities, selectedId, ...useLayoutEditing(config, entities, selectedId) }
}

test('nearest placement matches exhaustive integer search against rotated obstacles', () => {
  const others = [{ ...fixture, id: 'obstacle', x: 4, y: 5, width: 11, depth: 3, angle: 135 }]
  for (const angle of [0, 45, 90, 135, 180, 225, 270, 315]) {
    const item = { ...fixture, width: 7, depth: 3, x: 6, y: 6, angle }
    const box = footprint(item)
    const distance = p => (p.x - item.x) ** 2 + (p.y - item.y) ** 2
    let best = Infinity
    for (let x = 0; x + box.width <= 20; x++) {
      for (let y = 0; y + box.depth <= 20; y++) {
        if (!entitiesOverlap({ ...item, x, y }, others[0])) best = Math.min(best, distance({ x, y }))
      }
    }
    const actual = nearestPlacement(item, others, 20, 20)
    assert.equal(distance(actual), best)
    assert.equal(entitiesOverlap(actual, others[0]), false)
  }
})

test('manual additions use free locations, and a full floor stays unchanged', () => {
  const edit = editor()
  for (const kind of ['fixture', 'fixture', 'wall', 'door', 'column']) edit.addEntity(kind, { name: kind })
  assert.equal(edit.entities.value.length, 5)
  for (const item of edit.entities.value) assert.equal(placementError(item, edit.entities.value, 6000, 3000), '')
  const full = editor([{ ...fixture, x: 0, y: 0, width: 6000, depth: 3000 }])
  full.addEntity('column', { name: '立柱' })
  assert.match(full.editError.value, /空闲位置/)
  assert.equal(full.entities.value.length, 1)
})

test('property edits reject overlap, rotated overflow and invalid product sizes atomically', () => {
  const edit = editor([{ ...fixture, angle: 45 }, { ...fixture, id: 'neighbor', x: 300 }])
  for (const patch of [{ x: 300 }, { x: 5880 }, { depth: 0 }, { width: 1.5 }, { x: NaN }]) {
    assert.equal(edit.updateSelected(patch), false)
    assert.deepEqual(edit.entities.value[0], { ...fixture, angle: 45 })
  }
  for (const [kind, width] of [['door', 992], ['column', 62], ['wall', 992]]) {
    const item = editor([{ ...wall, kind, width, depth: 62 }])
    assert.equal(item.updateSelected({ width: width - 1 }), false)
    assert.equal(item.updateSelected({ depth: 63 }), false)
  }
  edit.changeConfig({ height: 6.1 })
  assert.equal(edit.config.height, 2.5)
})

test('new and resized templates fit every supported width, failed shrink is atomic', () => {
  for (const width of [3, 4, 5, 6]) {
    const edit = editor(templateEntities(base))
    edit.changeConfig({ width })
    assert.equal(edit.config.width, width)
    for (const items of [edit.entities.value, templateEntities({ ...base, width })]) {
      for (const item of items) assert.equal(placementError(item, items, width * 1000, 3000), '')
    }
  }
  const items = [{ ...fixture, x: 5500 }, { ...fixture, id: 'large', width: 3500 }]
  const edit = editor(items)
  edit.changeConfig({ width: 3 })
  assert.equal(edit.config.width, 6)
  assert.equal(edit.entities.value[0].x, 5500)
  assert.equal(edit.selectedId.value, 'large')
  assert.match(edit.editError.value, /保留原布局/)
})

test('switching wings retains edited wall, arch, column and selection', () => {
  const items = templateEntities(base)
  const left = items.find(item => item.id === 'left-wall')
  left.arches = [{ offset: 0, span: 496, reach: 992 }]
  left.depth = 496
  const edit = editor(items)
  edit.selectEntity(left.id)
  edit.changeConfig({ wings: 'left' })
  assert.equal(edit.config.wings, 'left')
  assert.equal(edit.entities.value.some(item => item.id === 'right-wall'), false)
  edit.changeConfig({ wings: 'both' })
  assert.equal(edit.entities.value.find(item => item.id === left.id), left)
  assert.equal(edit.entities.value.find(item => item.id === 'left-column'), items.find(item => item.id === 'left-column'))
  assert.equal(edit.selectedId.value, left.id)
  assert.equal(left.arches.length, 1)
})

test('precise movements can leave a wall joint without disabling collision checks', () => {
  const anchor = { ...wall, id: 'anchor', x: 500 }
  const move = (x, snap) => resolveEntityPosition(wall, x, 100, [wall, anchor], 1000, 1000, snap).x
  assert.equal(move(290, true), 300)
  assert.equal(move(250, true), 250)
  assert.equal(move(290, false), 290)
  assert.equal(move(299, false), 299)
  assert.equal(move(310, false), 300)
})
