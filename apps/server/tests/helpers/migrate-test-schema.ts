import { readFile, readdir } from 'node:fs/promises';
import type pg from 'pg';

/** Run real migrations in the test pool's isolated schema, optionally pausing to insert legacy rows. */
export async function migrateTestSchema(
  pool: pg.Pool,
  { from = 0, before = Infinity, defer }: { from?: number; before?: number; defer?: number } = {},
) {
  const directory = new URL('../../migrations/', import.meta.url);
  for (const name of (await readdir(directory)).sort()) {
    if (!/^\d+_.+\.sql$/.test(name)) continue;
    const version = Number.parseInt(name, 10);
    if (version >= from && version < before && version !== defer) {
      await pool.query(await readFile(new URL(name, directory), 'utf8'));
    }
  }
}
