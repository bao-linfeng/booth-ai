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
const { templateEntities, toBomLayout } = await server.ssrLoadModule('/src/features/design/product-system.ts')
const config = { width: 6, depth: 3, height: 2.5, wings: 'both', stations: 6, carpet: 'gray' }
const wall = { id: 'wall', kind: 'wall', name: '墙', x: 0, y: 0, width: 992, depth: 62 }
const fixture = { id: 'table', kind: 'fixture', name: '桌', x: 0, y: 62, width: 800, depth: 600 }

test('all editor presets and touching edges pass production layout checks', () => {
  for (const width of [3, 4, 5, 6]) {
    for (const wings of ['none', 'both', 'left', 'right']) {
      const plan = { ...config, width, wings }
      assert.deepEqual(layoutChecks(templateEntities(plan), plan), [])
    }
  }
  assert.deepEqual(layoutChecks([wall, fixture], config), [])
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
