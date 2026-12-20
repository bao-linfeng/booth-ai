import type pg from 'pg';
import type { DesignLayout } from '../layouts/types.js';
import { listEnabledCanvasTemplates } from '../canvas-templates/service.js';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const image = (value: unknown) =>
  typeof value === 'string' && /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(value) ? value : '';

// Same outward normal as the workbench's artworkDirection, including mirrored and angled walls.
function direction(wall: Record<string, unknown>, layout: DesignLayout) {
  const width = Number(wall.width),
    depth = Number(wall.depth);
  const angle = typeof wall.angle === 'number' ? wall.angle : width < depth ? 90 : 0;
  const vertical = Math.abs(angle) % 180 === 90;
  const radians = (angle * Math.PI) / 180;
  const nx = -Math.sin(radians),
    ny = vertical ? 0 : Math.cos(radians);
  const length = Math.max(496, Math.floor((vertical ? depth : width) / 496) * 496);
  const thickness = Math.round(vertical ? width : depth);
  const x = Math.round(Number(wall.x)) - Math.min(0, ny * length) - Math.min(0, nx * thickness);
  const footprintDepth = Math.abs(nx) * (vertical ? depth : width) + Math.abs(ny) * (vertical ? width : depth);
  const y = Math.round(layout.depth - Number(wall.y) - footprintDepth) - Math.min(0, -nx * length) - Math.min(0, ny * thickness);
  const outward = (layout.width / 2 - x) * nx + (layout.depth / 2 - y) * ny >= thickness / 2 ? -1 : 1;
  return Math.abs(nx) > Math.abs(ny) ? (nx * outward > 0 ? 'right' : 'left') : ny * outward > 0 ? 'front' : 'back';
}

export async function designArtwork(pool: pg.Pool, draft: Record<string, unknown> | null, layout: DesignLayout | null) {
  const art = record(draft?.artwork);
  const source = art.source;
  if (!draft || !layout || (source !== 'official' && source !== 'ai')) return null;
  const overrides = record(draft.faces);
  const seen = new Set<string>();
  const faces = [];
  for (const entity of Array.isArray(draft.entities) ? draft.entities : []) {
    const wall = record(entity);
    const id = text(wall.id);
    if (wall.kind !== 'wall' || !id || seen.has(id)) continue;
    seen.add(id);
    const face = record(overrides[id]);
    const side = face.direction;
    faces.push({
      id,
      name: text(wall.name),
      direction: side === 'front' || side === 'back' || side === 'right' || side === 'left' ? side : direction(wall, layout),
      style: text(face.style) || undefined,
      title: text(face.title) || undefined,
      image: image(face.image) || undefined,
    } as const);
  }
  const templates = await listEnabledCanvasTemplates(pool);
  return {
    source,
    style: text(art.style),
    brand: text(art.brand),
    accent: text(art.accent),
    title: text(art.title),
    subtitle: text(art.subtitle),
    logo: image(art.logo),
    product: image(art.product),
    activeFace: text(draft.activeFace),
    faces,
    templates: templates.map(({ key, name, paper, ink, accent, marks }) => ({ key, name, paper, ink, accent, marks })),
  } as const;
}
