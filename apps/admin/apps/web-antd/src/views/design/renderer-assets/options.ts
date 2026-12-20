import type { VbenFormProps } from '#/adapter/form';
import type { VxeGridProps } from '#/adapter/vxe-table';
import type { DesignRendererAsset } from '#/api/core/design/renderer-assets';

import { listDesignRendererAssetsApi } from '#/api/core/design/renderer-assets';

export const categoryLabels: Record<DesignRendererAsset['category'], string> = {
  scene: '默认场景',
  'parts-library': '实体零件库',
  stl: 'STL 零件',
};

export const createFormOptions = (): VbenFormProps => ({
  schema: [
    {
      component: 'Select' as const,
      fieldName: 'category',
      label: '资源类型',
      componentProps: {
        placeholder: '全部',
        allowClear: true,
        options: [
          { label: '默认场景', value: 'scene' },
          { label: '实体零件库', value: 'parts-library' },
          { label: 'STL 零件', value: 'stl' },
        ],
      },
    },
  ],
});

export const createGridOptions = (
  onLoaded?: (assets: DesignRendererAsset[]) => void,
): VxeGridProps<DesignRendererAsset> => ({
  showOverflow: 'tooltip' as const,
  height: 'auto',
  toolbarConfig: { custom: true, refresh: true, zoom: true },
  rowConfig: { keyField: 'key' },
  columns: [
    {
      field: 'category',
      title: '资源类型',
      width: 170,
      slots: { default: 'category' },
    },
    { field: 'key', title: '资源标识', width: 240 },
    { field: 'filename', title: '文件名', minWidth: 180 },
    {
      field: 'byteSize',
      title: '大小',
      width: 110,
      slots: { default: 'byteSize' },
    },
    { field: 'updatedAt', title: '更新时间', width: 200 },
    {
      field: 'action',
      title: '操作',
      width: 90,
      fixed: 'right' as const,
      slots: { default: 'action' },
    },
  ],
  pagerConfig: { total: 0, currentPage: 1, pageSize: 100, enabled: true },
  proxyConfig: {
    enabled: true,
    autoLoad: true,
    ajax: {
      query: async (
        _,
        formValues: { category?: DesignRendererAsset['category'] } = {},
      ) => {
        const all = await listDesignRendererAssetsApi();
        onLoaded?.(all);
        const items = formValues.category
          ? all.filter((a) => a.category === formValues.category)
          : all;
        return { items, total: items.length };
      },
    },
  },
});
