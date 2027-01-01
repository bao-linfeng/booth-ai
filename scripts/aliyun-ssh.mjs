import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'

export const root = resolve(import.meta.dirname, '..')
const directory = join(root, '.local/deploy/aliyun')

export async function remote(command, input = '') {
  const key = join(directory, 'id_ed25519')
  const args = ['-F', process.platform === 'win32' ? 'NUL' : '/dev/null', '-T', '-i', key,
    '-o', 'UserKnownHostsFile=' + join(directory, 'known_hosts'), '-o', 'StrictHostKeyChecking=yes',
    '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15',
    '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4', 'booth-deploy@boothapi.baolinfeng.cn', command]
  const proc = spawn('ssh', args, { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
    timeout: command === 'status' ? 60000 : 1800000 })
  let output = ''
  proc.stdout.setEncoding('utf8').on('data', data => { output += data })
  const closed = new Promise((done, reject) => {
    proc.once('error', reject)
    proc.once('close', done)
  })
  const [code] = await Promise.all([closed, pipeline(typeof input === 'string' ? [input] : input, proc.stdin)])
  if (code !== 0) {
    if (output.trim().startsWith('{')) console.error(output.trim())
    throw Error('SSH failed for ' + command.split(' ')[0] + '. Check deploy-status before retrying.')
  }
  return JSON.parse(output)
}

export function validateRelease(dir, version, commit) {
  const m = JSON.parse(readFileSync(join(dir, 'release.json'), 'utf8'))
  if (!/^\d{17}-[a-f0-9]{8}$/.test(version) || m.version !== version || m.target !== 'aliyun' ||
      m.dirty !== false || m.commit !== commit || !version.endsWith('-' + commit.slice(0, 8)))
    throw Error('Expected a clean Aliyun release from HEAD')
  const files = ['release.json', ...m.components.map(app => {
    if (app === 'server') return 'booth-server-' + version + '.tar'
    if (['client', 'admin', 'renderer'].includes(app)) return app + '.tar.gz'
    throw Error('Unsupported component')
  })]
  if (!m.components.some(app => app !== 'renderer')) throw Error('Renderer runs on Windows')
  const sums = readFileSync(join(dir, 'SHA256SUMS'), 'utf8').trim().split(/\r?\n/)
  const uploads = [...files, 'SHA256SUMS'].map(name => {
    const file = join(dir, name)
    const sha = createHash('sha256').update(readFileSync(file)).digest('hex')
    if (name !== 'SHA256SUMS' && !sums.includes(sha + '  ' + name)) throw Error('Bad SHA256: ' + name)
    return { name, sha, file, size: statSync(file).size }
  })
  if (sums.length !== files.length) throw Error('Unexpected checksum list')
  return { uploads, manifest: m }
}

export async function upload(version, uploads) {
  for (const { name, sha, file, size } of uploads) {
    const result = await remote('put ' + [version, name, size, sha].join(' '), createReadStream(file))
    if (result.sha256 !== sha || result.uploaded !== name) throw Error('Upload verification failed')
    console.log('SHA256 OK', name)
  }
}
