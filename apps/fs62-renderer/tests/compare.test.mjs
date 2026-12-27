import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compare } from './compare.mjs';

const sharp = createRequire(new URL('../../server/package.json', import.meta.url))('sharp');

function triangle(generator, scale = 1) {
  const json = Buffer.from(
    JSON.stringify({
      asset: { version: '2.0', generator },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, scale: [scale, scale, scale] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
      materials: [{ name: 'Surface' }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      buffers: [{ byteLength: 36 }],
    }),
  );
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const vertices = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const file = Buffer.concat([Buffer.alloc(20), padded, Buffer.alloc(8), vertices]);
  file.write('glTF');
  file.writeUInt32LE(2, 4);
  file.writeUInt32LE(file.length, 8);
  file.writeUInt32LE(padded.length, 12);
  file.write('JSON', 16);
  file.writeUInt32LE(vertices.length, 20 + padded.length);
  file.write('BIN', 24 + padded.length);
  return file;
}

test('render comparison accepts generator differences, catches transforms, pixel drift and corrupt files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fs62-compare-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'summary.json'), JSON.stringify({ id: 'R01', modes: { direct: {}, bridge: {} } }));
  for (const mode of ['direct', 'bridge']) {
    const path = join(dir, mode);
    await mkdir(path);
    await writeFile(join(path, 'model.glb'), triangle(mode));
    for (const name of ['front', 'left', 'right']) {
      const [width, height] = name === 'right' ? [1200, 1200] : [1280, 840];
      await sharp({ create: { width, height, channels: 3, background: 'red' } })
        .png()
        .toFile(join(path, name + '.png'));
    }
  }
  assert.equal((await compare(dir)).pass, true);
  const model = join(dir, 'bridge', 'model.glb');
  await writeFile(model, triangle('bridge', 2));
  assert.equal((await compare(dir)).pass, false);
  await writeFile(model, triangle('bridge'));
  await sharp({ create: { width: 1280, height: 840, channels: 3, background: 'blue' } })
    .png()
    .toFile(join(dir, 'bridge', 'left.png'));
  const result = await compare(dir);
  assert.equal(result.pass, false);
  assert.equal(result.views.left.max, 255);
  await writeFile(model, Buffer.alloc(20));
  await assert.rejects(compare(dir), /Invalid GLB header/);
});
