import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { digest } from '../../../lib/digest.js';

export const renderViews = ['front', 'left', 'right'] as const;
export const supplementKinds = ['front-mask', 'left-mask', 'right-mask', 'drawing-top', 'drawing-front', 'drawing-side'] as const;
type Camera = { type: 'PERSP' | 'ORTHO'; matrix: number[]; lens: number; scale: number; shiftX: number; shiftY: number };
type ImageInfo = { width: number; height: number; sha256: string; camera: Camera; coverage?: number };
export type RenderManifest = {
  version: 1;
  blender: string;
  executionId: string;
  jobId: string;
  designId: string;
  designRevision: number;
  files: Record<string, ImageInfo>;
};

function invalid(): never {
  throw Object.assign(new Error('Invalid render set'), { code: 'FS62_RENDER_OUTPUT_INVALID' });
}

// Bind the image bytes to a single execution before uploading anything. Keep the
// manifest separate from preview URLs, which are exposed to the workbench.
export async function readSupplements(
  work: string,
  job: { execution: string; id: string; designId: string; revision: number },
  signal: AbortSignal,
): Promise<RenderManifest> {
  const raw: RenderManifest = JSON.parse(await readFile(join(work, 'manifest.json'), { encoding: 'utf8', signal }));
  if (
    raw?.version !== 1 ||
    raw.executionId !== job.execution ||
    !job.revision ||
    typeof raw.blender !== 'string' ||
    !raw.blender ||
    !raw.files
  )
    invalid();
  const files: Record<string, ImageInfo> = {};
  for (const kind of [...renderViews, ...supplementKinds]) {
    const name = kind + '.png';
    const info = raw.files[name] ?? invalid();
    const bytes = await readFile(join(work, name), { signal });
    const image = sharp(bytes, { limitInputPixels: 64_000_000, failOn: 'warning' });
    const { width, height, format } = await image.metadata();
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (format !== 'png' || width !== info.width || height !== info.height || sha256 !== info.sha256) invalid();
    const { type, matrix, lens, scale, shiftX, shiftY } = info.camera ?? invalid();
    if (
      type !== (kind.startsWith('drawing-') ? 'ORTHO' : 'PERSP') ||
      !Array.isArray(matrix) ||
      matrix.length !== 16 ||
      ![...matrix, lens, scale, shiftX, shiftY].every(Number.isFinite)
    )
      invalid();
    const camera = { type, matrix, lens, scale, shiftX, shiftY };
    const entry: ImageInfo = { width, height, sha256, camera };
    if (kind.endsWith('-mask')) {
      const pair = files[kind.replace('-mask', '') + '.png'] ?? invalid();
      if (width !== pair.width || height !== pair.height || digest(camera) !== digest(pair.camera)) invalid();
      const pixels = await image.ensureAlpha().raw().toBuffer();
      let count = 0;
      for (let p = 0; p < pixels.length; p += 4) {
        if (pixels[p + 3] === 0) continue;
        if (pixels[p] !== 255 || pixels[p + 1] !== 0 || pixels[p + 2] !== 255 || pixels[p + 3] !== 255) invalid();
        count++;
      }
      entry.coverage = count / (width * height);
      if (typeof info.coverage !== 'number' || Math.abs(info.coverage - entry.coverage) > 0.00001) invalid();
    }
    files[name] = entry;
  }
  if (new Set(renderViews.map(view => digest(files[view + '.png']!.camera))).size !== 3) invalid();
  return {
    version: 1,
    blender: raw.blender,
    executionId: job.execution,
    jobId: job.id,
    designId: job.designId,
    designRevision: job.revision,
    files,
  };
}
