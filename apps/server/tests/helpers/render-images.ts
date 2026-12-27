import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { renderViews, supplementKinds, type RenderManifest } from '../../src/modules/design/models/supplements.js';

export async function renderImages(work: string, executionId: string) {
  const files: RenderManifest['files'] = {};
  for (const kind of [...renderViews, ...supplementKinds]) {
    const drawing = kind.startsWith('drawing-');
    const mask = kind.endsWith('-mask');
    const view = ['front', 'left', 'right', 'drawing-top', 'drawing-front', 'drawing-side'].indexOf(kind.replace('-mask', ''));
    const image = await sharp({
      create: { width: 16, height: 16, channels: 4, background: mask ? '#ff00ff' : { r: 30 + view, g: 45, b: 10 } },
    })
      .png()
      .toBuffer();
    const name = kind + '.png';
    await writeFile(join(work, name), image);
    files[name] = {
      width: 16,
      height: 16,
      sha256: createHash('sha256').update(image).digest('hex'),
      camera: { type: drawing ? 'ORTHO' : 'PERSP', matrix: Array(16).fill(view), lens: 40, scale: 3, shiftX: 0, shiftY: 0 },
      ...(mask ? { coverage: 1 } : {}),
    };
  }
  const manifest = { version: 1, blender: 'test', executionId, files };
  await writeFile(join(work, 'manifest.json'), JSON.stringify(manifest));
  return manifest;
}
