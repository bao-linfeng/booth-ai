import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { transaction } from '../../infra/database.js';
import type { Config } from '../../config.js';
import { digest } from '../../lib/digest.js';
import { readPromotionSource } from '../design/records/promotion.js';
import { preloadSavedAssets, type SavedAssets } from '../design/records/quote.js';
import { lockSystem, readMappings } from '../design-materials/mappings.js';
import { conversionVersion, convertMaterials } from '../design-materials/materials.js';
import { createPromotedScheme } from '../schemes/promotion.js';
import { cleanPromotionFiles, copyPromotionFiles, type Storage } from './assets.js';

type Input = {
  designId: string;
  requestKey: string;
  expectedRevision: number;
  mode: 'structure' | 'full';
  fullModelJobId?: string;
  structureModelJobId?: string;
  bomVersionId: string;
  authorizationBasis: string;
  authorizedScope?: string;
  supplements?: boolean;
};
type Renderer = Config['designRenderer'];
function fail(reason: string, statusCode = 409): never {
  throw Object.assign(new Error(reason), { reason, statusCode });
}

async function capture(db: pg.PoolClient, input: Input, config: Renderer, images?: SavedAssets) {
  const source = await readPromotionSource(db, input, config, images).catch((error: unknown) => {
    // 转正时管理员可补齐资源后重试。普通模型生成仍按服务不可用处理。
    if (!(error instanceof Error) || !('reason' in error) || error.reason !== 'FS62_RENDERER_UNAVAILABLE') throw error;
    if ('missingAssets' in error && Array.isArray(error.missingAssets)) {
      const reason = 'DESIGN_PROMOTION_RENDER_ASSETS_MISSING';
      throw Object.assign(new Error(reason), { statusCode: 409, reason, details: { missingAssets: error.missingAssets } });
    }
    fail('DESIGN_PROMOTION_RENDERER_UNAVAILABLE');
  });
  if (source.status === 'rendering') return source;
  const mappings = await readMappings(
    db,
    source.productSystemId,
    source.bom.rows.map(r => r.sku),
  );
  const items = convertMaterials(input.bomVersionId, source.bom.rows, mappings);
  if (!items.length) fail('DESIGN_PROMOTION_BOM_INVALID');
  return { ...source, items };
}

async function reserve(db: pg.PoolClient, adminId: string, input: Input, config: Renderer, batch: string, images?: SavedAssets) {
  const hash = digest({ adminId, input });
  const { requestKey } = input;
  await db.query(
    `INSERT INTO design_promotions(request_key,admin_id,input_hash,input) VALUES($1,$2,$3,$4)
 ON CONFLICT DO NOTHING`,
    [requestKey, adminId, hash, input],
  );
  const {
    rows: [op],
  } = await db.query<{ input_hash: string; scheme_code: string | null; full_model_job_id: string; busy: boolean }>(
    'SELECT input_hash,scheme_code,full_model_job_id,lease_until>now() AS busy FROM design_promotions WHERE request_key=$1 FOR UPDATE',
    [requestKey],
  );
  if (!op || op.input_hash !== hash) fail('DESIGN_PROMOTION_CONFLICT');
  if (op.scheme_code) return { status: 'completed', schemeCode: op.scheme_code, fullModelJobId: op.full_model_job_id } as const;
  if (op.busy) fail('DESIGN_PROMOTION_BUSY');
  const state = await capture(db, input, config, images);
  await db.query('UPDATE design_promotions SET full_model_job_id=$2 WHERE request_key=$1', [requestKey, state.fullModelJobId]);
  if (state.status === 'rendering') return state;
  const pending = state.items.filter(i => !i.measurementKind);
  if (pending.length) {
    for (const item of pending)
      await db.query(
        `INSERT INTO design_pending_materials(product_system_id,sku,source_unit,product_name) VALUES($1,$2,$3,$4)
 ON CONFLICT DO NOTHING`,
        [state.productSystemId, item.sku, item.sourceUnit.trim(), item.productName],
      );
    return { status: 'unresolved' } as const;
  }
  await db.query("UPDATE design_promotions SET batch_id=$2,lease_until=now()+interval '10 minutes' WHERE request_key=$1", [
    requestKey,
    batch,
  ]);
  return state;
}

export async function promote(pool: pg.Pool, storage: Storage, config: Renderer, adminId: string, input: Input) {
  if (!input.authorizationBasis.trim() || (input.mode === 'full' && !input.authorizedScope?.trim()))
    fail('DESIGN_PROMOTION_AUTH_REQUIRED', 400);
  if (input.mode === 'full' && !input.fullModelJobId) fail('DESIGN_PROMOTION_MODEL_INVALID', 400);
  const batch = randomUUID();
  const images = await preloadSavedAssets(pool, storage, input.designId, input);
  const state = await transaction(pool, db => reserve(db, adminId, input, config, batch, images));
  if (state.status === 'unresolved') fail('DESIGN_PROMOTION_UNIT_INVALID');
  if (state.status !== 'ready') return state;
  try {
    const assets = await copyPromotionFiles(pool, storage, batch, state.files, state.attachments);
    return await transaction(pool, async db => {
      const locked = await db.query('SELECT 1 FROM design_promotions WHERE request_key=$1 AND batch_id=$2 FOR UPDATE', [
        input.requestKey,
        batch,
      ]);
      if (!locked.rowCount) fail('DESIGN_PROMOTION_CONFLICT');
      await lockSystem(db, state.productSystemId);
      const current = await capture(db, input, config, images);
      if (digest(state) !== digest(current)) fail('DESIGN_PROMOTION_CONFLICT');
      const adopted = await db.query('DELETE FROM design_promotion_files WHERE batch_id=$1 AND expires_at>clock_timestamp()', [batch]);
      if (adopted.rowCount !== assets.length) fail('DESIGN_PROMOTION_ASSET_INVALID');
      const { schemeCode, schemeId } = await createPromotedScheme(db, {
        ...state,
        designId: input.designId,
        designRevision: input.expectedRevision,
        mode: input.mode,
        adminId,
        assets,
        conversionVersion,
        bomVersionId: input.bomVersionId,
      });
      await db.query(
        'UPDATE design_promotions SET scheme_id=$2,scheme_code=$3,completed_at=now(),lease_until=NULL,batch_id=NULL WHERE request_key=$1',
        [input.requestKey, schemeId, schemeCode],
      );
      return { status: 'completed', schemeCode, fullModelJobId: state.fullModelJobId } as const;
    });
  } catch (error) {
    // Only the current attempt can release its lease. The worker retries failed cleanup.
    await pool
      .query('UPDATE design_promotions SET lease_until=NULL,batch_id=NULL WHERE request_key=$1 AND batch_id=$2', [input.requestKey, batch])
      .catch(() => {});
    await cleanPromotionFiles(pool, storage, batch).catch(() => {});
    throw error;
  }
}
