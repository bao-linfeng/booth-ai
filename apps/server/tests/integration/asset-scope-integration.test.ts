import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { migrateTestSchema } from '../helpers/migrate-test-schema.js';
import test from 'node:test';
import pg from 'pg';
import { listSchemes } from '../../src/modules/schemes/service.js';
import { schemeHistory } from '../../src/modules/schemes/history.js';
import { getSchemeReadiness, publishScheme, unpublishScheme, createReview } from '../../src/modules/schemes/reviews.js';
import { loadCandidatePool, loadCatalog } from '../../src/modules/match/records/repository.js';
import { deliverableAvailability, listDeliverables, signDeliverable } from '../../src/modules/assets/deliverables.js';
import { addAssetVersion, createAssetWithVersion, deleteAsset, updateAsset } from '../../src/modules/assets/service.js';
import { getAsset, listAssets, listSchemeAssets } from '../../src/modules/assets/queries.js';
import { createQuoteRequest } from '../../src/modules/projects/service.js';
import type { QuoteInput } from '../../src/modules/projects/domain.js';
import { findCachedThemeJob, loadGenerationSnapshot } from '../../src/modules/generation/theme/service.js';

test(
  'asset scope migration and all baseline consumers isolate generated assets without changing historical references',
  {
    skip: !process.env.ASSET_TEST_DATABASE_URL,
  },
  async t => {
    const schema = `asset_scope_${randomUUID().replaceAll('-', '')}`;
    const adminPool = new pg.Pool({ connectionString: process.env.ASSET_TEST_DATABASE_URL });
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({ connectionString: process.env.ASSET_TEST_DATABASE_URL, options: `-c search_path=${schema}` });
    t.after(async () => {
      await pool.end();
      await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
      await adminPool.end();
    });
    await migrateTestSchema(pool, { before: 124, defer: 50 });
    const user = randomUUID();
    const other = randomUUID();
    const admin = randomUUID();
    const scheme = randomUUID();
    const code = 'ASSET-SCOPE';
    for (const [index, id] of [user, other].entries())
      await pool.query('INSERT INTO users(id,external_user_id,username) VALUES($1,$2,$3)', [id, index + 1, id]);
    await pool.query("INSERT INTO admins(id,external_user_id,username,roles) VALUES($1,1,'test',ARRAY['ROLE_ADMIN'])", [admin]);
    await pool.query('UPDATE project_assignment_config SET default_assignee_admin_id=$1', [admin]);
    const product = (
      await pool.query<{ id: string }>(
        "SELECT i.id FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id WHERE d.code='product_system' AND d.enabled AND i.enabled LIMIT 1",
      )
    ).rows[0]!.id;
    await pool.query(
      `INSERT INTO schemes(id,code,name,length_mm,width_mm,height_mm,area_sqm,opening_count,product_system_id,industry_ids,zone_ids,feature_ids)
    VALUES($1,$2,$2,6000,6000,3000,36,2,$3,'{}','{}','{}')`,
      [scheme, code, product],
    );
    async function asset(type: string, metadata: Record<string, unknown> = {}, order = 0, related: string | null = null, active = true) {
      const id = randomUUID();
      await pool.query(
        'INSERT INTO scheme_assets(id,scheme_id,type,name,metadata,sort_order,related_asset_id,is_active) VALUES($1,$2,$3,$3,$4,$5,$6,$7)',
        [id, scheme, type, metadata, order, related, active],
      );
      const version = (
        await pool.query<{ id: string }>(
          `INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum,width_px,height_px)
      VALUES($1,$2,$3,'image/png',10,$4,1600,900) RETURNING id`,
          [id, `scope/${id}`, `${id}.png`, 'a'.repeat(64)],
        )
      ).rows[0]!.id;
      return { id, version };
    }
    const baseline = new Map<string, Awaited<ReturnType<typeof asset>>>();
    for (const type of ['model', 'checklist', 'drawing', 'artwork']) baseline.set(type, await asset(type));
    const images: Awaited<ReturnType<typeof asset>>[] = [];
    for (let order = 0; order < 3; order++) {
      const image = await asset('rendering', {}, order);
      images.push(image);
      await asset('mask', {}, order, image.id);
    }
    const bom = (
      await pool.query<{ id: string }>(
        "INSERT INTO scheme_boms(scheme_id,status,source_asset_id,content_hash,verified_at) VALUES($1,'verified',$2,'bom',now()) RETURNING id",
        [scheme, baseline.get('checklist')!.id],
      )
    ).rows[0]!.id;
    await pool.query(
      "INSERT INTO scheme_bom_items(bom_id,ordinal,product_name,source_quantity,source_unit,quantity,measurement_kind) VALUES($1,1,'杆件',2500,'mm',2.5,'length')",
      [bom],
    );
    async function job(kind: 'theme' | 'artwork', owner = user) {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO ${kind}_jobs(id,user_id,scheme_code,source_asset_id,offer_id,request_key,input,requested_count,status,usable_count)
      VALUES($1,$2,$3,$4,'test',$5,'{}',1,'succeeded',1)`,
        [id, owner, code, images[0]!.id, randomUUID()],
      );
      return id;
    }
    const themeJob = await job('theme');
    const cachedJob = await job('theme');
    const artworkJob = await job('artwork');
    const theme = await asset('rendering');
    const artwork = await asset('artwork', { artworkJobId: artworkJob });
    const metadataOnly = await asset('artwork', { themeJobId: themeJob });
    const orphan = await asset('artwork', { artworkJobId: 'invalid-deleted-job' }, 0, null, false);
    const conflicted = await asset('artwork');
    for (const owner of [user, other]) {
      const id = await job('theme', owner);
      await pool.query('INSERT INTO theme_job_results(job_id,ordinal,asset_id,asset_version_id) VALUES($1,1,$2,$3)', [
        id,
        conflicted.id,
        conflicted.version,
      ]);
    }
    for (const id of [themeJob, cachedJob])
      await pool.query('INSERT INTO theme_job_results(job_id,ordinal,asset_id,asset_version_id) VALUES($1,1,$2,$3)', [
        id,
        theme.id,
        theme.version,
      ]);
    await pool.query('INSERT INTO artwork_job_results(job_id,ordinal,asset_id,asset_version_id) VALUES($1,1,$2,$3)', [
      artworkJob,
      artwork.id,
      artwork.version,
    ]);
    const historicalProject = randomUUID();
    const historicalSnapshot = { selectedTheme: { assetId: theme.id, versionId: theme.version }, renderings: [] };
    await pool.query(
      `INSERT INTO projects(id,request_no,source_type,customer_user_id,assignee_admin_id,request_snapshot,scheme_snapshot)
    VALUES($1,$2,'quote_request',$3,$4,'{}',$5)`,
      [historicalProject, randomUUID(), user, admin, historicalSnapshot],
    );
    await pool.query('INSERT INTO project_asset_versions(project_id,asset_version_id) VALUES($1,$2)', [historicalProject, theme.version]);
    const assetsBefore = (await pool.query('SELECT id,revision,created_at,updated_at FROM scheme_assets ORDER BY id')).rows;
    const versionsBefore = (await pool.query('SELECT * FROM asset_versions ORDER BY id')).rows;
    await pool.query(await readFile(new URL('../../migrations/050_asset_scope.sql', import.meta.url), 'utf8'));
    await migrateTestSchema(pool, { from: 124 });

    await t.test('backfill recognizes result links, cache reuse, metadata-only and orphaned inactive assets', async () => {
      for (const [item, source, owner] of [
        [theme, 'theme_generation', user],
        [artwork, 'artwork_generation', user],
        [metadataOnly, 'theme_generation', user],
        [orphan, 'artwork_generation', null],
        [conflicted, 'theme_generation', null],
      ] as const) {
        assert.deepEqual((await pool.query('SELECT source,owner_user_id,visibility FROM scheme_assets WHERE id=$1', [item.id])).rows[0], {
          source,
          owner_user_id: owner,
          visibility: 'private',
        });
      }
      assert.equal((await pool.query('SELECT id FROM scheme_baseline_assets')).rowCount, 10);
      assert.deepEqual((await pool.query('SELECT id,revision,created_at,updated_at FROM scheme_assets ORDER BY id')).rows, assetsBefore);
      assert.deepEqual((await pool.query('SELECT * FROM asset_versions ORDER BY id')).rows, versionsBefore);
      assert.deepEqual(
        (await pool.query('SELECT scheme_snapshot FROM projects WHERE id=$1', [historicalProject])).rows[0]!.scheme_snapshot,
        historicalSnapshot,
      );
      assert.equal(
        (await pool.query('SELECT asset_version_id FROM project_asset_versions WHERE project_id=$1', [historicalProject])).rows[0]!
          .asset_version_id,
        theme.version,
      );
      await assert.rejects(pool.query("UPDATE scheme_assets SET visibility='public' WHERE id=$1", [theme.id]), { code: '23514' });
      await assert.rejects(pool.query('UPDATE scheme_assets SET owner_user_id=$1 WHERE id=$2', [user, images[0]!.id]), { code: '23514' });
    });

    await createReview(pool, code, admin, {
      requestKey: randomUUID(),
      schemeRevision: 1,
      phase: 'overall',
      decision: 'pass',
      checks: { assetsComplete: true, bomVerified: true, renderingsAndMasks: true, drawingsComplete: true },
    });
    await pool.query("UPDATE scheme_assets SET metadata='{}',updated_at=now() + interval '1 second' WHERE id=ANY($1::uuid[])", [
      [theme.id, artwork.id, metadataOnly.id],
    ]);
    await t.test('scheme summary filters before paging and signs only the first baseline rendering', async () => {
      const filters = { page: 1, pageSize: 1, code, canPublish: true, minAreaM2: 36, maxAreaM2: 36, quickFilter: 'ready' };
      const access = {
        readiness: true,
        reviewNotes: false,
        bom: true,
        assets: ['rendering', 'artwork'] as ('rendering' | 'artwork')[],
        signCover: async (key: string) => key,
      };
      async function verifyStatus(maintenanceStatus: string) {
        const summary = await listSchemes(pool, { page: 1, pageSize: 1, code, maintenanceStatus }, access);
        assert.equal(summary.total, 1, maintenanceStatus);
        const detail = await getSchemeReadiness(pool, code);
        assert.deepEqual(summary.data[0]?.blockers, detail.blockers);
        assert.equal(summary.data[0]?.canSelect, detail.canSelect);
        assert.equal(summary.data[0]?.canPublish, detail.canPublish);
      }
      await pool.query('UPDATE asset_versions SET width_px=1500 WHERE id=$1', [images[0]!.version]);
      await verifyStatus('resources');
      await pool.query('UPDATE asset_versions SET width_px=1600 WHERE id=$1', [images[0]!.version]);
      await pool.query("UPDATE scheme_reviews SET decision='reject' WHERE scheme_id=$1", [scheme]);
      await verifyStatus('rejected');
      await pool.query("UPDATE scheme_reviews SET decision='pass' WHERE scheme_id=$1", [scheme]);
      await pool.query("UPDATE schemes SET publish_status='unpublished' WHERE id=$1", [scheme]);
      await verifyStatus('unpublished');
      await pool.query("UPDATE schemes SET publish_status='published' WHERE id=$1", [scheme]);
      await verifyStatus('published');
      await pool.query("UPDATE schemes SET publish_status='draft' WHERE id=$1", [scheme]);
      await verifyStatus('ready');
      const page = await listSchemes(pool, filters, access);
      assert.equal(page.total, 1);
      assert.equal(page.counts.ready, 1);
      assert.equal(page.counts.draft, 1);
      assert.deepEqual(page.data[0]?.assetCounts, { rendering: 3, artwork: 1 });
      assert.equal(page.data[0]?.coverUrl, `scope/${images[0]!.id}`);
      assert.equal(page.data[0]?.latestReview?.schemeRevision, 1);
      assert.deepEqual(page.data[0]?.blockers, []);
      assert.equal((await listSchemes(pool, { ...filters, missingAsset: 'artwork' }, access)).total, 0);
      const hidden = await listSchemes(pool, { page: 1, pageSize: 1, code });
      assert.equal(hidden.data[0]?.assetCounts, null);
      assert.equal(hidden.data[0]?.latestReview, null);
      assert.equal(hidden.data[0]?.maintenanceStatus, null);
      assert.equal(hidden.data[0]?.coverUrl, null);
    });
    await t.test('private changes do not affect readiness and cannot fill missing baseline material', async () => {
      const ready = await getSchemeReadiness(pool, code);
      assert.equal(ready.canPublish, true, ready.blockers.join(','));
      assert.equal(ready.assets.rendering.count, 3);
      assert.equal(ready.assets.artwork.count, 1);
      await pool.query('UPDATE scheme_assets SET is_active=false WHERE id=$1', [baseline.get('artwork')!.id]);
      assert.ok((await getSchemeReadiness(pool, code)).blockers.includes('MISSING_ARTWORK'));
      await pool.query('UPDATE scheme_assets SET is_active=true WHERE id=$1', [baseline.get('artwork')!.id]);
      assert.equal((await publishScheme(pool, code, admin)).publishStatus, 'published');
    });

    const input: QuoteInput = {
      requestKey: randomUUID(),
      schemeCode: code,
      schemeRevision: 1,
      entryPoint: 'scheme_detail',
      exhibition: { name: '展会', countryCode: 'CN', city: '上海', startDate: '2026-11-10', endDate: '2026-11-12' },
      scopeCodes: ['materials'],
      materialBudget: { currency: 'CNY', amount: '30000' },
      customerType: 'company',
      company: '测试公司',
      contact: { name: '联系人', email: 'test@example.com' },
    };
    await t.test('selection, anonymous downloads and quote snapshots use the same baseline', async () => {
      const catalog = await loadCatalog(pool);
      const candidates = await loadCandidatePool(pool, catalog, code);
      assert.equal(candidates.candidates.length, 1);
      await assert.rejects(publishScheme(pool, code, admin, 1), { statusCode: 409 });
      await unpublishScheme(pool, code, admin, 'test withdrawal', 1);
      assert.equal((await loadCandidatePool(pool, catalog, code)).candidates.length, 0);
      await publishScheme(pool, code, admin, 1);
      assert.equal((await loadCandidatePool(pool, catalog, code)).candidates.length, 1);
      const events = await schemeHistory(pool, code, { readiness: true, reviewNotes: true, bom: true, assets: [] });
      assert.ok(events.some(event => event.action === '主动下架' && event.reason === 'test withdrawal'));
      assert.equal(events.filter(event => event.action === '发布').length, 2);
      assert.deepEqual(
        (await pool.query('SELECT scheme_snapshot FROM projects WHERE id=$1', [historicalProject])).rows[0]!.scheme_snapshot,
        historicalSnapshot,
      );
      assert.deepEqual(new Set(candidates.candidates[0]!.images.map(image => image.assetId)), new Set(images.map(image => image.id)));
      assert.deepEqual(
        (await listDeliverables(pool, code, 'artwork')).map(item => item.assetId),
        [baseline.get('artwork')!.id],
      );
      assert.deepEqual(await deliverableAvailability(pool, code), {
        model: true,
        glb: false,
        framework: false,
        drawing: true,
        artwork: true,
      });
      await assert.rejects(
        signDeliverable(pool, { signDownload: async () => '', signDownloadWithName: async () => '' }, code, 'artwork', artwork.id),
        { statusCode: 404 },
      );
      const quote = await createQuoteRequest(pool, user, input);
      const saved = (await pool.query('SELECT scheme_snapshot,materials_snapshot FROM projects WHERE id=$1', [quote.receipt.projectId]))
        .rows[0]!;
      assert.equal(saved.scheme_snapshot.renderings.length, 3);
      assert.deepEqual(
        saved.materials_snapshot.artworks.assets.map((item: { assetId: string }) => item.assetId),
        [baseline.get('artwork')!.id],
      );
      assert.equal(
        (await pool.query('SELECT asset_version_id FROM project_asset_versions WHERE project_id=$1', [quote.receipt.projectId])).rowCount,
        10,
      );
      await pool.query(
        'UPDATE scheme_theme_jobs SET selected_result_id=(SELECT id FROM scheme_theme_job_results WHERE job_id=$1),selection_revision=1 WHERE id=$1',
        [cachedJob],
      );
      const resultId = (await pool.query<{ id: string }>('SELECT id FROM scheme_theme_job_results WHERE job_id=$1', [cachedJob])).rows[0]!
        .id;
      const themedInput = { ...input, requestKey: randomUUID(), themeSelection: { themeJobId: cachedJob, resultId, selectionRevision: 1 } };
      const themed = await createQuoteRequest(pool, user, themedInput);
      assert.equal(
        (await pool.query('SELECT scheme_snapshot FROM projects WHERE id=$1', [themed.receipt.projectId])).rows[0]!.scheme_snapshot
          .selectedTheme.asset.versionId,
        theme.version,
      );
      await assert.rejects(createQuoteRequest(pool, other, { ...themedInput, requestKey: randomUUID() }), {
        reason: 'THEME_SELECTION_CHANGED',
      });
      await pool.query("UPDATE scheme_theme_jobs SET cache_key='scope-cache' WHERE id=$1", [themeJob]);
      assert.equal(await findCachedThemeJob(pool, user, 'scope-cache', 1), themeJob);
      assert.equal(await findCachedThemeJob(pool, other, 'scope-cache', 1), null);
      await assert.rejects(
        loadGenerationSnapshot(pool, {
          schemeCode: code,
          sourceAssetId: theme.id,
          input: { industryId: randomUUID(), styleId: randomUUID() },
          requestedCount: 1,
          cacheMode: 'reuse',
        }),
        { reason: 'SOURCE_UNAVAILABLE' },
      );
      await pool.query('UPDATE scheme_assets SET is_active=false WHERE id=$1', [baseline.get('artwork')!.id]);
      assert.equal((await loadCandidatePool(pool, catalog, code)).candidates.length, 0);
      assert.deepEqual(await listDeliverables(pool, code, 'artwork'), []);
      assert.equal((await deliverableAvailability(pool, code)).artwork, false);
      await assert.rejects(createQuoteRequest(pool, user, { ...input, requestKey: randomUUID() }), { reason: 'SCHEME_UNAVAILABLE' });
      await pool.query('UPDATE scheme_assets SET is_active=true WHERE id=$1', [baseline.get('artwork')!.id]);
    });

    await t.test('admin baseline operations cannot list, edit, version, delete or relate private assets', async () => {
      assert.equal((await listAssets(pool, { page: 1, pageSize: 100 })).total, 10);
      assert.equal((await listAssets(pool, { page: 1, pageSize: 100, schemeCode: code })).total, 10);
      assert.equal((await listAssets(pool, { page: 1, pageSize: 100, schemeCode: 'ASSET' })).total, 0);
      assert.equal((await listSchemeAssets(pool, code)).length, 10);
      await assert.rejects(getAsset(pool, code, artwork.id), { statusCode: 404 });
      await assert.rejects(updateAsset(pool, admin, code, artwork.id, { name: 'changed' }, 1), { statusCode: 404 });
      await assert.rejects(deleteAsset(pool, admin, code, artwork.id, 1), { statusCode: 404 });
      const version = { objectKey: 'new', originalFilename: 'new.png', mimeType: 'image/png', byteSize: 10, checksum: 'b'.repeat(64) };
      await assert.rejects(addAssetVersion(pool, admin, code, artwork.id, version, 1), { statusCode: 404 });
      await assert.rejects(updateAsset(pool, admin, code, baseline.get('artwork')!.id, { relatedAssetId: theme.id }, 1), {
        statusCode: 400,
      });
      assert.equal((await pool.query('SELECT publish_status FROM schemes WHERE id=$1', [scheme])).rows[0]!.publish_status, 'published');
      const created = await createAssetWithVersion(
        pool,
        admin,
        { schemeCode: code, type: 'artwork', name: 'public', metadata: { artworkKey: 'public', themeJobId: 'descriptive-only' } },
        version,
      );
      assert.equal(created.sortOrder, 1);
      assert.deepEqual((await pool.query('SELECT source,owner_user_id,visibility FROM scheme_assets WHERE id=$1', [created.id])).rows[0], {
        source: 'scheme',
        owner_user_id: null,
        visibility: 'public',
      });
      assert.equal((await pool.query('SELECT publish_status FROM schemes WHERE id=$1', [scheme])).rows[0]!.publish_status, 'draft');
      assert.equal((await listSchemeAssets(pool, code)).length, 11);
    });

    await t.test('pair ordering, optimistic conflicts and publication invalidation share a transaction', async () => {
      const renderingA = images[0]!.id;
      const renderingB = images[1]!.id;
      const maskA = (
        await pool.query<{ id: string }>("SELECT id FROM scheme_baseline_assets WHERE type='mask' AND related_asset_id=$1", [renderingA])
      ).rows[0]!.id;
      const maskB = (
        await pool.query<{ id: string }>("SELECT id FROM scheme_baseline_assets WHERE type='mask' AND related_asset_id=$1", [renderingB])
      ).rows[0]!.id;
      const ids = [renderingA, maskA, renderingB, maskB];
      async function state() {
        return (
          await pool.query(
            'SELECT id,sort_order,revision,related_asset_id FROM scheme_baseline_assets WHERE id=ANY($1::uuid[]) ORDER BY id',
            [ids],
          )
        ).rows;
      }
      async function published() {
        await pool.query("UPDATE schemes SET publish_status='published',verification_status='verified' WHERE id=$1", [scheme]);
      }
      async function publication() {
        return (await pool.query('SELECT publish_status,verification_status,revision FROM schemes WHERE id=$1', [scheme])).rows[0]!;
      }

      await published();
      const beforePublication = await publication();
      await updateAsset(pool, admin, code, renderingA, { sortOrder: 1 }, 1);
      for (const [id, order] of [
        [renderingA, 1],
        [maskA, 1],
        [renderingB, 0],
        [maskB, 0],
      ] as const) {
        const current = await getAsset(pool, code, id);
        assert.equal(current.sortOrder, order);
        assert.equal(current.revision, 2);
      }
      assert.deepEqual(await publication(), {
        publish_status: 'draft',
        verification_status: 'unverified',
        revision: beforePublication.revision + 1,
      });

      await published();
      const beforeConflict = await state();
      const publishedState = await publication();
      await assert.rejects(updateAsset(pool, admin, code, renderingA, { sortOrder: 0 }, 1), {
        statusCode: 409,
        reason: 'ASSET_REVISION_CONFLICT',
      });
      assert.deepEqual(await state(), beforeConflict);
      assert.deepEqual(await publication(), publishedState);
      await assert.rejects(updateAsset(pool, admin, code, maskA, { relatedAssetId: renderingB }, 2), { statusCode: 409 });
      assert.deepEqual(await state(), beforeConflict);
      assert.deepEqual(await publication(), publishedState);

      await assert.rejects(updateAsset(pool, admin, code, maskA, { sortOrder: 0 }, 1), {
        statusCode: 409,
        reason: 'ASSET_REVISION_CONFLICT',
      });
      assert.deepEqual(await state(), beforeConflict);
      assert.deepEqual(await publication(), publishedState);

      // 蒙版移动时其效果图与被占位的一对各只递增一次修订
      await updateAsset(pool, admin, code, maskA, { sortOrder: 0 }, 2);
      for (const [id, order, revision] of [
        [renderingA, 0, 3],
        [maskA, 0, 3],
        [renderingB, 1, 3],
        [maskB, 1, 3],
      ] as const) {
        const current = await getAsset(pool, code, id);
        assert.equal(current.sortOrder, order);
        assert.equal(current.revision, revision);
      }

      const replacement = await createAssetWithVersion(
        pool,
        admin,
        { schemeCode: code, type: 'rendering', name: '新效果图', sortOrder: 7 },
        {
          objectKey: 'replacement',
          originalFilename: 'replacement.png',
          mimeType: 'image/png',
          byteSize: 10,
          checksum: 'c'.repeat(64),
          widthPx: 1600,
          heightPx: 900,
        },
      );
      const smaller = await createAssetWithVersion(
        pool,
        admin,
        { schemeCode: code, type: 'rendering', name: '小效果图', sortOrder: 8 },
        {
          objectKey: 'smaller',
          originalFilename: 'smaller.png',
          mimeType: 'image/png',
          byteSize: 10,
          checksum: 'e'.repeat(64),
          widthPx: 1280,
          heightPx: 720,
        },
      );
      const beforeMismatch = await state();
      await assert.rejects(updateAsset(pool, admin, code, maskA, { relatedAssetId: smaller.id }, 3), {
        statusCode: 400,
        reason: 'MASK_SIZE_MISMATCH',
      });
      assert.deepEqual(await state(), beforeMismatch);
      await updateAsset(pool, admin, code, maskA, { relatedAssetId: replacement.id }, 3);
      assert.equal((await getAsset(pool, code, maskA)).sortOrder, 7);
      assert.equal((await getAsset(pool, code, replacement.id)).sortOrder, 7);
      const maskVersion = {
        objectKey: 'mask',
        originalFilename: 'mask.png',
        mimeType: 'image/png',
        byteSize: 10,
        checksum: 'd'.repeat(64),
      };
      await assert.rejects(
        createAssetWithVersion(
          pool,
          admin,
          { schemeCode: code, type: 'mask', name: '错尺寸蒙版', relatedAssetId: renderingA },
          { ...maskVersion, widthPx: 800, heightPx: 450 },
        ),
        { statusCode: 400, reason: 'MASK_SIZE_MISMATCH' },
      );
      const pairedMask = await createAssetWithVersion(
        pool,
        admin,
        { schemeCode: code, type: 'mask', name: '新蒙版', relatedAssetId: renderingA },
        { ...maskVersion, widthPx: 1600, heightPx: 900 },
      );
      assert.equal(pairedMask.sortOrder, 0);
      await assert.rejects(
        addAssetVersion(pool, admin, code, pairedMask.id, { ...maskVersion, widthPx: 1280, heightPx: 720 }, pairedMask.revision),
        { statusCode: 400, reason: 'MASK_SIZE_MISMATCH' },
      );
    });

    await t.test('deleting a paired rendering requires confirmation and never leaves an active orphan mask', async () => {
      const file = { mimeType: 'image/png', byteSize: 10, checksum: 'f'.repeat(64), widthPx: 1600, heightPx: 900 };
      const rendering = await createAssetWithVersion(
        pool,
        admin,
        { schemeCode: code, type: 'rendering', name: '待删效果图', sortOrder: 20 },
        { ...file, objectKey: 'delete-rendering', originalFilename: 'rendering.png' },
      );
      const mask = await createAssetWithVersion(
        pool,
        admin,
        { schemeCode: code, type: 'mask', name: '待删蒙版', relatedAssetId: rendering.id },
        { ...file, objectKey: 'delete-mask', originalFilename: 'mask.png' },
      );

      await assert.rejects(deleteAsset(pool, admin, code, rendering.id, rendering.revision), {
        statusCode: 409,
        reason: 'RENDERING_HAS_PAIRED_MASK',
      });
      await assert.rejects(deleteAsset(pool, admin, code, rendering.id, rendering.revision + 1, { withPairedMasks: true }), {
        statusCode: 409,
        reason: 'ASSET_REVISION_CONFLICT',
      });
      assert.deepEqual(await getAsset(pool, code, rendering.id), rendering);
      assert.deepEqual(await getAsset(pool, code, mask.id), mask);

      await pool.query("UPDATE schemes SET publish_status='published',verification_status='verified' WHERE id=$1", [scheme]);
      assert.equal(
        await deleteAsset(pool, admin, code, rendering.id, rendering.revision, { withPairedMasks: true }),
        rendering.revision + 1,
      );
      await assert.rejects(getAsset(pool, code, rendering.id), { statusCode: 404 });
      await assert.rejects(getAsset(pool, code, mask.id), { statusCode: 404 });
      assert.equal((await pool.query('SELECT publish_status FROM schemes WHERE id=$1', [scheme])).rows[0]!.publish_status, 'draft');
    });

    await t.test('legacy orphan masks are detached and can be re-paired, sorted and reviewed again', async () => {
      const file = { mimeType: 'image/png', byteSize: 10, checksum: 'f'.repeat(64), widthPx: 1600, heightPx: 900 };
      const deleted = await createAssetWithVersion(
        pool,
        admin,
        { schemeCode: code, type: 'rendering', name: '旧效果图', sortOrder: 30 },
        { ...file, objectKey: 'legacy-rendering', originalFilename: 'rendering.png' },
      );
      const mask = await createAssetWithVersion(
        pool,
        admin,
        { schemeCode: code, type: 'mask', name: '旧蒙版', relatedAssetId: deleted.id },
        { ...file, objectKey: 'legacy-mask', originalFilename: 'mask.png' },
      );
      // 修复前的删除流程只软删除效果图
      await pool.query('UPDATE scheme_assets SET is_active=false WHERE id=$1', [deleted.id]);
      await pool.query(await readFile(new URL('../../migrations/079_detach_orphan_masks.sql', import.meta.url), 'utf8'));
      const detached = await getAsset(pool, code, mask.id);
      assert.equal(detached.relatedAssetId, null);
      assert.equal(detached.revision, mask.revision + 1);

      const target = await createAssetWithVersion(
        pool,
        admin,
        { schemeCode: code, type: 'rendering', name: '新效果图', sortOrder: 31 },
        { ...file, objectKey: 'legacy-target', originalFilename: 'target.png' },
      );
      await pool.query("UPDATE schemes SET publish_status='published',verification_status='verified' WHERE id=$1", [scheme]);
      const repaired = await updateAsset(pool, admin, code, mask.id, { relatedAssetId: target.id }, detached.revision);
      assert.equal(repaired.relatedAssetId, target.id);
      assert.equal(repaired.sortOrder, 31);
      assert.deepEqual((await pool.query('SELECT publish_status,verification_status FROM schemes WHERE id=$1', [scheme])).rows[0], {
        publish_status: 'draft',
        verification_status: 'unverified',
      });

      await updateAsset(pool, admin, code, mask.id, { sortOrder: 32 }, repaired.revision);
      assert.equal((await getAsset(pool, code, target.id)).sortOrder, 32);
    });

    await t.test('GLB delivery separates complete and structural models from SKP and requires publication', async () => {
      const modelCode = 'GLB-SCOPE';
      const modelScheme = randomUUID();
      await pool.query('INSERT INTO schemes(id,code,name) VALUES($1,$2,$2)', [modelScheme, modelCode]);
      async function addModel(name: string, position: number) {
        const id = randomUUID();
        await pool.query("INSERT INTO scheme_assets(id,scheme_id,name,type,sort_order) VALUES($1,$2,$3,'model',$4)", [
          id,
          modelScheme,
          name,
          position,
        ]);
        await pool.query(
          'INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum) VALUES($1,$2,$2,$3,20,$4)',
          [id, name, name.endsWith('.glb') ? 'model/gltf-binary' : 'application/octet-stream', 'a'.repeat(64)],
        );
      }
      await addModel('structure.glb', 1);
      assert.ok((await getSchemeReadiness(pool, modelCode)).blockers.includes('MISSING_MODEL'));
      await addModel('model.glb', 2);
      assert.ok(!(await getSchemeReadiness(pool, modelCode)).blockers.includes('MISSING_MODEL'));
      await addModel('model.skp', 3);
      const signer = {
        signDownload: async (key: string) => 'preview/' + key,
        signDownloadWithName: async (key: string) => 'download/' + key,
      };
      await assert.rejects(signDeliverable(pool, signer, modelCode, 'glb'), { statusCode: 404 });
      await pool.query("UPDATE schemes SET publish_status='published' WHERE id=$1", [modelScheme]);
      assert.deepEqual(await deliverableAvailability(pool, modelCode), {
        model: true,
        glb: true,
        framework: true,
        drawing: false,
        artwork: false,
      });
      assert.equal((await signDeliverable(pool, signer, modelCode, 'model')).downloadUrl, 'download/model.skp');
      assert.equal((await signDeliverable(pool, signer, modelCode, 'glb', undefined, true)).downloadUrl, 'preview/model.glb');
      assert.equal((await signDeliverable(pool, signer, modelCode, 'framework')).downloadUrl, 'download/structure.glb');
    });

    await t.test('asset mutation services enforce metadata rules without changing rows on failure', async () => {
      const artworkId = baseline.get('artwork')!.id;
      const before = await getAsset(pool, code, artworkId);
      await assert.rejects(updateAsset(pool, admin, code, artworkId, { metadata: { physicalWidth: 0 } }, before.revision), {
        statusCode: 400,
      });
      assert.deepEqual(await getAsset(pool, code, artworkId), before);
    });
  },
);
