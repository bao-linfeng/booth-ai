import { createHash } from 'node:crypto';
import type pg from 'pg';
import { invalidatePublication } from '../publication.js';
import { bomError } from './errors.js';
import type { BomRecord, SchemeRow } from './types.js';

export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const iso = (value: Date | string | null) => (value === null ? null : value instanceof Date ? value.toISOString() : value);

export function assertBomEditable(bom: BomRecord | null): void {
  if (bom?.status === 'verified') throw bomError('BOM_ALREADY_VERIFIED', 409);
}

export function validateReason(reason: string): void {
  if (!reason.trim() || reason.length > 1000) throw bomError('INVALID_INPUT', 400);
}

export async function unpublish(client: pg.PoolClient, scheme: SchemeRow, adminId: string): Promise<boolean> {
  const offline = await invalidatePublication(client, scheme.id, adminId);
  if (offline)
    await client.query(
      `INSERT INTO admin_audit_logs(admin_id,action,target_type,target_id,detail)
 SELECT $1,'bom.offline','scheme',code,jsonb_build_object('revision',revision) FROM schemes WHERE id=$2`,
      [adminId, scheme.id],
    );
  return offline;
}

export async function audit(
  client: pg.PoolClient,
  bomId: string,
  before: number,
  action: string,
  reason: string,
  adminId: string,
  summary: object,
): Promise<void> {
  await client.query(
    `INSERT INTO scheme_bom_change_logs (bom_id, before_revision, after_revision, action, change_reason, admin_id, summary)
     SELECT $1, $2, $3, $4, $5, $6, $7::jsonb || jsonb_build_object('schemeRevision',s.revision)
      FROM scheme_boms b JOIN schemes s ON s.id=b.scheme_id WHERE b.id=$1`,
    [bomId, before, before + 1, action, reason, adminId, JSON.stringify(summary)],
  );
}
