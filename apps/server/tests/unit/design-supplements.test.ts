import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSupplements } from '../../src/modules/design/models/supplements.js';
import { renderImages } from '../helpers/render-images.js';

test('supplements bind pixels, camera, view, execution and revision', async t => {
  const work = await mkdtemp(join(tmpdir(), 'render-set-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const job = { execution: 'current', id: 'job', designId: 'design', revision: 5 };
  const manifest = await renderImages(work, job.execution);
  const check = () => readSupplements(work, job, t.signal);
  const result = await check();
  assert.equal(result.designRevision, 5);
  assert.equal(result.files['front-mask.png']?.coverage, 1);
  const invalid = { code: 'FS62_RENDER_OUTPUT_INVALID' };
  await assert.rejects(readSupplements(work, { ...job, execution: 'old' }, t.signal), invalid);
  const write = () => writeFile(join(work, 'manifest.json'), JSON.stringify(manifest));
  const mask = manifest.files['left-mask.png']!;
  for (const override of [{ camera: manifest.files['right.png']!.camera }, { width: 10 }, { coverage: 0 }, { sha256: 'wrong' }]) {
    manifest.files['left-mask.png'] = { ...mask, ...override };
    await write();
    await assert.rejects(check(), invalid);
  }
  delete manifest.files['left-mask.png'];
  await write();
  await assert.rejects(check(), invalid);
});
