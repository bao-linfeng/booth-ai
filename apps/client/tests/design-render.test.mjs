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
      '@/lib/api-client': 'virtual:design-api',
      '@': fileURLToPath(new URL('../src', import.meta.url)),
    },
  },
  plugins: [{
    name: 'design-api',
    resolveId(id) { if (id === 'virtual:design-api') return id },
    load(id) {
      if (id === 'virtual:design-api') return `
        export const requests = []
        export async function apiFetch(path, options) {
          requests.push({ path, options })
          if (path === '/api/v1/client/design/canvas-templates') return { data: { items: [{ key: 'blue' }] } }
          const id = path.split('/').pop()
          const modelUrl = 'https://storage.example/' + id
          return { data: { modelUrl, modelType: id === 'framework' ? 'structure' : 'full', previews: { right: modelUrl + '/right.png', left: modelUrl + '/left.png' } } }
        }
      `
    },
  }],
})
after(() => server.close())

const { submitDesignModelJob, getLatestDesignModelJob, buildDesignRenderPayload, downloadDesignGlb, downloadDesignRender } = await server.ssrLoadModule('/src/services/api/design/model-jobs.ts')

test('design APIs use the unified template response and distinguish model types', async () => {
  const { requests } = await server.ssrLoadModule('virtual:design-api')
  const { fetchCanvasTemplates } = await server.ssrLoadModule('/src/services/api/design/canvas-templates.ts')
  assert.deepEqual(await fetchCanvasTemplates(), [{ key: 'blue' }])
  for (const modelType of ['structure', 'full']) {
    await submitDesignModelJob('design', { layout: {} }, 'hash', modelType, 7)
    const { path, options } = requests.at(-1)
    assert.equal(path, '/api/v1/client/design/model-jobs')
    assert.equal(options.body.modelType, modelType)
    assert.equal(options.body.draftRevision, 7)
    assert.equal(options.headers['X-Design-Browser'], '1')
    assert.ok(!('structureOnly' in options.body))
    await getLatestDesignModelJob('design', 'hash', modelType)
    assert.equal(requests.at(-1).path, '/api/v1/client/design/model-jobs/latest?designId=design&sourceHash=hash&modelType=' + modelType)
  }
})

test('BOM preview distinguishes a browser draft from saved and anonymous layouts', async () => {
  const { requests } = await server.ssrLoadModule('virtual:design-api')
  const { previewDesignBom } = await server.ssrLoadModule('/src/services/api/design/bom.ts')
  const signal = new AbortController().signal
  for (const designId of [undefined, 'saved-design']) {
    await previewDesignBom({ width: 3000 }, signal, designId)
    const { path, options } = requests.at(-1)
    assert.equal(path, '/api/v1/client/design/bom/preview')
    assert.equal(options.body.designId, designId)
    assert.equal(options.body.draftId, undefined)
  }
  await previewDesignBom({ width: 3000 }, signal, { draftId: 'draft' })
  assert.equal(requests.at(-1).options.headers['X-Design-Browser'], '1')
  assert.deepEqual(requests.at(-1).options.body, { draftId: 'draft', layout: { width: 3000 } })
})

test('unsupported product systems show an actionable message and unrelated errors keep their own fallback', async () => {
  const { productSystemError } = await server.ssrLoadModule('/src/features/design/product-system.ts')
  assert.match(productSystemError({ data: { error: { reason: 'DESIGN_BOM_RULES_INVALID' } } }), /算量/)
  assert.equal(
    productSystemError({
      data: {
        error: {
          reason: 'DESIGN_BOM_RULES_INVALID',
          details: { errors: [{ message: '「背景墙」尺寸不标准' }, { message: '「侧墙」未对齐孔位' }] },
        },
      },
    }),
    '「背景墙」尺寸不标准；「侧墙」未对齐孔位',
  )
  assert.match(productSystemError({ data: { error: { reason: 'DESIGN_BOM_RULES_UNINITIALIZED' } } }), /初始化/)
  assert.match(productSystemError({ data: { error: { reason: 'DESIGN_PRODUCT_SYSTEM_CONFLICT' } } }), /冲突/)
  assert.match(productSystemError({ data: { error: { reason: 'DESIGN_PRODUCT_SYSTEM_UNSUPPORTED' } } }), /产品体系/)
  assert.equal(productSystemError(new Error('offline')), undefined)
})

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
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  let data = png
  let closed = false
  globalThis.createImageBitmap = async blob => {
    if (!Buffer.from(await blob.arrayBuffer()).equals(png)) throw new Error('decode failed')
    return { close: () => { closed = true } }
  }
  t.after(() => { delete globalThis.createImageBitmap })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.credentials, 'omit')
    if (url.endsWith('/left.png')) return new Response('<html>error</html>')
    assert.equal(url, 'https://storage.example/saved/right.png')
    return new Response(data)
  })
  await downloadDesignRender('saved', 'right')
  assert.ok(closed)
  data = Buffer.concat([png.subarray(0, 8), Buffer.alloc(120)])
  await assert.rejects(downloadDesignRender('saved', 'right'), /无效的 PNG/)
  data = png.subarray(0, -1)
  await assert.rejects(downloadDesignRender('saved', 'right'), /无效的 PNG/)
  data = Buffer.concat([png.subarray(0, 8), png.subarray(-12)])
  await assert.rejects(downloadDesignRender('saved', 'right'), /decode failed/)
  await assert.rejects(downloadDesignRender('saved', 'left'), /无效的 PNG/)
  await assert.rejects(downloadDesignRender('saved', 'front'), /尚未就绪/)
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
  await downloadDesignGlb('model')
  await downloadDesignGlb('framework')
  assert.deepEqual(requests, ['https://storage.example/model', 'https://storage.example/framework'])
  await assert.rejects(downloadDesignGlb('invalid'), /无效的 GLB/)
  await assert.rejects(downloadDesignGlb('failed'), /模型下载失败/)
  assert.deepEqual(files, ['FS62.glb', 'FS62-framework.glb'])
})

test('includes unconfirmed entities in the FS62 render payload', () => {
  const payload = buildDesignRenderPayload({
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
  const payload = buildDesignRenderPayload({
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
  const payload = buildDesignRenderPayload({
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
  const { artworkDirection } = await server.ssrLoadModule('/src/features/design/product-system.ts')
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
  const { designSourceHash } = await server.ssrLoadModule('/src/services/api/design/model-jobs.ts')
  const draft = { faces: { a: { style: undefined } }, entities: [{ id: 'wall', bare: undefined }] }
  assert.equal(await designSourceHash(draft), await designSourceHash(JSON.parse(JSON.stringify(draft))))
})

test('45 and 270 degree geometry survives draft reopening and matches BOM, full and structure payloads', async () => {
  const { toBomLayout } = await server.ssrLoadModule('/src/features/design/product-system.ts')
  const config = { width: 6, depth: 3, height: 2.5, wings: 'none', stations: 0, carpet: 'gray' }
  const entities = [
    { id: 'diagonal', name: '斜墙', kind: 'wall', width: 1488, depth: 62, angle: 45, x: 1200, y: 500, locked: true },
    { id: 'side', name: '侧墙', kind: 'wall', width: 62, depth: 1984, angle: 270, x: 5000, y: 400,
      arches: [{ offset: 496, span: 992, reach: 1488, side: -1 }] },
    { id: 'door', name: '门', kind: 'door', width: 992, depth: 62, height: 2480, angle: 315, x: 300, y: 1500 },
    { id: 'desk', name: '桌', kind: 'fixture', width: 1200, depth: 560, angle: 90, x: 3000, y: 0 },
  ]
  const draft = JSON.parse(JSON.stringify({ config, entities }))
  assert.deepEqual(draft.entities, entities)
  const bom = toBomLayout(config, draft.entities)
  for (const modelType of ['full', 'structure']) {
    const items = modelType === 'full' ? draft.entities : draft.entities.filter(item => item.kind !== 'fixture')
    const { layout } = buildDesignRenderPayload({ ...config, entities: items, brief: { theme: '', decor: '' }, modelType })
    for (const group of ['walls', 'doors', 'fixtures']) {
      for (const [index, item] of layout[group].entries()) {
        for (const field of ['name', 'x', 'y', 'angle', 'length', 'thickness', 'width', 'depth']) {
          assert.equal(item[field], bom[group][index][field])
        }
      }
    }
    assert.deepEqual(layout.walls[1].arches, bom.walls[1].arches)
    assert.deepEqual(layout.walls.map(wall => wall.length), [1488, 1984])
    assert.equal(layout.doors[0].angle, 315)
    assert.equal(layout.fixtures.length, modelType === 'full' ? 1 : 0)
  }
})
