import { describe, expect, it, vi } from 'vitest';

import { createUploadKey, createUploadKeys } from '../upload-key';

function file(name: string, content = 'x', lastModified = 1) {
  return new File([content], name, { lastModified });
}

describe('createUploadKey', () => {
  it('generates a UUID v4 and keeps it across retries without randomUUID', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    });
    try {
      const uploadKey = createUploadKey();
      const first = uploadKey.forFile(file('a.png'));
      expect(first).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(uploadKey.forFile(file('a.png'))).toBe(first);
      uploadKey.renew();
      expect(uploadKey.forFile(file('a.png'))).not.toBe(first);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reuses the key when the same file is retried', () => {
    const uploadKey = createUploadKey();
    const first = uploadKey.forFile(file('a.png'));
    expect(uploadKey.forFile(file('a.png'))).toBe(first);
  });

  it('starts a new operation for a different file or after renew', () => {
    const uploadKey = createUploadKey();
    const first = uploadKey.forFile(file('a.png'));
    const changed = uploadKey.forFile(file('a.png', 'xy'));
    expect(changed).not.toBe(first);
    expect(uploadKey.forFile(file('b.png'))).not.toBe(changed);
    const beforeRenew = uploadKey.forFile(file('b.png'));
    uploadKey.renew();
    expect(uploadKey.forFile(file('b.png'))).not.toBe(beforeRenew);
  });
});

describe('createUploadKeys', () => {
  it('keeps one key per file across retries until renew', () => {
    const uploadKeys = createUploadKeys();
    const a = uploadKeys.forFile(file('a.png'));
    const b = uploadKeys.forFile(file('b.png'));
    expect(b).not.toBe(a);
    expect(uploadKeys.forFile(file('a.png'))).toBe(a);
    expect(uploadKeys.forFile(file('b.png'))).toBe(b);
    uploadKeys.renew();
    expect(uploadKeys.forFile(file('a.png'))).not.toBe(a);
  });
});
