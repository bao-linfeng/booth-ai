import type pg from 'pg';
import type { createStorage } from '../../infra/storage.js';
import { configuredAssignee } from './assignment.js';
import { enqueueReceiptEmail } from './receipt-emails.js';
import { operationReceipt, recordAcceptance, saveOperation } from './service.js';
import { projectError } from './domain.js';
import type { MessageLocale } from '../match/messages/index.js';
import type { BomSnapshotItem, MaterialsSnapshot } from './snapshot.js';

// Both client surfaces must project the same public fields, including for older snapshots.
export function publicDesignItems(items: BomSnapshotItem[]) {
  return items.map(row => ({
    id: row.id,
    ordinal: row.ordinal,
    sku: row.sku,
    sourceQuantity: row.sourceQuantity,
    sourceUnit: row.sourceUnit,
    sources: row.sources,
    productName: row.productName,
    productModel: row.productModel,
    erpCode: row.erpCode,
    specificationMm: row.specificationMm,
    measurementKind: row.measurementKind,
    pricingUnit: row.pricingUnit,
    quantity: row.quantity,
    unitPrice: null,
  }));
}

export type Storage = Pick<ReturnType<typeof createStorage>, 'getBuffer' | 'putBuffer' | 'deleteObject' | 'signDownload'> &
  Partial<Pick<ReturnType<typeof createStorage>, 'objectChecksum'>>;
export interface FrozenFile {
  kind: string;
  versionId: string;
  name: string;
  objectKey: string;
  checksum: string;
  mimeType: string;
}
export interface FrozenDesign {
  version: number;
  designId: string;
  revision: number;
  title: string;
  layout: unknown;
  bomVersionId: string | null;
  bomRevision: number | null;
  issues: { severity: string; message: string }[];
  omissions: string[];
  files: FrozenFile[];
}
export async function presentDesign(storage: Storage, snapshot: FrozenDesign, reviewed: boolean, allowFiles = true) {
  const { files, ...details } = snapshot;
  return {
    ...details,
    reviewed,
    files: allowFiles
      ? await Promise.all(files.map(async ({ objectKey, ...file }) => ({ ...file, url: await storage.signDownload(objectKey) })))
      : [],
  };
}
async function readFrozenDesign(db: pg.Pool | pg.PoolClient, id: string) {
  const row = (
    await db.query<{ snapshot: FrozenDesign; reviewed: boolean }>(
      `SELECT p.design_snapshot snapshot, r.bom_version_id IS NOT NULL reviewed FROM projects p
 LEFT JOIN design_bom_reviews r ON r.bom_version_id=(p.design_snapshot->>'bomVersionId')::uuid WHERE p.id=$1`,
      [id],
    )
  ).rows[0];
  if (!row?.snapshot) throw projectError('DESIGN_QUOTE_NOT_READY', 409);
  return row;
}
export async function projectDesign(pool: pg.Pool, storage: Storage, id: string, allowFiles: boolean) {
  const { snapshot, reviewed } = await readFrozenDesign(pool, id);
  return presentDesign(storage, snapshot, reviewed, allowFiles);
}
export async function engineeringIssues(client: pg.PoolClient, id: string) {
  const { snapshot, reviewed } = await readFrozenDesign(client, id);
  if (!snapshot.bomVersionId || snapshot.issues.some(i => i.severity === 'error')) return ['DESIGN_BOM_INVALID'];
  return !reviewed && snapshot.issues.some(i => i.severity === 'warning') ? ['DESIGN_BOM_REVIEW_REQUIRED'] : [];
}
interface Receipt {
  status: string;
  revision: number;
  schemeCode: null;
  projectId: string;
  projectNo: string;
  requestNo: string;
  createdAt: string;
}
type Submission = { userId: string; key: string; hash: string };
export function priorDesignReceipt(client: pg.PoolClient, { userId, key, hash }: Submission) {
  return operationReceipt<Receipt>(client, 'client', userId, 'design.create', 'collection', key, hash);
}
export async function acceptDesign(
  client: pg.PoolClient,
  { userId, key, hash }: Submission,
  id: string,
  request: object,
  design: FrozenDesign,
  materials: MaterialsSnapshot,
  locale: MessageLocale,
  email?: string,
) {
  const assignment = await configuredAssignee(client);
  const requestNo = 'DQ-' + id.toUpperCase();
  const row = (
    await client.query<{ projectNo: string; createdAt: Date }>(
      `INSERT INTO projects(id,request_no,source_type,customer_user_id,assignee_admin_id,request_snapshot,design_id,design_snapshot,materials_snapshot)
 VALUES($1,$2,'design_quote',$3,$4,$5,$6,$7,$8) RETURNING project_no AS "projectNo",created_at AS "createdAt"`,
      [id, requestNo, userId, assignment.assigneeAdminId, request, design.designId, design, materials],
    )
  ).rows[0]!;
  if (design.files.length) {
    const adopted = await client.query(
      'UPDATE project_design_files SET project_id=$1,expires_at=NULL WHERE batch_id=$1 AND NOT abandoned AND expires_at>clock_timestamp()',
      [id],
    );
    if (adopted.rowCount !== design.files.length) throw projectError('DESIGN_QUOTE_FILE_FAILED', 409);
  }
  await recordAcceptance(client, id, assignment);
  if (email) await enqueueReceiptEmail(client, { projectId: id, recipient: email, locale, accountBound: true });
  const receipt = {
    status: 'pending',
    revision: 1,
    schemeCode: null,
    projectId: id,
    projectNo: row.projectNo,
    requestNo,
    createdAt: row.createdAt.toISOString(),
  };
  await saveOperation(client, 'client', userId, 'design.create', 'collection', key, hash, receipt);
  return receipt;
}

// The cleanup claim and project adoption are mutually exclusive, even after an ambiguous COMMIT.
export async function cleanDesignFiles(pool: pg.Pool, storage: Storage, batch?: string) {
  const rows = await pool.query<{ key: string }>(
    `UPDATE project_design_files SET abandoned=true,expires_at=now()+interval '5 minutes'
 WHERE object_key IN (SELECT object_key FROM project_design_files WHERE project_id IS NULL
 AND (CASE WHEN $1::uuid IS NULL THEN expires_at<=now() ELSE batch_id=$1 END) ORDER BY expires_at LIMIT 100)
 AND project_id IS NULL RETURNING object_key AS key`,
    [batch ?? null],
  );
  for (const { key } of rows.rows) {
    try {
      await storage.deleteObject(key);
    } catch {
      // A single unavailable object must not block cleanup of the other reservations.

      continue;
    }
    await pool.query('DELETE FROM project_design_files WHERE object_key=$1 AND project_id IS NULL', [key]);
  }
}
