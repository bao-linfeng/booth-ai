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

const { layoutChecks } = await server.ssrLoadModule('/src/features/design/layout-checks.ts')
const { generatedLayout, fitGeneratedLayout } = await server.ssrLoadModule('/src/features/design/generated-layout.ts')
const { defaultWallHeight, templateEntities, toBomLayout } = await server.ssrLoadModule('/src/features/design/product-system.ts')
const config = { width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6, carpet: 'gray' }
const wall = { id: 'wall', kind: 'wall', name: '墙', x: 0, y: 0, width: 992, depth: 62 }
const fixture = { id: 'table', kind: 'fixture', name: '桌', x: 0, y: 62, width: 800, depth: 600 }

const projection = { summary: '', checks: [], entrance: 'bottom', topStructures: [], storageRooms: [], fixtures: [],
  walls: [{ name: '后墙', x: 0, y: 975, width: 1000, depth: 25, lengthMm: 6000 }] }

test('concept plan fits the corner joint and moves four overlapping chairs without moving the table', () => {
  const plan = { ...projection, walls: [...projection.walls,
    { name: '左墙', x: 0, y: 0, width: 18, depth: 1000, lengthMm: 3000 }],
    fixtures: [[616, 329, 91, 179], [780, 332, 91, 179], [619, 666, 87, 165], [792, 659, 87, 165], [662, 412, 150, 300]]
      .map(([x, y, width, depth], index) => ({ name: index === 4 ? '圆桌' : '椅', x, y, width, depth })) }
  const { entities } = generatedLayout(plan, config)
  assert.deepEqual(layoutChecks(entities, config), [])
  assert.equal(entities[1].y + entities[1].depth, entities[0].y)
  assert.equal(entities[1].x, entities[0].x)
  assert.deepEqual([entities.at(-1).x, entities.at(-1).y], [3972, 1236])
  const bom = toBomLayout(config, entities)
  assert.deepEqual(bom.walls.map(item => [item.length, item.thickness]), [[5952, 62], [2480, 62]])
  assert.equal(bom.fixtures.length, 5)
  assert.deepEqual(fitGeneratedLayout(entities, config).entities, entities)
})

test('image recognition maps small named posts to columns and leaves ambiguous structures for review', () => {
  const plan = { ...projection, walls: [...projection.walls,
    { name: '左侧落地立柱', x: 0, y: 350, width: 13, depth: 25 },
    { name: '右侧落地立柱', x: 987, y: 515, width: 13, depth: 25 },
    { name: '未知', x: 500, y: 500, width: 13, depth: 25 }] }
  const { entities } = generatedLayout(plan, config)
  const bom = toBomLayout(config, entities)
  assert.equal(bom.columns.length, 2)
  assert.equal(bom.walls.length, 1)
  assert.equal(entities.at(-1).unconfirmed, true)
  assert.equal(layoutChecks(entities, config).length, 1)
})

test('repair preview preserves locks, arch hosts and impossible collisions without mutating saved input', () => {
  const items = [
    { ...wall, id: 'generated-wall-0', unconfirmed: true, arches: [{ span: 496, reach: 992, offset: 0 }] },
    { ...fixture, id: 'generated-fixture-0', width: 6000, depth: 3000, y: 0, locked: true },
    { ...fixture, id: 'generated-fixture-1' },
  ]
  const saved = structuredClone(items)
  const result = fitGeneratedLayout(items, config)
  assert.deepEqual(result.entities, saved)
  assert.ok(result.checks.some(note => note.includes('没有足够')))
  assert.ok(layoutChecks(result.entities, config).some(issue => issue.blocking))
  assert.deepEqual(items, saved)
})

test('all editor presets and touching edges pass production layout checks', () => {
  for (const width of [3, 4, 5, 6]) {
    for (const wings of ['none', 'both', 'left', 'right']) {
      const plan = { ...config, width, wings }
      assert.deepEqual(layoutChecks(templateEntities(plan), plan), [])
    }
  }
  assert.deepEqual(layoutChecks([wall, fixture], config), [])
})

test('default walls and columns adapt to venue height, explicit heights and finished doors stay fixed', () => {
  for (const [limit, expected] of [[2400, 1984], [2494, 1984], [2495, 2480], [2991, 2976]]) {
    const plan = { ...config, height: limit / 1000 }
    assert.equal(defaultWallHeight(limit), expected)
    assert.deepEqual(layoutChecks([wall], plan), [])
    assert.deepEqual(layoutChecks([{ ...wall, kind: 'column', width: 62 }], plan), [])
    assert.equal(toBomLayout(plan, [wall]).walls[0].height, undefined)
    for (const item of [{ ...wall, height: 2480 }, { ...wall, kind: 'door' }]) {
      assert.equal(layoutChecks([item], plan).some(issue => issue.blocking), limit < 2495)
    }
  }
  const explicit = { ...wall, height: 2480 }
  assert.equal(layoutChecks([explicit], config, [], 21)[0].blocking, true)
  assert.deepEqual(layoutChecks([explicit], config, [], 20), [])
  assert.deepEqual(layoutChecks([fixture], config), [])
})

test('recognition projections are marked for review and excluded from BOM without blocking other items', () => {
  const items = [wall, { ...fixture, y: 0, unconfirmed: true }]
  const issues = layoutChecks(items, config)
  assert.equal(issues.length, 1)
  assert.equal(issues[0].id, fixture.id)
  assert.equal(issues[0].blocking, false)
  assert.match(issues[0].message, /未纳入物料清单/)
  assert.equal(toBomLayout(config, items).fixtures.length, 0)
})

test('rotated bounds, overlap, standard sizes and invalid arch reach require repair', () => {
  const problems = [
    [{ ...wall, x: 5300, angle: 45 }],
    [wall, { ...fixture, y: 61 }],
    [{ ...wall, width: 990 }],
    [{ ...wall, height: 2400 }],
    [{ ...wall, kind: 'door', height: 2976 }],
    [{ ...wall, kind: 'door', width: 994 }],
    [{ ...wall, kind: 'column' }],
    [{ ...wall, arches: [{ offset: 0, span: 992, reach: 3968 }] }],
  ]
  for (const items of problems) {
    const issues = layoutChecks(items, config)
    assert.equal(issues[0]?.blocking, true, JSON.stringify(items))
    assert.equal(issues[0].id, items.at(-1).id)
  }
})

test('height checks use catalog and draft dimensions including the deck, while door detail requires review', () => {
  const item = { ...fixture, modelId: 'a', height: 2485 }
  const door = { ...wall, kind: 'door' }
  const issues = layoutChecks([door, item], config, [{ id: 'a', height: 2486 }])
  assert.deepEqual(issues.map(issue => [issue.id, issue.blocking]), [[item.id, true], [door.id, false]])
  assert.deepEqual(layoutChecks([item], config), [])
  assert.equal(layoutChecks([{ ...item, height: 2486 }], config)[0].blocking, true)
})
