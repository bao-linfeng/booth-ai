import type { VbenFormProps } from '#/adapter/form';
import type { VxeGridProps } from '#/adapter/vxe-table';
import type {
  CanvasTemplate,
  ListTemplatesQuery,
} from '#/api/core/design/canvas-templates';

import { listCanvasTemplatesApi } from '#/api/core/design/canvas-templates';

export const createFormOptions = (): VbenFormProps => ({
  schema: [
    {
      component: 'Select' as const,
      fieldName: 'enabled',
      label: '状态',
      componentProps: {
        placeholder: '请选择',
        allowClear: true,
        options: [
          { label: '启用', value: true },
          { label: '停用', value: false },
        ],
      },
    },
  ],
});

export const createGridOptions = (): VxeGridProps<CanvasTemplate> => ({
  showOverflow: 'tooltip' as const,
  height: 'auto',
  toolbarConfig: { custom: true, refresh: true, zoom: true },
  columns: [
    {
      field: 'preview',
      title: '预览',
      width: 80,
      slots: { default: 'preview' },
    },
    { field: 'name', title: '模板名称', minWidth: 120 },
    { field: 'key', title: 'Key', width: 120 },
    { field: 'description', title: '描述', minWidth: 150 },
    {
      field: 'enabled',
      title: '状态',
      width: 80,
      slots: { default: 'enabled' },
    },
    { field: 'sortOrder', title: '排序', width: 70 },
    { field: 'updatedAt', title: '更新时间', width: 170 },
    {
      field: 'action',
      title: '操作',
      width: 160,
      fixed: 'right' as const,
      slots: { default: 'action' },
    },
  ],
  pagerConfig: { total: 0, currentPage: 1, pageSize: 20, enabled: true },
  proxyConfig: {
    enabled: true,
    autoLoad: true,
    ajax: {
      query: async ({ page }, formValues: ListTemplatesQuery = {}) => {
        const res = await listCanvasTemplatesApi({
          page: page.currentPage,
          pageSize: page.pageSize,
          enabled:
            typeof formValues.enabled === 'boolean'
              ? formValues.enabled
              : undefined,
        });
        return { items: res.items, total: res.total };
      },
    },
  },
});
