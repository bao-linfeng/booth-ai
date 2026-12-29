import { transaction } from '../../src/infra/database.js';
import { readPromotionSource } from '../../src/modules/design/records/promotion.js';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import sharp from 'sharp';
import { seedRenderAssets } from './project-fixtures.js';
import { digest } from '../../src/lib/digest.js';
import { confirmDesignBom, saveDesignBom } from '../../src/modules/design/bom/bom-versions.js';

export async function promotionFixture(pool: pg.Pool, review = true, logo = '') {
  await seedRenderAssets(pool);
  const userId = randomUUID();
  const adminId = randomUUID();
  const designId = randomUUID();
  await pool.query("INSERT INTO users(id,external_user_id,username) VALUES ($1,8123,'designer')", [userId]);
  await pool.query("INSERT INTO admins(id,external_user_id,username) VALUES ($1,8123,'reviewer')", [adminId]);
  const wall = { id: 'rear', name: 'Rear', x: 0, y: 0, length: 992, thickness: 62, angle: 0 };
  const layout = { width: 3000, depth: 3000, height: 2495, walls: [wall], columns: [], doors: [], fixtures: [], checks: ['verify'] };
  const draft = {
    ...(logo ? { artwork: { logo } } : {}),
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
    artwork: { style: 'coast', source: 'official', accent: '', brand: '', logo, product: '', title: '', subtitle: '' },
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

export async function readyTemplate(pool: pg.Pool) {
  const { input, adminId, productSystemId } = await promotionFixture(pool);
  const { designId } = input;
  const id = randomUUID(),
    code = 'D-' + id;
  const template = await transaction(pool, db =>
    readPromotionSource(db, input, { enabled: false, assetsDirectory: '', blenderExecutable: '', bridgeUrl: '', bridgeTokenFile: '' }),
  );
  if (template.status !== 'ready') throw new Error('Template not ready');
  await pool.query(
    `INSERT INTO schemes(id,code,name,publish_status,length_mm,width_mm,height_mm,area_sqm,opening_count,product_system_id,source_design_id)
 VALUES($1,$2,$2,'published',3000,3000,2495,9,2,$3,$4)`,
    [id, code, productSystemId, designId],
  );
  await pool.query(
    `INSERT INTO scheme_design_templates(scheme_id,product_system_id,schema_version,source_design_id,source_design_revision,mode,draft,layout,content_hash,created_by)
 VALUES($1,$2,1,$3,1,'full',$4,$5,$6,$7)`,
    [id, productSystemId, designId, template.draft, template.layout, template.contentHash, adminId],
  );
  const sourceChecklist = randomUUID();
  for (const type of ['model', 'checklist', 'drawing', 'artwork']) {
    const asset = type === 'checklist' ? sourceChecklist : randomUUID();
    await pool.query('INSERT INTO scheme_assets(id,scheme_id,type,name) VALUES($1,$2,$3,$3)', [asset, id, type]);
    await pool.query(
      "INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum) VALUES($1,$2,'test.png','image/png',10,'fixed-hash')",
      [asset, `project-tests/${randomUUID()}`],
    );
  }
  for (let order = 0; order < 3; order++) {
    const image = randomUUID();
    const mask = randomUUID();
    await pool.query("INSERT INTO scheme_assets(id,scheme_id,type,name,sort_order) VALUES($1,$2,'rendering','效果图',$3)", [
      image,
      id,
      order,
    ]);
    await pool.query("INSERT INTO scheme_assets(id,scheme_id,type,name,sort_order,related_asset_id) VALUES($1,$2,'mask','蒙版',$3,$4)", [
      mask,
      id,
      order,
      image,
    ]);
    for (const asset of [image, mask])
      await pool.query(
        "INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum,width_px,height_px) VALUES($1,$2,'test.png','image/png',10,'fixed-hash',1600,900)",
        [asset, `project-tests/${randomUUID()}`],
      );
  }
  const bom = (
    await pool.query<{ id: string }>(
      "INSERT INTO scheme_boms(scheme_id,status,revision,source_asset_id,content_hash,verified_at) VALUES($1,'verified',3,$2,'bom-hash',now()) RETURNING id",
      [id, sourceChecklist],
    )
  ).rows[0]!.id;
  await pool.query(
    "INSERT INTO scheme_bom_items(bom_id,ordinal,product_name,source_quantity,source_unit,quantity,measurement_kind) VALUES($1,1,'杆件',2500,'mm',2.5,'length')",
    [bom],
  );
  await pool.query("INSERT INTO scheme_reviews(scheme_id,request_key,scheme_revision,phase,decision) VALUES($1,$2,1,'overall','pass')", [
    id,
    randomUUID(),
  ]);

  return { code, adminId, designId, productSystemId, id };
}
