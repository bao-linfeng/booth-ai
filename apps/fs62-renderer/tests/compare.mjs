import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';

const sharp = createRequire(new URL('../../server/package.json', import.meta.url))('sharp');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Blender exports embedded buffers. Check actual geometry and image data, ignoring
// GLB padding, JSON property order, and the generator string.
async function inspectGlb(path) {
  const file = await readFile(path);
  if (
    file.toString('ascii', 0, 4) !== 'glTF' ||
    file.readUInt32LE(4) !== 2 ||
    file.readUInt32LE(8) !== file.length ||
    file.readUInt32LE(16) !== 0x4e4f534a
  )
    throw new Error('Invalid GLB header');
  const end = 20 + file.readUInt32LE(12);
  const json = JSON.parse(file.subarray(20, end));
  const binary = file.subarray(end + 8);
  if (
    file.readUInt32LE(end + 4) !== 0x004e4942 ||
    file.readUInt32LE(end) !== binary.length ||
    json.buffers.length !== 1 ||
    json.buffers[0].byteLength > binary.length ||
    !json.meshes.length ||
    !json.nodes.length
  )
    throw new Error('Missing GLB content');
  const chunks = json.bufferViews.map(({ buffer, byteOffset = 0, byteLength }) => {
    if (buffer !== 0 || byteOffset < 0 || byteLength <= 0 || byteOffset + byteLength > binary.length)
      throw new Error('Invalid GLB buffer view');
    return binary.subarray(byteOffset, byteOffset + byteLength);
  });
  for (const image of json.images ?? []) {
    if (!chunks[image.bufferView]) throw new Error('Missing texture');
    await sharp(chunks[image.bufferView]).raw().toBuffer();
  }
  for (const mesh of json.meshes)
    for (const p of mesh.primitives) {
      const position = json.accessors[p.attributes.POSITION];
      if (!position?.count || !chunks[position.bufferView] || !position.min || !position.max) throw new Error('Missing vertex data');
      if (p.material !== undefined && !json.materials?.[p.material]) throw new Error('Missing material');
    }
  delete json.asset.generator;
  return {
    sha256: digest(file),
    nodes: json.nodes.length,
    meshes: json.meshes.length,
    materials: json.materials?.length ?? 0,
    images: json.images?.length ?? 0,
    content: { json, views: chunks.map(digest) },
  };
}

async function readImage(path) {
  const file = await readFile(path);
  if (file.toString('ascii', 1, 4) !== 'PNG') throw new Error('Invalid PNG');
  return sharp(file).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
}

export async function compare(dir) {
  const report = JSON.parse(await readFile(join(dir, 'summary.json'), 'utf8'));
  const modes = ['direct', 'bridge'];
  const pair = (name, read) => Promise.all(modes.map(mode => read(join(dir, mode, name))));
  if (report.id === 'R08') {
    report.pass = modes.every(mode => report.modes[mode]?.error === 'FS62_RENDERER_ASSETS_MISSING');
  } else {
    const structure = report.id === 'R07';
    const [a, b] = await pair(structure ? 'structure.glb' : 'model.glb', inspectGlb);
    report.model = {
      sameContent: isDeepStrictEqual(a.content, b.content),
      direct: a.sha256,
      bridge: b.sha256,
      nodes: a.nodes,
      meshes: a.meshes,
      materials: a.materials,
      images: a.images,
    };
    report.pass =
      report.model.sameContent &&
      isDeepStrictEqual(report.modes.direct.assetHashes, report.modes.bridge.assetHashes) &&
      (report.id !== 'R04' || a.images > 0);
    report.views = {};
    if (!structure)
      for (const name of ['front', 'left', 'right']) {
        const [x, y] = await pair(name + '.png', readImage);
        const { width, height } = x.info;
        const artwork = report.id === 'R04' || report.id === 'R09';
        const expected = name === 'right' ? (artwork ? [1500, 1500] : [1200, 1200]) : artwork ? [1600, 1050] : [1280, 840];
        if (width !== y.info.width || height !== y.info.height || !isDeepStrictEqual([width, height], expected))
          throw new Error('Unexpected resolution: ' + name);
        let total = 0,
          max = 0;
        for (let i = 0; i < x.data.length; i++) {
          const diff = Math.abs(x.data[i] - y.data[i]);
          total += diff;
          max = Math.max(max, diff);
        }
        const mean = total / x.data.length;
        report.views[name] = { width, height, mean, max };
        if (mean > 1 || max > 32) report.pass = false;
      }
    if (report.id === 'R09' || report.id === 'R10') {
      const [direct, bridge] = await pair('manifest.json', async path => JSON.parse(await readFile(path, 'utf8')));
      report.supplements = {};
      for (const name of ['front-mask', 'left-mask', 'right-mask', 'drawing-front', 'drawing-top', 'drawing-side']) {
        const png = name + '.png';
        const [first, second] = await pair(png, readFile);
        const item = direct.files[png];
        const identical = first.equals(second) && digest(first) === item.sha256 && isDeepStrictEqual(item, bridge.files[png]);
        report.supplements[name] = { identical, coverage: item.coverage };
        if (!identical || (name.endsWith('-mask') && !(item.coverage > 0 && item.coverage < 1))) report.pass = false;
      }
    }
  }
  await writeFile(join(dir, 'comparison.json'), JSON.stringify(report, null, 2));
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const dir of process.argv.slice(2)) {
    const report = await compare(dir);
    console.log(report);
    if (!report.pass) process.exitCode = 1;
  }
}
