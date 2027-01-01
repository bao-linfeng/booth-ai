import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parseEnv } from 'node:util'
import { checkFrontendEnv, checkRuntime as validateRuntime, checkServerArchive, checkSite, profile } from './release-checks.mjs'

const sharedSmtp = {
  SMTP_HOST: 'smtp.example.org', SMTP_FROM: 'test@example.org', SMTP_USER: 'test@example.org',
  SMTP_PORT: '465', SMTP_PASSWORD: randomBytes(16).toString('hex'),
}
const checkRuntime = (target, env) => validateRuntime(target, env, sharedSmtp)

function runtime(target) {
  const env = parseEnv(readFileSync(new URL('../infra/deploy/' + target + '/.env.example', import.meta.url), 'utf8'))
  for (const k of ['SESSION_SECRET', 'AI_MODEL_ENCRYPTION_KEY', 'S3_ACCESS_KEY', 'S3_SECRET_KEY'])
    env[k] = randomBytes(32).toString('hex')
  Object.assign(env, { DATABASE_URL: 'postgres://db/booth', REDIS_URL: 'redis://redis/0', S3_ENDPOINT: 'http://silo:9000' })
  if (target === 'lingtong-prod') Object.assign(env, {
    CLIENT_PUBLIC_URL: 'https://client.example.org', S3_PUBLIC_ENDPOINT: 'https://client.example.org',
    CORS_ORIGINS: 'https://client.example.org,https://admin.example.org',
  })
  return { ...env, ...sharedSmtp }
}

for (const target of ['aliyun', 'lingtong-test', 'lingtong-prod']) {
  test(target + ': public files and deployment template agree', () => {
    for (const [app, dir] of [['client', 'client'], ['admin', 'admin/apps/web-antd']]) {
      const env = parseEnv(readFileSync(new URL('../apps/' + dir + '/.env.' + target, import.meta.url), 'utf8'))
      checkFrontendEnv(target, app, env)
      assert.throws(() => checkFrontendEnv(target, app, { ...env, VITE_SMTP_PASSWORD: 'forbidden' }))
    }
    const env = runtime(target)
    checkRuntime(target, env)
    checkRuntime(target, { ...env, SMTP_SECURE: 'true' })
    for (const key of Object.keys(sharedSmtp)) {
      assert.throws(() => checkRuntime(target, { ...env, [key]: '' }), /shared mail/)
      assert.throws(() => checkRuntime(target, { ...env, [key]: 'different' }), /shared mail/)
    }
    assert.throws(() => checkRuntime(target, { ...env, SMTP_SECURE: 'false' }), /shared mail/)
    assert.throws(() => validateRuntime(target, env, {}), /shared mail/)
    assert.throws(() => checkRuntime(target, { ...env, DEPLOY_TARGET: 'other' }))
    assert.throws(() => checkRuntime(target, { ...env, DATABASE_URL: 'https://example.org' }))
    assert.throws(() => checkRuntime(target, { ...env, FS62_RENDER_ENABLED: '1' }))
    assert.throws(() => checkRuntime(target, { ...env, CLIENT_PUBLIC_URL: 'http://localhost:5030' }))
    assert.throws(() => checkRuntime(target, { ...env, DESIGN_QUOTE_ENABLED: String(!profile(target).quote) }))
  })
}

test('Aliyun uses same-origin API and signs assets for the client site', () => {
  const env = runtime('aliyun')
  assert.equal(env.S3_PUBLIC_ENDPOINT, env.CLIENT_PUBLIC_URL)
  assert.throws(() => checkRuntime('aliyun', { ...env, S3_PUBLIC_ENDPOINT: 'https://boothapi.baolinfeng.cn' }))
  assert.throws(() => checkRuntime('aliyun', { ...env, CORS_ORIGINS: env.CORS_ORIGINS + ',https://boothapi.baolinfeng.cn' }))
})

test('HTTP test mail requires the compatibility flag, HTTPS must remove it', () => {
  const env = runtime('lingtong-test')
  assert.throws(() => checkRuntime('lingtong-test', { ...env, ALLOW_HTTP_CLIENT_PUBLIC_URL: '' }))
  const https = { ...env, CLIENT_PUBLIC_URL: 'https://client.example.org', S3_PUBLIC_ENDPOINT: 'https://client.example.org',
    CORS_ORIGINS: 'https://client.example.org,https://admin.example.org', CS_VISITOR_COOKIE_SECURE: 'true' }
  assert.throws(() => checkRuntime('lingtong-test', https), /overrides/)
  checkRuntime('lingtong-test', { ...https, ALLOW_HTTP_CLIENT_PUBLIC_URL: '' })
})

test('production cannot inherit test overrides, personal endpoints or disabled mail', () => {
  for (const overrides of [
    { SMTP_PORT: 'invalid' }, { SMTP_PASSWORD: '' }, { SMTP_USER: '' }, { SMTP_SECURE: 'yes' },
    { SMTP_HOST: '' }, { CS_VISITOR_COOKIE_SECURE: 'false' }, { ALLOW_HTTP_CLIENT_PUBLIC_URL: 'true' },
    { S3_PUBLIC_ENDPOINT: 'https://boothapi.baolinfeng.cn' }, { S3_PUBLIC_ENDPOINT: 'https://36.153.53.85:18081' },
  ]) assert.throws(() => checkRuntime('lingtong-prod', { ...runtime('lingtong-prod'), ...overrides }))
})

test('promote only a matching clean server build, retaining its original filename', () => {
  const info = { name: 'booth-server-test.tar', dirty: false, commit: 'abc', platform: 'linux/amd64', sha256: 'digest' }
  const previous = { dirty: false, commit: info.commit, server: { file: info.name, platform: info.platform, sha256: info.sha256 } }
  checkServerArchive(previous, info)
  assert.throws(() => checkServerArchive({ ...previous, dirty: true }, info))
  for (const change of [{ dirty: true }, { commit: 'def' }, { platform: 'linux/arm64' }, { sha256: 'other' }, { name: 'renamed.tar' }])
    assert.throws(() => checkServerArchive(previous, { ...info, ...change }))
})

test('check the referenced script, reject private files and cross-target chunks', t => {
  const dir = mkdtempSync(join(tmpdir(), 'booth-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const put = (name, data) => writeFileSync(join(dir, name), data)
  const check = () => checkSite('lingtong-test', 'admin', dir, 'test-key')
  put('index.html', '<script src="/_app-config-live.js"></script>')
  put('main.js', 'booth-lt-test test-key')
  const config = 'window._VBEN_ADMIN_PRO_APP_CONF_={"VITE_GLOB_API_URL":"/api"};'
  put('_app-config-old.js', config)
  put('_app-config-live.js', config.replace('/api', '/api/api'))
  assert.throws(check, /runtime API/)
  put('_app-config-live.js', config)
  check()
  put('stale.js', 'https://boothapi.baolinfeng.cn')
  assert.throws(check, /Unexpected host/)
  assert.throws(() => checkSite('aliyun', 'client', dir), /Unexpected host/)
  put('stale.js', '')
  put('.env', '')
  assert.throws(check, /Unexpected file/)
})
