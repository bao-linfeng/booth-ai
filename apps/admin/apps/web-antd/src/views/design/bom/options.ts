import type { VbenFormProps } from '#/adapter/form';
import type { VxeTableGridOptions } from '#/adapter/vxe-table';
import type { DesignBomVersion } from '#/api/core/design/bom';

import { listDesignBomVersionsApi } from '#/api/core/design/bom';

export interface DesignBomFilters {
  keyword?: string;
}

export const formOptions: VbenFormProps<DesignBomFilters> = {
  schema: [
    {
      component: 'Input',
      fieldName: 'keyword',
      label: '关键词',
      componentProps: {
        allowClear: true,
        maxlength: 100,
        placeholder: '设计名称、用户名或设计 ID',
      },
    },
  ],
  showCollapseButton: true,
};

export const gridOptions: VxeTableGridOptions<DesignBomVersion> = {
  columns: [
    { field: 'name', minWidth: 170, title: '设计名称' },
    { field: 'username', minWidth: 120, title: '用户名' },
    {
      field: 'revision',
      formatter: ({ row }) => `v${row.revision}`,
      title: '清单版本',
      width: 95,
    },
    {
      field: 'frames',
      formatter: ({ cellValue }) => cellValue ?? '—',
      title: '实体框（片）',
      width: 105,
    },
    {
      field: 'fixtures',
      formatter: ({ cellValue }) => cellValue ?? '—',
      title: '展具（件）',
      width: 100,
    },
    {
      field: 'area',
      formatter: ({ cellValue }) => cellValue ?? '—',
      title: '地毯（m²）',
      width: 100,
    },
    {
      field: 'createdAt',
      formatter: 'formatDateTime',
      minWidth: 155,
      title: '保存时间',
    },
    {
      field: 'action',
      fixed: 'right',
      slots: { default: 'action' },
      title: '操作',
      width: 165,
    },
  ],
  height: 'auto',
  pagerConfig: { enabled: true, pageSize: 20, pageSizes: [10, 20, 50, 100] },
  proxyConfig: {
    ajax: {
      query: ({ page }, formValues: DesignBomFilters = {}) =>
        listDesignBomVersionsApi({
          keyword: formValues.keyword?.trim() || undefined,
          page: page.currentPage,
          pageSize: page.pageSize,
        }),
    },
  },
  rowConfig: { keyField: 'id' },
  showOverflow: 'tooltip',
  toolbarConfig: { custom: true, refresh: true, zoom: true },
};
