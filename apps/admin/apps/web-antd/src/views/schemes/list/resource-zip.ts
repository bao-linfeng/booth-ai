import type { AssetType } from '#/api/core/assets';

import { randomUuid } from '#/utils/random-uuid';

const formats = {
  rendering: ['png', 'jpg', 'jpeg', 'webp'],
  mask: ['png', 'jpg', 'jpeg', 'webp'],
  artwork: ['png', 'jpg', 'jpeg', 'webp'],
  drawing: ['pdf', 'png', 'jpg', 'jpeg'],
  model: ['skp'],
  bom: ['xlsx'],
} satisfies Record<'bom' | Exclude<AssetType, 'checklist'>, string[]>;
const mime: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  pdf: 'application/pdf',
  skp: 'application/octet-stream',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
export interface Resource {
  type: keyof typeof formats;
  file: File;
  name: string;
  key: string;
  assetId?: string;
  done?: boolean;
}
const MiB = 1024 * 1024;
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let value = i;
  for (let j = 0; j < 8; j++)
    value = (value >>> 1) ^ (value & 1 ? 0xed_b8_83_20 : 0);
  return value;
});
function crc32(bytes: Uint8Array) {
  let value = -1;
  for (const byte of bytes)
    value = (value >>> 8) ^ (crcTable[(byte ^ value) & 255] as number);
  return (value ^ -1) >>> 0;
}

// 仅接受单卷、非加密、UTF-8 文件名的标准 ZIP。按中央目录顺序读取，不写入文件系统。
export async function extractResources(zip: Blob) {
  if (zip.size > 100 * MiB) throw new Error('压缩包不能超过 100 MB');
  const data = await zip.arrayBuffer();
  const view = new DataView(data);
  const short = (i: number) => view.getUint16(i, true);
  const int = (i: number) => view.getUint32(i, true);
  const decode = new TextDecoder('utf-8', { fatal: true });
  const invalid = () => new Error('ZIP 目录无效，或含不支持的压缩格式');
  let end = data.byteLength - 22;
  while (
    end >= Math.max(0, data.byteLength - 65_557) &&
    int(end) !== 0x06_05_4b_50
  )
    end--;
  if (
    end < 0 ||
    int(end) !== 0x06_05_4b_50 ||
    end + 22 + short(end + 20) !== data.byteLength ||
    int(end + 4) ||
    short(end + 8) !== short(end + 10)
  )
    throw invalid();
  let cursor = int(end + 16);
  const count = short(end + 10);
  if (cursor + int(end + 12) !== end || count > 500) throw invalid();
  const groups = new Map<string, Resource[]>();
  let total = 0;
  let files = 0;
  for (let i = 0; i < count; i++) {
    if (
      cursor + 46 > end ||
      int(cursor) !== 0x02_01_4b_50 ||
      short(cursor + 8) & 1 ||
      short(cursor + 34) !== 0
    )
      throw invalid();
    const checksum = int(cursor + 16);
    const method = short(cursor + 10);
    const packed = int(cursor + 20);
    const size = int(cursor + 24);
    const len = short(cursor + 28);
    const offset = int(cursor + 42);
    const path = decode.decode(new Uint8Array(data, cursor + 46, len));
    cursor += 46 + len + short(cursor + 30) + short(cursor + 32);
    if (
      int(offset) !== 0x04_03_4b_50 ||
      short(offset + 8) !== method ||
      short(offset + 6) & 1 ||
      short(offset + 26) !== len ||
      decode.decode(new Uint8Array(data, offset + 30, len)) !== path
    )
      throw invalid();
    const start = offset + 30 + len + short(offset + 28);
    if (start + packed > int(end + 16) || ![0, 8].includes(method))
      throw invalid();
    if (
      path.length > 220 ||
      // oxlint-disable-next-line no-control-regex
      /[\\:\u0000-\u001F]/.test(path) ||
      path.split('/').some((x) => x === '..' || x === '.') ||
      path.includes('//') ||
      path.startsWith('/')
    )
      throw new Error('压缩包包含非法路径');
    if (path.endsWith('/') && !size) continue;
    if (
      !size ||
      size > 50 * MiB ||
      (total += size) > 200 * MiB ||
      ++files > 200
    )
      throw new Error(
        '最多 200 个非空文件，单文件上限 50 MB，解压总量上限 200 MB',
      );
    const [code, dir, filename, ...extra] = path.split('/');
    const bom = dir === 'bom.xlsx' && filename === undefined;
    const type = (bom ? 'bom' : dir) as Resource['type'];
    const leaf = bom ? 'bom.xlsx' : filename;
    const ext = leaf?.split('.').pop()?.toLowerCase();
    if (
      !code ||
      code.trim() !== code ||
      extra.length > 0 ||
      !leaf ||
      !ext ||
      !leaf.includes('.') ||
      !Object.hasOwn(formats, type) ||
      (!bom && type === 'bom') ||
      !formats[type].includes(ext)
    )
      throw new Error(`不支持的资源路径或类型 ${path}`);
    const name = leaf.slice(0, -ext.length - 1).trim();
    if (!name) throw invalid();
    let content = new Uint8Array(data, start, packed);
    if (method === 8) {
      const stream = new Blob([content])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw'));
      const reader = stream.getReader();
      content = new Uint8Array(size);
      let pos = 0;
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (pos + chunk.value.length > size) throw invalid();
          content.set(chunk.value, pos);
          pos += chunk.value.length;
        }
      } finally {
        await reader.cancel();
      }
      if (pos !== size) throw invalid();
    }
    if (content.length !== size || crc32(content) !== checksum) throw invalid();
    const row = groups.get(code) ?? [];
    row.push({
      type,
      file: new File([content], leaf, { type: mime[ext] }),
      name,
      key: randomUuid(),
    });
    groups.set(code, row);
  }
  if (cursor !== end || !files) throw invalid();
  return groups;
}
