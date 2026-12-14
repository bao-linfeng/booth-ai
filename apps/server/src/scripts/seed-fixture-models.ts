/**
 * 一次性脚本：把本地展具目录 JSON 录入数据库，并把缩略图 / .blend 上传到 S3。
 * 运行：cd apps/server && npx tsx src/scripts/seed-fixture-models.ts
 * 安全：已存在的记录只补传 S3 文件（不会覆盖手工编辑的元数据）。
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import pg from 'pg';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── 读取 .env（宿主机直接跑，infra-postgres 通过 127.0.0.1 访问）──────────────
async function loadEnv(): Promise<void> {
  try {
    const envPath = join(__dirname, '../../../../.env');
    const content = await readFile(envPath, 'utf-8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx < 0) continue;
      const key = trimmed.slice(0, idx).trim();
      const value = trimmed.slice(idx + 1).trim();
      if (key && !process.env[key]) process.env[key] = value;
    }
  } catch {
    // .env 不存在时继续（依赖已设置的环境变量）
  }
}

await loadEnv();

const ASSETS_DIR = join(__dirname, '../../../../tools/fs62-studio/03_Blender产品库');
const DB_URL = `postgres://booth:${process.env['POSTGRES_PASSWORD']}@127.0.0.1:5432/booth`;
const S3_BUCKET = 'booth-assets';

const s3 = new S3Client({
  endpoint: 'http://localhost:19000',
  region: 'us-east-1',
  credentials: {
    accessKeyId: process.env['S3_ACCESS_KEY'] ?? '',
    secretAccessKey: process.env['S3_SECRET_KEY'] ?? '',
  },
  forcePathStyle: true,
});

const pool = new pg.Pool({ connectionString: DB_URL, max: 3 });

interface CatalogEntry {
  id: string;
  kind: string;
  name: string;
  width: number;
  depth: number;
  height: number;
  file: string;
  publisher?: string;
  license?: string;
  sku?: string;
}

async function uploadToS3(key: string, data: Buffer, contentType: string): Promise<void> {
  await s3.send(new PutObjectCommand({ Bucket: S3_BUCKET, Key: key, Body: data, ContentType: contentType }));
}

async function processGroup(dir: string, groupName: '通用展具' | '公司展具', sortBase: number): Promise<void> {
  const catalogPath = join(ASSETS_DIR, dir, '展具目录.json');
  const catalog = JSON.parse(await readFile(catalogPath, 'utf-8')) as CatalogEntry[];
  console.log(`\n=== ${groupName} (${catalog.length} 件) ===`);

  for (let i = 0; i < catalog.length; i++) {
    const entry = catalog[i]!;
    const sortOrder = sortBase + i;

    // 1. 创建记录（已存在则跳过元数据写入，只补传文件）
    const insert = await pool.query(
      `INSERT INTO fs62_fixture_models(id,group_name,kind,name,width_mm,depth_mm,height_mm,
         publisher,license,sku,sort_order,enabled)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true)
       ON CONFLICT(id) DO NOTHING
       RETURNING id`,
      [
        entry.id,
        groupName,
        entry.kind,
        entry.name,
        entry.width,
        entry.depth,
        entry.height,
        entry.publisher ?? null,
        entry.license ?? null,
        entry.sku ?? null,
        sortOrder,
      ],
    );
    const isNew = (insert.rowCount ?? 0) > 0;
    process.stdout.write(`  ${entry.id}: ${isNew ? '新建' : '已存在'}`);

    // 2. 上传缩略图
    const thumbPath = join(ASSETS_DIR, dir, '缩略图', `${entry.id}.webp`);
    try {
      const thumbData = await readFile(thumbPath);
      const thumbKey = `fs62-fixtures/${entry.id}/thumbnail.webp`;
      await uploadToS3(thumbKey, thumbData, 'image/webp');
      await pool.query(`UPDATE fs62_fixture_models SET thumbnail_key=$2, updated_at=now(), revision=revision+1 WHERE id=$1`, [
        entry.id,
        thumbKey,
      ]);
      process.stdout.write('  缩略图✓');
    } catch {
      process.stdout.write('  缩略图✗');
    }

    // 3. 上传 .blend
    const blendPath = join(ASSETS_DIR, dir, entry.file);
    try {
      const blendData = await readFile(blendPath);
      const blendKey = `fs62-fixtures/${entry.id}/model.blend`;
      await uploadToS3(blendKey, blendData, 'application/x-blender');
      await pool.query(`UPDATE fs62_fixture_models SET blend_key=$2, updated_at=now(), revision=revision+1 WHERE id=$1`, [
        entry.id,
        blendKey,
      ]);
      process.stdout.write('  .blend✓\n');
    } catch {
      process.stdout.write('  .blend✗\n');
    }
  }
}

async function run(): Promise<void> {
  if (!process.env['POSTGRES_PASSWORD']) {
    console.error('❌ POSTGRES_PASSWORD 未设置，请先确认 .env 在仓库根目录存在');
    process.exit(1);
  }
  if (!process.env['S3_ACCESS_KEY'] || !process.env['S3_SECRET_KEY']) {
    console.error('❌ S3_ACCESS_KEY / S3_SECRET_KEY 未设置');
    process.exit(1);
  }

  await processGroup('通用展具', '通用展具', 0);
  await processGroup('公司展具', '公司展具', 100);

  // 汇总
  const { rows } = await pool.query<{ groupName: string; total: string; withThumb: string; withBlend: string }>(
    `SELECT group_name AS "groupName", count(*)::text AS total,
            count(thumbnail_key)::text AS "withThumb",
            count(blend_key)::text AS "withBlend"
     FROM fs62_fixture_models GROUP BY group_name ORDER BY group_name`,
  );
  console.log('\n=== 完成 ===');
  for (const row of rows) {
    console.log(`  ${row.groupName}: 共 ${row.total} 件，缩略图 ${row.withThumb}，.blend ${row.withBlend}`);
  }

  await pool.end();
  await s3.destroy();
}

await run().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
