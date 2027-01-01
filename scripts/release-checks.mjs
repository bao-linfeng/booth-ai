import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig } from '../apps/server/src/config.ts'

const namespaces = { aliyun: 'booth-aliyun', 'lingtong-test': 'booth-lt-test', 'lingtong-prod': 'booth-lt-prod' }
const aliyunClient = 'https://boothai.baolinfeng.cn'
const enterpriseAPI = 'https://api.lingtong.net.cn'

export function profile(target) {
  if (!Object.hasOwn(namespaces, target)) throw Error('Unknown target')
  return { api: '', adminApi: '/api', namespace: namespaces[target], quote: target === 'lingtong-test' }
}

function requireValues(actual, expected) {
  for (const [name, value] of Object.entries(expected))
    if (actual[name] !== value) throw Error('Unexpected or missing setting: ' + name)
}

export function checkFrontendEnv(target, app, env) {
  const p = profile(target)
  requireValues(env, app === 'client' ? {
    VITE_API_BASE_URL: p.api, VITE_LINGTONG_API_URL: enterpriseAPI, VITE_DESIGN_QUOTE_ENABLED: String(p.quote),
  } : {
    VITE_GLOB_API_URL: p.adminApi, VITE_APP_NAMESPACE: p.namespace, VITE_BASE: '/',
    VITE_ROUTER_HISTORY: 'hash', VITE_NITRO_MOCK: 'false',
  })
  if (Object.keys(env).some(k => (k.startsWith('VITE_GLOB_') && k !== 'VITE_GLOB_API_URL') ||
      /PASSWORD|PRIVATE_KEY|SECRET|TOKEN|SMTP_|DATABASE_URL|ACCESS_KEY|API_KEY/i.test(k)))
    throw Error('Unexpected public configuration variable')
}

function checkSharedSmtp(env, source) {
  for (const k of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM']) {
    if (!source?.[k]?.trim() || env[k]?.trim() !== source[k].trim())
      throw Error('Missing or different shared mail setting: ' + k)
  }
  // Compare the effective TLS mode, including the server's port-based default.
  const secure = settings => settings.SMTP_SECURE?.trim() || String(Number(settings.SMTP_PORT) === 465)
  if (secure(env) !== secure(source)) throw Error('Different shared mail setting: SMTP_SECURE')
}

export function checkRuntime(target, env, sharedSmtp) {
  requireValues(env, { DEPLOY_TARGET: target, NODE_ENV: 'production', DESIGN_QUOTE_ENABLED: String(profile(target).quote), EXTERNAL_API_URL: enterpriseAPI })
  for (const name of ['DATABASE_URL', 'REDIS_URL', 'SESSION_SECRET', 'AI_MODEL_ENCRYPTION_KEY', 'S3_ENDPOINT',
    'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'S3_BUCKET', 'CLIENT_PUBLIC_URL', 'S3_PUBLIC_ENDPOINT', 'CORS_ORIGINS']) {
    if (!env[name] || /<[^>]*>|\$\{/.test(env[name])) throw Error('Missing runtime value: ' + name)
  }
  // Use the same parser as the deployed API and Worker, including URL, TLS and timeout checks.
  checkSharedSmtp(env, sharedSmtp)
  const { designRenderer, corsOrigins: origins, csVisitorCookieSecure } = loadConfig(env)
  const test = target === 'lingtong-test'
  if (!origins.includes(env.CLIENT_PUBLIC_URL) || new Set(origins).size < 2) throw Error('Check CORS_ORIGINS')
  for (const origin of [...origins, env.S3_PUBLIC_ENDPOINT]) {
    let url
    try { url = new URL(origin) } catch { throw Error('Invalid public URL') }
    if (url.origin !== origin || !(url.protocol === 'https:' || test && url.protocol === 'http:') ||
      /^(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(url.hostname) ||
      target !== 'aliyun' && /(^|\.)baolinfeng\.cn$/i.test(url.hostname) ||
      !test && url.hostname === '36.153.53.85') throw Error('Public URL does not match target')
  }
  if (target === 'aliyun') {
    requireValues(env, { CLIENT_PUBLIC_URL: aliyunClient, S3_PUBLIC_ENDPOINT: aliyunClient })
    if (new Set(origins).size !== 2 || !origins.includes('https://boothadmin.baolinfeng.cn')) throw Error('Check Aliyun origins')
  }
  if (env.CLIENT_PUBLIC_URL.startsWith('https:') && (env.ALLOW_HTTP_CLIENT_PUBLIC_URL?.trim() === 'true' || !csVisitorCookieSecure))
    throw Error('Remove test-only HTTP overrides')
  if (!['true', 'false'].includes(env.FS62_RENDER_ENABLED)) throw Error('Check FS62_RENDER_ENABLED')
  if (designRenderer.enabled && (env.DESIGN_RENDER_MODE !== 'bridge' || !URL.canParse(designRenderer.bridgeUrl) ||
    !/^https?:\/\//.test(designRenderer.bridgeUrl) || !env.FS62_BRIDGE_TOKEN_FILE?.startsWith('/') ||
    target !== 'aliyun' && /172\.30\.62\.1|host\.docker\.internal|baolinfeng\.cn/i.test(designRenderer.bridgeUrl)))
    throw Error('Check render bridge configuration')
}

export function checkServerArchive(previous, { name, dirty, commit, platform, sha256 }) {
  if (dirty || previous.dirty !== false || previous.commit !== commit || previous.server?.file !== name ||
      previous.server.platform !== platform || previous.server.sha256 !== sha256)
    throw Error('Server archive must be from a clean build of this commit and platform, with matching release.json')
}

export function checkSite(target, app, dist, storeKey) {
  const p = profile(target)
  const html = readFileSync(join(dist, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
  const scripts = [...html.matchAll(/<script[^>]+src="\/([^"]+\.js)"/g)].map(m => m[1])
  if (!scripts.length || scripts.some(path => path.includes('..'))) throw Error('Invalid site entry')
  const sources = scripts.map(path => readFileSync(join(dist, path), 'utf8'))
  if (app === 'admin') {
    const config = sources[scripts.findIndex(path => /^_app-config.*\.js$/.test(path))]
    const json = config?.match(/window\._VBEN_ADMIN_PRO_APP_CONF_=(\{.*?\});/)?.[1]
    if (!json || JSON.parse(json).VITE_GLOB_API_URL !== p.adminApi) throw Error('Wrong admin runtime API')
  }
  let namespace = false, key = false
  for (const file of readdirSync(dist, { recursive: true, withFileTypes: true })) {
    if (file.isSymbolicLink() || /^(\.env($|\.)|id_ed25519|.*\.(pem|key|log|map|dump|zip|tar|gz)$)/i.test(file.name))
      throw Error('Unexpected file in site')
    if (!file.isFile() || !/\.(html|js|css|json|svg|txt)$/i.test(file.name)) continue
    const source = readFileSync(join(file.parentPath, file.name), 'utf8')
    if (/localhost:50(30|31)|localhost:3030|127\.0\.0\.1:(3030|503[01])|-----BEGIN [A-Z ]*PRIVATE KEY-----|SMTP_PASSWORD\s*=|36\.153\.53\.85/.test(source)
      || /baolinfeng\.cn/i.test(source)) throw Error('Unexpected host or secret in ' + file.name)
    namespace ||= source.includes(p.namespace)
    key ||= !!storeKey && source.includes(storeKey)
  }
  if (app === 'admin' && (!namespace || !key)) throw Error('Admin namespace or storage key not applied')
}

// Inspect each saved layer, including files removed in subsequent layers.
export function inspectImage(path, platform) {
  const extract = name => execFileSync('tar', ['-xOf', path, name], { maxBuffer: 256 * 1024 * 1024 })
  const images = JSON.parse(extract('manifest.json'))
  if (images.length !== 1) throw Error('Expected one server image')
  const [{ Config, RepoTags, Layers }] = images
  const configBytes = extract(Config)
  const config = JSON.parse(configBytes)
  if (config.os + '/' + config.architecture !== platform || !/^booth-ai-server:[\w.-]+$/.test(RepoTags?.[0]) ||
      config.config.Env.some(e => /^(SMTP_|DATABASE_URL=|REDIS_URL=|SESSION_SECRET=|AI_MODEL_ENCRYPTION_KEY=|S3_SECRET_KEY=)/.test(e)))
    throw Error('Unexpected server image or embedded settings')
  let ready = false
  for (const layer of Layers) {
    const paths = execFileSync('tar', ['-tf', '-'], { input: extract(layer), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    if (/(^|\/)(smtp-defaults\.json|\.env(\..*)?|id_ed25519|fs62-bridge-token|.*\.key)$/mi.test(paths))
      throw Error('Private file detected in image layer')
    ready ||= paths.includes('app/dist/worker.js')
  }
  if (!ready) throw Error('Missing worker')
  const configDigest = 'sha256:' + createHash('sha256').update(configBytes).digest('hex')
  // Docker's classic store reports the config ID. The containerd store can report the OCI index ID.
  const entries = execFileSync('tar', ['-tf', path], { encoding: 'utf8' }).split(/\r?\n/)
  if (!entries.includes('index.json')) return { image: RepoTags[0], configDigest }
  const { manifests } = JSON.parse(extract('index.json'))
  const digest = manifests[0]?.digest
  if (manifests.length !== 1 || !/^sha256:[0-9a-f]{64}$/.test(digest) ||
      'sha256:' + createHash('sha256').update(extract('blobs/sha256/' + digest.slice(7))).digest('hex') !== digest)
    throw Error('Unexpected OCI image descriptor')
  return { image: RepoTags[0], configDigest, ociDigest: digest }
}
