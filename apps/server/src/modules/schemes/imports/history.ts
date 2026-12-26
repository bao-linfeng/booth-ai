import type pg from 'pg';
import type { CommitImportResult, ImportPreviewRow, ParsedImportRow } from './types.js';
import { domainError } from '../../../lib/errors.js';

interface Batch {
  id: string;
  filename: string;
  operator: string;
  createdAt: string;
  committedAt: string | null;
  status: string;
  created: number;
  updated: number;
  failed: number;
  retryOf: string | null;
}
export async function importBatches(pool: pg.Pool, page: number) {
  const result = await pool.query<Batch>(
    `
SELECT i.id,i.source_filename AS filename,coalesce(a.username,i.created_by::text,'系统') AS operator,
i.created_at::text AS "createdAt",i.committed_at::text AS "committedAt",
CASE WHEN i.status='pending' AND i.expires_at<=now() THEN 'expired' ELSE i.status END AS status,
coalesce((i.committed_result->>'created')::int,0) AS created,
coalesce((i.committed_result->>'updated')::int,0) AS updated,
coalesce(jsonb_array_length(i.committed_result->'failed'), (i.summary->>'error')::int,0) AS failed,
i.retry_of AS "retryOf"
FROM scheme_imports i LEFT JOIN admins a ON a.id=i.created_by
ORDER BY i.created_at DESC,i.id DESC LIMIT 10 OFFSET $1`,
    [(page - 1) * 10],
  );
  return result.rows;
}

export async function importDetails(pool: pg.Pool, id: string) {
  const {
    rows: [batch],
  } = await pool.query<{ preview: ImportPreviewRow[]; result: CommitImportResult | null; codes: string[] | null; status: string }>(
    `
SELECT preview,committed_result AS result,written_codes AS codes,status FROM scheme_imports WHERE id=$1`,
    [id],
  );
  if (!batch) throw domainError('RESOURCE_NOT_FOUND', 404);
  const failed =
    batch.result?.failed ??
    batch.preview
      .filter(row => row.status === 'error')
      .map(row => ({
        rowId: row.rowId,
        sheetName: row.sheetName,
        rowNumber: row.rowNumber,
        code: row.code,
        reason: row.reason ?? '校验失败',
      }));
  return { failed, codes: batch.codes, status: batch.status };
}

// Keep original worksheet positions so an operator can fix missing or duplicate codes.
export async function retryRows(pool: pg.Pool, id: string, rows: ParsedImportRow[]) {
  const batch = await importDetails(pool, id);
  if (batch.status !== 'committed' || !batch.codes || !batch.failed.length) throw domainError('IMPORT_PREVIEW_INVALID', 400);
  const prior = await pool.query<{ code: string }>(
    `
WITH RECURSIVE chain AS (
 SELECT id,retry_of,written_codes FROM scheme_imports WHERE id=$1
 UNION ALL SELECT i.id,i.retry_of,i.written_codes FROM scheme_imports i JOIN chain ON chain.retry_of=i.id
)
SELECT unnest(written_codes) AS code FROM chain`,
    [id],
  );
  const completed = new Set(prior.rows.map(row => row.code));
  const failures = new Set(batch.failed.map(row => JSON.stringify([row.sheetName, row.rowNumber])));
  const filtered = rows.filter(row => failures.has(JSON.stringify([row.sheetName, row.rowNumber])) && !completed.has(row.data.code));
  if (filtered.length !== failures.size) throw domainError('IMPORT_PREVIEW_INVALID', 400);
  return filtered;
}
