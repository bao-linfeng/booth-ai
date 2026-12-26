<script setup lang="ts">
import type { ListState } from './progress';

import type {
  SchemeListResult,
  SchemeListRow,
  SchemeQuickFilter,
} from '#/api/core/schemes';

import { h, nextTick, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { Page } from '@vben/common-ui';
import { formatDateTime } from '@vben/utils';

import {
  Button,
  Image,
  Input,
  message,
  Modal,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  deleteSchemeApi,
  getSchemeDeletionImpactApi,
  getSchemeOptionsApi,
} from '#/api/core/schemes';
import { requestClient } from '#/api/request';

import Bulk from './components/Bulk.vue';
import SchemeFormModal from './components/SchemeFormModal.vue';
import SchemeImportModal from './components/SchemeImportModal.vue';
import ZipImport from './components/ZipImport.vue';
import { describeDeletionImpact } from './deletion-impact';
import { createFormOptions, createGridOptions } from './options';
import {
  assetItems,
  bomLabels,
  progressLabels,
  progressTab,
  quickLabels,
  readCode,
  resources,
  resourceTab,
} from './progress';

const router = useRouter();
const schemeFormModalRef = ref<InstanceType<typeof SchemeFormModal>>();
const schemeImportModalRef = ref<InstanceType<typeof SchemeImportModal>>();
const dictionaries = ref<Awaited<ReturnType<typeof getSchemeOptionsApi>>>({});
const optionLabels = ref<Record<string, string>>({});

const { hasAccessByCodes } = useAccess();
const canRead = (code: string) => hasAccessByCodes([code]);
const canCheck = canRead('schemes.readiness');
const canBom = canRead('scheme-boms.read');
const canCover =
  canRead('assets-renderings.read') && canRead('assets-renderings.preview');
const visibleResources = resources.filter((type) => canRead(readCode(type)));
const code = router.currentRoute.value.query.code;
const saved: ListState | undefined =
  window.history.state?.schemeList ??
  (typeof code === 'string' && code
    ? { page: 1, pageSize: 20, quickFilter: 'all', filters: { code } }
    : undefined);
let current: ListState | undefined;
const counts = ref<SchemeListResult['counts']>({});
const quickFilter = ref<SchemeQuickFilter>(saved?.quickFilter ?? 'all');
const quickKeys = (Object.keys(quickLabels) as SchemeQuickFilter[]).filter(
  (key) => canCheck || ['all', 'draft', 'published'].includes(key),
);
const brokenCovers = ref(new Set<string>());
const formOptions = createFormOptions(canCheck, canBom, visibleResources);
const gridOptions = createGridOptions(
  saved,
  () => quickFilter.value,
  (result, state) => {
    counts.value = result;
    current = state;
    brokenCovers.value.clear();
  },
);

function switchFilter(key: SchemeQuickFilter) {
  quickFilter.value = key;
  gridApi.reload();
}
function labels(row: SchemeListRow) {
  return (
    [row.styleId, ...row.industryIds, ...row.featureIds]
      .map((id) => id && optionLabels.value[id])
      .filter(Boolean)
      .join(' · ') || '—'
  );
}

const [Grid, gridApi] = useVbenVxeGrid({
  formOptions,
  gridOptions,
});

async function fetchOptions() {
  try {
    const res = await getSchemeOptionsApi();
    dictionaries.value = res;
    optionLabels.value = Object.fromEntries(
      Object.values(res)
        .flat()
        .map((item) => [item.id, item.label]),
    );
    if (res) {
      gridApi.formApi.updateSchema([
        {
          fieldName: 'styleId',
          componentProps: {
            options: (res.style || []).map((opt) => ({
              label: opt.label,
              value: opt.id,
            })),
          },
        },
        {
          fieldName: 'productSystemId',
          componentProps: {
            options: (res.product_system || []).map((o) => ({
              label: o.label,
              value: o.id,
            })),
          },
        },
        {
          fieldName: 'industryId',
          componentProps: {
            options: (res.industry || []).map((o) => ({
              label: o.label,
              value: o.id,
            })),
          },
        },
        {
          fieldName: 'openingCount',
          componentProps: {
            options: (res.opening_count || []).map((o) => ({
              label: o.label,
              value: Number(o.itemValue),
            })),
          },
        },
        {
          fieldName: 'budgetTierId',
          componentProps: {
            options: (res.budget_tier || []).map((o) => ({
              label: o.label,
              value: o.id,
            })),
          },
        },
        {
          fieldName: 'zoneIds',
          componentProps: {
            options: (res.functional_zone || []).map((o) => ({
              label: o.label,
              value: o.id,
            })),
          },
        },
        {
          fieldName: 'featureIds',
          componentProps: {
            options: (res.key_feature || []).map((o) => ({
              label: o.label,
              value: o.id,
            })),
          },
        },
      ]);
    }
  } catch (error) {
    console.error('Failed to load catalog options:', error);
  }
}

function handleCreate() {
  schemeFormModalRef.value?.open();
}

function handleImport() {
  schemeImportModalRef.value?.open();
}

function handleEdit(row: SchemeListRow) {
  handleDetail(row.code, 'basic');
}

function handleDetail(code: string, tab?: string) {
  if (current)
    window.history.replaceState(
      {
        ...window.history.state,
        schemeList: JSON.parse(JSON.stringify(current)),
      },
      '',
    );
  router.push({
    name: 'SchemeDetail',
    params: { code },
    query: tab ? { tab } : {},
  });
}

async function handleDelete(row: { code: string; name: string }) {
  const label = row.name ? `${row.name}（${row.code}）` : row.code;
  const hide = message.loading('正在检查关联记录…', 0);
  try {
    const impact = await getSchemeDeletionImpactApi(row.code);
    if (!impact.canDelete) {
      Modal.warning({
        title: `${label} 无法删除`,
        content: describeDeletionImpact(impact),
        okText: '知道了',
      });
      return;
    }
    Modal.confirm({
      title: '删除方案草稿',
      content: `${label} 无发布历史和关联记录。删除后无法恢复，确定删除吗？`,
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      async onOk() {
        await deleteSchemeApi(row.code);
        message.success('删除成功');
        onReload();
      },
    });
  } catch {
    message.error('无法检查删除影响，请稍后重试');
  } finally {
    hide();
  }
}

function selection(): SchemeListRow[] {
  return gridApi.grid.getCheckboxRecords();
}
function copy(row: SchemeListRow) {
  let newCode = '';
  Modal.confirm({
    title: '复制为新草稿',
    content: h('div', [
      h(
        'p',
        '只复制基础资料和标签，保留父方案关系。资源、清单和审核记录不复制。',
      ),
      h(Input, {
        placeholder: '请输入新方案编号',
        maxlength: 200,
        onChange: (e: Event) => {
          newCode = (e.target as HTMLInputElement).value.trim();
        },
      }),
    ]),
    async onOk() {
      if (!newCode || newCode === row.code) {
        message.warning('请填写不同的新编号');
        throw new Error('Invalid code');
      }
      await requestClient.post(
        `/v1/admin/schemes/${encodeURIComponent(row.code)}/copy`,
        { newCode, editRevision: row.editRevision },
      );
      message.success('草稿已创建');
      onReload();
      handleDetail(newCode, 'basic');
    },
  });
}
function archive(row: SchemeListRow) {
  if (row.publishStatus === 'published')
    return message.warning('请先下架，再归档');
  const action = row.archived ? '恢复' : '归档';
  Modal.confirm({
    title: `${action}方案 ${row.code}`,
    content: '保留资源、清单和历史引用。恢复后保持未发布，需重新审核。',
    async onOk() {
      await requestClient.post(
        `/v1/admin/schemes/${encodeURIComponent(row.code)}/archive`,
        { archived: !row.archived, editRevision: row.editRevision },
      );
      message.success(`已${action}`);
      onReload();
    },
  });
}
function onReload() {
  gridApi.reload();
}

onMounted(async () => {
  void fetchOptions();
  if (saved) {
    await nextTick();
    await gridApi.formApi.setValues(saved.filters);
    gridApi.formApi.setLatestSubmissionValues(saved.filters);
    await gridApi.query(saved.filters);
  }
});
</script>

<template>
  <Page auto-content-height>
    <template #title>
      <div class="flex flex-wrap gap-2">
        <Button
          v-for="key in quickKeys"
          :key="key"
          :type="quickFilter === key ? 'primary' : 'default'"
          :aria-pressed="quickFilter === key"
          @click="switchFilter(key)"
        >
          {{ quickLabels[key] }}
          <span class="ml-1 tabular-nums">{{ counts[key] ?? '—' }}</span>
        </Button>
      </div>
    </template>
    <Grid>
      <template #toolbar-actions>
        <div class="flex flex-wrap gap-2">
          <Bulk
            :selection="selection"
            :options="dictionaries"
            :labels="optionLabels"
            @done="onReload"
          />
          <ZipImport @done="onReload" />
          <Button v-access:code="['schemes.import']" @click="handleImport">
            批量导入
          </Button>
          <Button
            v-access:code="['schemes.create']"
            type="primary"
            @click="handleCreate"
          >
            新建方案
          </Button>
        </div>
      </template>

      <template #cover="{ row }">
        <span v-if="!canCover">无权限</span>
        <span v-else-if="row.coverFailed || brokenCovers.has(row.code)">加载失败</span>
        <Image
          v-else-if="row.coverUrl"
          :src="row.coverUrl"
          :width="84"
          :height="52"
          :alt="row.name"
          class="object-cover"
          @error="brokenCovers.add(row.code)"
        />
        <span v-else class="text-muted-foreground">暂无封面</span>
      </template>
      <template #scheme="{ row }">
        <button
          type="button"
          class="text-primary block max-w-full truncate hover:underline"
          @click="handleDetail(row.code)"
        >
          {{ row.name }}
        </button>
        <div class="text-muted-foreground truncate text-xs">{{ row.code }}</div>
      </template>
      <template #dimensions="{ row }">
        {{ row.lengthMm ?? '—' }} × {{ row.widthMm ?? '—' }} ×
        {{ row.heightMm ?? '—' }}
        <div class="text-muted-foreground text-xs">
          {{ row.areaM2 ?? '—' }} ㎡ · {{ row.openingCount ?? '—' }} 面开口
        </div>
      </template>
      <template #productSystem="{ row }">
        {{ optionLabels[row.productSystemId ?? ''] ?? '—' }}
      </template>
      <template #style="{ row }">{{ labels(row) }}</template>
      <template #updated="{ row }">
        {{ formatDateTime(row.updatedAt) }}
      </template>
      <template #created="{ row }">
        {{ formatDateTime(row.createdAt) }}
      </template>
      <template #bom="{ row }">
        <Button
          v-if="row.bomStatus"
          type="link"
          size="small"
          @click="handleDetail(row.code, 'checklist')"
        >
          {{ bomLabels[row.bomStatus as keyof typeof bomLabels] }}
        </Button>
        <span v-else>无权限</span>
      </template>
      <template #progress="{ row }">
        <button
          v-if="row.maintenanceStatus"
          type="button"
          @click="
            handleDetail(
              row.code,
              progressTab(
                row.maintenanceStatus,
                canBom,
                visibleResources.length > 0,
              ),
            )
          "
        >
          <Tag
            class="m-0"
            :color="
              row.canSelect
                ? 'green'
                : row.canPublish
                  ? 'blue'
                  : ['exception', 'rejected', 'abnormal'].includes(
                        row.maintenanceStatus,
                      )
                    ? 'red'
                    : 'default'
            "
          >
            {{
              progressLabels[
                row.maintenanceStatus as keyof typeof progressLabels
              ]
            }}
          </Tag>
          <div v-if="row.blockerCount" class="text-muted-foreground text-xs">
            {{ row.blockerCount }} 项待处理
          </div>
        </button>
        <span v-else>无权限</span>
      </template>
      <template #publishStatus="{ row }">
        <Tag v-if="row.archived">已归档</Tag>
        <Tag v-else-if="row.publishStatus === 'published'" color="green">
          已发布
        </Tag>
        <Tag v-else-if="row.publishStatus === 'unpublished'" color="orange">
          已下架
        </Tag>
        <Tag v-else color="default">草稿</Tag>
      </template>

      <template #verificationStatus="{ row }">
        <Tag v-if="row.verificationStatus === 'verified'" color="green">
          核验通过
        </Tag>
        <Tag v-else-if="row.verificationStatus === 'failed'" color="red">
          核验失败
        </Tag>
        <Tag v-else color="default">未核验</Tag>
      </template>

      <template #assetCounts="{ row }">
        <div v-if="row.assetCounts" class="grid grid-cols-3 gap-y-1 text-xs">
          <Tooltip
            v-for="item in assetItems(row)"
            :key="item.type"
            :title="item.description"
          >
            <button
              type="button"
              class="flex items-center gap-1 hover:underline"
              :aria-label="item.description"
              @click="handleDetail(row.code, resourceTab(item.type, canBom))"
            >
              <span
                aria-hidden="true"
                :class="
                  item.issue
                    ? 'icon-[lucide--circle-alert] text-orange-500'
                    : 'icon-[lucide--circle-check] text-green-600'
                "
              ></span>
              {{ item.label }} {{ item.count }}
            </button>
          </Tooltip>
        </div>
        <span v-else>无权限</span>
      </template>
      <template #latestReview="{ row }">
        <Button
          v-if="
            canCheck && ['review', 'ready', 'rejected'].includes(quickFilter)
          "
          size="small"
          type="link"
          @click="handleDetail(row.code, 'publish')"
        >
          查看审核
        </Button>
        <span v-if="!canCheck">无权限</span>
        <Tooltip
          v-else-if="row.latestReview"
          :title="
            row.latestReview.notes || formatDateTime(row.latestReview.createdAt)
          "
        >
          <span>V{{ row.latestReview.schemeRevision }} ·
            {{ row.latestReview.phase === 'overall' ? '整体' : '资产'
            }}{{ row.latestReview.decision === 'pass' ? '通过' : '驳回' }}
            <span class="text-muted-foreground block text-xs">{{
              formatDateTime(row.latestReview.createdAt)
            }}</span></span>
        </Tooltip>
        <span v-else>暂无审核</span>
      </template>
      <template #lastUnpublishReason="{ row }">
        {{
          row.lastUnpublishReason === null
            ? '无主动下架记录'
            : row.lastUnpublishReason || '未填写'
        }}
      </template>

      <template #action="{ row }">
        <Tooltip title="详情">
          <Button
            aria-label="详情"
            type="link"
            size="small"
            @click="handleDetail(row.code)"
          >
            <span class="icon-[lucide--eye]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
        <Tooltip title="复制为草稿">
          <Button
            v-access:code="['schemes.create']"
            aria-label="复制为草稿"
            type="link"
            size="small"
            @click="copy(row)"
          >
            <span class="icon-[lucide--copy]"></span>
          </Button>
        </Tooltip>
        <Tooltip :title="row.archived ? '恢复' : '归档'">
          <Button
            v-access:code="['schemes.delete']"
            :aria-label="row.archived ? '恢复' : '归档'"
            type="link"
            size="small"
            @click="archive(row)"
          >
            <span
              :class="
                row.archived
                  ? 'icon-[lucide--archive-restore]'
                  : 'icon-[lucide--archive]'
              "
            ></span>
          </Button>
        </Tooltip>
        <Tooltip v-if="!row.archived" title="编辑">
          <Button
            aria-label="编辑"
            v-access:code="['schemes.update']"
            type="link"
            size="small"
            @click="handleEdit(row)"
          >
            <span class="icon-[lucide--pencil]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
        <Tooltip v-if="!row.archived" title="快捷编辑">
          <Button
            aria-label="快捷编辑"
            v-access:code="['schemes.update']"
            type="link"
            size="small"
            @click="schemeFormModalRef?.open(row)"
          >
            <span class="icon-[lucide--square-pen]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
        <Tooltip v-if="!row.archived" title="删除">
          <Button
            aria-label="删除"
            v-access:code="['schemes.delete']"
            type="link"
            size="small"
            danger
            @click="handleDelete(row)"
          >
            <span class="icon-[lucide--trash-2]" aria-hidden="true"></span>
          </Button>
        </Tooltip>
      </template>
    </Grid>

    <SchemeFormModal
      ref="schemeFormModalRef"
      @created="handleDetail"
      @reload="onReload"
    />
    <SchemeImportModal ref="schemeImportModalRef" @reload="onReload" />
  </Page>
</template>
