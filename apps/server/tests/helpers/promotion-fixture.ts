import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import sharp from 'sharp';
import { digest } from '../../src/lib/digest.js';
import { confirmDesignBom, saveDesignBom } from '../../src/modules/design/bom/bom-versions.js';

export async function promotionFixture(pool: pg.Pool, review = true) {
  const userId = randomUUID();
  const adminId = randomUUID();
  const designId = randomUUID();
  await pool.query("INSERT INTO users(id,external_user_id,username) VALUES ($1,8123,'designer')", [userId]);
  await pool.query("INSERT INTO admins(id,external_user_id,username) VALUES ($1,8123,'reviewer')", [adminId]);
  const wall = { id: 'rear', name: 'Rear', x: 0, y: 0, length: 992, thickness: 62, angle: 0 };
  const layout = { width: 3000, depth: 3000, height: 2495, walls: [wall], columns: [], doors: [], fixtures: [], checks: ['verify'] };
  const draft = {
    config: { width: 3, depth: 3, height: 2.495, wings: 'none', stations: 0, carpet: 'gray' },
    entities: [{ id: 'rear', name: 'Rear', kind: 'wall', x: 0, y: 2938, width: 992, depth: 62, angle: 0 }],
    brief: { theme: '', decor: '' },
    conceptJobId: randomUUID(),
    prompt: 'PRIVATE',
  };
  const saved = await pool.query<{ product_system_id: string }>(
    "INSERT INTO design_records(id,user_id,name,layout,draft) VALUES($1,$2,'Saved',$3,$4) RETURNING product_system_id",
    [designId, userId, layout, draft],
  );
  const version = await saveDesignBom(pool, userId, designId, 'Saved', layout, 1);
  if (review) await confirmDesignBom(pool, version.id, adminId, 'Reviewed');
  const source = {
    layout: draft.config,
    entities: draft.entities,
    artwork: { style: 'coast', source: 'official', accent: '', brand: '', logo: '', product: '', title: '', subtitle: '' },
    faces: {},
    backgroundJobId: null,
  };
  const texture = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } })
    .jpeg()
    .toBuffer();
  const { checks: _, ...geometry } = layout;
  const common = { ...geometry, walls: [{ ...wall, bare: false, arches: [] }], ruleVersion: version.bom.ruleVersion };
  const full = {
    ...common,
    structureOnly: false,
    brief: draft.brief,
    previewFaces: { 'w1-front': 'wall:Rear:front', 'w1-back': 'wall:Rear:back' },
    artworkFiles: { 'w1-front': texture.toString('base64'), 'w1-back': texture.toString('base64') },
  };
  const previews = { front: 'front.png', left: 'left.png', right: 'right.png' };
  async function model(kind: string, payload: object) {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO design_model_jobs(user_id,design_id,design_revision,status,model_type,layout,source_hash,content_hash,model_object_key,preview_object_keys)
    VALUES($1,$2,1,'succeeded',$3,$4,$5,encode(sha256(convert_to($4::jsonb::text,'UTF8')),'hex'),$6,$7) RETURNING id`,
      [userId, designId, kind, payload, digest(source), kind + '.glb', kind === 'full' ? previews : null],
    );
    return rows[0]!.id;
  }
  const fullModelJobId = await model('full', full);
  const structureModelJobId = await model('structure', { ...common, structureOnly: true });
  const input = {
    designId,
    expectedRevision: 1,
    requestKey: randomUUID(),
    mode: 'full' as const,
    fullModelJobId,
    structureModelJobId,
    bomVersionId: version.id,
  };
  return { input, adminId, userId, productSystemId: saved.rows[0]!.product_system_id, draft, layout, previews, version };
}
