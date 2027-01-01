import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateRelease } from './aliyun-ssh.mjs'

const commit = 'a'.repeat(40)
const version = '20270101133510697-aaaaaaaa'

test('select only declared Aliyun files and reject tampering before SSH', t => {
  const dir = mkdtempSync(join(tmpdir(), 'booth-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const manifest = { version, target: 'aliyun', commit, dirty: false, components: ['client'] }
  const files = { 'client.tar.gz': 'data', 'release.json': JSON.stringify(manifest) }
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body)
  const hashes = Object.entries(files).map(([name, body]) => createHash('sha256').update(body).digest('hex') + '  ' + name)
  writeFileSync(join(dir, 'SHA256SUMS'), hashes.join('\n'))
  writeFileSync(join(dir, 'ignored.txt'), 'other')
  const check = () => validateRelease(dir, version, commit)
  assert.deepEqual(check().uploads.map(f => f.name), ['release.json', 'client.tar.gz', 'SHA256SUMS'])
  assert.throws(() => validateRelease(dir, version, 'b'.repeat(40)), /clean Aliyun release/)
  for (const override of [{ target: 'lingtong-prod' }, { dirty: true }, { components: ['../bad'] }]) {
    writeFileSync(join(dir, 'release.json'), JSON.stringify({ ...manifest, ...override }))
    assert.throws(check, /clean Aliyun release|Unsupported component/)
  }
  writeFileSync(join(dir, 'release.json'), files['release.json'])
  writeFileSync(join(dir, 'client.tar.gz'), 'corrupt')
  assert.throws(check, /Bad SHA256/)
})
