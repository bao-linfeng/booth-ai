import { loadConfig } from '../config.js';
import { createDatabase } from '../infra/database.js';
import { createStorage } from '../infra/storage.js';
import { backfillDesignAssets } from '../modules/design/records/asset-backfill.js';

const [arg = '--preview', extra] = process.argv.slice(2);
const mode = arg.slice(2);
if (extra !== undefined || !arg.startsWith('--') || (mode !== 'apply' && mode !== 'cleanup' && mode !== 'preview' && mode !== 'prune')) {
  throw new Error('Usage: migrate-design-assets [--preview | --apply | --cleanup | --prune]');
}
const config = loadConfig();
const pool = createDatabase(config);
const storage = createStorage(config);
try {
  const result = await backfillDesignAssets(pool, storage, mode);
  console.info(JSON.stringify({ mode, ...result }));
  if (result.failed.length) process.exitCode = 1;
} catch {
  console.error('Design asset migration interrupted. Re-run the same command to resume.');
  process.exitCode = 1;
} finally {
  storage.close();
  await pool.end();
}
