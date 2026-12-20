import type { VbenFormProps } from '#/adapter/form';
import type { VxeGridProps } from '#/adapter/vxe-table';
import type { FixtureModel } from '#/api/core/design/fixtures';

import { listFixtureModelsApi } from '#/api/core/design/fixtures';

const kindLabels: Record<string, string> = {
  counter: '接待台',
  display: '展示柜',
  meeting: '洽谈桌椅',
  other: '通用家具',
};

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
    {
      component: 'Select' as const,
      fieldName: 'groupName',
      label: '分组',
      componentProps: {
        placeholder: '请选择',
        allowClear: true,
        options: [
          { label: '通用展具', value: '通用展具' },
          { label: '公司展具', value: '公司展具' },
        ],
      },
    },
  ],
});

export const createGridOptions = (): VxeGridProps<FixtureModel> => ({
  showOverflow: 'tooltip' as const,
  height: 'auto',
  toolbarConfig: { custom: true, refresh: true, zoom: true },
  columns: [
    { field: 'id', title: 'ID', width: 160 },
    { field: 'name', title: '名称', minWidth: 120 },
    { field: 'groupName', title: '分组', width: 90 },
    {
      field: 'kind',
      title: '类别',
      width: 90,
      formatter: ({ cellValue }: { cellValue: string }) =>
        kindLabels[cellValue] ?? cellValue,
    },
    { field: 'widthMm', title: '宽(mm)', width: 70 },
    { field: 'depthMm', title: '深(mm)', width: 70 },
    { field: 'heightMm', title: '高(mm)', width: 70 },
    { field: 'sku', title: 'SKU', width: 90 },
    {
      field: 'thumbnailKey',
      title: '缩略图',
      width: 70,
      slots: { default: 'thumbnail' },
    },
    {
      field: 'blendKey',
      title: '模型',
      width: 60,
      slots: { default: 'blend' },
    },
    {
      field: 'enabled',
      title: '状态',
      width: 80,
      slots: { default: 'enabled' },
    },
    { field: 'updatedAt', title: '更新时间', width: 170 },
    {
      field: 'action',
      title: '操作',
      width: 120,
      fixed: 'right' as const,
      slots: { default: 'action' },
    },
  ],
  pagerConfig: { total: 0, currentPage: 1, pageSize: 20, enabled: true },
  proxyConfig: {
    enabled: true,
    autoLoad: true,
    ajax: {
      query: async (
        { page },
        formValues: {
          enabled?: boolean;
          groupName?: '公司展具' | '通用展具';
        } = {},
      ) => {
        const res = await listFixtureModelsApi({
          page: page.currentPage,
          pageSize: page.pageSize,
          enabled:
            typeof formValues.enabled === 'boolean'
              ? formValues.enabled
              : undefined,
          groupName: formValues.groupName,
        });
        return { items: res.items, total: res.total };
      },
    },
  },
});
