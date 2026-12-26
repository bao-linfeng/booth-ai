// @vitest-environment node
import type { ImportRow } from '../resource-import';

import { expect, it, vi } from 'vitest';

import { commitResources, previewResources } from '../resource-import';
import { extractResources } from '../resource-zip';

const upload = vi.hoisted(() => vi.fn());
vi.mock('#/api/core/assets', () => ({ uploadAssetApi: upload }));
vi.mock('#/api/core/schemes', () => ({
  getSchemeDetailApi: async () => ({ id: 's', publishStatus: 'draft' }),
}));
vi.mock('#/api/core/bom', () => ({}));

// 单个 deflate 条目，内容为 x，可单独篡改声明的解压长度。
function archive(path: string, size = 1) {
  const bytes = new TextEncoder().encode(path);
  const center = 30 + bytes.length + 3;
  const end = center + 46 + bytes.length;
  const data = new Uint8Array(end + 22);
  const view = new DataView(data.buffer);
  const int = (pos: number, value: number) => view.setUint32(pos, value, true);
  const short = (pos: number, value: number) =>
    view.setUint16(pos, value, true);
  int(0, 0x04_03_4b_50);
  short(8, 8);
  int(14, 2_363_233_923);
  int(18, 3);
  int(22, 1);
  short(26, bytes.length);
  data.set(bytes, 30);
  data.set([171, 0, 0], center - 3);
  int(center, 0x02_01_4b_50);
  short(center + 10, 8);
  int(center + 16, 2_363_233_923);
  int(center + 20, 3);
  int(center + 24, size);
  short(center + 28, bytes.length);
  data.set(bytes, center + 46);
  int(end, 0x06_05_4b_50);
  short(end + 8, 1);
  short(end + 10, 1);
  int(end + 12, end - center);
  int(end + 16, center);
  return new Blob([data]);
}
it('识别方案目录与文件并严格校验路径、扩展名和解压长度', async () => {
  const groups = await extractResources(archive('A/bom.xlsx'));
  expect(groups.get('A')?.[0]?.type).toBe('bom');
  for (const file of [
    archive('../bom.xlsx'),
    archive('A/model/x.exe'),
    archive('A/bom.xlsx', 2),
    archive('A/bom.xlsx', 60 * 1024 * 1024),
  ])
    await expect(extractResources(file)).rejects.toThrow(Error);
});
it('预览拦截无权限和重复文件，重试跳过成功项并重用失败项幂等键', async () => {
  const groups = await extractResources(archive('A/rendering/x.png'));
  const item = groups.get('A')?.[0];
  if (!item) throw new Error('no item');
  const row: ImportRow = {
    code: 'A',
    items: [item, item],
    status: '待确认',
    impact: '',
    issue: '',
    schemeId: 's',
  };
  await expect(previewResources(row, () => false)).rejects.toThrow('权限');
  await expect(previewResources(row, () => true)).rejects.toThrow('重复');
  row.items[1] = { ...item, name: 'y', key: 'retry' };
  upload
    .mockResolvedValueOnce({ id: 'a' })
    .mockRejectedValueOnce(new Error('上传失败'))
    .mockResolvedValueOnce({ id: 'b' });
  await commitResources(row);
  expect(row.status).toBe('失败');
  await commitResources(row);
  expect(row.status).toBe('已完成');
  expect(upload.mock.calls.map((x) => x[1].idempotencyKey)).toEqual([
    item.key,
    'retry',
    'retry',
  ]);
});
