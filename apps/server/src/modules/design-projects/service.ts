import { createHash, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { transaction } from '../../infra/database.js';
import { preloadSavedAssets, readDesignQuote, type SavedAssets } from '../design/records/quote.js';
import {
  acceptDesign,
  priorDesignReceipt,
  presentDesign,
  publicDesignItems,
  cleanDesignFiles,
  type Storage,
  type FrozenFile,
} from '../projects/design.js';
import { normalizeRequestForm, projectError, digest, type RequestForm } from '../projects/domain.js';
import type { MessageLocale } from '../match/messages/index.js';
import { readMappings } from '../design-materials/mappings.js';
import { conversionVersion, convertMaterials } from '../design-materials/materials.js';

export type DesignInput = RequestForm & {
  designId: string;
  expectedRevision: number;
  bomVersionId: string;
  confirmationToken: string;
  confirmed: boolean;
};
async function capture(db: pg.PoolClient, userId: string, id: string, images?: SavedAssets, revision?: number) {
  const { bom, review, files, ...design } = await readDesignQuote(db, userId, id, revision, images);
  const mappings = await readMappings(db, design.productSystemId, bom?.rows.map(r => r.sku) ?? []);
  const items = convertMaterials(design.bomVersionId ?? '', bom?.rows ?? [], mappings);
  const snapshot = { ...design, version: 1, ruleVersion: bom?.ruleVersion, engineVersion: bom?.engineVersion };
  const fingerprint = digest({ snapshot, files, items, conversionVersion });
  return { snapshot, files, items, fingerprint, reviewed: !!review };
}
type Capture = Awaited<ReturnType<typeof capture>>;
function confirmed(state: Capture, files: FrozenFile[]) {
  if (!state.snapshot.bomVersionId || !state.items.length || state.snapshot.issues.some(i => i.severity === 'error')) return null;
  return digest([state.fingerprint, files.map(f => [f.name, f.checksum])]);
}
const maxFileBytes = 256 * 1024 * 1024;
export async function readQuoteFile(
  storage: Pick<Storage, 'objectChecksum' | 'getBuffer'>,
  file: Pick<Capture['files'][number], 'objectKey' | 'inlineData' | 'checksum'>,
  freeze: boolean,
) {
  try {
    if (!freeze) {
      // Inline data was already validated and hashed by quoteAttachments.
      if (file.inlineData && file.checksum) return { checksum: file.checksum };
      if (!file.inlineData && storage.objectChecksum) {
        const { size, checksum } = await storage.objectChecksum(file.objectKey);
        if (size === 0) return {};
        if (size !== undefined && size > maxFileBytes) throw projectError('DESIGN_QUOTE_FILE_FAILED', 503);
        if (size && size > 0 && checksum && /^[a-f0-9]{64}$/.test(checksum)) return { checksum };
      }
    }
    // Legacy objects have no server-written hash. Always hash the exact bytes frozen on submission.
    const body = file.inlineData ? Buffer.from(file.inlineData, 'base64') : await storage.getBuffer(file.objectKey, maxFileBytes);
    return body?.length ? { body, checksum: createHash('sha256').update(body).digest('hex') } : {};
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404) return {};
    throw error;
  }
}
async function assets(pool: pg.Pool, storage: Storage, state: Capture, batch?: string) {
  const result: FrozenFile[] = [];
  for (const [index, file] of state.files.entries()) {
    try {
      const { body, checksum } = await readQuoteFile(storage, file, !!batch);
      if (!checksum) {
        state.snapshot.omissions.push(file.kind + ':missing');
        continue;
      }
      if (file.checksum && checksum !== file.checksum) {
        state.snapshot.omissions.push(file.kind + ':stale');
        continue;
      }
      const extension = file.mimeType === 'model/gltf-binary' ? 'glb' : file.mimeType.split('/')[1];
      const name = file.kind + '-' + index + '.' + extension;
      const objectKey = batch ? 'project-designs/' + batch + '/' + name : file.objectKey;
      if (batch && body) {
        await pool.query('INSERT INTO project_design_files(object_key,batch_id) VALUES($1,$2)', [objectKey, batch]);
        await storage.putBuffer(objectKey, body, file.mimeType);
      }
      result.push({ objectKey, name, checksum, kind: file.kind, versionId: file.versionId, mimeType: file.mimeType });
    } catch {
      throw projectError('DESIGN_QUOTE_FILE_FAILED', 503);
    }
  }
  return result;
}
export async function quoteContext(pool: pg.Pool, storage: Storage, userId: string, id: string) {
  const images = await preloadSavedAssets(pool, storage, id, { userId });
  const state = await transaction(pool, db => capture(db, userId, id, images));
  const files = await assets(pool, storage, state);
  const designSnapshot = await presentDesign(storage, { ...state.snapshot, files: files.filter(f => f.objectKey) }, state.reviewed);
  for (const f of files)
    if (!f.objectKey) {
      const { objectKey: _key, ...meta } = f;
      designSnapshot.files.push({
        ...meta,
        url: 'data:' + f.mimeType + ';base64,' + state.files.find(file => file.inlineData && file.checksum === f.checksum)!.inlineData,
      });
    }
  return {
    designSnapshot,
    designBomItems: publicDesignItems(state.items),
    bomVersionId: state.snapshot.bomVersionId,
    issues: state.snapshot.issues,
    confirmationToken: confirmed(state, files),
  };
}
export async function submitDesign(pool: pg.Pool, storage: Storage, userId: string, raw: DesignInput, locale: MessageLocale) {
  const { requestKey, ...normalized } = normalizeRequestForm(raw);
  const request = { ...normalized, entryPoint: 'design' };
  const submission = { userId, key: requestKey, hash: digest(request) };
  const receipt = await transaction(pool, db => priorDesignReceipt(db, submission));
  if (receipt) return { receipt, replayed: true };
  const images = await preloadSavedAssets(pool, storage, raw.designId, { userId });
  const state = await transaction(pool, db => capture(db, userId, raw.designId, images));
  if (state.snapshot.revision !== raw.expectedRevision || state.snapshot.bomVersionId !== raw.bomVersionId)
    throw projectError('DESIGN_QUOTE_CHANGED');
  if (!raw.confirmed || !confirmed(state, [])) throw projectError('DESIGN_QUOTE_NOT_READY');
  const batch = randomUUID();
  let adopted = false;
  try {
    const files = await assets(pool, storage, state, batch);
    if (confirmed(state, files) !== raw.confirmationToken) throw projectError('DESIGN_QUOTE_CHANGED');
    const result = await transaction(pool, async db => {
      const existing = await priorDesignReceipt(db, submission);
      if (existing) return { receipt: existing, replayed: true };
      const current = await capture(db, userId, raw.designId, images, raw.expectedRevision);
      if (current.fingerprint !== state.fingerprint) throw projectError('DESIGN_QUOTE_CHANGED');
      const snapshot = { ...current.snapshot, omissions: state.snapshot.omissions, files };
      const materials = {
        conversionVersion,
        confirmedAt: new Date().toISOString(),
        bom: {
          status: 'confirmed',
          revision: snapshot.bomRevision,
          contentHash: digest(current.items),
          verifiedAt: null,
          items: current.items,
        },
        drawings: { status: 'missing', assets: [], revision: null },
        artworks: { status: 'missing', assets: [], revision: null },
      };
      const receipt = await acceptDesign(db, submission, batch, request, snapshot, materials, locale, request.contact.email);
      return { receipt, replayed: false };
    });
    adopted = !result.replayed;
    return result;
  } finally {
    if (!adopted && state.files.length)
      await cleanDesignFiles(pool, storage, batch).catch(() => {
        /* worker retries persisted reservations */
      });
  }
}
