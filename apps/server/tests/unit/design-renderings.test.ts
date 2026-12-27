import assert from 'node:assert/strict';
import test from 'node:test';
import { getLatestDesignRendering, saveDesignRendering } from '../../src/modules/design/renderings/renderings.js';

test('FS62 rendering images are stored in object storage and can be loaded for their owner', async () => {
  const keys = new Map<string, Buffer>();
  const executed: string[] = [];
  const client = {
    async query(sql: string, values: unknown[] = []) {
      executed.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
      if (sql.includes('SELECT id FROM design_records')) return { rowCount: 1, rows: [{ id: values[0] }] };
      if (sql.includes('SELECT revision FROM design_render_versions')) return { rowCount: 0, rows: [] };
      if (sql.includes('INSERT INTO design_render_versions')) {
        return { rowCount: 1, rows: [{ id: 'render-id', revision: values[1], createdAt: new Date('2026-12-13T00:00:00Z') }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };
  const pool = {
    connect: async () => client,
    async query(sql: string) {
      if (sql.includes('FROM design_records')) return { rowCount: 1, rows: [{ ownerId: 'user-id' }] };
      return {
        rowCount: 1,
        rows: [
          {
            id: 'render-id',
            revision: 1,
            createdAt: new Date('2026-12-13T00:00:00Z'),
            images: Object.fromEntries(['front', 'left', 'right'].map(view => [view, `key/${view}.png`])),
          },
        ],
      };
    },
  } as never;
  const storage = {
    async putBuffer(key: string, data: Buffer) {
      keys.set(key, data);
    },
    async deleteObject(key: string) {
      keys.delete(key);
    },
    async signDownload(key: string) {
      return `https://assets.example/${key}`;
    },
  };
  const images = {
    front: Buffer.from('front'),
    left: Buffer.from('left'),
    right: Buffer.from('right'),
  };

  const saved = await saveDesignRendering(pool, storage, 'user-id', 'design-id', images);
  const loaded = await getLatestDesignRendering(pool, storage, 'user-id', 'design-id');

  assert.equal(saved.revision, 1);
  assert.ok(loaded);
  assert.deepEqual(Object.fromEntries([...keys].map(([key, value]) => [key.split('/').at(-1), value.toString()])), {
    'front.png': 'front',
    'left.png': 'left',
    'right.png': 'right',
  });
  assert.deepEqual(loaded.images, {
    front: 'https://assets.example/key/front.png',
    left: 'https://assets.example/key/left.png',
    right: 'https://assets.example/key/right.png',
  });
  assert.ok(executed.includes('COMMIT'));
});

test('FS62 rendering upload rejects a design owned by another user', async () => {
  const deleted: string[] = [];
  const client = {
    async query(sql: string) {
      if (sql.includes('SELECT id FROM design_records')) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };
  const pool = { connect: async () => client } as never;
  const storage = {
    async putBuffer() {},
    async deleteObject(key: string) {
      deleted.push(key);
    },
    async signDownload(key: string) {
      return key;
    },
  };

  await assert.rejects(
    saveDesignRendering(pool, storage, 'user-id', 'foreign-design', {
      front: Buffer.from('front'),
      left: Buffer.from('left'),
      right: Buffer.from('right'),
    }),
    { reason: 'RESOURCE_NOT_FOUND' },
  );
  assert.deepEqual(deleted, []);
});

test('FS62 rendering upload deletes partial objects when an upload fails', async () => {
  const uploaded: string[] = [];
  const deleted: string[] = [];
  const client = {
    async query(sql: string, values: unknown[] = []) {
      if (sql.includes('SELECT id FROM design_records')) return { rowCount: 1, rows: [{ id: values[0] }] };
      if (sql.includes('SELECT revision FROM design_render_versions')) return { rowCount: 0, rows: [] };
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };
  const pool = { connect: async () => client } as never;
  const storage = {
    async putBuffer(key: string) {
      uploaded.push(key);
      if (key.endsWith('/left.png')) throw new Error('storage unavailable');
    },
    async deleteObject(key: string) {
      deleted.push(key);
    },
    async signDownload(key: string) {
      return key;
    },
  };

  await assert.rejects(
    saveDesignRendering(pool, storage, 'user-id', 'design-id', {
      front: Buffer.from('front'),
      left: Buffer.from('left'),
      right: Buffer.from('right'),
    }),
    /storage unavailable/,
  );
  assert.equal(uploaded.length, 3);
  assert.deepEqual(deleted.sort(), [...uploaded].sort());
});
