import { digest } from '../../../../lib/digest.js';
import type { DesignLayout } from '../../layouts/types.js';
import type { DesignRenderer } from '../../models/types.js';

// Mirror the workbench's render payload. BOM positions may be fractional, while
// model positions are rounded to mm. Unrecognised render options fail closed.
export const matchesQuoteModel: NonNullable<DesignRenderer['matchesQuoteModel']> = (job, saved, draft, version) => {
  const layout = saved as DesignLayout;
  const structureOnly = job.modelType === 'structure';
  const common = {
    ruleVersion: version,
    structureOnly,
    width: layout.width,
    depth: layout.depth,
    height: structureOnly ? layout.height : Math.max(2495, layout.height),
    cornerParts: saved.cornerParts,
    walls: layout.walls.map(({ height, ...wall }) => ({
      ...wall,
      x: Math.round(wall.x),
      bare: Boolean(wall.bare),
      arches: wall.arches ?? [],
      height: structureOnly ? height : undefined,
    })),
    columns: layout.columns.map(({ height, ...column }) => ({
      ...column,
      x: Math.round(column.x),
      angle: column.angle ?? 0,
      height: structureOnly ? height : undefined,
    })),
    doors: layout.doors.map(door => ({ ...door, x: Math.round(door.x), angle: door.angle ?? 0 })),
    fixtures: structureOnly
      ? []
      : layout.fixtures.map(fixture => ({
          name: fixture.name,
          modelId: fixture.modelId,
          width: fixture.width,
          depth: fixture.depth,
          y: fixture.y,
          x: Math.round(fixture.x),
          angle: fixture.angle ?? 0,
          kind: fixture.kind ?? 'other',
        })),
  };
  if (structureOnly) return digest(common) === digest(job.layout);
  if (!draft?.config || !Array.isArray(draft.entities)) return false;
  const artwork = {
    style: 'coast',
    source: 'official',
    accent: '',
    brand: '',
    logo: '',
    product: '',
    ...(draft.artwork as Record<string, unknown>),
    title: layout.brief?.theme ?? '',
    subtitle: layout.brief?.decor ?? '',
  };
  const source = {
    layout: draft.config,
    entities: draft.entities,
    artwork,
    faces: draft.faces ?? {},
    backgroundJobId: artwork.source === 'ai' ? draft.backgroundJobId : null,
  };
  if (digest(source) !== job.sourceHash) return false;
  const previewFaces: Record<string, string> = {};
  const artworkFiles: Record<string, string> = {};
  for (const [i, wall] of layout.walls.entries()) {
    for (const side of ['front', 'back']) {
      const face = 'w' + (i + 1) + '-' + side;
      const texture = job.layout.artworkFiles?.[face];
      if (!texture || texture !== job.layout.artworkFiles?.['w' + (i + 1) + '-front']) return false;
      previewFaces[face] = 'wall:' + wall.name + ':' + side;
      artworkFiles[face] = texture;
    }
  }
  const brief = { theme: artwork.title, decor: [artwork.subtitle, artwork.brand].filter(Boolean).join(' · ') };
  return digest({ ...common, brief, previewFaces, artworkFiles }) === digest(job.layout);
};
