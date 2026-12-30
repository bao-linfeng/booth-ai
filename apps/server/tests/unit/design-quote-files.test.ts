import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { readQuoteFile } from '../../src/modules/design-projects/service.js';

test('design preview uses upload metadata but freezes only verified object bytes', async () => {
  const file = { objectKey: 'model.glb' };
  const original = Buffer.from('first');
  const replacement = Buffer.from('other');
  const checksum = createHash('sha256').update(original).digest('hex');
  let reads = 0;
  const storage = {
    objectChecksum: async () => ({ size: original.length, checksum }),
    getBuffer: async () => {
      reads++;
      return replacement;
    },
  };
  const preview = await readQuoteFile(storage, file, false);
  assert.equal(preview.checksum, checksum);
  assert.equal(reads, 0);
  const frozen = await readQuoteFile(storage, file, true);
  assert.equal(frozen.body, replacement);
  assert.notEqual(preview.checksum, frozen.checksum);
  assert.equal(reads, 1);
  for (const hash of [undefined, 'multipart-etag']) {
    const legacy = await readQuoteFile({ ...storage, objectChecksum: async () => ({ size: 5, checksum: hash }) }, file, false);
    assert.equal(legacy.checksum, frozen.checksum);
  }
  assert.equal(reads, 3);
  const missing = async () => {
    throw { $metadata: { httpStatusCode: 404 } };
  };
  assert.deepEqual(await readQuoteFile({ ...storage, objectChecksum: missing }, file, false), {});
  assert.deepEqual(await readQuoteFile({ ...storage, getBuffer: missing }, file, true), {});
  await assert.rejects(
    readQuoteFile({ ...storage, objectChecksum: async () => ({ size: 256 * 1024 * 1024 + 1, checksum }) }, file, false),
    { reason: 'DESIGN_QUOTE_FILE_FAILED' },
  );
  assert.equal(reads, 3);
});
