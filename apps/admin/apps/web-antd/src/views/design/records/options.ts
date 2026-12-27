import type { VbenFormProps } from '#/adapter/form';
import type { VxeTableGridOptions } from '#/adapter/vxe-table';
import type { Design, DesignStatus, Filters } from '#/api/core/design/records';

import { listDesigns } from '#/api/core/design/records';

export const statusLabels: Record<DesignStatus, string> = {
  draft: '草稿',
  saved: '正式方案',
  archived: '已归档',
  discarded: '已放弃',
};

export const statusColumn = {
  field: 'status',
  title: '设计状态',
  width: 110,
  slots: { default: 'status' },
};

export const formOptions: VbenFormProps<Filters> = {
  schema: [
    {
      component: 'Input',
      fieldName: 'keyword',
      label: '设计关键词',
      componentProps: { allowClear: true, placeholder: '请输入设计关键词' },
    },
    {
      component: 'Select',
      fieldName: 'status',
      label: '设计状态',
      componentProps: {
        allowClear: true,
        placeholder: '全部状态',
        options: Object.entries(statusLabels).map(([value, label]) => ({
          value,
          label,
        })),
      },
    },
    {
      component: 'Input',
      fieldName: 'username',
      label: '用户名',
      componentProps: { allowClear: true },
    },
    {
      component: 'Input',
      fieldName: 'designId',
      label: '设计 ID',
      componentProps: { allowClear: true },
    },
  ],
};

export function designGridOptions(
  source?: () => Filters,
): VxeTableGridOptions<Design> {
  return {
    height: 'auto',
    rowConfig: { keyField: 'designId' },
    pagerConfig: { enabled: true, pageSize: 20 },
    toolbarConfig: { custom: true, refresh: true, zoom: true },
    showOverflow: 'tooltip',
    proxyConfig: {
      ajax: {
        query: ({ page }, filters: Filters = {}) =>
          listDesigns({
            ...source?.(),
            keyword: filters.keyword?.trim() || undefined,
            status: filters.status || undefined,
            username: filters.username?.trim() || undefined,
            designId: filters.designId?.trim() || undefined,
            page: page.currentPage,
            pageSize: page.pageSize,
          }),
      },
    },
  };
}
