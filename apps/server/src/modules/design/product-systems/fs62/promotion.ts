import type pg from 'pg';
import sharp from 'sharp';
import { digest } from '../../../../lib/digest.js';
import type { DesignLayout } from '../../layouts/types.js';
import { fail } from '../../records/browser.js';
import { validateFs62Layout } from './layout.js';

function invalid(): never {
  return fail('DESIGN_DRAFT_LAYOUT_REQUIRED');
}
const label = { wall: '墙体', column: '立柱', door: '门', fixture: '展具' };
type Kind = keyof typeof label;
type RecordData = Record<string, unknown>;
function record(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as RecordData;
}

// Editor coordinates start at the opposite corner. Retain fractional positions
// and check the exact projection before pairing a draft with the engineering BOM.
function projection(item: RecordData, kind: Kind, depthMm: number) {
  const { x, y, width, depth, angle } = item;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof depth !== 'number' || width <= 0 || depth <= 0)
    invalid();
  const rotation = angle ?? (kind === 'wall' && width < depth ? 90 : 0);
  if (typeof rotation !== 'number') invalid();
  const vertical = kind === 'wall' && Math.abs(rotation) % 180 === 90;
  const radians = ((rotation - (vertical ? 90 : 0)) * Math.PI) / 180;
  const bound = Math.round((Math.abs(Math.sin(radians)) * width + Math.abs(Math.cos(radians)) * depth) * 1e8) / 1e8;
  return { x, y, width, depth, rotation, vertical, top: Math.floor(depthMm - y - bound + 1e-7) };
}

function cleanEntities(draft: RecordData, source: DesignLayout) {
  if (!Array.isArray(draft.entities) || !draft.entities.length) invalid();
  const ids = new Set<string>();
  const indices = { wall: 0, door: 0, column: 0, fixture: 0 };
  const arrays = { wall: source.walls, column: source.columns, door: source.doors, fixture: source.fixtures };
  const entities = draft.entities.map((raw: unknown) => {
    const item = record(raw);
    const kind = item.kind as Kind;
    if (
      typeof kind !== 'string' ||
      !Object.hasOwn(label, kind) ||
      typeof item.id !== 'string' ||
      !item.id ||
      ids.has(item.id) ||
      item.unconfirmed
    )
      invalid();
    ids.add(item.id);
    const index = indices[kind]++;
    const part = arrays[kind][index] ?? invalid();
    const { x, y, width, depth, rotation, vertical, top } = projection(item, kind, source.depth);
    if (
      part.x !== x ||
      part.y !== top ||
      (part.angle ?? 0) !== rotation ||
      part.height !== (kind === 'door' ? (item.height ?? 2480) : item.height)
    )
      invalid();
    const id = kind + '-' + (index + 1);
    const name = label[kind] + (index + 1);
    part.name = name;
    const projectionData: RecordData = { id, name, kind, x, y, width, depth, angle: rotation, height: part.height };
    if (typeof item.movable === 'boolean') projectionData.movable = item.movable;
    if (typeof item.locked === 'boolean') projectionData.locked = item.locked;
    if (typeof item.color === 'string' && /^#[\da-f]{6}$/i.test(item.color)) projectionData.color = item.color;
    if (kind === 'wall') {
      const wall = source.walls[index]!;
      if (
        item.id !== wall.id ||
        Math.round(vertical ? depth : width) !== wall.length ||
        Math.round(vertical ? width : depth) !== wall.thickness ||
        !!item.bare !== !!wall.bare ||
        digest(item.arches ?? []) !== digest(wall.arches ?? []) ||
        wall.posts !== undefined ||
        wall.baseZ
      )
        invalid();
      wall.id = id;
      Object.assign(projectionData, { bare: wall.bare, arches: wall.arches });
    } else if (kind === 'column') {
      if (width !== 62 || depth !== 62) invalid();
    } else if (kind === 'door') {
      if (Math.round(width) !== 992) invalid();
    } else {
      const part = source.fixtures[index]!;
      if (
        part.width !== Math.round(width) ||
        part.depth !== Math.round(depth) ||
        part.modelId !== item.modelId ||
        part.sku !== item.sku ||
        part.kind !== item.fixtureKind
      )
        invalid();
      if (part.modelId && !/^[a-z][a-z0-9-]{0,63}$/.test(part.modelId)) invalid();
      Object.assign(projectionData, { modelId: part.modelId, fixtureKind: part.kind });
    }
    if (item.sku !== undefined) {
      if (typeof item.sku !== 'string' || !/^[\p{L}\d_. +×/-]{0,64}$/u.test(item.sku)) invalid();
      projectionData.sku = item.sku;
    }
    return projectionData;
  });
  for (const kind of Object.keys(indices) as Kind[]) if (indices[kind] !== arrays[kind].length) invalid();
  return entities;
}

export function editableTemplate(raw: RecordData | null, geometry: RecordData) {
  const draft = record(raw);
  const config = record(draft.config);
  record(draft.brief);
  validateFs62Layout(geometry);
  if (
    'cornerParts' in geometry ||
    typeof config.width !== 'number' ||
    typeof config.depth !== 'number' ||
    typeof config.height !== 'number' ||
    Math.round(config.width * 1000) !== geometry.width ||
    Math.round(config.depth * 1000) !== geometry.depth ||
    Math.round(config.height * 1000) !== geometry.height
  )
    invalid();
  const layout = structuredClone(geometry);
  delete layout.brief;
  layout.checks = [];
  const entities = cleanEntities(draft, layout);
  const sanitized = {
    config: {
      width: config.width,
      depth: config.depth,
      height: config.height,
      outer: layout.outer,
      carpet: layout.carpet ?? 'gray',
      wings: typeof config.wings === 'string' && ['both', 'left', 'right', 'none'].includes(config.wings) ? config.wings : 'none',
      stations: Number.isInteger(config.stations) ? config.stations : 0,
      rearPanels: Number.isInteger(config.rearPanels) ? config.rearPanels : undefined,
    },
    brief: { theme: '', decor: '' },
    checks: [],
    summary: '',
    entities,
    entrance:
      typeof draft.entrance === 'string' && ['bottom', 'top', 'left', 'right'].includes(draft.entrance) ? draft.entrance : 'unknown',
  };
  return { draft: sanitized, layout };
}

// Reproject from the editor's bottom-left origin after validating the frozen pair.
// Do not carry over annotations, recognition state or other layout metadata.
export function deriveLayout({ draft }: ReturnType<typeof editableTemplate>): DesignLayout {
  const { config, entities } = draft;
  const layout = {
    width: Math.round(config.width * 1000),
    depth: Math.round(config.depth * 1000),
    height: Math.round(config.height * 1000),
    outer: config.outer,
    carpet: config.carpet,
    walls: [] as RecordData[],
    columns: [] as RecordData[],
    doors: [] as RecordData[],
    fixtures: [] as RecordData[],
    checks: [],
  };
  for (const entity of entities) {
    const kind = entity.kind as Kind;
    const { x, top, width, depth, rotation, vertical } = projection(entity, kind, layout.depth);
    const position = {
      name: entity.name,
      x,
      y: top,
      angle: rotation,
      height: entity.height,
    };
    if (kind === 'wall')
      layout.walls.push({
        ...position,
        id: entity.id,
        length: Math.round(vertical ? depth : width),
        thickness: Math.round(vertical ? width : depth),
        bare: entity.bare,
        arches: entity.arches,
      });
    else if (kind === 'door') layout.doors.push(position);
    else if (kind === 'column') layout.columns.push(position);
    else
      layout.fixtures.push({
        ...position,
        width: Math.round(width),
        depth: Math.round(depth),
        sku: entity.sku,
        modelId: entity.modelId,
        kind: entity.fixtureKind,
      });
  }
  validateFs62Layout(layout);
  return layout;
}

// Use only the palette of an enabled official template. No prompt, custom
// artwork or private URLs are carried over into the new render job.
export async function officialArtwork(db: pg.PoolClient, layout: DesignLayout) {
  const { rows } = await db.query<{
    key: string;
    paper: string;
    ink: string;
    accent: string;
  }>(`SELECT key,paper,ink,accent FROM design_canvas_templates WHERE enabled
    ORDER BY sort_order,id LIMIT 1 FOR SHARE`);
  const style = rows[0] ?? fail('DESIGN_PROMOTION_MODEL_INVALID');
  if (layout.walls.length > 28) fail('DESIGN_PROMOTION_MODEL_INVALID');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="768">
    <rect width="768" height="768" fill="${style.paper}"/>
    <circle cx="548" cy="275" r="140" fill="${style.accent}"/>
    <path d="M0 640L240 358L768 668V768H0Z" fill="${style.ink}"/>
    <path d="M0 700L440 522L768 668V768H0Z" fill="${style.accent}"/>
    </svg>`;
  const image = (await sharp(Buffer.from(svg)).jpeg().toBuffer()).toString('base64');
  const previewFaces: Record<string, string> = {};
  const artworkFiles: Record<string, string> = {};
  for (const [index, wall] of layout.walls.entries())
    for (const side of ['front', 'back']) {
      const key = 'w' + (index + 1) + '-' + side;
      artworkFiles[key] = image;
      previewFaces[key] = 'wall:' + wall.name + ':' + side;
    }
  return { style: style.key, previewFaces, artworkFiles };
}

// Freeze just the licensed face pixels. Re-encoding strips metadata and avoids
// retaining user attachments, task identifiers, or signed URLs in the template.
export async function templateFaces(layout: DesignLayout, textures: Record<string, string>) {
  const faces: Record<string, { image: string }> = {};
  let total = 0;
  for (const [index, wall] of layout.walls.entries()) {
    const data = textures['w' + (index + 1) + '-front'] ?? fail('DESIGN_PROMOTION_MODEL_INVALID');
    const jpeg = await sharp(Buffer.from(data, 'base64'), { limitInputPixels: 16000000 })
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .jpeg()
      .toBuffer()
      .catch(() => fail('DESIGN_PROMOTION_MODEL_INVALID'));
    total += jpeg.length;
    if (total > 6_000_000) fail('DESIGN_PROMOTION_MODEL_INVALID');
    faces[wall.id] = { image: 'data:image/jpeg;base64,' + jpeg.toString('base64') };
  }
  return faces;
}
