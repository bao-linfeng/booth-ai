<script setup lang="ts">
import type { Reference } from './design-review';

import type {
  BomItem,
  ProjectDetail,
  Quotation,
  QuotationInput,
  QuotationItem,
  QuotationRevisionSummary,
} from '#/api/core/projects';

import { computed, nextTick, ref, watch } from 'vue';

import { useAccess } from '@vben/access';
import { useVbenModal } from '@vben/common-ui';
import { cloneDeep, downloadFileFromBlob, formatDateTime } from '@vben/utils';

import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  message,
  Select,
  Tag,
  Tooltip,
} from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { localGridProxy, useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  quotationApi,
  quotationDownloadApi,
  quotationRevisionsApi,
  saveQuotationApi,
} from '#/api/core/projects';
import { randomUuid } from '#/utils/random-uuid';

import {
  canAdopt,
  quotationValidityIssue,
  referenceText,
  reviewQuotationRows,
} from './design-review';
import {
  failureReason,
  operationFailureMessage,
  quotationGaps,
  scopeLabels,
  terminalStatuses,
  validationIssueText,
} from './presentation';
import { deliveryLabel } from './quotation-delivery';
import {
  currencyScales,
  isDecimal,
  isQuantity,
  lineAmount,
  quotationTotal,
} from './quotation-math';

const props = defineProps<{ project: ProjectDetail }>();
const emit = defineEmits<{ reload: [] }>();
const commonTimeZones = [
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Singapore',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'America/New_York',
  'America/Los_Angeles',
  'UTC',
];
/** 有效期时区：常用时区置顶，其余按 IANA 名称排序 */
function timeZoneOptions() {
  let all: string[] = [];
  try {
    all = Intl.supportedValuesOf('timeZone');
  } catch {
    // 不支持枚举时只提供常用时区
  }
  return [
    ...commonTimeZones,
    ...all.filter((zone) => !commonTimeZones.includes(zone)),
  ].map((zone) => ({ value: zone, label: zone }));
}

const { hasAccessByCodes } = useAccess();
const canEdit = computed(() => hasAccessByCodes(['projects.quotation']));
const items = ref<QuotationItem[]>([]);
const designQuote = computed(() => props.project.sourceType === 'design_quote');
const frozenItems = computed(() => props.project.materials.bom?.items ?? []);
const sources = computed(
  () => new Map(frozenItems.value.map((row) => [row.id, row])),
);
const partial = ref(false);
const exclusions = ref('');
const gaps = computed(() => quotationGaps(props.project, items.value));
const requestedScope = computed(() =>
  props.project.request.scopeCodes
    ?.map((code) => scopeLabels[code] ?? code)
    .join('、'),
);
const rowReview = computed(() =>
  reviewQuotationRows(
    props.project,
    items.value,
    sources.value,
    currency.value,
    basis.value,
  ),
);
const validUntil = ref('');
const validityTimeZone = ref('');
function sendIssues() {
  const issues = [...rowReview.value.issues];
  if (!partial.value) issues.push(...gaps.value);
  else if (!exclusions.value.trim()) issues.push('分项报价须填写不包含范围');
  const validityIssue = quotationValidityIssue(
    validUntil.value,
    validityTimeZone.value,
  );
  if (validityIssue) issues.push(validityIssue);
  return issues;
}
const reviewIssues = computed(sendIssues);
const displayed = ref<null | Quotation>(null);
const baseRevision = ref(0);
const baseProjectRevision = ref(0);
const saving = ref(false);
const dirty = ref(false);
const viewingHistory = ref(false);
const history = ref<number>();
/** 全部修订（倒序），用于历史修订下拉 */
const revisions = ref<QuotationRevisionSummary[]>([]);
const currency = ref('CNY');
const basis = ref('excluded');
const latest = ref<Map<string, Reference> | null>(null);
/** 保存时遇到修订冲突：草稿保留，可载入最新修订号后再保存 */
const conflict = ref('');
let adoptLatest = false;
let requestKey = '';
let fingerprint = '';
let initializing = false;
const terminal = computed(() =>
  terminalStatuses.includes(props.project.status),
);
/** 保存并发送报价：需同时有报价与跟进权限 */
const canSend = computed(
  () => canEdit.value && hasAccessByCodes(['projects.follow-up']),
);
/** 报价邮件发到客户联系邮箱 */
const recipient = computed(() => props.project.request.contact.email?.trim());
const [SendModal, sendDialog] = useVbenModal({
  onConfirm: confirmSend,
  confirmText: '保存并发送',
  title: '保存并发送报价',
});
let sendEmail = false;
const unassigned = computed(() => !props.project.assigneeAdminId);
/** 终态或待分配项目不能保存报价 */
const locked = computed(() => terminal.value || unassigned.value);
function syncReviewValues(values: Record<string, unknown>) {
  partial.value = values.scopeMode === 'partial';
  exclusions.value = String(values.exclusions ?? '');
  validUntil.value = String(values.validUntil ?? '');
  validityTimeZone.value = String(values.validityTimeZone ?? '');
  if (typeof values.currency === 'string') currency.value = values.currency;
  if (typeof values.priceBasis === 'string') basis.value = values.priceBasis;
}
const [Form, formApi] = useVbenForm({
  showDefaultActions: false,
  wrapperClass: 'grid-cols-2',
  handleValuesChange: (values) => {
    syncReviewValues(values);
    if (!initializing) dirty.value = true;
  },
  handleSubmit: async (values: Record<string, unknown>) => {
    if (!canEdit.value || saving.value || locked.value || viewingHistory.value)
      return;
    if (sendEmail && (!canSend.value || !recipient.value)) return;
    syncReviewValues(values);
    const issue = sendEmail ? sendIssues()[0] : rowReview.value.draftIssue;
    if (issue) {
      message.error(issue);
      return;
    }
    const payload: QuotationInput = {
      expectedRevision: baseProjectRevision.value,
      expectedQuotationRevision: baseRevision.value,
      requestKey: '',
      scopeMode: values.scopeMode === 'partial' ? 'partial' : 'full',
      currency: String(values.currency),
      priceBasis: values.priceBasis as QuotationInput['priceBasis'],
      validUntil: String(values.validUntil),
      validityTimeZone: String(values.validityTimeZone),
      terms: String(values.terms ?? ''),
      inclusions: String(values.inclusions ?? ''),
      exclusions: String(values.exclusions ?? ''),
      changeReason: String(values.changeReason ?? ''),
      items: items.value.map(({ lineAmount: _amount, ...item }) => ({
        ...item,
        unitPrice: item.unitPrice === '' ? null : item.unitPrice,
      })),
      ...(sendEmail ? { sendEmail } : {}),
    };
    const next = JSON.stringify(payload);
    if (next !== fingerprint) {
      requestKey = randomUuid();
      fingerprint = next;
    }
    payload.requestKey = requestKey;
    saving.value = true;
    conflict.value = '';
    try {
      const result = await saveQuotationApi(props.project.projectId, payload);
      displayed.value = result.quotation;
      baseRevision.value = result.quotation.revision;
      baseProjectRevision.value = result.projectRevision;
      dirty.value = false;
      message.success(
        payload.sendEmail
          ? '报价修订已保存，报价邮件已进入发送队列。请刷新项目查看发送结果。'
          : '报价修订已保存，项目状态未自动变更',
      );
      emit('reload');
    } catch (error) {
      const reason = failureReason(error);
      if (
        reason === 'PROJECT_REVISION_CHANGED' ||
        reason === 'QUOTATION_REVISION_CHANGED'
      )
        conflict.value = operationFailureMessage(error);
      // 其他业务原因由请求拦截器统一提示；没有原因时结果未确认
      else if (!reason)
        message.error(
          '报价保存未确认，草稿已保留。请先检查项目最新修订再比较，避免覆盖其他人的修改。',
        );
    } finally {
      saving.value = false;
    }
  },
  schema: [
    {
      component: 'Select',
      fieldName: 'currency',
      label: '报价币种',
      rules: 'required',
      componentProps: {
        options: ['CNY', 'USD', 'EUR', 'GBP', 'HKD', 'JPY', 'KRW', 'KWD'].map(
          (value) => ({ value, label: value }),
        ),
      },
    },
    {
      component: 'Select',
      fieldName: 'priceBasis',
      label: '税费口径',
      rules: 'required',
      componentProps: {
        options: [
          { value: 'included', label: '含税' },
          { value: 'excluded', label: '不含税' },
          { value: 'not_applicable', label: '不适用' },
        ],
      },
    },
    {
      component: 'DatePicker',
      fieldName: 'validUntil',
      label: '有效期',
      rules: 'required',
      componentProps: { valueFormat: 'YYYY-MM-DD' },
    },
    {
      component: 'Select',
      fieldName: 'validityTimeZone',
      label: '有效期时区',
      rules: 'selectRequired',
      componentProps: {
        options: timeZoneOptions(),
        optionFilterProp: 'label',
        showSearch: true,
      },
    },
    {
      component: 'Select',
      fieldName: 'scopeMode',
      label: '报价范围',
      rules: 'selectRequired',
      componentProps: {
        options: [
          { value: 'full', label: '完整报价' },
          { value: 'partial', label: '分项报价' },
        ],
      },
    },
    {
      component: 'Textarea',
      fieldName: 'inclusions',
      label: '包含范围',
      componentProps: { rows: 2, maxlength: 5000 },
    },
    {
      component: 'Textarea',
      fieldName: 'exclusions',
      label: '不包含范围',
      componentProps: { rows: 2, maxlength: 5000 },
    },
    {
      component: 'Textarea',
      fieldName: 'terms',
      label: '客户可见条款 / 税费说明',
      componentProps: { rows: 2, maxlength: 5000 },
    },
    {
      component: 'Textarea',
      fieldName: 'changeReason',
      label: '本次修订原因（内部）',
      rules: 'required',
      componentProps: { rows: 2, maxlength: 2000 },
    },
  ],
});
watch(
  [canEdit, locked, viewingHistory, saving],
  () =>
    formApi.setState({
      commonConfig: {
        disabled:
          !canEdit.value ||
          locked.value ||
          viewingHistory.value ||
          saving.value,
      },
    }),
  { immediate: true },
);
const scale = computed(() => currencyScales[currency.value] ?? 2);
/** 编辑中的行金额（与服务端相同的 HALF_UP 算法），保存后以服务端结果为准 */
const liveAmounts = computed(() =>
  items.value.map((item) =>
    lineAmount(item.quantity, item.unitPrice, scale.value),
  ),
);
const liveTotal = computed(() =>
  quotationTotal(liveAmounts.value, scale.value),
);
const blankPrice = (item: QuotationItem) =>
  item.unitPrice === null || item.unitPrice === '';
const quantityInvalid = (item: QuotationItem) => !isQuantity(item.quantity);
const priceInvalid = (item: QuotationItem) =>
  !blankPrice(item) && !isDecimal(item.unitPrice);
const issueTexts = computed(() =>
  (displayed.value?.validationIssues ?? []).map((issue) =>
    validationIssueText(issue, displayed.value?.items ?? [], frozenItems.value),
  ),
);
function rowClass(record: QuotationItem) {
  return blankPrice(record) ? 'quotation-row-missing' : '';
}
const revisionOptions = computed(() =>
  revisions.value.map((revision) => ({
    value: revision.revision,
    label: `r${revision.revision} · ${deliveryLabel(revision.deliveryStatus, revision.deliveryErrorCode)} · ${revision.completeness === 'ready' ? '已核齐' : '待补'} · ${
      revision.totalAmount === null
        ? '待补价格'
        : `${revision.currency} ${revision.totalAmount}`
    } · ${revision.createdByName ?? '—'} ${formatDateTime(revision.createdAt)}`,
  })),
);
async function loadRevisions(project: ProjectDetail) {
  if (!project.quotation) {
    revisions.value = [];
    return;
  }
  try {
    const result = await quotationRevisionsApi(project.projectId);
    if (project === props.project) revisions.value = result;
  } catch {
    // 同项目保留上次加载的历史，错误由请求拦截器提示。
  }
}
/** 修订冲突后载入最新：刷新项目并改用最新修订号，草稿保留 */
function loadLatest() {
  adoptLatest = true;
  emit('reload');
}
function openSendDialog() {
  const issue = sendIssues()[0];
  if (issue) {
    message.error(issue);
    return;
  }
  sendDialog.open();
}
/** 在同一次保存中放入邮件发送队列：修订不完整或已过有效期时整体失败，修订不保存 */
async function confirmSend() {
  sendDialog.close();
  sendEmail = true;
  try {
    await formApi.validateAndSubmitForm();
  } finally {
    sendEmail = false;
  }
}
async function initialize(quotation: null | Quotation, historyMode = false) {
  latest.value = null;
  initializing = true;
  displayed.value = quotation;
  viewingHistory.value = historyMode;
  baseRevision.value = props.project.quotation?.revision ?? 0;
  baseProjectRevision.value = props.project.revision;
  items.value = quotation ? cloneDeep(quotation.items) : [];
  await formApi.reset();
  await formApi.setValues(
    quotation
      ? {
          ...quotation,
          scopeMode: quotation.scopeMode ?? (historyMode ? undefined : 'full'),
        }
      : {
          scopeMode: 'full',
          currency: props.project.request.materialBudget?.currency ?? 'CNY',
          priceBasis: 'excluded',
          validUntil: new Date(Date.now() + 30 * 86_400_000)
            .toISOString()
            .slice(0, 10),
          validityTimeZone: 'Asia/Shanghai',
          terms: '',
          inclusions: '',
          exclusions: '',
          changeReason: '',
        },
  );
  await nextTick();
  dirty.value = false;
  initializing = false;
}
watch(
  () => props.project,
  (project, previous) => {
    void loadRevisions(project);
    if (previous && previous.projectId !== project.projectId) {
      revisions.value = [];
      history.value = undefined;
      adoptLatest = false;
      sendDialog.close();
      void discardDraft();
      return;
    }
    if (adoptLatest) {
      adoptLatest = false;
      conflict.value = '';
      baseRevision.value = props.project.quotation?.revision ?? 0;
      baseProjectRevision.value = props.project.revision;
      message.info(
        '已载入最新修订号，草稿已保留；可在历史修订中核对他人的修改后再保存。',
      );
      return;
    }
    if (!dirty.value && !viewingHistory.value)
      void initialize(props.project.quotation);
  },
  { immediate: true },
);
const [ReplaceModal, replaceDialog] = useVbenModal({
  title: '覆盖当前报价行',
  confirmText: '确认覆盖',
  onConfirm: () => {
    replaceDialog.close();
    importBom();
  },
});
function copyBom() {
  if (items.value.length > 0) replaceDialog.open();
  else importBom();
}
function importBom() {
  if (
    !canEdit.value ||
    saving.value ||
    locked.value ||
    viewingHistory.value ||
    frozenItems.value.length === 0
  )
    return;
  items.value = frozenItems.value.map((item) => ({
    ...(designQuote.value ? { measurementConfirmed: false } : {}),
    clientLineId: randomUuid(),
    kind: 'material',
    bomItemId: item.id,
    name: item.productName,
    model: item.productModel ?? '',
    specificationMm: item.specificationMm ?? '',
    quantity: item.quantity,
    pricingUnit: item.pricingUnit,
    unitPrice: null,
    erpCode: item.erpCode ?? '',
  }));
  dirty.value = true;
}
function add() {
  items.value.push({
    clientLineId: randomUuid(),
    kind: 'other',
    name: '',
    quantity: '1',
    pricingUnit: '项',
    unitPrice: null,
  });
  dirty.value = true;
}
async function loadHistory(revision: unknown) {
  if (typeof revision !== 'number') return;
  if (dirty.value) {
    history.value = undefined;
    message.info('请先保存草稿，或点「放弃草稿」后再查看历史修订。');
    return;
  }
  history.value = revision;
  const projectId = props.project.projectId;
  const result = await quotationApi(projectId, revision);
  if (projectId !== props.project.projectId || history.value !== revision)
    return;
  await initialize(result.quotation, true);
}
/** 放弃草稿：丢弃未保存的修改，回到当前修订 */
async function discardDraft() {
  requestKey = '';
  fingerprint = '';
  conflict.value = '';
  await initialize(props.project.quotation);
}
/** 回到当前：退出历史查看 */
async function backToCurrent() {
  history.value = undefined;
  await initialize(props.project.quotation);
}
async function download() {
  if (!displayed.value) return;
  const blob = await quotationDownloadApi(
    props.project.projectId,
    displayed.value.revision,
  );
  downloadFileFromBlob({
    source: blob,
    fileName: `${props.project.projectNo}-报价-r${displayed.value.revision}.xlsx`,
  });
}
type TextField =
  | 'differenceReason'
  | 'erpCode'
  | 'model'
  | 'name'
  | 'notes'
  | 'pricingUnit'
  | 'specificationMm';
function isTextField(field: string): field is TextField {
  return [
    'differenceReason',
    'erpCode',
    'model',
    'name',
    'notes',
    'pricingUnit',
    'specificationMm',
  ].includes(field);
}
function updateNumber(record: QuotationItem, field: string, value: string) {
  if (field === 'quantity' || field === 'unitPrice') record[field] = value;
  if (field === 'quantity') resetMeasurement(record);
}
function resetMeasurement(record: QuotationItem) {
  if (designQuote.value && record.kind === 'material')
    record.measurementConfirmed = false;
}
const loadingPrices = ref(false);
function systemId(row: BomItem) {
  return designQuote.value
    ? props.project.designSnapshot?.productSystemId
    : row.productSystemId;
}
const comparable = computed(() =>
  frozenItems.value.some((row) => row.sku && systemId(row)),
);
async function comparePrices() {
  if (
    !canEdit.value ||
    viewingHistory.value ||
    locked.value ||
    saving.value ||
    loadingPrices.value
  )
    return;
  const project = props.project;
  const matches = new Map<string, Reference>();
  loadingPrices.value = true;
  latest.value = null;
  try {
    const { listSelectableMaterials } =
      await import('#/api/core/design/promotion');
    const systems = new Set(frozenItems.value.map(systemId));
    for (const id of systems) {
      if (!id) continue;
      const mappings = await listSelectableMaterials(id);
      const catalog = new Map(
        mappings.map((mapping) => [mapping.sku, mapping]),
      );
      for (const row of frozenItems.value) {
        if (!row.sku || systemId(row) !== id) continue;
        const match = catalog.get(row.sku);
        if (
          match?.measurementKind &&
          match.measurementKind === row.measurementKind
        )
          matches.set(row.id, match);
      }
    }
    if (project === props.project && !viewingHistory.value)
      latest.value = matches;
  } finally {
    loadingPrices.value = false;
  }
}
const pendingPrice = ref<{
  line: QuotationItem;
  reference: Reference;
  from: string;
}>();
const [PriceModal, priceDialog] = useVbenModal({
  title: '确认正式单价',
  confirmText: '确认采用',
  onConfirm: () => {
    priceDialog.close();
    const pending = pendingPrice.value;
    if (
      !pending ||
      !canEdit.value ||
      locked.value ||
      saving.value ||
      viewingHistory.value
    )
      return;
    const { line, reference } = pending;
    if (
      !items.value.includes(line) ||
      !canAdopt(reference, line, currency.value, basis.value)
    )
      return;
    line.unitPrice = reference.referencePrice ?? null;
    dirty.value = true;
  },
});
function confirmPrice(line: QuotationItem, reference: Reference, from: string) {
  if (!canAdopt(reference, line, currency.value, basis.value)) return;
  pendingPrice.value = { line, reference, from };
  priceDialog.open();
}
function referenceOptions(line: QuotationItem) {
  const frozen = sources.value.get(line.bomItemId ?? '');
  if (!frozen) return [];
  const options = [{ from: '询价时', reference: frozen as Reference }];
  if (latest.value && !viewingHistory.value && frozen.sku && systemId(frozen))
    options.push({
      from: '当前档案',
      reference: latest.value.get(frozen.id) ?? {},
    });
  return options;
}
const columns = [
  { title: '清单来源', field: 'source', width: 170 },
  { title: '类别', field: 'kind', width: 140 },
  { title: '名称', field: 'name', width: 180 },
  { title: '型号', field: 'model', width: 140 },
  {
    title: '规格/mm',
    field: 'specificationMm',
    width: 160,
  },
  { title: '数量', field: 'quantity', width: 120 },
  {
    title: '计价单位',
    field: 'pricingUnit',
    width: 100,
  },
  ...(designQuote.value
    ? [{ title: '计量确认', field: 'measurementConfirmed', width: 110 }]
    : []),
  { title: '参考单价（内部）', field: 'referencePrice', width: 230 },
  { title: '正式单价', field: 'unitPrice', width: 140 },
  {
    title: '行金额',
    field: 'lineAmount',
    width: 140,
  },
  { title: 'ERP编码', field: 'erpCode', width: 130 },
  {
    title: '差异原因',
    field: 'differenceReason',
    width: 200,
  },
  { title: '客户备注', field: 'notes', width: 200 },
];
const [ItemsGrid, itemsGridApi] = useVbenVxeGrid<QuotationItem>({
  gridClass: 'p-0',
  gridOptions: {
    columns: [
      ...columns.map((column) => ({
        ...column,
        slots: { default: 'editor' },
      })),
      {
        title: '操作',
        slots: { default: 'action' },
        width: 80,
        fixed: 'right',
      },
    ],
    rowConfig: { keyField: 'clientLineId' },
    rowClassName: ({ row }: { row: QuotationItem }) => rowClass(row),
    pagerConfig: { enabled: true, pageSize: 20 },
    proxyConfig: localGridProxy(() => items.value),
    showOverflow: false,
  },
});
watch(
  () => items.value.map((item) => item.clientLineId),
  () => itemsGridApi.reload(),
);
</script>
<template>
  <Card title="人工报价 / 不可变修订">
    <div class="mb-5 flex flex-wrap items-center gap-3">
      <Tag>{{ viewingHistory ? '历史报价' : '当前编辑' }}</Tag>
      <span v-if="displayed">
        {{ displayed.quotationNo }} · 修订 {{ displayed.revision }} ·
        {{ formatDateTime(displayed.createdAt) }}
      </span>
      <Select
        :value="history"
        class="w-[420px] max-w-full"
        data-test="history"
        placeholder="查看历史修订"
        :options="revisionOptions"
        :disabled="revisions.length === 0"
        @change="loadHistory"
      />
      <Button v-if="viewingHistory" @click="backToCurrent">回到当前</Button>
      <Button v-else-if="dirty" @click="discardDraft">放弃草稿</Button>
      <Button
        v-if="hasAccessByCodes(['projects.quotation-download'])"
        :disabled="!displayed || displayed.completeness !== 'ready'"
        @click="download"
      >
        导出已存修订 {{ displayed?.revision }}
      </Button>
    </div>
    <fieldset
      class="min-w-0"
      :disabled="!canEdit || saving || locked || viewingHistory"
    >
      <p v-if="requestedScope" class="mb-3 text-sm">
        客户询价范围：{{ requestedScope }}
      </p>
      <p
        v-if="displayed && !displayed.scopeMode"
        class="mb-3 text-sm text-muted-foreground"
      >
        原修订未记录报价范围。{{
          viewingHistory ? '' : '本次编辑默认按完整报价核对。'
        }}
      </p>
      <Form />
      <Alert
        v-if="partial && !viewingHistory"
        show-icon
        type="info"
        message="分项报价须填写不包含范围，邮件和 Excel 会列出排除项。"
      >
        <template v-if="gaps.length" #description>
          {{ gaps.join('、') }}
        </template>
      </Alert>
      <div class="my-4 flex gap-3">
        <Button
          v-access:code="['projects.quotation']"
          :disabled="locked || viewingHistory || !frozenItems.length || saving"
          @click="copyBom"
        >
          从项目清单快照复制材料
        </Button>
        <Button
          v-if="comparable && canEdit && !viewingHistory && items.length"
          :disabled="locked || saving"
          :loading="loadingPrices"
          @click="comparePrices"
        >
          比对当前档案价
        </Button>
        <Button
          v-access:code="['projects.quotation']"
          :disabled="locked || viewingHistory"
          @click="add"
        >
          新增服务 / 材料行
        </Button>
      </div>
      <Alert
        v-if="designQuote && !viewingHistory"
        class="mb-3"
        type="info"
        show-icon
        message="请逐行核实 ERP 编码、数量和计价单位，勾选计量确认并补价。变更名称、型号、规格、数量、计价单位或采用不同价格时，请填写差异原因。"
      />
      <ItemsGrid>
        <template #editor="{ column, row: record }">
          <template v-if="column.field === 'source'">
            <template v-if="record.bomItemId && sources.has(record.bomItemId)">
              #{{ sources.get(record.bomItemId)?.ordinal }} ·
              {{ sources.get(record.bomItemId)?.sku || '手工行' }}
              <div>
                {{ sources.get(record.bomItemId)?.sourceQuantity }}
                {{ sources.get(record.bomItemId)?.sourceUnit }}
              </div>
              <div v-if="sources.get(record.bomItemId)?.sourceSheet">
                {{ sources.get(record.bomItemId)?.sourceSheet }}
                行 {{ sources.get(record.bomItemId)?.sourceRow ?? '—' }}
              </div>
            </template>
            <span v-else>新增</span>
          </template>
          <template v-else-if="column.field === 'referencePrice'">
            <div
              v-if="
                record.bomItemId &&
                sources.get(record.bomItemId)?.unitPrice != null
              "
            >
              标准 BOM 单价
              {{ sources.get(record.bomItemId)?.unitPrice }}（币种及税费待核）
            </div>
            <div
              v-if="
                record.bomItemId &&
                sources.get(record.bomItemId)?.totalPrice != null
              "
            >
              标准 BOM 原总价 {{ sources.get(record.bomItemId)?.totalPrice }}
            </div>
            <div
              v-for="{ from, reference } in referenceOptions(record)"
              :key="from"
            >
              {{ from }} ·
              {{
                referenceText(
                  reference,
                  reference.defaultUnit === record.pricingUnit
                    ? record.quantity
                    : undefined,
                )
              }}
              <template
                v-if="
                  reference.referencePrice != null && canEdit && !viewingHistory
                "
              >
                <Button
                  v-if="canAdopt(reference, record, currency, basis)"
                  type="link"
                  size="small"
                  :disabled="locked || saving"
                  @click="confirmPrice(record, reference, from)"
                >
                  采用{{ from }}价格
                </Button>
                <div v-else class="text-muted-foreground">
                  请核对单位、币种和税费口径
                </div>
              </template>
            </div>
          </template>
          <template v-else-if="column.field === 'measurementConfirmed'">
            <Checkbox
              v-if="record.kind === 'material'"
              v-model:checked="record.measurementConfirmed"
              :disabled="!canEdit || locked || viewingHistory || saving"
              @change="dirty = true"
            >
              已核
            </Checkbox>
          </template>
          <Select
            v-else-if="column.field === 'kind'"
            v-model:value="record.kind"
            class="w-full"
            :disabled="
              !canEdit ||
              locked ||
              viewingHistory ||
              saving ||
              (designQuote && !!record.bomItemId)
            "
            :options="[
              { value: 'material', label: '材料' },
              { value: 'graphic', label: '画面' },
              { value: 'transport', label: '运输' },
              { value: 'installation', label: '搭建' },
              { value: 'other', label: '其他' },
            ]"
            @change="
              dirty = true;
              resetMeasurement(record);
            "
          />
          <span
            v-else-if="column.field === 'lineAmount'"
            data-test="line-amount"
            >{{
              liveAmounts[items.indexOf(record as QuotationItem)] ??
              (blankPrice(record as QuotationItem) ? '缺价' : '格式不正确')
            }}</span>
          <Input
            v-else-if="
              column.field === 'quantity' || column.field === 'unitPrice'
            "
            :value="record[column.field] ?? undefined"
            @update:value="updateNumber(record, column.field, $event)"
            :status="
              (
                column.field === 'quantity'
                  ? quantityInvalid(record as QuotationItem)
                  : priceInvalid(record as QuotationItem)
              )
                ? 'error'
                : undefined
            "
            :placeholder="
              column.field === 'unitPrice' ? '留空表示待补' : undefined
            "
            :disabled="!canEdit || locked || viewingHistory || saving"
            :maxlength="20"
            @change="dirty = true"
          />
          <Input
            v-else-if="isTextField(column.field)"
            v-model:value="record[column.field as TextField]"
            :disabled="!canEdit || locked || viewingHistory || saving"
            :maxlength="column.field === 'notes' ? 2000 : 500"
            @change="
              dirty = true;
              if (column.field === 'pricingUnit') resetMeasurement(record);
            "
          />
        </template>
        <template #action="{ row: record }">
          <Tooltip title="删除">
            <Button
              aria-label="删除"
              v-access:code="['projects.quotation']"
              danger
              size="small"
              :disabled="!canEdit || locked || viewingHistory || saving"
              @click="
                items = items.filter(
                  (item) => item.clientLineId !== record.clientLineId,
                );
                dirty = true;
              "
              type="link"
            >
              <span class="icon-[lucide--trash-2]" aria-hidden="true"></span>
            </Button>
          </Tooltip>
        </template>
      </ItemsGrid>
    </fieldset>
    <div class="mt-5 space-y-3">
      <Alert v-if="conflict" type="warning" show-icon :message="conflict">
        <template #action>
          <Button size="small" @click="loadLatest">载入最新</Button>
        </template>
      </Alert>
      <p>
        当前合计：<strong data-test="live-total">{{
          liveTotal === null ? '待补完整价格' : `${currency} ${liveTotal}`
        }}</strong>
        <span class="ml-4 text-sm text-muted-foreground">
          已存报价总额：{{
            displayed?.totalAmount === null || !displayed
              ? '待补完整价格'
              : `${displayed.currency} ${displayed.totalAmount}`
          }}
        </span>
      </p>
      <p class="text-sm text-muted-foreground">
        单价留空表示待补，0 是有效零价；行金额按币种小数位逐行 HALF_UP
        舍入，编辑时实时计算，保存后以服务端结果为准。保存、导出不表示发送。
        <template v-if="rowReview.manualWithoutBom">
          该定制需求没有原始清单，材料行可免填差异原因。
        </template>
        <template v-else>
          新增材料、变更清单或正式单价与标准 BOM
          单价、询价时参考价及其口径有差异时须填写差异原因。
        </template>
      </p>
      <Alert
        v-if="reviewIssues.length && !viewingHistory"
        type="warning"
        show-icon
        :message="`还有 ${reviewIssues.length} 项待核，处理后方可发送`"
      >
        <template #description>
          <ul class="max-h-44 overflow-auto">
            <li v-for="issue in reviewIssues" :key="issue">{{ issue }}</li>
          </ul>
        </template>
      </Alert>
      <p v-if="issueTexts.length" class="text-sm" data-test="issues">
        已存修订待补项：{{ issueTexts.join('、') }}
      </p>
      <p v-if="terminal" class="text-sm">终态项目需先通过跟进记录明确重开。</p>
      <p v-else-if="unassigned" class="text-sm">待分配项目需先分配承接人。</p>
      <Button
        type="primary"
        :loading="saving"
        :disabled="locked || viewingHistory"
        @click="formApi.validateAndSubmitForm()"
        v-access:code="['projects.quotation']"
      >
        保存新报价修订
      </Button>
      <Tooltip
        v-if="canSend"
        :title="recipient ? undefined : '客户未留联系邮箱，无法发送报价邮件'"
      >
        <Button
          class="ml-2"
          :loading="saving"
          :disabled="locked || viewingHistory || !recipient"
          @click="openSendDialog"
        >
          保存并发送报价
        </Button>
      </Tooltip>
    </div>
    <PriceModal>
      <template v-if="pendingPrice">
        <p>
          {{ pendingPrice.line.name }} · 原正式单价
          {{ pendingPrice.line.unitPrice || '未填' }}
        </p>
        <p>
          {{ pendingPrice.from }} ·
          {{
            referenceText(pendingPrice.reference, pendingPrice.line.quantity)
          }}
        </p>
        <p>仅替换本行正式单价，保留冻结清单与历史修订。</p>
      </template>
    </PriceModal>
    <ReplaceModal>
      将用项目清单覆盖当前
      {{ items.length }}
      行报价。尚未保存的价格、备注和服务行会丢失。
    </ReplaceModal>
    <SendModal>
      <p class="mb-2 text-sm">
        {{ partial ? '分项报价' : '完整报价' }} · {{ currency }} {{ liveTotal }}
      </p>
      <p v-if="partial" class="mb-2 text-sm">
        不包含范围：{{ exclusions }}
        <span v-if="gaps.length">（{{ gaps.join('、') }}）</span>
      </p>
      <p class="text-sm">
        保存新修订后，报价邮件（含 Excel 附件）将进入发送队列，收件邮箱为
        <strong data-test="send-recipient">{{ recipient }}</strong>。
        入队不改变项目状态。邮件服务受理后，项目才转为「已报价」。受理不代表客户已收件。
      </p>
      <p class="mt-2 text-sm text-muted-foreground">
        发送结果会记录在时间线中。保存时已过期的修订无法保存，排队期间过期则保留修订并停止发送。
      </p>
      <p
        v-if="
          revisions.some((revision) => revision.deliveryStatus === 'pending') ||
          project.quotationDelivery?.status === 'pending'
        "
        class="mt-2 text-sm text-orange-500"
      >
        仍有报价邮件在排队，发送新修订不会取消此前的邮件。
      </p>
    </SendModal>
  </Card>
</template>
<style scoped>
:deep(.quotation-row-missing) > td {
  background: hsl(var(--warning) / 10%);
}
</style>
