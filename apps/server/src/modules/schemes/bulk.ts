import type pg from 'pg';
import { transaction } from '../../infra/database.js';
import { writeAuditLog } from '../../infra/audit.js';
import { findSchemesByCodes, updateSchemeRecord, type SchemeRecord } from './service.js';
import { BLOCKER_MESSAGES, loadAndEvaluate } from './readiness.js';
import { publishSchemeInTransaction, unpublishSchemeInTransaction } from './reviews.js';
import { validateSchemeDictionaryIds } from './dictionary-ids.js';

export type BulkAction = 'tags' | 'check' | 'publish' | 'unpublish';
type Field = 'industryIds' | 'zoneIds' | 'featureIds' | 'keywords';
interface Input {
  codes: string[];
  action: BulkAction;
  field?: Field;
  mode?: 'append' | 'remove' | 'replace';
  values?: string[];
}
interface Row {
  code: string;
  errors: string[];
  before: string[];
  after: string[];
  published: boolean;
}
interface Snapshot {
  id?: string;
  revision?: number;
  row: Row;
}
interface Batch {
  action: Exclude<BulkAction, 'check'>;
  field: Field | null;
  preview: Snapshot[];
  result: Row[] | null;
}
type Authorize = (action: BulkAction) => void;

async function inspect(client: pg.PoolClient, input: Input, code: string, scheme?: SchemeRecord): Promise<Snapshot> {
  const published = scheme?.publishStatus === 'published';
  const row: Row = { code, published, errors: [], before: [], after: [] };
  if (!scheme) row.errors.push('方案不存在');
  else if (scheme.archived) row.errors.push('方案已归档');
  else if (input.action === 'tags') {
    const { field, mode, values } = input;
    if (!field || !mode || !values || (!values.length && mode !== 'replace'))
      throw Object.assign(new Error('Missing tag parameters'), { statusCode: 400 });
    row.before = scheme[field] ?? [];
    const tags = [...new Set(values.map(value => (field === 'keywords' ? value.trim() : value.trim().toLowerCase())))];
    row.after =
      mode === 'append'
        ? [...new Set([...row.before, ...tags])]
        : mode === 'remove'
          ? row.before.filter(value => !tags.includes(value))
          : tags;
    if (field !== 'keywords') {
      try {
        await validateSchemeDictionaryIds(client, { [field]: row.after });
      } catch (error) {
        if ((error as { statusCode?: number }).statusCode !== 400) throw error;
        row.errors.push('标签不存在或已停用');
      }
    }
  } else if (input.action === 'unpublish') {
    if (!published) row.errors.push('方案尚未发布');
  } else {
    if (published) row.errors.push('方案已发布');
    const readiness = await loadAndEvaluate(client, { ...scheme, revision: scheme.editRevision });
    row.errors.push(...readiness.blockers.map(key => BLOCKER_MESSAGES[key]));
  }
  return { row, id: scheme?.id, revision: scheme?.editRevision };
}

export function previewBulk(pool: pg.Pool, adminId: string, input: Input, authorize: Authorize) {
  return transaction(pool, async client => {
    authorize(input.action);
    const schemes = new Map((await findSchemesByCodes(client, input.codes)).map(item => [item.code, item]));
    const preview: Snapshot[] = [];
    for (const code of input.codes) {
      authorize(input.action);
      preview.push(await inspect(client, input, code, schemes.get(code)));
    }
    const rows = preview.map(item => item.row);
    if (input.action === 'check') return { batchId: '', rows };
    const result = await client.query<{ id: string }>(
      'INSERT INTO scheme_bulk_batches (admin_id,action,field,preview) VALUES ($1,$2,$3,$4) RETURNING id',
      [adminId, input.action, input.field, JSON.stringify(preview)],
    );
    return { batchId: result.rows[0]!.id, rows };
  });
}

export function commitBulk(pool: pg.Pool, adminId: string, batchId: string, reason: string, authorize: Authorize) {
  return transaction(pool, async client => {
    const batch = (
      await client.query<Batch>('SELECT action,field,preview,result FROM scheme_bulk_batches WHERE id=$1 AND admin_id=$2 FOR UPDATE', [
        batchId,
        adminId,
      ])
    ).rows[0];
    if (!batch) throw Object.assign(new Error('Batch not found'), { statusCode: 404 });
    const { action, field, preview, result } = batch;
    authorize(action);
    if (result) return { batchId, rows: result };
    // Lock in code order so overlapping batches cannot lock the same schemes in reverse order.
    const locked = await findSchemesByCodes(
      client,
      preview.map(item => item.row.code),
      true,
    );
    const schemes = new Map(locked.map(item => [item.code, item]));
    for (const { row, id, revision } of preview) {
      authorize(action);
      if (row.errors.length) continue;
      const { code, published } = row;
      const current = schemes.get(code);
      if (
        !current ||
        current.archived ||
        current.id !== id ||
        current.editRevision !== revision ||
        (current.publishStatus === 'published') !== published
      ) {
        row.errors.push('方案已变更，请重新预览');
        continue;
      }
      await client.query('SAVEPOINT scheme_item');
      try {
        if (action === 'publish') await publishSchemeInTransaction(client, code, adminId, revision);
        else if (action === 'unpublish') await unpublishSchemeInTransaction(client, code, adminId, reason, revision);
        else if (field) await updateSchemeRecord(client, code, adminId, { [field]: row.after }, revision);
        else throw new Error('Missing tag field');
        await writeAuditLog(client, {
          adminId,
          action: 'scheme.bulk.' + action,
          targetId: code,
          targetType: 'scheme',
          detail: { batchId, reason, revision, field },
        });
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT scheme_item');
        row.errors.push(
          error instanceof Error && Object.values<string>(BLOCKER_MESSAGES).includes(error.message)
            ? error.message
            : '操作失败，请重新检查方案',
        );
      }
      await client.query('RELEASE SAVEPOINT scheme_item');
    }
    const rows = preview.map(item => item.row);
    await client.query('UPDATE scheme_bulk_batches SET result=$2,reason=$3,committed_at=now() WHERE id=$1', [
      batchId,
      JSON.stringify(rows),
      reason,
    ]);
    return { batchId, rows };
  });
}

export async function listBulkFailures(pool: pg.Pool, adminId: string) {
  const { rows } = await pool.query<{ batchId: string; code: string; action: string; reason: string; errors: string[]; createdAt: Date }>(
    `SELECT id AS "batchId", item->>'code' AS code, action, reason, item->'errors' AS errors, committed_at AS "createdAt"
 FROM scheme_bulk_batches CROSS JOIN LATERAL jsonb_array_elements(result) item
 WHERE admin_id=$1 AND committed_at IS NOT NULL AND jsonb_array_length(item->'errors')>0
 ORDER BY committed_at DESC,id,item->>'code' LIMIT 100`,
    [adminId],
  );
  return { items: rows.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })) };
}
