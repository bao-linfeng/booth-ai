import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs, parseEnv } from 'node:util'
import { checkFrontendEnv, checkRuntime, checkServerArchive, checkSite, inspectImage, profile } from './release-checks.mjs'

const root = resolve(import.meta.dirname, '..')
const { positionals: [target, app, platform], values } = parseArgs({
  options: { runtime: { type: 'string' }, server: { type: 'string' } }, allowPositionals: true,
})
const settings = profile(target)
const apps = ['server', 'renderer', 'client', 'admin']
if (![...apps, 'all'].includes(app) || !['linux/amd64', 'linux/arm64'].includes(platform)) throw Error('Invalid package arguments')
const components = app === 'all' ? apps : [app]
if (values.server && !components.includes('server')) throw Error('ServerArchive requires a server build')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const commit = git('rev-parse', 'HEAD')
const dirty = !!git('status', '--porcelain')
const now = new Date()
const version = now.toISOString().replace(/[-:.TZ]/g, '') + '-' + commit.slice(0, 8)
const parent = join(root, 'release', target)
const destination = join(parent, version)
const manifest = { target, version, commit, dirty, createdAt: now.toISOString(), components, runtimeChecked: !!values.runtime }
if (values.runtime) {
  const runtime = parseEnv(readFileSync(values.runtime, 'utf8'))
  // Compare in memory only. Never merge server settings into the build process or release.
  checkRuntime(target, runtime, parseEnv(readFileSync(join(root, '.env'), 'utf8')))
}
if (existsSync(destination)) throw Error('Release already exists')
mkdirSync(parent, { recursive: true })
const stage = mkdtempSync(join(parent, '.building-'))
const run = (exe, args, cwd = root) => execFileSync(exe, args, { cwd, stdio: 'inherit' })
const tar = (name, directory, files) => run('tar', ['-czf', join(stage, name), '-C', directory, ...files])

function packageServer() {
  let name = 'booth-server-' + version + '.tar'
  const migrations = readdirSync(join(root, 'apps/server/migrations')).filter(n => /^\d+_.+\.sql$/.test(n)).sort()
  if (values.server) {
    const previous = JSON.parse(readFileSync(join(dirname(values.server), 'release.json'), 'utf8'))
    name = basename(values.server)
    checkServerArchive(previous, { name, dirty, commit, platform, sha256: sha256(values.server) })
    copyFileSync(values.server, join(stage, name))
  } else {
    run('pwsh', ['-NoProfile', '-File', join(root, 'scripts/package-server.ps1'),
      '-Version', version, '-Platform', platform, '-OutputDirectory', stage])
  }
  const file = join(stage, name)
  const image = inspectImage(file, platform)
  if (name !== image.image.replace('booth-ai-server:', 'booth-server-') + '.tar') throw Error('Server tag mismatch')
  manifest.server = { file: name, ...image, platform, sha256: sha256(file), migration: migrations.at(-1), migrationCount: migrations.length }
}

function packageRenderer() {
  const files = ['blender-supervisor.mjs', 'fs62-render-bridge.mjs', 'fixture_catalog.py', 'layout_bom.py',
    'layout_model.py', 'render_layout.py', 'render_layout_server.py', 'render_supplements.py']
  tar('renderer.tar.gz', join(root, 'apps/fs62-renderer'), files)
  manifest.renderer = { version, files }
}

function storageKey() {
  const dir = join(root, '.local/deploy', target)
  const keyPath = join(dir, 'admin-store-key')
  mkdirSync(dir, { recursive: true })
  if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
  const value = readFileSync(keyPath, 'utf8').trim()
  if (!/^[0-9a-f]{64}$/i.test(value)) throw Error('Invalid admin-store-key')
  return value
}

function packageSite(component) {
  const cwd = join(root, 'apps', component)
  const admin = component === 'admin'
  const site = admin ? join(cwd, 'apps/web-antd') : cwd
  const envName = '.env.' + target
  if (!existsSync(join(site, envName))) throw Error('Missing ' + component + '/' + envName)
  const require = createRequire(join(cwd, 'package.json'))
  const { loadEnv } = require('vite')
  const env = loadEnv(target, site)
  checkFrontendEnv(target, component, env)
  if (admin) process.env.VITE_APP_STORE_SECURE_KEY = storageKey()
  console.log(component, envName, admin ? settings.adminApi : settings.api || '(same origin)')
  if (process.platform === 'win32') {
    run('pwsh', ['-NoProfile', '-NonInteractive', '-Command', 'pnpm build:' + target + '; exit $LASTEXITCODE'], cwd)
  } else run('pnpm', ['build:' + target], cwd)
  const dist = join(site, 'dist')
  checkSite(target, component, dist, process.env.VITE_APP_STORE_SECURE_KEY)
  tar(component + '.tar.gz', dist, ['.'])
  manifest[component] = admin ? { api: settings.adminApi, namespace: settings.namespace }
    : { api: settings.api, designQuoteEnabled: settings.quote, lingtongApi: env.VITE_LINGTONG_API_URL }
}

try {
  // Only change this child process. Never reuse a shell's previous Vite target.
  for (const key of Object.keys(process.env)) if (/^(VITE_|NODE_ENV$)/i.test(key)) delete process.env[key]
  for (const component of components) {
    if (component === 'server') packageServer()
    else if (component === 'renderer') packageRenderer()
    else packageSite(component)
  }
  writeFileSync(join(stage, 'release.json'), JSON.stringify(manifest, null, 2) + '\n')
  const hashes = readdirSync(stage).sort().map(file => sha256(join(stage, file)) + '  ' + file)
  writeFileSync(join(stage, 'SHA256SUMS'), hashes.join('\n') + '\n')
  renameSync(stage, destination)
  console.log('Release:', destination)
} catch (error) {
  console.error('Incomplete package, do not publish:', stage)
  throw error
}
