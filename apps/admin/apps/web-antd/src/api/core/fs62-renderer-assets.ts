import { requestClient } from '#/api/request';

const base = '/v1/admin/fs62-renderer-assets';

export interface Fs62RendererAsset {
  key: string;
  category: 'parts-library' | 'scene' | 'stl';
  fileName: string;
  sizeBytes: number;
  updatedAt: string;
}

export function listFs62RendererAssetsApi() {
  return requestClient.get<Fs62RendererAsset[]>(base);
}

export function uploadFs62RendererAssetApi(key: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  return requestClient.request<Fs62RendererAsset>(
    `${base}/${encodeURIComponent(key)}`,
    {
      method: 'PUT',
      data: form,
      headers: {},
    },
  );
}

export function deleteFs62RendererAssetApi(key: string) {
  return requestClient.delete<null>(`${base}/${encodeURIComponent(key)}`);
}
