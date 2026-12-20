import assert from 'node:assert/strict';
import test from 'node:test';
import { replaceDesignRendererAsset } from '../../src/modules/design/renderer-assets/service.js';

test('replacing a renderer asset uploads a versioned object and removes the previous object', async () => {
  const deleted: string[] = [];
  const uploaded: string[] = [];
  const pool = {
    async query(sql: string, values?: unknown[]) {
      if (sql.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [] };
      if (sql.startsWith('SELECT')) return { rows: [{ objectKey: 'fs62-renderer-assets/scene/old' }] };
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      uploaded.push(String(values?.[2]));
      return {
        rows: [
          {
            key: 'scene',
            category: 'scene',
            filename: 'scene.blend',
            byteSize: 10,
            updatedAt: new Date('2026-12-15T00:00:00.000Z'),
            objectKey: values?.[2],
          },
        ],
      };
    },
    async connect() {
      return { query: this.query.bind(this), release() {} };
    },
  };
  const storage = {
    async putBuffer(key: string) {
      uploaded.push(key);
    },
    async deleteObject(key: string) {
      deleted.push(key);
    },
  };

  const asset = await replaceDesignRendererAsset(pool as never, storage as never, {
    key: 'scene',
    category: 'scene',
    filename: 'scene.blend',
    buffer: Buffer.from('blend-data'),
    adminId: 'admin-id',
  });

  assert.equal(asset.key, 'scene');
  assert.equal(asset.filename, 'scene.blend');
  assert.equal(asset.byteSize, 10);
  assert.match(uploaded[0]!, /^fs62-renderer-assets\/scene\//);
  assert.deepEqual(deleted, ['fs62-renderer-assets/scene/old']);
});

test('failed renderer asset metadata updates remove the newly uploaded object', async () => {
  let uploadedKey = '';
  const deleted: string[] = [];
  const pool = {
    async query(sql: string) {
      if (sql.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [] };
      if (sql.startsWith('SELECT')) return { rows: [] };
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      throw new Error('database unavailable');
    },
    async connect() {
      return { query: this.query.bind(this), release() {} };
    },
  };
  const storage = {
    async putBuffer(key: string) {
      uploadedKey = key;
    },
    async deleteObject(key: string) {
      deleted.push(key);
    },
  };

  await assert.rejects(
    replaceDesignRendererAsset(pool as never, storage as never, {
      key: 'parts-library',
      category: 'parts-library',
      filename: 'parts.blend',
      buffer: Buffer.from('blend-data'),
      adminId: 'admin-id',
    }),
    /database unavailable/,
  );

  assert.ok(uploadedKey);
  assert.deepEqual(deleted, [uploadedKey]);
});
