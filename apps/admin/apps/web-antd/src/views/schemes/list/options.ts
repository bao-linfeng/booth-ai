import type { ListState, Resource, SchemeSearch } from './progress';

import type { VxeTableGridOptions } from '#/adapter/vxe-table';
import type {
  SchemeListResult,
  SchemeListRow,
  SchemeQuickFilter,
} from '#/api/core/schemes';

import { getSchemeListApi } from '#/api/core/schemes';

import {
  assetLabels,
  bomLabels,
  progressLabels,
  searchParams,
} from './progress';

function select(
  fieldName: string,
  label: string,
  labels: Record<string, string>,
) {
  return {
    component: 'Select' as const,
    fieldName,
    label,
    componentProps: {
      allowClear: true,
      options: Object.entries(labels).map(([value, text]) => ({
        value,
        label: text,
      })),
    },
  };
}
export const createFormOptions = (
  readiness: boolean,
  canBom: boolean,
  visibleResources: Resource[],
) => ({
  schema: [
    {
      component: 'Select' as const,
      fieldName: 'archived',
      label: '归档状态',
      componentProps: {
        allowClear: true,
        placeholder: '未归档',
        options: [
          { label: '未归档', value: false },
          { label: '已归档', value: true },
        ],
      },
    },
    {
      component: 'Input' as const,
      fieldName: 'code',
      label: '方案编号',
      componentProps: { placeholder: '请输入方案编号' },
    },
    {
      component: 'Input' as const,
      fieldName: 'name',
      label: '方案名称',
      componentProps: { placeholder: '请输入方案名称' },
    },
    {
      component: 'Select' as const,
      fieldName: 'styleId',
      label: '风格',
      componentProps: {
        placeholder: '请选择风格',
        options: [],
      },
    },
    {
      component: 'Select' as const,
      fieldName: 'productSystemId',
      label: '产品体系',
      componentProps: {
        placeholder: '请选择产品体系',
        options: [],
      },
    },
    {
      component: 'Select' as const,
      fieldName: 'industryId',
      label: '适用行业',
      componentProps: { placeholder: '请选择行业', options: [] },
    },
    {
      component: 'Select' as const,
      fieldName: 'openingCount',
      label: '开口面数',
      componentProps: {
        placeholder: '请选择开口面数',
        options: [],
        allowClear: true,
      },
    },
    {
      component: 'Select' as const,
      fieldName: 'budgetTierId',
      label: '预算档位',
      componentProps: {
        placeholder: '请选择预算档位',
        options: [],
        allowClear: true,
      },
    },
    {
      component: 'Select' as const,
      fieldName: 'zoneIds',
      label: '功能分区',
      componentProps: {
        placeholder: '请选择功能分区',
        options: [],
        mode: 'multiple',
        allowClear: true,
      },
    },
    {
      component: 'Select' as const,
      fieldName: 'featureIds',
      label: '关键特征',
      componentProps: {
        placeholder: '请选择关键特征',
        options: [],
        mode: 'multiple',
        allowClear: true,
      },
    },
    {
      component: 'Select' as const,
      fieldName: 'publishStatus',
      label: '发布状态',
      componentProps: {
        placeholder: '请选择',
        options: [
          { label: '草稿', value: 'draft' },
          { label: '已发布', value: 'published' },
          { label: '已下架', value: 'unpublished' },
        ],
      },
    },
    {
      component: 'Select' as const,
      fieldName: 'verificationStatus',
      label: '核验状态',
      componentProps: {
        placeholder: '请选择',
        options: [
          { label: '未核验', value: 'unverified' },
          { label: '核验通过', value: 'verified' },
          { label: '核验失败', value: 'failed' },
        ],
      },
    },

    ...(
      [
        ['lengthMm', '长 (mm)'],
        ['widthMm', '宽 (mm)'],
        ['heightMm', '高 (mm)'],
        ['minAreaM2', '最小面积 (㎡)'],
        ['maxAreaM2', '最大面积 (㎡)'],
      ] as const
    ).map(([fieldName, label]) => ({
      component: 'InputNumber' as const,
      fieldName,
      label,
      componentProps: {
        min: fieldName.endsWith('Mm') ? 1 : 0,
        precision: fieldName.endsWith('Mm') ? 0 : undefined,
      },
    })),
    ...(visibleResources.length > 0
      ? [
          select(
            'missingAsset',
            '缺失资源',
            Object.fromEntries(
              visibleResources.map((type) => [type, assetLabels[type]]),
            ),
          ),
        ]
      : []),
    ...(canBom ? [select('bomStatus', '清单状态', bomLabels)] : []),
    ...(readiness
      ? [
          select('maintenanceStatus', '维护进度', progressLabels),
          {
            component: 'Select' as const,
            fieldName: 'canPublish',
            label: '发布资格',
            componentProps: {
              allowClear: true,
              options: [
                { label: '可发布', value: true },
                { label: '不可发布', value: false },
              ],
            },
          },
        ]
      : []),
    ...(['created', 'updated'] as const).map((key) => ({
      component: 'RangePicker' as const,
      fieldName: `${key}Range`,
      label: key === 'created' ? '创建时间' : '更新时间',
      componentProps: { valueFormat: 'YYYY-MM-DD' },
    })),
  ],
  collapsed: true,
  showCollapseButton: true,
});

export const createGridOptions = (
  saved: ListState | undefined,
  quick: () => SchemeQuickFilter,
  onResult: (counts: SchemeListResult['counts'], state: ListState) => void,
): VxeTableGridOptions<SchemeListRow> => ({
  showOverflow: 'tooltip',
  height: 'auto',
  toolbarConfig: { custom: true, refresh: true, zoom: true },
  sortConfig: { trigger: 'cell', remote: true },
  columns: [
    { type: 'checkbox', width: 44, fixed: 'left' },
    {
      field: 'coverUrl',
      title: '封面',
      width: 104,
      showOverflow: false,
      slots: { default: 'cover' },
    },
    {
      field: 'name',
      title: '方案名称 / 编号',
      minWidth: 165,
      align: 'left',
      showOverflow: false,
      slots: { default: 'scheme' },
    },
    {
      field: 'dimensions',
      title: '展台规格 (mm)',
      width: 186,
      slots: { default: 'dimensions' },
    },
    {
      field: 'productSystemId',
      title: '产品体系',
      width: 108,
      slots: { default: 'productSystem' },
    },
    {
      field: 'styleId',
      title: '主要标签',
      width: 136,
      slots: { default: 'style' },
    },
    {
      field: 'assetCounts',
      title: '资源完成情况',
      width: 260,
      showOverflow: false,
      slots: { default: 'assetCounts' },
    },
    {
      field: 'bomStatus',
      title: '清单状态',
      width: 95,
      slots: { default: 'bom' },
    },
    {
      field: 'maintenanceStatus',
      title: '维护进度',
      width: 126,
      showOverflow: false,
      slots: { default: 'progress' },
    },
    {
      field: 'publishStatus',
      title: '发布状态',
      width: 98,
      slots: { default: 'publishStatus' },
    },
    {
      field: 'updatedAt',
      title: '更新时间',
      width: 164,
      sortable: true,
      slots: { default: 'updated' },
    },
    {
      field: 'verificationStatus',
      title: '核验状态',
      visible: false,
      width: 110,
      slots: { default: 'verificationStatus' },
    },
    {
      field: 'latestReview',
      title: '最近审核',
      visible: false,
      width: 188,
      slots: { default: 'latestReview' },
    },
    {
      field: 'lastUnpublishReason',
      title: '最近下架原因',
      visible: false,
      minWidth: 150,
      slots: { default: 'lastUnpublishReason' },
    },
    {
      field: 'createdAt',
      title: '创建时间',
      visible: false,
      width: 170,
      sortable: true,
      slots: { default: 'created' },
    },
    {
      field: 'action',
      title: '操作',
      width: 194,
      fixed: 'right',
      slots: { default: 'action' },
    },
  ],
  pagerConfig: {
    total: 0,
    currentPage: saved?.page ?? 1,
    pageSize: saved?.pageSize ?? 20,
    enabled: true,
  },
  proxyConfig: {
    enabled: true,
    autoLoad: !saved,
    sort: true,
    ajax: {
      query: async ({ page, sort }, filters: SchemeSearch = {}) => {
        const quickFilter = quick();
        const res = await getSchemeListApi({
          ...searchParams(filters),
          quickFilter,
          page: page.currentPage,
          pageSize: page.pageSize,
          sortBy: sort?.order ? sort.field : 'updatedAt',
          sortOrder: sort?.order === 'asc' ? 'asc' : 'desc',
        });
        onResult(res.counts, {
          quickFilter,
          filters,
          page: page.currentPage,
          pageSize: page.pageSize,
        });
        return { items: res.data, total: res.total };
      },
    },
  },
});
