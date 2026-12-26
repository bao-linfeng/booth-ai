<script setup lang="ts">
import type { Batch, Detail } from './import-history';

import type {
  ImportCommitResult,
  ImportPreviewResult,
  ImportPreviewRow,
} from '#/api/core/schemes';

import { computed, onBeforeUnmount, ref, watch } from 'vue';

import { useVbenModal } from '@vben/common-ui';
import { downloadFileFromBlob } from '@vben/utils';

import {
  Alert,
  Button,
  Descriptions,
  DescriptionsItem,
  message,
  Radio,
  RadioGroup,
  Tag,
  Upload,
} from 'ant-design-vue';

import { localGridProxy, useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  commitImportApi,
  downloadImportTemplateApi,
  previewImportApi,
} from '#/api/core/schemes';

import {
  formatImportSize,
  formatOpeningCount,
  formatPreviewRemaining,
  importDictionaryEntries,
  importRowNote,
  overwriteImpact,
  pendingDictionaryItems,
  previewRemainingMs,
} from '../import-preview';
import { batches, details, failureReport } from './import-history';

const emit = defineEmits(['reload']);
const history = ref<Batch[]>([]);
const page = ref(1);
const active = ref('');
const detail = ref<Detail>();
const retryOf = ref('');
const statusText = {
  pending: '待提交',
  committed: '已提交',
  expired: '已过期',
};

async function browse(next: number) {
  loading.value = true;
  try {
    const list = await batches(next);
    if (next > 1 && list.length === 0) {
      message.info('已到最后一页');
      return;
    }
    history.value = list;
    page.value = next;
    detail.value = undefined;
    step.value = 'history';
    modalApi.setState({ title: '方案导入记录', confirmText: '完成' });
  } finally {
    loading.value = false;
  }
}
async function inspect(id: string) {
  loading.value = true;
  try {
    detail.value = await details(id);
    active.value = id;
  } finally {
    loading.value = false;
  }
}

type Step = 'history' | 'preview' | 'result' | 'upload';

const step = ref<Step>('upload');
const selectedFile = ref<File | null>(null);
const loading = ref(false);
const previewResult = ref<ImportPreviewResult | null>(null);
const commitResult = ref<ImportCommitResult | null>(null);
const duplicateStrategy = ref<'skip' | 'update'>('update');
const templateLoading = ref(false);

// 预览有效期倒计时：服务端以 expiresAt 为准，提交时返回 IMPORT_PREVIEW_EXPIRED 也视为过期
const now = ref(Date.now());
const expiredByServer = ref(false);
let clock: ReturnType<typeof setInterval> | undefined;

function stopClock() {
  if (clock !== undefined) clearInterval(clock);
  clock = undefined;
}

function startClock() {
  stopClock();
  now.value = Date.now();
  clock = setInterval(() => {
    now.value = Date.now();
  }, 15_000);
}

onBeforeUnmount(stopClock);

const remainingMs = computed(() =>
  previewResult.value
    ? previewRemainingMs(previewResult.value.expiresAt, now.value)
    : 0,
);
const impact = computed(() => overwriteImpact(previewResult.value?.rows ?? []));
const newDictionaryItems = computed(() =>
  pendingDictionaryItems(
    previewResult.value?.rows ?? [],
    duplicateStrategy.value === 'update',
  ),
);

const previewExpired = computed(
  () =>
    step.value === 'preview' &&
    (expiredByServer.value || remainingMs.value === 0),
);

const [Modal, modalApi] = useVbenModal({
  onConfirm: async () => {
    if (step.value === 'upload') {
      await doPreview();
    } else if (step.value === 'preview') {
      await doCommit();
    } else {
      modalApi.close();
    }
  },
  onCancel: () => {
    modalApi.close();
  },
  onClosed: stopClock,
});

watch(previewExpired, (expired) => {
  modalApi.setState({ confirmDisabled: expired });
});

function getConfirmText() {
  if (step.value === 'upload') return '下一步：预览';
  if (step.value === 'preview') return '确认导入';
  return '完成';
}

function errorReason(error: unknown): string | undefined {
  return (error as { response?: { data?: { error?: { reason?: string } } } })
    ?.response?.data?.error?.reason;
}

async function doPreview() {
  if (!selectedFile.value) {
    message.warning('请先选择文件');
    return;
  }
  loading.value = true;
  modalApi.setState({ confirmLoading: true });
  try {
    const res = await previewImportApi(
      selectedFile.value,
      retryOf.value || undefined,
    );
    previewResult.value = res;
    expiredByServer.value = false;
    step.value = 'preview';
    startClock();
    modalApi.setState({
      title: '批量导入方案 — 预览确认',
      confirmText: getConfirmText(),
    });
  } catch {
    // 解析失败、表头不一致、超限、权限等错误已由请求拦截器按 reason 提示
  } finally {
    loading.value = false;
    modalApi.setState({ confirmLoading: false });
  }
}

async function doCommit() {
  if (!previewResult.value) return;
  if (previewExpired.value) {
    message.warning('预览已过期，请重新预览后再导入');
    return;
  }
  loading.value = true;
  modalApi.setState({ confirmLoading: true });
  try {
    const res = await commitImportApi(
      previewResult.value.importId,
      duplicateStrategy.value,
    );
    commitResult.value = res;
    step.value = 'result';
    stopClock();
    modalApi.setState({
      title: '批量导入方案 — 导入结果',
      confirmText: getConfirmText(),
      cancelText: '关闭',
    });
    emit('reload');
  } catch (error: unknown) {
    // 失败原因已由请求拦截器提示；预览过期时切换到重新预览入口
    if (errorReason(error) === 'IMPORT_PREVIEW_EXPIRED') {
      expiredByServer.value = true;
    }
  } finally {
    loading.value = false;
    modalApi.setState({ confirmLoading: false });
  }
}

const open = (id = '') => {
  retryOf.value = id;
  detail.value = undefined;
  step.value = 'upload';
  selectedFile.value = null;
  previewResult.value = null;
  commitResult.value = null;
  duplicateStrategy.value = 'update';
  expiredByServer.value = false;
  stopClock();
  modalApi.open();
  modalApi.setState({
    title: '批量导入方案',
    confirmText: getConfirmText(),
    cancelText: '取消',
  });
};

async function downloadTemplate() {
  templateLoading.value = true;
  try {
    const blob = await downloadImportTemplateApi();
    downloadFileFromBlob({ source: blob, fileName: '方案导入模板.xlsx' });
  } finally {
    templateLoading.value = false;
  }
}

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20MB

const beforeUpload = (file: File) => {
  if (file.size > MAX_FILE_SIZE) {
    message.warning(
      `文件过大（${(file.size / 1024 / 1024).toFixed(1)} MB），请上传 20MB 以内的 .xlsx 文件`,
    );
    return false;
  }
  selectedFile.value = file;
  return false;
};

function exportFailedRows() {
  const failures =
    step.value === 'history'
      ? detail.value?.failed
      : commitResult.value?.failed;
  if (!failures?.length) return;
  const content = failureReport(failures);
  const blob = new Blob([`\uFEFF${content}`], {
    type: 'text/tab-separated-values;charset=utf-8',
  });
  downloadFileFromBlob({ source: blob, fileName: '导入失败行.tsv' });
}

const previewStatus = {
  valid: { color: 'green', label: '新增' },
  duplicate: { color: 'blue', label: '有变更' },
  unchanged: { color: 'default', label: '无需更新' },
  error: { color: 'red', label: '错误' },
};
const [PreviewGrid] = useVbenVxeGrid<ImportPreviewRow>({
  gridClass: 'p-0',
  gridOptions: {
    maxHeight: 320,
    rowConfig: { keyField: 'rowId' },
    pagerConfig: { enabled: true, pageSize: 10 },
    proxyConfig: localGridProxy(() => previewResult.value?.rows ?? []),
    expandConfig: {
      visibleMethod: ({ row }: { row: ImportPreviewRow }) => !!row.data,
    },
    columns: [
      { type: 'expand', width: 42, slots: { content: 'expanded' } },
      { title: '工作表', field: 'sheetName', width: 100 },
      { title: '行号', field: 'rowNumber', width: 60 },
      { title: '方案编号', field: 'code', width: 130 },
      { title: '方案名称', field: 'name', width: 150 },
      {
        title: '尺寸（长×宽×高）',
        width: 150,
        formatter: ({ row }: { row: ImportPreviewRow }) =>
          formatImportSize(row.data),
      },
      {
        title: '状态',
        field: 'status',
        width: 86,
        slots: { default: 'status' },
      },
      {
        title: '说明',
        minWidth: 140,
        formatter: ({ row }: { row: ImportPreviewRow }) => importRowNote(row),
      },
    ],
  },
});
const [HistoryGrid] = useVbenVxeGrid<Batch>({
  gridClass: 'p-0',
  gridOptions: {
    rowConfig: { keyField: 'id' },
    pagerConfig: { enabled: false },
    showOverflow: false,
    columns: [
      { title: '文件 / 批次', slots: { default: 'file' }, minWidth: 210 },
      { title: '操作人', field: 'operator' },
      { title: '预览 / 提交时间', slots: { default: 'time' }, minWidth: 155 },
      { title: '状态', slots: { default: 'state' } },
      {
        title: '新增 / 更新 / 失败',
        slots: { default: 'counts' },
        minWidth: 145,
      },
    ],
  },
});
const errorColumns = [
  { title: '工作表', field: 'sheetName', width: 120 },
  { title: '行号', field: 'rowNumber', width: 70 },
  { title: '方案编号', field: 'code', width: 140 },
  { title: '失败原因', field: 'reason' },
];
const [FailureGrid] = useVbenVxeGrid<Detail['failed'][number]>({
  gridClass: 'p-0',
  gridOptions: {
    columns: errorColumns,
    showOverflow: false,
    rowConfig: { keyField: 'rowId' },
    pagerConfig: { enabled: true, pageSize: 10 },
    proxyConfig: localGridProxy(() => detail.value?.failed ?? []),
  },
});
const [ResultGrid] = useVbenVxeGrid<Detail['failed'][number]>({
  gridClass: 'p-0',
  gridOptions: {
    columns: errorColumns,
    showOverflow: false,
    rowConfig: { keyField: 'rowId' },
    pagerConfig: { enabled: false },
  },
});

defineExpose({ open });
</script>

<template>
  <Modal class="w-200">
    <template v-if="step === 'history'">
      <div class="mb-3 flex gap-2">
        <Button :disabled="loading" @click="open()">返回上传</Button>
        <Button :disabled="loading || page === 1" @click="browse(page - 1)">
          上一页
        </Button>
        <span>第 {{ page }} 页</span>
        <Button
          :disabled="loading || history.length < 10"
          @click="browse(page + 1)"
        >
          下一页
        </Button>
      </div>
      <HistoryGrid v-loading="loading" :table-data="history">
        <template #file="{ row: record }">
          <Button type="link" size="small" @click="inspect(record.id)">
            {{ record.filename }}
          </Button>
          <div class="text-xs">{{ record.id }}</div>
          <div v-if="record.retryOf" class="text-xs">
            重试自 {{ record.retryOf }}
          </div>
        </template>
        <template #time="{ row: record }">
          {{ new Date(record.createdAt).toLocaleString() }}
          <div v-if="record.committedAt">
            {{ new Date(record.committedAt).toLocaleString() }}
          </div>
        </template>
        <template #state="{ row: record }">
          {{ statusText[record.status as Batch['status']] }}
        </template>
        <template #counts="{ row: record }">
          {{ record.created }} / {{ record.updated }} /
          {{ record.failed }}
        </template>
      </HistoryGrid>
      <section v-if="detail" class="mt-4">
        <h3>批次 {{ active }}</h3>
        <div v-if="detail.codes" class="max-h-36 overflow-auto">
          已写入 {{ detail.codes.length }} 套
          <RouterLink
            v-for="code in detail.codes"
            :key="code"
            class="mx-2 text-primary"
            :to="{ name: 'SchemeDetail', params: { code } }"
            target="_blank"
          >
            {{ code }}
          </RouterLink>
        </div>
        <div v-else>
          {{
            detail.status === 'committed'
              ? '历史批次无逐行写入记录'
              : '尚未写入'
          }}
        </div>
        <template v-if="detail.failed.length">
          <Button size="small" @click="exportFailedRows">导出失败行</Button>
          <Button
            v-if="detail.codes"
            size="small"
            type="primary"
            @click="open(active)"
          >
            修正重试
          </Button>
          <FailureGrid :key="active" />
        </template>
      </section>
    </template>
    <template v-if="step === 'upload'">
      <Alert
        type="info"
        class="mb-4"
        message="上传说明"
        description="请使用标准模板（.xlsx）填写，每个数据工作表第 1 行为表头且列顺序须与模板一致，从第 2 行开始为数据行（名称含“说明”“选项”的工作表不导入），单次最多 10 个数据工作表、2000 行。方案编号（B列）和方案名称（C列）为必填项。确认导入后会按写入的方案自动补齐开口面数和方案尺寸字典；产品体系、风格、适用行业、预算档位、功能分区、关键特征填写字典中没有的名称时，会自动新建对应字典项。"
        show-icon
      />
      <Alert
        v-if="retryOf"
        type="warning"
        :message="`重试批次 ${retryOf}`"
        description="请在原工作簿中修正所有失败行，保留工作表名与行号。仅处理失败位置，方案编号不能与已写入项重复。"
      />
      <div class="mb-3 flex justify-end">
        <Button type="link" size="small" :loading="loading" @click="browse(1)">
          导入记录
        </Button>
        <Button
          type="link"
          size="small"
          :loading="templateLoading"
          @click="downloadTemplate"
        >
          <span class="icon-[ant-design--download-outlined] mr-1"></span>
          下载标准导入模板
        </Button>
      </div>
      <Upload.Dragger
        :before-upload="beforeUpload"
        accept=".xlsx"
        :max-count="1"
        :show-upload-list="false"
        class="mb-4"
      >
        <p class="ant-upload-drag-icon">
          <span
            class="icon-[ant-design--inbox-outlined] text-4xl text-blue-400"
          ></span>
        </p>
        <p class="ant-upload-text">点击或拖拽文件到此区域上传</p>
        <p class="ant-upload-hint text-gray-400">仅支持 .xlsx 格式</p>
      </Upload.Dragger>
      <div
        v-if="selectedFile"
        class="bg-muted/50 text-foreground flex items-center gap-2 rounded border border-border px-3 py-2"
      >
        <span
          class="icon-[ant-design--file-excel-outlined] text-green-500"
        ></span>
        <span class="text-sm">{{ selectedFile.name }}</span>
      </div>
    </template>

    <!-- 步骤2：预览 -->
    <template v-else-if="step === 'preview' && previewResult">
      <Alert v-if="previewExpired" type="warning" class="mb-4" show-icon>
        <template #message>
          预览已过期，文件内容需重新校验后才能导入。
          <Button
            type="link"
            size="small"
            :loading="loading"
            @click="doPreview"
          >
            重新预览
          </Button>
        </template>
      </Alert>
      <div v-else class="text-muted-foreground mb-2 text-right text-xs">
        预览有效期 1 小时，{{ formatPreviewRemaining(remainingMs) }}
      </div>

      <Descriptions bordered size="small" :column="5" class="mb-4">
        <DescriptionsItem label="总行数">
          {{ previewResult.summary.total }}
        </DescriptionsItem>
        <DescriptionsItem label="新增">
          <span class="text-green-600 font-medium">{{
            previewResult.summary.valid
          }}</span>
        </DescriptionsItem>
        <DescriptionsItem label="有变更">
          <span class="text-blue-600 font-medium">{{
            previewResult.summary.duplicate
          }}</span>
        </DescriptionsItem>
        <DescriptionsItem label="无需更新">
          {{ previewResult.summary.unchanged }}
        </DescriptionsItem>
        <DescriptionsItem label="错误">
          <span class="text-red-500 font-medium">{{
            previewResult.summary.error
          }}</span>
        </DescriptionsItem>
      </Descriptions>

      <div
        v-if="previewResult.summary.duplicate > 0"
        class="bg-muted/50 text-foreground mb-4 rounded border border-border px-4 py-3"
      >
        <div class="mb-2 text-sm font-medium">
          已存在且有变更的方案（{{ impact.updates }} 个）处理策略：
        </div>
        <RadioGroup v-model:value="duplicateStrategy">
          <Radio value="update">覆盖更新（用文件内容更新已有方案）</Radio>
          <Radio value="skip">跳过（保留已有方案不变）</Radio>
        </RadioGroup>
        <Alert
          v-if="duplicateStrategy === 'update'"
          :type="
            impact.unpublish > 0 || impact.clearing > 0 ? 'warning' : 'info'
          "
          class="mt-3"
          show-icon
        >
          <template #message>
            <div>
              将覆盖 {{ impact.updates }} 个已有方案，仅写入有变化的字段。
            </div>
            <div v-if="impact.unpublish > 0">
              其中
              {{ impact.unpublish }}
              个已发布方案将退回草稿，需重新核验并通过整体审核后才能再次发布（仅改备注的不受影响）。
            </div>
            <div v-if="impact.clearing > 0">
              {{ impact.clearing }}
              个方案的部分字段在文件中为空，覆盖后原值将被清空，具体见“说明”列。
            </div>
          </template>
        </Alert>
      </div>

      <Alert
        v-if="newDictionaryItems.length > 0"
        type="info"
        class="mb-4"
        show-icon
        message="以下名称在字典中不存在，确认导入后将自动新建字典项（请核对是否有错别字）："
      >
        <template #description>
          <div
            v-for="entry in newDictionaryItems"
            :key="entry.label"
            class="mt-1"
          >
            <span class="mr-2">{{ entry.label }}：</span>
            <Tag v-for="value in entry.values" :key="value" color="purple">
              {{ value }}
            </Tag>
          </div>
        </template>
      </Alert>

      <PreviewGrid>
        <template #status="{ row }">
          <Tag
            :color="
              previewStatus[row.status as ImportPreviewRow['status']].color
            "
          >
            {{ previewStatus[row.status as ImportPreviewRow['status']].label }}
          </Tag>
        </template>
        <template #expanded="{ row: record }">
          <Descriptions size="small" :column="3">
            <DescriptionsItem label="母方案">
              {{ record.data?.parentCode ?? '—' }}
            </DescriptionsItem>
            <DescriptionsItem label="尺寸">
              {{ formatImportSize(record.data) }}
            </DescriptionsItem>
            <DescriptionsItem label="开口">
              {{ formatOpeningCount(record.data?.openingCount) }}
            </DescriptionsItem>
            <DescriptionsItem
              v-for="entry in importDictionaryEntries(record)"
              :key="entry.label"
              :label="entry.label"
            >
              <Tag
                v-for="value in entry.values"
                :key="value.text"
                :color="value.isNew ? 'purple' : undefined"
              >
                {{ value.text }}{{ value.isNew ? '（新建）' : '' }}
              </Tag>
            </DescriptionsItem>
          </Descriptions>
        </template>
      </PreviewGrid>
    </template>

    <!-- 步骤3：结果 -->
    <template v-else-if="step === 'result' && commitResult">
      <Descriptions bordered size="small" :column="3" class="mb-4">
        <DescriptionsItem label="新增">
          <span class="text-green-600 font-medium">{{ commitResult.created }} 条</span>
        </DescriptionsItem>
        <DescriptionsItem label="更新">
          <span class="text-blue-600 font-medium">{{ commitResult.updated }} 条</span>
        </DescriptionsItem>
        <DescriptionsItem label="无需更新">
          {{ commitResult.unchanged ?? 0 }} 条
        </DescriptionsItem>
        <DescriptionsItem label="失败">
          <span class="text-red-500 font-medium">{{ commitResult.failed.length }} 条</span>
        </DescriptionsItem>
        <DescriptionsItem label="新增字典项">
          <span class="text-purple-600 font-medium">{{ commitResult.dictionaryItemsCreated }} 条</span>
        </DescriptionsItem>
      </Descriptions>
      <ResultGrid
        v-if="commitResult.failed.length > 0"
        :table-data="commitResult.failed"
      >
        <template #toolbar-actions>
          <div class="flex items-center justify-between">
            <span class="text-red-500 font-medium">失败明细</span><Button
              v-if="previewResult"
              size="small"
              @click="open(previewResult.importId)"
            >
              修正重试
            </Button>
            <Button size="small" @click="exportFailedRows">
              <span class="icon-[ant-design--download-outlined] mr-1"></span>
              导出失败行
            </Button>
          </div>
        </template>
      </ResultGrid>
    </template>
  </Modal>
</template>
