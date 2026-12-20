import { requestClient } from '#/api/request';

const base = '/v1/admin/design/renderer-assets';

export interface DesignRendererAsset {
  key: string;
  category: 'parts-library' | 'scene' | 'stl';
  filename: string;
  byteSize: number;
  updatedAt: string;
}

export function listDesignRendererAssetsApi() {
  return requestClient.get<DesignRendererAsset[]>(base);
}

export function uploadDesignRendererAssetApi(key: string, file: File) {
  const form = new FormData();
  form.append('file', file);
  return requestClient.request<DesignRendererAsset>(
    `${base}/${encodeURIComponent(key)}`,
    {
      method: 'PUT',
      data: form,
      headers: {},
    },
  );
}

export function deleteDesignRendererAssetApi(key: string) {
  return requestClient.delete<null>(`${base}/${encodeURIComponent(key)}`);
}
