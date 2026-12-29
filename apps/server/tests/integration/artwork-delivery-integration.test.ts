import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { buffer as streamBuffer } from 'node:stream/consumers';
import { contractApp } from '../helpers/http-app.js';
import type { Redis } from 'ioredis';
import pg from 'pg';
import sharp from 'sharp';
import JSZip from 'jszip';
import { seedAiModel } from '../helpers/ai-fixtures.js';
import type { createStorage } from '../../src/infra/storage.js';
import { registerArtworkJobRoutes } from '../../src/http/client/scheme-artwork-jobs/index.js';
import { registerAuthentication } from '../../src/http/authentication.js';
import { artworkArchive } from '../../src/modules/generation/artwork/download.js';
import { artworkFiles, getArtworkJob, readyArtworkFiles } from '../../src/modules/generation/artwork/queries.js';
import { DIRECTIONS, DIRECTION_LABELS, type ArtworkSnapshot } from '../../src/modules/generation/artwork/types.js';
import { processArtworkJob, settleArtworkJob } from '../../src/modules/generation/artwork/execution.js';
import { GenerationInterruptedError } from '../../src/modules/generation/execution.js';
import { bindProjectArtworks } from '../../src/modules/projects/artwork-delivery.js';
import { createQuoteRequest } from '../../src/modules/projects/service.js';
import { getGenerationJob, listGenerationJobs } from '../../src/modules/generation/queries.js';
import { listDeliverables } from '../../src/modules/assets/deliverables.js';
import { loadRenditions } from '../../src/modules/media/links.js';
import { listProjectImageVersions } from '../../src/modules/projects/repository.js';
import type { QuoteInput } from '../../src/modules/projects/domain.js';

test(
  'four-direction delivery: real SQL, reservations, provider recovery, ownership, PNG/ZIP and immutable projects',
  { skip: !process.env.ARTWORK_TEST_DATABASE_URL },
  async t => {
    const schema = `artwork_${randomUUID().replaceAll('-', '')}`;
    const adminPool = new pg.Pool({ connectionString: process.env.ARTWORK_TEST_DATABASE_URL });
    await adminPool.query(`CREATE SCHEMA ${schema}`);
    const pool = new pg.Pool({ connectionString: process.env.ARTWORK_TEST_DATABASE_URL, options: `-c search_path=${schema}` });
    t.after(async () => {
      await pool.end();
      await adminPool.query(`DROP SCHEMA ${schema} CASCADE`);
      await adminPool.end();
    });
    for (const name of (await readdir(new URL('../../migrations/', import.meta.url))).filter(n => /^\d+_.+\.sql$/.test(n)).sort()) {
      await pool.query(await readFile(new URL(`../../migrations/${name}`, import.meta.url), 'utf8'));
    }
    const user = randomUUID();
    const other = randomUUID();
    const scheme = randomUUID();
    const admin = randomUUID();
    const themeJob = randomUUID();
    const result = randomUUID();
    const source = randomUUID();
    const industry = (
      await pool.query<{ id: string }>(
        "SELECT i.id FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id WHERE d.code='industry' LIMIT 1",
      )
    ).rows[0]!.id;
    const style = (
      await pool.query<{ id: string }>(
        "SELECT i.id FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id WHERE d.code='style' LIMIT 1",
      )
    ).rows[0]!.id;
    const productSystem = (
      await pool.query<{ id: string }>(
        "SELECT i.id FROM dictionary_items i JOIN dictionaries d ON d.id=i.dictionary_id WHERE d.code='product_system' LIMIT 1",
      )
    ).rows[0]!.id;
    const code = 'ARTWORK-TEST';
    for (const [index, id] of [user, other].entries())
      await pool.query('INSERT INTO users(id,external_user_id,username) VALUES($1,$2,$3)', [id, index + 1, id]);
    await pool.query("INSERT INTO admins(id,external_user_id,username,roles) VALUES($1,1,'test',ARRAY['ROLE_ADMIN'])", [admin]);
    await pool.query('UPDATE project_assignment_config SET default_assignee_admin_id=$1', [admin]);
    await pool.query(
      `INSERT INTO schemes(id,code,name,publish_status,length_mm,width_mm,height_mm,area_sqm,opening_count,product_system_id,industry_ids,zone_ids,feature_ids)
      VALUES($1,$2,$2,'published',6000,6000,3000,36,2,$3,'{}','{}','{}')`,
      [scheme, code, productSystem],
    );
    const jpeg = await sharp({ create: { width: 2048, height: 1152, channels: 3, background: '#345678' } })
      .jpeg()
      .toBuffer();
    const small = await sharp(jpeg).resize(512, 288).png().toBuffer();
    const square = await sharp(jpeg).resize(1536, 1536, { fit: 'fill' }).png().toBuffer();
    const sourceChecksum = createHash('sha256').update(jpeg).digest('hex');
    const buffers = new Map<string, Buffer>([['selected-theme.jpg', jpeg]]);
    const read = (key: string) => {
      const bytes = buffers.get(key);
      if (!bytes) throw new Error('Missing storage object');
      return bytes;
    };
    const storage = {
      getBuffer: async (key: string) => read(key),
      objectSize: async (key: string) => read(key).length,
      openRead: async (key: string) => [read(key)],
      putBuffer: async (key: string, bytes: Buffer, mime: string) => {
        assert.equal(mime, 'image/jpeg');
        buffers.set(key, bytes);
      },
      signDownload: async (key: string) => `https://assets.example.test/${key}`,
    } as unknown as ReturnType<typeof createStorage>;
    async function addAsset(type: string, order = 0, related?: string) {
      const id = randomUUID();
      const width = type === 'rendering' || type === 'mask' ? 1600 : 1536;
      const height = type === 'rendering' || type === 'mask' ? 900 : 1024;
      await pool.query('INSERT INTO scheme_assets(id,scheme_id,type,name,sort_order,related_asset_id) VALUES($1,$2,$3,$3,$4,$5)', [
        id,
        scheme,
        type,
        order,
        related ?? null,
      ]);
      await pool.query(
        "INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum,width_px,height_px) VALUES($1,$2,'base.png','image/png',10,'base',$3,$4)",
        [id, `base/${id}`, width, height],
      );
      return id;
    }
    const checklist = await addAsset('checklist');
    for (const type of ['model', 'artwork']) await addAsset(type);
    // 正视图左红右蓝、中间一道白线：发送内容可判断是否去色、背面是否为水平翻转
    const frontDrawing = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#2050D0' } })
      .composite([
        { input: { create: { width: 200, height: 200, channels: 3, background: '#D02020' } }, left: 0, top: 0 },
        { input: { create: { width: 400, height: 20, channels: 3, background: '#FFFFFF' } }, left: 0, top: 90 },
      ])
      .png()
      .toBuffer();
    buffers.set('drawings/front.png', frontDrawing);
    const drawingAsset = randomUUID();
    await pool.query("INSERT INTO scheme_assets(id,scheme_id,type,name,metadata) VALUES($1,$2,'drawing','正视图',$3)", [
      drawingAsset,
      scheme,
      JSON.stringify({ viewCodes: ['front'] }),
    ]);
    await pool.query(
      "INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum,width_px,height_px) VALUES($1,'drawings/front.png','front.png','image/png',$2,$3,400,200)",
      [drawingAsset, frontDrawing.length, createHash('sha256').update(frontDrawing).digest('hex')],
    );
    for (let order = 0; order < 3; order++) await addAsset('mask', order, await addAsset('rendering', order));
    const bom = (
      await pool.query<{ id: string }>(
        "INSERT INTO scheme_boms(scheme_id,status,revision,source_asset_id,content_hash,verified_at) VALUES($1,'verified',1,$2,'bom',now()) RETURNING id",
        [scheme, checklist],
      )
    ).rows[0]!.id;
    await pool.query(
      "INSERT INTO scheme_bom_items(bom_id,ordinal,product_name,source_quantity,source_unit,quantity,measurement_kind) VALUES($1,1,'杆件',2500,'mm',2.5,'length')",
      [bom],
    );
    await pool.query("INSERT INTO scheme_reviews(scheme_id,request_key,scheme_revision,phase,decision) VALUES($1,$2,1,'overall','pass')", [
      scheme,
      randomUUID(),
    ]);
    await pool.query(
      "INSERT INTO scheme_assets(id,scheme_id,type,name,metadata,source,owner_user_id,visibility) VALUES($1,$2,'rendering','selected',$3,'theme_generation',$4,'private')",
      [source, scheme, JSON.stringify({ themeJobId: themeJob }), user],
    );
    const version = (
      await pool.query<{ id: string }>(
        "INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum,width_px,height_px) VALUES($1,'selected-theme.jpg','theme.jpg','image/jpeg',$2,$3,1536,1024) RETURNING id",
        [source, jpeg.length, sourceChecksum],
      )
    ).rows[0]!.id;
    await pool.query(
      `INSERT INTO scheme_theme_jobs(id,user_id,scheme_code,source_asset_id,offer_id,request_key,input,requested_count,status,usable_count,selected_result_id,selection_revision)
      VALUES($1,$2,$3,$4,'test',$5,$6,1,'succeeded',1,$7,1)`,
      [
        themeJob,
        user,
        code,
        source,
        randomUUID(),
        JSON.stringify({ industryId: industry, styleId: style, brandColors: ['#123456'], brandKeywords: '统一品牌' }),
        result,
      ],
    );
    await pool.query('INSERT INTO scheme_theme_job_results(id,job_id,ordinal,asset_id,asset_version_id) VALUES($1,$2,1,$3,$4)', [
      result,
      themeJob,
      source,
      version,
    ]);
    const encryptionKey = 'a'.repeat(64);
    await seedAiModel(pool, { protocol: 'openai', purpose: 'scheme_artwork', unitCredits: 10, encryptionKey });
    // 前半部分按调用顺序断言提示词、附图与中断点，逐个方向执行；方向并发在末尾单独覆盖
    await pool.query('UPDATE scheme_artwork_generation_settings SET direction_concurrency = 1');
    await pool.query("INSERT INTO credit_transactions(user_id,kind,amount) VALUES($1,'recharge',500)", [user]);
    const redisData = new Map<string, string>();
    for (const [token, id] of [
      ['user', user],
      ['other', other],
    ])
      redisData.set(
        `session:${createHash('sha256').update(token!).digest('hex').slice(0, 32)}`,
        JSON.stringify({ site: 'client', localId: id, sessionVersion: 1, expiresAt: Math.floor(Date.now() / 1000) + 3600 }),
      );
    const redis = {
      eval: async () => 1,
      get: async (key: string) => redisData.get(key) ?? null,
      set: async (key: string, value: string) => {
        redisData.set(key, value);
        return 'OK';
      },
    } as unknown as Redis;
    const app = contractApp();
    registerAuthentication(app, pool, redis, 'client');
    await registerArtworkJobRoutes(app, pool, redis, storage);
    t.after(() => app.close());
    const context = { schemeCode: code, themeJobId: themeJob, resultId: result, selectionRevision: 1 };
    const headers = { authorization: 'Bearer user' };
    async function submission() {
      const offer = await app.inject({ method: 'POST', url: '/scheme-artwork-offers', headers, payload: context });
      assert.equal(offer.statusCode, 200, offer.body);
      assert.equal(offer.json().data.offer.maxCredits, 40);
      return { ...context, requestKey: randomUUID(), offerId: offer.json().data.offer.id as string };
    }
    async function accept(body: Awaited<ReturnType<typeof submission>>) {
      const accepted = await app.inject({ method: 'POST', url: '/scheme-artwork-jobs', headers, payload: body });
      assert.equal(accepted.statusCode, 202, accepted.body);
      return accepted.json().data.jobId as string;
    }
    const request = await submission();
    const parallel = await Promise.all(
      [1, 2, 3].map(() => app.inject({ method: 'POST', url: '/scheme-artwork-jobs', headers, payload: request })),
    );
    assert.equal(parallel.filter(r => r.statusCode === 202).length, 1);
    const jobId = parallel[0]!.json().data.jobId as string;
    assert.ok(parallel.every(r => r.json().data.jobId === jobId));
    assert.equal(
      (await pool.query('SELECT reserved_amount FROM credit_reservations WHERE scheme_artwork_job_id=$1', [jobId])).rows[0].reserved_amount,
      40,
    );
    assert.equal((await pool.query('SELECT * FROM scheme_artwork_job_directions WHERE job_id=$1', [jobId])).rowCount, 4);
    assert.equal((await pool.query('SELECT * FROM scheme_artwork_job_outbox WHERE job_id=$1', [jobId])).rowCount, 1);
    assert.equal(
      (await app.inject({ method: 'POST', url: '/scheme-artwork-jobs', headers, payload: { ...request, selectionRevision: 2 } }))
        .statusCode,
      409,
    );
    assert.equal(
      (await app.inject({ method: 'POST', url: '/scheme-artwork-offers', headers: { authorization: 'Bearer other' }, payload: context }))
        .statusCode,
      409,
    );
    assert.equal((await app.inject({ method: 'POST', url: '/scheme-artwork-offers', payload: context })).statusCode, 401);
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/scheme-artwork-offers',
          headers,
          payload: { ...context, sourceUrl: 'https://example.test' },
        })
      ).statusCode,
      400,
    );
    const originalFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
    });
    let calls = 0;
    let mode: 'complete' | 'partial' | 'low' | 'failed' | 'storage' = 'complete';
    const prompts: string[] = [];
    const sentImages: Buffer[][] = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith('https://api.openai.com/'))
        return new Response(new Uint8Array(jpeg), { headers: { 'Content-Type': 'image/jpeg' } });
      calls++;
      const form = init!.body as FormData;
      const prompt = String(form.get('prompt'));
      prompts.push(prompt);
      assert.equal(form.get('n'), '1');
      assert.equal(form.get('size'), '2048x1152');
      const images = await Promise.all(
        form.getAll(form.has('image[]') ? 'image[]' : 'image').map(async blob => Buffer.from(await (blob as Blob).arrayBuffer())),
      );
      // 参考图与报馆图转为 JPEG 上传，尺寸保持不变
      for (const image of images) assert.equal((await sharp(image).metadata()).format, 'jpeg');
      const sent = await sharp(images[0]!).metadata();
      assert.deepEqual([sent.width, sent.height], [2048, 1152]);
      sentImages.push(images);
      // partial：背面比例不合格判失败；左侧低于高清仍入库结算，但任务不能完整交付
      const data =
        mode === 'failed' || (mode === 'partial' && prompt.includes('背面正交'))
          ? square
          : (mode === 'partial' || mode === 'low') && prompt.includes('左侧正交')
            ? small
            : jpeg;
      return Response.json({ data: [{ b64_json: data.toString('base64') }] });
    }) as typeof fetch;
    const config = {
      aiModelEncryptionKey: encryptionKey,
      s3: {
        endpoint: 'http://storage.test',
        publicEndpoint: 'http://public.test',
        region: 'us-east-1',
        bucket: 'test',
        accessKeyId: 'test',
        secretAccessKey: 'test',
      },
    };
    const notifications: { direction?: string; status: string; deliveryStatus?: string }[] = [];
    const observedStates: { status: string; deliveryStatus?: string; reservationStatus?: string }[] = [];
    await processArtworkJob(pool, jobId, config, storage, async (id, event) => {
      const update = event as (typeof notifications)[number];
      if (update.direction) {
        const state = (
          await pool.query('SELECT status FROM scheme_artwork_job_directions WHERE job_id=$1 AND direction=$2', [id, update.direction])
        ).rows[0];
        notifications.push(update);
        observedStates.push({ status: state.status });
      } else if (update.deliveryStatus) {
        const state = (await pool.query('SELECT status,delivery_status FROM scheme_artwork_jobs WHERE id=$1', [id])).rows[0];
        const reservation = (await pool.query('SELECT status FROM credit_reservations WHERE scheme_artwork_job_id=$1', [id])).rows[0];
        notifications.push(update);
        observedStates.push({ status: state.status, deliveryStatus: state.delivery_status, reservationStatus: reservation.status });
      }
    });
    for (const direction of DIRECTIONS)
      assert.deepEqual(
        notifications.filter(e => e.direction === direction).map(e => e.status),
        ['submitting', 'generated', 'succeeded'],
      );
    assert.deepEqual(notifications.at(-1), { status: 'succeeded', deliveryStatus: 'ready', phase: null });
    assert.deepEqual(
      observedStates,
      notifications.map(event =>
        event.direction
          ? { status: event.status }
          : { status: event.status, deliveryStatus: event.deliveryStatus, reservationStatus: 'settled' },
      ),
    );
    assert.equal(calls, 4);
    assert.equal(new Set(prompts).size, 4);
    const frozen = (
      await pool.query<{ snapshot: ArtworkSnapshot }>('SELECT generation_snapshot AS snapshot FROM scheme_artwork_jobs WHERE id=$1', [
        jobId,
      ])
    ).rows[0]!.snapshot;
    assert.equal(frozen.pipelineRevision, 6);
    // 只有正视图：正面带原视图，背面带翻转后的正视图，左右没有可用立面
    assert.deepEqual(Object.keys(frozen.drawings ?? {}).sort(), ['back', 'front']);
    assert.deepEqual(
      sentImages.map(images => images.length),
      [2, 2, 1, 1],
    );
    const [frontSent, backSent] = [sentImages[0]![1]!, sentImages[1]![1]!];
    // JPEG 有损，像素比较留出编码误差
    const near = (a: number, b: number) => Math.abs(a - b) <= 2;
    const frontPixels = await sharp(frontSent).raw().toBuffer();
    assert.ok(near(frontPixels[0]!, frontPixels[1]!) && near(frontPixels[1]!, frontPixels[2]!));
    assert.ok(Math.abs(frontPixels[0]! - frontPixels[frontPixels.length - 3]!) > 5);
    const [flipped, backPixels] = await Promise.all([sharp(frontSent).flop().raw().toBuffer(), sharp(backSent).raw().toBuffer()]);
    assert.equal(flipped.length, backPixels.length);
    assert.ok(flipped.reduce((sum, value, index) => sum + Math.abs(value - backPixels[index]!), 0) / flipped.length < 2);
    assert.match(prompts[0]!, /- 第2张 正面立面：/);
    assert.match(prompts[1]!, /- 第2张 背面轮廓：由正视图水平翻转得到/);
    assert.match(prompts[2]!, /根据提供的唯一一张主题效果参考图/);
    for (const [index, direction] of DIRECTIONS.entries()) {
      const prompt = prompts[index]!;
      assert.equal(prompt, frozen.directionPrompts?.[direction]);
      assert.ok(prompt.includes(`本次只输出${DIRECTION_LABELS[direction]}一张，不输出其他方向`));
      assert.ok(prompt.includes(`最终核对：本次目标是${DIRECTION_LABELS[direction]}。`));
      assert.equal(prompt.match(/【本次相机：/g)?.length, 1);
      assert.ok(prompt.includes(`【本次相机：${DIRECTION_LABELS[direction]} / ${direction.toUpperCase()}`));
      assert.ok(!prompt.includes('{{'));
    }
    assert.match(prompts[2]!, /前部\/入口在画面右侧，展台后部\/后墙在画面左侧/);
    assert.match(prompts[3]!, /前部\/入口在画面左侧，展台后部\/后墙在画面右侧/);
    const ready = await getArtworkJob(pool, storage, user, jobId);
    assert.equal(ready.deliveryStatus, 'ready');
    assert.equal(ready.credits.chargedCredits, 40);
    assert.equal(ready.credits.heldCredits, 0);
    assert.ok(ready.directions.every(d => d.width === 2048 && d.height === 1152));
    await processArtworkJob(pool, jobId, config, storage);
    await settleArtworkJob(pool, jobId);
    assert.equal(calls, 4);
    assert.equal((await pool.query('SELECT * FROM credit_transactions WHERE scheme_artwork_job_id=$1', [jobId])).rowCount, 1);
    const zip = await JSZip.loadAsync(await streamBuffer((await artworkArchive(pool, storage, user, jobId)).stream));
    assert.deepEqual(Object.keys(zip.files).sort(), ['back.jpg', 'front.jpg', 'left.jpg', 'right.jpg']);
    for (const direction of DIRECTIONS)
      assert.equal((await sharp(await zip.file(`${direction}.jpg`)!.async('nodebuffer')).metadata()).format, 'jpeg');
    const files = await artworkFiles(pool, jobId);
    assert.ok(files.every(file => file.mimeType === 'image/jpeg' && file.filename === `${file.direction}.jpg`));
    const single = await app.inject({ url: `/scheme-artwork-jobs/${jobId}/assets/${files[0]!.assetId}/download`, headers });
    assert.equal(single.statusCode, 200);
    assert.equal(single.headers['content-type'], 'image/jpeg');
    assert.match(String(single.headers['content-disposition']), /filename="front\.jpg"/);
    assert.equal((await app.inject({ url: `/scheme-artwork-jobs/${jobId}`, headers: { authorization: 'Bearer other' } })).statusCode, 404);
    assert.equal(
      (await app.inject({ url: `/scheme-artwork-jobs/${jobId}/download`, headers: { authorization: 'Bearer other' } })).statusCode,
      404,
    );
    assert.equal((await app.inject({ url: `/scheme-artwork-jobs/${jobId}/assets/${source}/download`, headers })).statusCode, 404);
    const brokenFile = files[0]!;
    const correctBytes = buffers.get(brokenFile.objectKey)!;
    buffers.set(brokenFile.objectKey, Buffer.from('broken'));
    assert.equal((await app.inject({ url: `/scheme-artwork-jobs/${jobId}/download`, headers })).statusCode, 503);
    buffers.set(brokenFile.objectKey, correctBytes);
    const adminList = await listGenerationJobs(pool, { jobType: 'artwork' });
    assert.equal(adminList.total, 1);
    assert.equal(adminList.data[0]?.jobType, 'artwork');
    assert.equal((await listGenerationJobs(pool, {})).total, 2);
    const adminDetail = await getGenerationJob(pool, jobId, storage);
    assert.equal(adminDetail.jobType, 'artwork');
    assert.equal(adminDetail.results.length, 4);
    assert.ok('generationSnapshot' in adminDetail);
    assert.deepEqual(adminDetail.generationSnapshot?.directionPrompts, frozen.directionPrompts);
    assert.equal(JSON.stringify(adminDetail).includes('"objectKey"'), false);
    // 后台详情列表显示缩略图、放大看预览图；衍生图未生成时回退原图
    const fileRenditions = await loadRenditions(
      pool,
      files.map(file => file.versionId),
    );
    assert.deepEqual(
      adminDetail.results.map(result => [result.thumbnailUrl, result.previewUrl]),
      files.map(file => {
        const renditions = fileRenditions.get(file.versionId);
        return [
          `https://assets.example.test/${renditions?.thumb.key ?? file.objectKey}`,
          `https://assets.example.test/${renditions?.preview.key ?? file.objectKey}`,
        ];
      }),
    );
    assert.equal((await listDeliverables(pool, code, 'artwork')).length, 1);
    const quote: QuoteInput = {
      requestKey: randomUUID(),
      schemeCode: code,
      schemeRevision: 1,
      bomRevision: 1,
      entryPoint: 'theme_result',
      themeSelection: { themeJobId: themeJob, resultId: result, selectionRevision: 1 },
      exhibition: { name: '测试展会', countryCode: 'CN', city: '上海', startDate: '2026-11-10', endDate: '2026-11-12' },
      scopeCodes: ['materials'],
      materialBudget: { currency: 'CNY', amount: '30000' },
      customerType: 'company',
      company: '测试公司',
      contact: { name: '客户', email: 'test@example.com' },
    };
    const withFiles = await createQuoteRequest(pool, user, { ...quote, artworkJobId: jobId });
    assert.equal(withFiles.receipt.materialsStatus.artworks, 'available');
    const project = await createQuoteRequest(pool, user, { ...quote, requestKey: randomUUID() });
    assert.equal(project.receipt.materialsStatus.artworks, 'pending');
    const projectId = project.receipt.projectId;
    await assert.rejects(
      bindProjectArtworks(pool, other, projectId, { artworkJobId: jobId, requestKey: randomUUID(), expectedRevision: 1 }),
      { statusCode: 404 },
    );
    await assert.rejects(
      bindProjectArtworks(pool, user, projectId, { artworkJobId: jobId, requestKey: randomUUID(), expectedRevision: 2 }),
      { reason: 'PROJECT_REVISION_CHANGED' },
    );
    await pool.query('UPDATE scheme_theme_jobs SET selection_revision=2 WHERE id=$1', [themeJob]);
    redisData.delete(`artwork-offer:${request.offerId}`);
    const replay = await app.inject({ method: 'POST', url: '/scheme-artwork-jobs', headers, payload: request });
    assert.equal(replay.statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: '/scheme-artwork-offers', headers, payload: context })).statusCode, 409);
    assert.equal((await app.inject({ url: `/scheme-artwork-jobs/${jobId}/download`, headers })).statusCode, 200);
    const bindInput = { artworkJobId: jobId, requestKey: randomUUID(), expectedRevision: 1 };
    const deliveries = await Promise.all([1, 2].map(() => bindProjectArtworks(pool, user, projectId, bindInput)));
    assert.equal(deliveries[0]!.revision, 2);
    assert.deepEqual(deliveries[0], deliveries[1]);
    assert.equal((await pool.query("SELECT id FROM project_events WHERE project_id=$1 AND kind='artworks'", [projectId])).rowCount, 1);
    const pinned = (await pool.query('SELECT materials_snapshot FROM projects WHERE id=$1', [projectId])).rows[0].materials_snapshot;
    const projectImages = await listProjectImageVersions(pool, projectId);
    for (const file of files)
      assert.ok(projectImages.some(image => image.versionId === file.versionId && image.objectKey === file.objectKey));
    for (const file of files)
      await pool.query(
        "INSERT INTO asset_versions(asset_id,object_key,original_filename,mime_type,byte_size,checksum) VALUES($1,$2,'new.png','image/png',10,'new')",
        [file.assetId, `new/${file.assetId}.png`],
      );
    assert.deepEqual(
      (await artworkFiles(pool, jobId)).map(f => f.versionId),
      files.map(f => f.versionId),
    );
    assert.deepEqual(
      (await pool.query('SELECT materials_snapshot FROM projects WHERE id=$1', [projectId])).rows[0].materials_snapshot,
      pinned,
    );
    await pool.query('UPDATE scheme_theme_jobs SET selection_revision=1 WHERE id=$1', [themeJob]);
    mode = 'partial';
    const partialId = await accept(await submission());
    const partialEvents: unknown[] = [];
    await processArtworkJob(pool, partialId, config, storage, async (_id, event) => {
      partialEvents.push(event);
    });
    assert.ok(
      partialEvents.some(
        event =>
          (event as { direction?: string; status: string }).direction === 'back' && (event as { status: string }).status === 'failed',
      ),
    );
    assert.deepEqual(partialEvents.at(-1), { status: 'partially_succeeded', deliveryStatus: 'incomplete', phase: null });
    const partial = await getArtworkJob(pool, storage, user, partialId);
    assert.equal(partial.status, 'partially_succeeded');
    assert.equal(partial.deliveryStatus, 'incomplete');
    assert.equal(partial.credits.chargedCredits, 30);
    assert.equal(partial.credits.releasedCredits, 10);
    assert.deepEqual(partial.missingDirections, ['back']);
    assert.equal(partial.directions.find(d => d.direction === 'back')?.reason, 'ARTWORK_ASPECT_INVALID');
    const lowResolution = partial.directions.find(d => d.direction === 'left');
    assert.deepEqual([lowResolution?.status, lowResolution?.width, lowResolution?.belowQuality], ['succeeded', 512, true]);
    assert.equal(partial.directions.find(d => d.direction === 'front')?.belowQuality, false);
    await assert.rejects(readyArtworkFiles(pool, user, partialId, context), { reason: 'ARTWORK_INCOMPLETE' });
    await assert.rejects(createQuoteRequest(pool, user, { ...quote, requestKey: randomUUID(), artworkJobId: partialId }), {
      reason: 'ARTWORK_INCOMPLETE',
    });
    for (const scenario of ['partial', 'low', 'failed'] as const) {
      mode = scenario;
      const id = scenario === 'partial' ? partialId : await accept(await submission());
      if (scenario !== 'partial') await processArtworkJob(pool, id, config, storage);
      const result = await getArtworkJob(pool, storage, user, id);
      const count = scenario === 'failed' ? 0 : scenario === 'low' ? 4 : 3;
      assert.equal(result.credits.chargedCredits, count * 10);
      assert.equal(result.credits.releasedCredits, 40 - count * 10);
      assert.notEqual(result.deliveryStatus, 'ready');
      const singles = await artworkFiles(pool, id);
      assert.equal(singles.length, count);
      for (const singleFile of singles)
        assert.equal(
          (await app.inject({ url: '/scheme-artwork-jobs/' + id + '/assets/' + singleFile.assetId + '/download', headers })).statusCode,
          200,
        );
      await assert.rejects(artworkArchive(pool, storage, user, id), { reason: 'ARTWORK_INCOMPLETE' });
      const pending = await createQuoteRequest(pool, user, { ...quote, requestKey: randomUUID() });
      await assert.rejects(
        bindProjectArtworks(pool, user, pending.receipt.projectId, { artworkJobId: id, requestKey: randomUUID(), expectedRevision: 1 }),
        { reason: 'ARTWORK_INCOMPLETE' },
      );
    }
    mode = 'storage';
    const retryId = await accept(await submission());
    const beforeRetry = calls;
    let failStorage = true;
    const retryStorage = {
      ...storage,
      putBuffer: async (key: string, bytes: Buffer, mime: string) => {
        if (failStorage) {
          failStorage = false;
          throw new Error('Storage outage');
        }
        await storage.putBuffer(key, bytes, mime);
      },
    } as ReturnType<typeof createStorage>;
    await assert.rejects(processArtworkJob(pool, retryId, config, retryStorage), /Storage outage/);
    assert.equal(calls, beforeRetry + 1);
    await processArtworkJob(pool, retryId, config, retryStorage);
    assert.equal(calls, beforeRetry + 4);
    assert.equal((await getArtworkJob(pool, storage, user, retryId)).deliveryStatus, 'ready');
    // A draining worker lets the in-flight direction finish, stops before the next provider call and releases the lease.
    const drainId = await accept(await submission());
    const beforeDrain = calls;
    const draining = new AbortController();
    await assert.rejects(
      processArtworkJob(
        pool,
        drainId,
        config,
        storage,
        async (_id, event) => {
          const update = event as { direction?: string; status: string };
          if (update.direction === 'front' && update.status === 'succeeded') draining.abort();
        },
        draining.signal,
      ),
      GenerationInterruptedError,
    );
    assert.equal(calls, beforeDrain + 1);
    assert.deepEqual((await pool.query('SELECT status,lease_token FROM scheme_artwork_jobs WHERE id=$1', [drainId])).rows[0], {
      status: 'running',
      lease_token: null,
    });
    assert.deepEqual(
      (
        await pool.query('SELECT direction,status FROM scheme_artwork_job_directions WHERE job_id=$1 ORDER BY direction', [drainId])
      ).rows.map(row => `${row.direction}:${row.status}`),
      ['back:pending', 'front:succeeded', 'left:pending', 'right:pending'],
    );
    await processArtworkJob(pool, drainId, config, storage);
    assert.equal(calls, beforeDrain + 4);
    assert.equal((await getArtworkJob(pool, storage, user, drainId)).deliveryStatus, 'ready');
    const providerFetch = globalThis.fetch;
    const downloadId = await accept(await submission());
    const beforeDownload = calls;
    let downloadUnavailable = true;
    globalThis.fetch = (async (input, init) => {
      if (!String(input).startsWith('https://api.openai.com/')) {
        if (downloadUnavailable) throw new Error('temporary download failure');
        return new Response(new Uint8Array(jpeg));
      }
      calls++;
      assert.ok(init!.signal);
      prompts.push(String((init!.body as FormData).get('prompt')));
      return Response.json({ data: [{ url: 'https://assets.openai.com/image.png' }] });
    }) as typeof fetch;
    await assert.rejects(processArtworkJob(pool, downloadId, config, storage), /IMAGE_DOWNLOAD_UNAVAILABLE/);
    assert.equal(
      (await pool.query("SELECT status FROM scheme_artwork_job_directions WHERE job_id=$1 AND direction='front'", [downloadId])).rows[0]
        .status,
      'generated',
    );
    downloadUnavailable = false;
    await processArtworkJob(pool, downloadId, config, storage, async () => {
      throw new Error('notification outage');
    });
    assert.equal(calls, beforeDownload + 4);
    assert.equal((await getArtworkJob(pool, storage, user, downloadId)).deliveryStatus, 'ready');
    globalThis.fetch = providerFetch;
    const uncertainId = await accept(await submission());
    const historicalPrompt = '历史任务：{{directionLabel}}正交立面，只生成{{directionLabel}}。';
    await pool.query(
      `UPDATE scheme_artwork_jobs SET generation_snapshot=(generation_snapshot-'directionPrompts') || $2::jsonb WHERE id=$1`,
      [uncertainId, JSON.stringify({ prompt: historicalPrompt, pipelineRevision: 2 })],
    );
    await pool.query("UPDATE scheme_artwork_job_directions SET status='submitting' WHERE job_id=$1 AND direction='front'", [uncertainId]);
    const beforeUnknown = calls;
    await processArtworkJob(pool, uncertainId, config, storage);
    assert.equal(calls, beforeUnknown + 3);
    assert.deepEqual(
      prompts.slice(beforeUnknown),
      DIRECTIONS.slice(1).map(direction => historicalPrompt.replaceAll('{{directionLabel}}', DIRECTION_LABELS[direction])),
    );
    assert.equal((await getArtworkJob(pool, storage, user, uncertainId)).directions[0]?.reason, 'PROVIDER_OUTCOME_UNKNOWN');
    // 方向并发：同时在途的供应商请求不超过设置；某个方向被限流时其余方向照常落库，全部跑完才释放租约
    let inFlight = 0;
    let peak = 0;
    let rateLimited = '';
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (!String(input).startsWith('https://api.openai.com/')) return new Response(new Uint8Array(jpeg));
      calls++;
      const prompt = String((init!.body as FormData).get('prompt'));
      inFlight++;
      peak = Math.max(peak, inFlight);
      try {
        if (rateLimited && prompt.includes(rateLimited)) return new Response('busy', { status: 429 });
        await delay(200);
        return Response.json({ data: [{ b64_json: jpeg.toString('base64') }] });
      } finally {
        inFlight--;
      }
    }) as typeof fetch;
    for (const concurrency of [2, 4]) {
      await pool.query('UPDATE scheme_artwork_generation_settings SET direction_concurrency = $1', [concurrency]);
      const concurrentId = await accept(await submission());
      const beforeConcurrent: number = calls;
      peak = 0;
      await processArtworkJob(pool, concurrentId, config, storage);
      assert.equal(calls, beforeConcurrent + 4);
      assert.equal(peak, concurrency);
      assert.equal((await getArtworkJob(pool, storage, user, concurrentId)).deliveryStatus, 'ready');
    }
    rateLimited = `本次只输出${DIRECTION_LABELS.back}一张`;
    const limitedId = await accept(await submission());
    const beforeLimited = calls;
    await assert.rejects(processArtworkJob(pool, limitedId, config, storage), { code: 'PROVIDER_RATE_LIMITED' });
    assert.equal(calls, beforeLimited + 4);
    assert.deepEqual(
      (
        await pool.query('SELECT direction,status FROM scheme_artwork_job_directions WHERE job_id=$1 ORDER BY direction', [limitedId])
      ).rows.map(row => `${row.direction}:${row.status}`),
      ['back:pending', 'front:succeeded', 'left:succeeded', 'right:succeeded'],
    );
    assert.deepEqual((await pool.query('SELECT status,lease_token FROM scheme_artwork_jobs WHERE id=$1', [limitedId])).rows[0], {
      status: 'running',
      lease_token: null,
    });
    rateLimited = '';
    await processArtworkJob(pool, limitedId, config, storage);
    assert.equal(calls, beforeLimited + 5);
    assert.equal((await getArtworkJob(pool, storage, user, limitedId)).deliveryStatus, 'ready');
    globalThis.fetch = providerFetch;
    const abandonedId = await accept(await submission());
    await pool.query("UPDATE scheme_artwork_jobs SET status='running',lease_until=now()-interval '20 minutes' WHERE id=$1", [abandonedId]);
    await settleArtworkJob(pool, abandonedId);
    const abandoned = await getArtworkJob(pool, storage, user, abandonedId);
    assert.equal(abandoned.status, 'failed');
    assert.equal(abandoned.credits.releasedCredits, 40);
    await pool.query(
      "INSERT INTO credit_transactions(user_id,kind,amount) SELECT $1,'recharge',-SUM(amount)+30 FROM credit_transactions WHERE user_id=$1",
      [user],
    );
    const insufficient = await submission();
    const blocked = await app.inject({ method: 'POST', url: '/scheme-artwork-jobs', headers, payload: insufficient });
    assert.equal(blocked.statusCode, 402);
    assert.equal((await pool.query('SELECT id FROM scheme_artwork_jobs WHERE request_key=$1', [insufficient.requestKey])).rowCount, 0);
  },
);
