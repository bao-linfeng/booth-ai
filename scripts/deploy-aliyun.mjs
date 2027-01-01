import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { remote, root, upload, validateRelease } from './aliyun-ssh.mjs'

const [action, version, ...flags] = process.argv.slice(2)
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const plans = join(root, '.local/deploy/aliyun')
const sha = data => createHash('sha256').update(data).digest('hex')

function mail() {
  const env = parseEnv(readFileSync(join(root, '.env'), 'utf8'))
  const entries = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'SMTP_PORT'].map(key => {
    if (!env[key]?.trim()) throw Error('Missing ' + key)
    return [key, env[key].trim()]
  })
  return JSON.stringify({ ...Object.fromEntries(entries), SMTP_SECURE: env.SMTP_SECURE?.trim() || String(+env.SMTP_PORT === 465) })
}

async function verifyPublic(dir, components) {
  for (const [app, site] of [['client', 'boothai'], ['admin', 'boothadmin']]) {
    if (!components.includes(app)) continue
    const origin = 'https://' + site + '.baolinfeng.cn'
    const extract = file => execFileSync('tar', ['-xOf', join(dir, app + '.tar.gz'), './' + file], { maxBuffer: 16 << 20 })
    const index = extract('index.html').toString().replace(/<!--[\s\S]*?-->/g, '')
    const scripts = [...index.matchAll(/<script[^>]+src="\/([^"]+\.js)"/g)].map(match => match[1])
    for (const name of ['index.html', ...scripts]) {
      const url = new URL('/' + name, origin)
      if (url.origin !== origin) throw Error('Unexpected script host')
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000), headers: { 'Cache-Control': 'no-cache' } })
      if (!response.ok || sha(Buffer.from(await response.arrayBuffer())) !== sha(extract(name))) throw Error('Public file mismatch: ' + name)
      console.log('Verified', site, name)
    }
    const auth = await fetch(origin + '/api/v1/admin/me', { redirect: 'error', signal: AbortSignal.timeout(15000) })
    if (auth.status !== 401 || !auth.headers.get('content-type')?.includes('application/json')) throw Error('Check public API proxy')
  }
}

async function main() {
  if (action === 'status') {
    const status = await remote('status')
    status.changedSinceRelease = {}
    for (const app of ['client', 'admin', 'server']) {
      const base = status.current?.[app]?.split('-').at(-1)
      if (!/^[a-f0-9]{8}$/.test(base)) continue
      try {
        const files = git('diff', '--name-only', base, 'HEAD', '--', 'apps/' + app)
        status.changedSinceRelease[app] = files ? files.split('\n').length : 0
      } catch {
        status.changedSinceRelease[app] = null
      }
    }
    return status
  }
  if (!/^\d{17}-[a-f0-9]{8}$/.test(version)) throw Error('Invalid version')
  if (action === 'rollback') {
    const result = await remote('rollback ' + version)
    if (result.action !== 'rollback' || result.result !== 'success') throw Error('Review rollback status')
    return result
  }
  if (!['prepare', 'apply', 'verify'].includes(action)) throw Error('Unknown action')
  const dir = join(root, 'release/aliyun', version)
  const { uploads, manifest } = validateRelease(dir, version, git('rev-parse', 'HEAD'))
  const server = manifest.components.includes('server')
  if (action === 'verify') return verifyPublic(dir, manifest.components)
  if (git('status', '--porcelain', '--', 'apps')) throw Error('Uncommitted application changes')
  if (server) {
    const renderer = join(root, '.local/1panel/render-prod')
    const pinned = readFileSync(join(renderer, 'run.cjs'), 'utf8').match(/const version\s*=\s*['"]([\w.-]+)['"]/)?.[1]
    if (!pinned) throw Error('Check production renderer version')
    const files = git('ls-files', 'apps/fs62-renderer').split('\n').filter(file =>
      /^apps\/fs62-renderer\/(?!test_)[^/]+\.(py|mjs)$/.test(file) && !file.includes('.test.'))
    for (const file of files) {
      const name = file.split('/').at(-1)
      if (sha(readFileSync(join(root, file))) !== sha(readFileSync(join(renderer, pinned, name))))
        throw Error('Update the Windows production renderer before publishing: ' + name)
    }
  }
  const localPlan = join(plans, version + '.json')
  if (action === 'prepare') {
    if (!flags.includes('--uploaded')) await upload(version, uploads)
    const plan = await remote('check ' + version, server ? mail() : '')
    if (plan.manifest !== sha(readFileSync(join(dir, 'SHA256SUMS')))) throw Error('Remote plan mismatch')
    mkdirSync(plans, { recursive: true })
    writeFileSync(localPlan, JSON.stringify(plan, null, 2))
    return plan
  }
  if (!existsSync(localPlan)) throw Error('Run deploy-check with this release first')
  const plan = JSON.parse(readFileSync(localPlan))
  if (plan.version !== version || plan.manifest !== sha(readFileSync(join(dir, 'SHA256SUMS')))) throw Error('Plan changed')
  if (plan.firstOriginSwitch && !readFileSync(join(root, '.local/1panel/render-prod/run.cjs'), 'utf8')
    .includes('https://boothapi.baolinfeng.cn,https://boothai.baolinfeng.cn'))
    throw Error('Run the one-time Windows renderer origin transition first')
  if (server && !flags.includes('--downtime')) throw Error('Server release requires -AllowDowntime')
  if (plan.migrations.length && !flags.includes('--migrate')) throw Error('Review planned migrations and pass -AllowMigrations')
  const result = await remote('apply ' + version)
  if (result.action !== 'apply' || result.result !== 'success' || result.version !== version) throw Error('Review deployment status')
  writeFileSync(join(plans, version + '.report.json'), JSON.stringify(result, null, 2))
  console.log('Remote cutover complete. Checking public responses.')
  await verifyPublic(dir, manifest.components)
  return result
}

main().then(data => { if (data) console.log(JSON.stringify(data, null, 2)) }).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
