<script setup lang="ts">
import type { BomImportResult, BomItem, BomRecord } from '#/api/core/bom';
import type { MaterialMapping } from '#/api/core/design/promotion';
import type { DictionaryItemRecord } from '#/api/core/dictionaries';

import { computed, nextTick, ref } from 'vue';

import { useAccess } from '@vben/access';
import { useVbenModal } from '@vben/common-ui';
import { downloadFileFromBlob, formatDate } from '@vben/utils';

import {
  Button as AButton,
  Descriptions as ADescriptions,
  Empty as AEmpty,
  Modal as AModal,
  Select as ASelect,
  Tag as ATag,
  Tooltip as ATooltip,
  message,
} from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { localGridProxy, useVbenVxeGrid } from '#/adapter/vxe-table';
import {
  commitBomImportApi,
  deleteBomItemApi,
  downloadBomApi,
  getBomApi,
  submitBomVerificationApi,
  updateBomItemsApi,
  uploadBomImportApi,
} from '#/api/core/bom';
import { listSelectableMaterials } from '#/api/core/design/promotion';
import {
  getDictionaryItemsApi,
  getDictionaryListApi,
} from '#/api/core/dictionaries';
import { randomUuid } from '#/utils/random-uuid';

import { referenceText } from '../design-review';
import { compareRows } from './summary';
const props = defineProps<{ published?: boolean }>();
const emit = defineEmits<{ reload: [] }>();
const { hasAccessByCodes } = useAccess();
const warning = '该操作会使已发布方案下线，需重新审核并发布。';

const ADescriptionsItem = ADescriptions.Item;

const currentCode = ref('');
const mode = ref<'detail' | 'edit'>('detail');
const [Modal, modalApi] = useVbenModal({
  onOpenChange(isOpen) {
    if (!isOpen) {
      bomRequestSequence++;
      editModal.close();
      productModal.close();
      verifyModal.close();
    }
  },
});

// BOM 清单工作区状态
const bomLoading = ref(false);
const bomData = ref<BomRecord | null>(null);
const bomImportResult = ref<BomImportResult | null>(null);
const bomImporting = ref(false);
const bomCommitting = ref(false);
const bomSaving = ref(false);
const bomEditRevision = ref<null | number>(null);

const itemDraft = ref<BomItem | null>(null);

const measurementKinds = ref<DictionaryItemRecord[]>([]);
const verifyRequestKey = ref('');
let verificationAttempt: null | {
  code: string;
  payload: Parameters<typeof submitBomVerificationApi>[1];
} = null;
let bomRequestSequence = 0;
const hasBom = computed(
  () => !!bomData.value && bomData.value.status !== 'absent',
);
const bomLocked = computed(() => bomData.value?.status === 'verified');
const selectedProduct = ref<BomItem | null>(null);

const pricingUnits: Record<string, string> = { area: 'm²', length: 'm' };
const selectedPricingUnit = computed(() => {
  const product = selectedProduct.value;
  return (
    product?.defaultUnit ??
    (product && pricingUnits[product.measurementKind]) ??
    product?.sourceUnit ??
    '—'
  );
});
const measurementKindLabels = computed<Record<string, string>>(() =>
  Object.fromEntries(
    measurementKinds.value.map((item) => [item.itemValue, item.itemLabel]),
  ),
);

async function fetchMeasurementKinds(sequence: number) {
  const result = await getDictionaryListApi({
    code: 'measurementKind',
    enabled: true,
    page: 1,
    pageSize: 100,
  });
  const dictionary = result.data.find(
    (entry) => entry.code === 'measurementKind',
  );
  const entries = dictionary ? await getDictionaryItemsApi(dictionary.id) : [];
  const items = entries.filter((item) => item.enabled);
  if (sequence === bomRequestSequence) measurementKinds.value = items;
}

// 核验弹窗

const verifySubmitting = ref(false);
const rejecting = ref(false);
const [VerifyForm, verifyApi] = useVbenForm({
  handleValuesChange(values) {
    rejecting.value = values.decision === 'reject';
  },
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1',
  schema: [
    {
      component: 'RadioGroup',
      label: '核验结论',
      fieldName: 'decision',
      defaultValue: 'pass',
      componentProps: {
        options: [
          { label: '通过', value: 'pass' },
          { label: '不通过', value: 'reject' },
        ],
      },
    },
    {
      component: 'Textarea',
      label: '核验意见',
      fieldName: 'notes',
      componentProps: { rows: 3, placeholder: '不通过时请填写具体问题' },
      dependencies: {
        triggerFields: ['decision'],
        resolve: ({ values }) => ({
          show: values.decision === 'reject',
          rules: values.decision === 'reject' ? 'required' : undefined,
        }),
      },
    },
  ],
  handleSubmit: async (values: Record<string, unknown>) =>
    handleVerifySubmit({
      decision: values.decision === 'reject' ? 'reject' : 'pass',
      notes: String(values.notes ?? ''),
    }),
});
const [VerifyModal, verifyModal] = useVbenModal({
  title: '提交清单核验',
  confirmText: '提交',
  onConfirm: async () => {
    await verifyApi.validateAndSubmitForm();
  },
});
const [ProductModal, productModal] = useVbenModal({
  title: '产品详情',
  footer: false,
});

const catalog = ref<MaterialMapping[]>([]);
const catalogLoading = ref(false);
const candidateSku = ref<string>();
const selection = ref<null | { productSystemId: string; sku: string }>();
const candidate = computed(() =>
  catalog.value.find((item) => item.sku === candidateSku.value),
);
const options = computed(() =>
  catalog.value.map((item) => ({
    value: item.sku,
    label: [item.sku, item.productName, item.productModel, item.defaultUnit]
      .filter(Boolean)
      .join(' · '),
    disabled: !item.defaultUnit || !item.measurementKind,
  })),
);

function changeMaterial(mapping?: MaterialMapping) {
  const item = itemDraft.value;
  const system = bomData.value?.productSystemId;
  if (!item || (mapping && !system)) return;
  const kind = mapping?.measurementKind;
  let nextUnit = item.sourceUnit;
  if (mapping?.defaultUnit && kind) {
    if (kind === 'count') nextUnit = mapping.defaultUnit;
    else if (kind !== item.measurementKind) {
      const units =
        kind === 'length' ? ['mm', 'm'] : ['mm²', 'mm2', 'm²', 'm2'];
      nextUnit =
        mapping.sourceUnit && units.includes(mapping.sourceUnit)
          ? mapping.sourceUnit
          : mapping.defaultUnit;
    }
  }
  AModal.confirm({
    title: mapping ? '确认采用该物料档案？' : '解除物料档案关联？',
    content: mapping
      ? `将采用 ${mapping.sku}，型号 ${mapping.productModel}，ERP 编码 ${mapping.erpCode}，原单位 ${item.sourceUnit} → ${nextUnit}，计价单位 ${mapping.defaultUnit}，参考价 ${referenceText(mapping)}。保留名称、规格、原数量、单价和总价，请复核数量与金额。`
      : '将移除 SKU 与参考价，保留产品信息、数量和人工价格。',
    onOk: async () => {
      if (itemDraft.value !== item) return;
      if (mapping && system && kind) {
        selection.value = { productSystemId: system, sku: mapping.sku };
        itemDraft.value = {
          ...item,
          productSystemId: system,
          materialSku: mapping.sku,
          defaultUnit: mapping.defaultUnit,
          referencePrice: mapping.referencePrice,
          referenceCurrency: mapping.referenceCurrency,
          referencePriceBasis: mapping.referencePriceBasis,
          sourceUnit: nextUnit,
          measurementKind: kind,
        };
        await editApi.setValues({
          erpCode: mapping.erpCode,
          productModel: mapping.productModel,
          measurementKind: kind,
        });
      } else {
        selection.value = null;
        itemDraft.value = {
          ...item,
          productSystemId: null,
          materialSku: null,
          defaultUnit: null,
          referencePrice: null,
          referenceCurrency: null,
          referencePriceBasis: null,
        };
      }
      candidateSku.value = undefined;
    },
  });
}

const [EditForm, editApi] = useVbenForm({
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1 sm:grid-cols-2',
  schema: [
    {
      component: 'Input',
      label: '产品名称',
      fieldName: 'productName',
      rules: 'required',
    },
    {
      component: 'Input',
      label: '产品型号',
      fieldName: 'productModel',
      componentProps: () => ({ disabled: !!selection.value }),
    },
    { component: 'Input', label: '尺寸规格(mm)', fieldName: 'specificationMm' },
    {
      component: 'Input',
      label: '原数量',
      fieldName: 'sourceQuantity',
      rules: 'required',
    },
    {
      component: 'Select',
      label: '计量类型',
      fieldName: 'measurementKind',
      rules: 'selectRequired',
      componentProps: () => ({
        disabled: !!itemDraft.value?.materialSku,
        options: measurementKinds.value.map((kind) => ({
          label: kind.itemLabel,
          value: kind.itemValue,
        })),
      }),
    },
    {
      component: 'Input',
      label: 'ERP编码',
      fieldName: 'erpCode',
      componentProps: () => ({ disabled: !!selection.value }),
    },
    { component: 'Input', label: '单价/¥', fieldName: 'unitPrice' },
    { component: 'Input', label: '总价/¥', fieldName: 'totalPrice' },
    { component: 'Input', label: '重量合计/kg', fieldName: 'totalWeightKg' },
    {
      component: 'Input',
      label: '变更原因',
      fieldName: 'changeReason',
      rules: 'required',
      componentProps: { placeholder: '填写变更原因' },
    },
  ],
  handleSubmit: async (values: Record<string, unknown>) => {
    const item = itemDraft.value;
    if (!item) return;
    const kind = values.measurementKind;
    if (kind !== 'area' && kind !== 'count' && kind !== 'length') return;
    await saveBomDraft(
      {
        ...item,
        measurementKind: kind,
        sourceUnit:
          item.measurementKind === kind ? item.sourceUnit : sourceUnits[kind],
        productName: String(values.productName ?? ''),
        productModel:
          typeof values.productModel === 'string' ? values.productModel : null,
        specificationMm:
          typeof values.specificationMm === 'string'
            ? values.specificationMm
            : null,
        sourceQuantity: String(values.sourceQuantity ?? ''),
        erpCode: typeof values.erpCode === 'string' ? values.erpCode : null,
        unitPrice: values.unitPrice ? String(values.unitPrice) : null,
        totalPrice: values.totalPrice ? String(values.totalPrice) : null,
        totalWeightKg: values.totalWeightKg
          ? String(values.totalWeightKg)
          : null,
      },
      String(values.changeReason ?? ''),
    );
  },
});
const [EditModal, editModal] = useVbenModal({
  confirmText: '保存',
  onConfirm: async () => {
    await editApi.validateAndSubmitForm();
  },
});

async function fetchBom() {
  if (!currentCode.value) return;
  const requestCode = currentCode.value;
  const sequence = ++bomRequestSequence;
  bomLoading.value = true;
  try {
    const data = await getBomApi(requestCode);
    if (sequence === bomRequestSequence && requestCode === currentCode.value)
      bomData.value = data;
  } catch (error: any) {
    if (sequence !== bomRequestSequence) return;
    if (error?.status === 404 || error?.response?.status === 404) {
      bomData.value = null;
    } else {
      message.error(error?.message || '加载清单失败');
    }
  } finally {
    if (sequence === bomRequestSequence) bomLoading.value = false;
  }
}

async function handleBomImport() {
  if (bomLocked.value || bomLoading.value) return;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.xlsx,.xlsm';
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file || bomLocked.value) return;
    const MAX_FILE_SIZE = 20 * 1024 * 1024;
    if (file.size > MAX_FILE_SIZE) {
      message.warning(
        `文件过大（${(file.size / 1024 / 1024).toFixed(1)} MB），请上传 20MB 以内的 Excel 文件`,
      );
      return;
    }
    bomImporting.value = true;
    const requestCode = currentCode.value;
    try {
      const currentRevision = bomData.value?.revision ?? 0;
      const result = await uploadBomImportApi(
        requestCode,
        file,
        currentRevision,
      );
      if (requestCode !== currentCode.value) return;
      bomImportResult.value = result;
      message.success('文件解析完成，请确认后提交');
    } catch (error: any) {
      // 文件过大已由请求拦截器提示
      if (error?.response?.data?.error?.reason === 'FILE_TOO_LARGE') return;
      message.error(error?.message || '上传失败');
    } finally {
      bomImporting.value = false;
    }
  });
  input.click();
}

async function handleBomCommit() {
  if (
    !bomImportResult.value ||
    bomCommitting.value ||
    bomLoading.value ||
    bomLocked.value
  )
    return;
  const requestCode = currentCode.value;
  bomCommitting.value = true;
  try {
    const result = await commitBomImportApi(
      requestCode,
      bomImportResult.value.importId,
      {
        expectedRevision: bomImportResult.value.baseRevision,
      },
    );
    if (currentCode.value !== requestCode) return;
    message.success(`导入成功，清单已更新至修订版本 ${result.revision}`);
    if (result.unpublished) message.warning('方案已自动下架，请重新审核后发布');
    bomImportResult.value = null;
    productModal.close();
    selectedProduct.value = null;
    await fetchBom();
    emit('reload');
  } catch (error: any) {
    if (error?.response?.status === 409)
      message.warning('清单修订或导入请求已变化，请核对后重新导入');
  } finally {
    bomCommitting.value = false;
  }
}

async function openVerifyModal() {
  if (!hasBom.value || bomLoading.value || bomLocked.value) return;
  verifyRequestKey.value = randomUuid();
  verificationAttempt = null;
  rejecting.value = false;
  verifyModal.open();
  await nextTick();
  await verifyApi.resetForm();
  await verifyApi.setValues({ decision: 'pass', notes: '' });
}

async function handleVerifySubmit(verifyForm: {
  decision: 'pass' | 'reject';
  notes: string;
}) {
  if (verifySubmitting.value) return;
  if (!bomData.value || !hasBom.value || bomLocked.value) return;
  if (verifyForm.decision === 'reject' && !verifyForm.notes.trim()) {
    message.warning('不通过时请填写核验意见');
    return;
  }
  verifySubmitting.value = true;
  try {
    const payload = {
      requestKey: verifyRequestKey.value,
      expectedRevision: bomData.value.revision,
      decision: verifyForm.decision,
      ...(verifyForm.decision === 'reject'
        ? { notes: verifyForm.notes.trim() }
        : {}),
    };
    const requestCode = currentCode.value;
    if (verificationAttempt?.code === requestCode) {
      if (
        JSON.stringify(verificationAttempt.payload) !== JSON.stringify(payload)
      ) {
        message.warning('上次核验结果未确定，请保持表单内容不变后重试');
        return;
      }
    } else verificationAttempt = { code: requestCode, payload };
    const result = await submitBomVerificationApi(
      requestCode,
      verificationAttempt.payload,
    );
    if (currentCode.value !== requestCode) return;
    message.success(
      result.status === 'verified' ? '核验通过' : '核验不通过已记录',
    );
    verifyModal.close();
    verificationAttempt = null;
    await fetchBom();
    emit('reload');
  } catch (error: any) {
    message.error(error?.message || '提交核验失败');
  } finally {
    verifySubmitting.value = false;
  }
}

async function startItemEdit(id: string) {
  if (!hasBom.value || !bomData.value || bomLocked.value) return;
  const item = bomData.value.items.find((entry) => entry.id === id);
  if (!item) return;
  itemDraft.value = { ...item };
  candidateSku.value = undefined;
  selection.value = undefined;
  catalog.value = [];
  catalogLoading.value = false;
  const system = bomData.value.productSystemId;
  const active = itemDraft.value;
  if (system && hasAccessByCodes(['scheme-boms.update'])) {
    catalogLoading.value = true;
    void listSelectableMaterials(system)
      .then((items) => {
        if (itemDraft.value === active)
          catalog.value = items.filter((m) => m.enabled !== false);
      })
      .catch(() => {
        if (itemDraft.value === active)
          message.warning('档案加载失败，仍可编辑原有产品信息');
      })
      .finally(() => {
        if (itemDraft.value === active) catalogLoading.value = false;
      });
  }
  bomEditRevision.value = bomData.value.revision;
  editModal.open();
  await nextTick();
  await editApi.resetForm();
  await editApi.setValues({
    productName: item.productName,
    productModel: item.productModel ?? undefined,
    specificationMm: item.specificationMm ?? undefined,
    sourceQuantity: item.sourceQuantity,
    measurementKind: item.measurementKind,
    erpCode: item.erpCode ?? undefined,
    unitPrice: item.unitPrice ?? undefined,
    totalPrice: item.totalPrice ?? undefined,
    totalWeightKg: item.totalWeightKg ?? undefined,
    changeReason: '',
  });
}
const sourceUnits = { area: 'mm²', count: '件', length: 'mm' } as const;
function openProductDetail(id: string) {
  const item = bomData.value?.items.find((entry) => entry.id === id);
  if (!item) return;
  selectedProduct.value = item;
  productModal.open();
}
function handleItemDelete(id: string) {
  const bom = bomData.value;
  const item = bom?.items.find((entry) => entry.id === id);
  if (!bom || !item || bomLoading.value || bomLocked.value) return;
  if (bom.items.length === 1) {
    message.warning('最后一条不能单独删除，请在清单列表删除整份清单');
    return;
  }
  const requestCode = currentCode.value;
  const requestSequence = bomRequestSequence;
  AModal.confirm({
    title: '确认删除条目',
    content: `确定删除「${item.productName}」吗？清单需要重新核验。${props.published ? warning : ''}`,
    okText: '删除',
    okType: 'danger',
    cancelText: '取消',
    async onOk() {
      try {
        const updated = await deleteBomItemApi(requestCode, id, bom.revision);
        emit('reload');
        message.success('条目已删除，清单需重新核验');
        if (
          bomRequestSequence !== requestSequence ||
          bomData.value?.id !== bom.id ||
          currentCode.value !== requestCode
        )
          return;
        bomRequestSequence++;
        bomData.value = updated;
        productModal.close();
        selectedProduct.value = null;
      } catch (error: any) {
        if (
          error?.response?.status === 409 &&
          currentCode.value === requestCode
        ) {
          message.warning('清单已变化，请刷新后重试');
          await fetchBom();
          emit('reload');
        }
      }
    },
  });
}
async function saveBomDraft(draft: BomItem, changeReason: string) {
  if (bomSaving.value || bomLocked.value) return;
  if (
    !bomData.value ||
    bomEditRevision.value === null ||
    !changeReason.trim()
  ) {
    message.warning('请填写变更原因');
    return;
  }
  bomSaving.value = true;
  try {
    if (
      !draft?.productName.trim() ||
      !draft.sourceQuantity.trim() ||
      !measurementKinds.value.some(
        (kind) => kind.itemValue === draft.measurementKind,
      )
    ) {
      message.warning('请填写产品名称、数量和计量类型');
      return;
    }
    await updateBomItemsApi(currentCode.value, {
      expectedRevision: bomEditRevision.value,
      changeReason: changeReason.trim(),
      items: bomData.value.items.map((original) => {
        const item = original.id === draft.id ? draft : original;
        return {
          id: item.id,
          selectMaterial: item.id === draft.id ? selection.value : undefined,
          productName: item.productName,
          productModel: item.productModel,
          specificationMm: item.specificationMm,
          sourceQuantity: item.sourceQuantity,
          sourceUnit: item.sourceUnit,
          measurementKind: item.measurementKind,
          erpCode: item.erpCode,
          unitPrice: item.unitPrice,
          totalPrice: item.totalPrice,
          totalWeightKg: item.totalWeightKg,
          diffNote: item.diffNote,
          sourceSheet: item.sourceSheet,
          sourceRow: item.sourceRow,
        };
      }),
    });
    editModal.close();
    bomEditRevision.value = null;
    itemDraft.value = null;
    productModal.close();
    selectedProduct.value = null;
    await fetchBom();
    emit('reload');
    message.success('清单已保存，需重新核验');
  } catch (error: any) {
    if (error?.response?.status === 409)
      message.warning('清单已变化，请保留当前编辑并核对最新版本');
  } finally {
    bomSaving.value = false;
  }
}
async function handleBomDownload() {
  if (!bomData.value || bomData.value.status !== 'verified') return;
  try {
    const blob = await downloadBomApi(
      currentCode.value,
      bomData.value.revision,
    );
    downloadFileFromBlob({
      source: blob,
      fileName: `${currentCode.value.replaceAll(/[\\/:*?"<>|]/g, '_')}@简化清单.xlsx`,
    });
  } catch {
    /* handled by request interceptor */
  }
}

function open(code: string, action: 'detail' | 'edit') {
  bomRequestSequence++;
  currentCode.value = code;
  mode.value = action;
  bomData.value = null;
  bomImportResult.value = null;
  productModal.close();
  selectedProduct.value = null;
  verifyModal.close();
  verifyRequestKey.value = '';
  verificationAttempt = null;
  editModal.close();
  bomEditRevision.value = null;
  itemDraft.value = null;
  measurementKinds.value = [];
  modalApi.open();
  void fetchBom();
  const sequence = bomRequestSequence;
  void fetchMeasurementKinds(sequence).catch(() => {
    if (sequence === bomRequestSequence) message.error('加载计量类型字典失败');
  });
}
const differences = computed(() =>
  compareRows(bomData.value?.items ?? [], bomImportResult.value?.items ?? []),
);
const [PreviewGrid] = useVbenVxeGrid<BomImportResult['items'][number]>({
  gridClass: 'p-0',
  gridOptions: {
    columns: [
      { title: '序', field: 'ordinal', width: 50 },
      { title: '产品名称', field: 'productName' },
      { title: '型号', field: 'productModel' },
      { title: '规格(mm)', field: 'specificationMm' },
      { title: '数量', field: 'sourceQuantity' },
      {
        title: '计量类型',
        field: 'measurementKind',
        formatter: ({ row }: { row: Pick<BomItem, 'measurementKind'> }) =>
          measurementKindLabels.value[row.measurementKind] ??
          row.measurementKind,
      },
      { title: '单价/¥', field: 'unitPrice' },
      { title: '总价/¥', field: 'totalPrice' },
      { title: '重量合计/kg', field: 'totalWeightKg' },
      { title: 'ERP', field: 'erpCode' },
    ],
    rowConfig: { keyField: 'ordinal' },
    pagerConfig: { enabled: false },
  },
});
const [ItemsGrid] = useVbenVxeGrid<BomItem>({
  gridClass: 'p-0',
  gridOptions: {
    columns: [
      { title: '序号', field: 'ordinal', width: 60 },
      { title: '物料编码', field: 'materialSku', minWidth: 130 },
      {
        title: '参考单价',
        field: 'referencePrice',
        minWidth: 220,
        formatter: ({ row }: { row: BomItem }) => referenceText(row),
      },
      {
        title: '产品名称',
        field: 'productName',
        minWidth: 150,
      },
      {
        title: '产品型号',
        field: 'productModel',
        minWidth: 150,
      },
      {
        title: '尺寸规格(mm)',
        field: 'specificationMm',
        minWidth: 150,
      },
      { title: '数量', field: 'quantity', width: 80 },
      { title: '原数量', field: 'sourceQuantity', width: 80 },
      {
        title: '计量类型',
        field: 'measurementKind',
        formatter: ({ row }: { row: Pick<BomItem, 'measurementKind'> }) =>
          measurementKindLabels.value[row.measurementKind] ??
          row.measurementKind,
      },
      { title: '单价/¥', field: 'unitPrice', width: 100 },
      { title: '总价/¥', field: 'totalPrice', width: 100 },
      { title: '重量合计/kg', field: 'totalWeightKg', width: 120 },
      { title: 'ERP编码', field: 'erpCode', width: 120 },
      {
        title: '操作',
        slots: { default: 'action' },
        width: 120,
        fixed: 'right',
      },
    ],
    rowConfig: { keyField: 'id' },
    maxHeight: 'calc(75vh - 220px)',
    pagerConfig: { enabled: true, pageSize: 20 },
    proxyConfig: localGridProxy(() => bomData.value?.items ?? []),
  },
});
defineExpose({ open });
</script>

<template>
  <Modal
    :title="`${mode === 'detail' ? '清单详情' : '编辑清单'} · ${currentCode}`"
    class="w-[min(1400px,96vw)]"
    :footer="false"
  >
    <div v-loading="bomLoading" class="space-y-4">
      <!-- 状态栏 -->
      <div
        class="border-border bg-muted/50 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3"
      >
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-sm font-medium">清单状态</span>
          <ATag v-if="!hasBom" color="default">无清单</ATag>
          <ATag
            v-else-if="bomData && bomData.status === 'verified'"
            color="success"
          >
            已核验
          </ATag>
          <ATag
            v-else-if="bomData && bomData.status === 'rejected'"
            color="error"
          >
            核验不通过
          </ATag>
          <ATag v-else color="warning">待核验</ATag>
          <span v-if="hasBom" class="text-muted-foreground text-xs">
            修订版本 {{ bomData?.revision }}
          </span>
          <span
            v-if="bomData?.verifiedAt"
            class="text-muted-foreground text-xs"
          >
            · 核验于 {{ formatDate(bomData.verifiedAt) }}
          </span>
        </div>
        <div class="flex flex-wrap gap-2">
          <AButton
            v-if="
              bomData &&
              bomData.status === 'verified' &&
              hasAccessByCodes(['scheme-boms.download'])
            "
            size="small"
            :disabled="bomLoading"
            @click="handleBomDownload"
          >
            导出客户清单
          </AButton>
          <AButton
            v-if="hasBom && hasAccessByCodes(['scheme-boms.verify'])"
            :disabled="bomLoading || bomLocked"
            size="small"
            type="primary"
            ghost
            @click="openVerifyModal"
          >
            提交核验
          </AButton>
          <AButton
            size="small"
            :disabled="bomLoading || bomLocked"
            :loading="bomImporting"
            @click="handleBomImport"
            v-if="hasAccessByCodes(['scheme-boms.import'])"
          >
            导入 XLSX/XLSM
          </AButton>
        </div>
      </div>
      <p v-if="mode === 'edit'" class="text-muted-foreground text-xs">
        导入表首行须包含：产品名称、产品型号、尺寸规格(mm)、数量、单价、总价、ERP编码（序号列可选），列顺序不限。分组标题行自动跳过；数量按件导入，长度/面积类条目可在下方编辑计量类型。
      </p>

      <!-- 导入预览区 -->
      <div
        v-if="mode === 'edit' && bomImportResult"
        class="border-border bg-muted/50 space-y-3 rounded-lg border p-4"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-medium">导入预览</span>
          <AButton size="small" @click="bomImportResult = null"> 取消 </AButton>
        </div>
        <div class="text-muted-foreground space-y-1 text-sm">
          <div>文件：{{ bomImportResult.sourceFileName }}</div>
          <div>关联方案：{{ currentCode }}（由当前页面明确指定）</div>
          <div>基础修订：{{ bomImportResult.baseRevision }}</div>
          <div>可提交：{{ bomImportResult.canCommit ? '是' : '否' }}</div>
        </div>
        <p v-if="published" class="text-destructive">{{ warning }}</p>
        <details v-if="bomData" open>
          <summary>与当前清单差异（按序号对比）</summary>
          <div class="max-h-44 overflow-auto">
            <div v-for="line in differences" :key="line">{{ line }}</div>
            <span v-if="!differences.length">无变化</span>
          </div>
        </details>
        <!-- 错误列表 -->
        <div v-if="bomImportResult.errors.length > 0" class="space-y-1">
          <div class="text-destructive text-sm font-medium">
            错误（{{ bomImportResult.errors.length }} 条）
          </div>
          <div
            v-for="(err, i) in bomImportResult.errors"
            :key="i"
            class="text-destructive bg-destructive/10 rounded px-2 py-1 text-xs"
          >
            [{{ err.code }}] {{ err.message }}
            <span v-if="err.sheet"> · {{ err.sheet }}</span>
            <span v-if="err.row"> 行{{ err.row }}</span>
          </div>
        </div>
        <!-- 警告列表 -->
        <div v-if="bomImportResult.warnings.length > 0" class="space-y-1">
          <div class="text-sm font-medium text-amber-700 dark:text-amber-400">
            警告（{{ bomImportResult.warnings.length }} 条）
          </div>
          <div
            v-for="(warn, i) in bomImportResult.warnings"
            :key="i"
            class="bg-warning/10 rounded px-2 py-1 text-xs text-amber-700 dark:text-amber-400"
          >
            [{{ warn.code }}] {{ warn.message }}
            <span v-if="warn.sheet"> · {{ warn.sheet }}</span>
            <span v-if="warn.row"> 行{{ warn.row }}</span>
          </div>
        </div>
        <!-- 预览条目 -->
        <div v-if="bomImportResult.items.length > 0">
          <div class="text-sm font-medium mb-2">
            预览条目（{{ bomImportResult.items.length }} 行）
          </div>
          <PreviewGrid :table-data="bomImportResult.items" />
        </div>
        <div class="flex justify-end">
          <AButton
            type="primary"
            :disabled="!bomImportResult.canCommit || bomLoading || bomLocked"
            :loading="bomCommitting"
            @click="handleBomCommit"
            v-if="hasAccessByCodes(['scheme-boms.import'])"
          >
            {{ bomImportResult.canCommit ? '确认导入' : '存在错误，无法导入' }}
          </AButton>
        </div>
      </div>

      <!-- 当前清单条目 -->
      <div v-if="hasBom && bomData && bomData.items.length > 0">
        <div class="mb-2 text-sm font-medium">
          当前清单（{{ bomData.items.length }} 行）
        </div>
        <ItemsGrid :key="bomData.revision">
          <template #action="{ row: record }">
            <ATooltip title="详情">
              <AButton
                aria-label="详情"
                type="link"
                size="small"
                @click="openProductDetail(record.id)"
              >
                <span class="icon-[lucide--eye]" aria-hidden="true"></span>
              </AButton>
            </ATooltip>
            <ATooltip
              v-if="mode === 'edit' && hasAccessByCodes(['scheme-boms.update'])"
              title="编辑"
            >
              <AButton
                aria-label="编辑"
                type="link"
                size="small"
                :disabled="bomLocked"
                @click="startItemEdit(record.id)"
              >
                <span class="icon-[lucide--pencil]" aria-hidden="true"></span>
              </AButton>
            </ATooltip>
            <ATooltip
              v-if="
                mode === 'edit' && hasAccessByCodes(['scheme-boms.delete-item'])
              "
              title="删除"
            >
              <AButton
                aria-label="删除"
                type="link"
                size="small"
                danger
                :disabled="bomLocked"
                @click="handleItemDelete(record.id)"
              >
                <span class="icon-[lucide--trash-2]" aria-hidden="true"></span>
              </AButton>
            </ATooltip>
          </template>
        </ItemsGrid>
      </div>

      <!-- 空状态 -->
      <AEmpty
        v-if="!hasBom || bomData?.items.length === 0"
        description="暂无清单数据，请上传 XLSX/XLSM 文件导入"
      />
    </div>
  </Modal>

  <EditModal
    class="w-[800px]"
    :title="`编辑产品 · ${itemDraft?.productName ?? ''}`"
    :confirm-loading="bomSaving"
  >
    <p v-if="published" class="text-destructive">{{ warning }}</p>
    <div v-if="itemDraft" class="mb-4 space-y-2">
      <p>
        当前物料 · {{ itemDraft.materialSku ?? '手工行' }} · 原单位
        {{ itemDraft.sourceUnit }} · {{ referenceText(itemDraft) }}
      </p>
      <p
        v-if="
          itemDraft.materialSku &&
          itemDraft.productSystemId !== bomData?.productSystemId
        "
        class="text-destructive"
      >
        该行属于其他产品体系，请重新选择物料。
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <ASelect
          v-if="bomData?.productSystemId"
          v-model:value="candidateSku"
          class="min-w-60 flex-1"
          :options="options"
          :loading="catalogLoading"
          show-search
          option-filter-prop="label"
          placeholder="按物料编码、名称、型号选择档案"
        />
        <span v-else>方案未设置产品体系，暂不能选料</span>
        <AButton
          v-if="bomData?.productSystemId"
          :disabled="!candidate"
          @click="changeMaterial(candidate)"
        >
          采用档案
        </AButton>
        <AButton v-if="itemDraft.materialSku" @click="changeMaterial()">
          解除关联
        </AButton>
      </div>
      <p v-if="candidate">档案参考价 · {{ referenceText(candidate) }}</p>
    </div>
    <EditForm />
  </EditModal>
  <ProductModal class="w-[720px]">
    <ADescriptions v-if="selectedProduct" bordered size="small" :column="1">
      <ADescriptionsItem label="序号">
        {{ selectedProduct.ordinal }}
      </ADescriptionsItem>
      <ADescriptionsItem label="物料编码">
        {{ selectedProduct.materialSku ?? '手工行' }}
      </ADescriptionsItem>
      <ADescriptionsItem label="参考单价">
        {{ referenceText(selectedProduct, selectedProduct.quantity) }}
      </ADescriptionsItem>
      <ADescriptionsItem label="产品名称">
        <span class="break-all">{{ selectedProduct.productName }}</span>
      </ADescriptionsItem>
      <ADescriptionsItem label="产品型号">
        <span class="break-all">{{ selectedProduct.productModel ?? '—' }}</span>
      </ADescriptionsItem>
      <ADescriptionsItem label="尺寸规格(mm)">
        <span class="break-all">{{
          selectedProduct.specificationMm ?? '—'
        }}</span>
      </ADescriptionsItem>
      <ADescriptionsItem label="原数量">
        {{ selectedProduct.sourceQuantity }} {{ selectedProduct.sourceUnit }}
      </ADescriptionsItem>
      <ADescriptionsItem label="计量类型">
        {{
          measurementKindLabels[selectedProduct.measurementKind] ??
          selectedProduct.measurementKind
        }}
      </ADescriptionsItem>
      <ADescriptionsItem label="换算数量">
        {{ selectedProduct.quantity }} {{ selectedPricingUnit }}
      </ADescriptionsItem>
      <ADescriptionsItem label="单价/¥">
        {{ selectedProduct.unitPrice ?? '—' }}
      </ADescriptionsItem>
      <ADescriptionsItem label="总价/¥">
        {{ selectedProduct.totalPrice ?? '—' }}
      </ADescriptionsItem>
      <ADescriptionsItem label="重量合计/kg">
        {{ selectedProduct.totalWeightKg ?? '—' }}
      </ADescriptionsItem>
      <ADescriptionsItem label="ERP编码">
        <span class="break-all">{{ selectedProduct.erpCode ?? '—' }}</span>
      </ADescriptionsItem>
      <ADescriptionsItem label="来源工作表">
        <span class="break-all">{{ selectedProduct.sourceSheet ?? '—' }}</span>
      </ADescriptionsItem>
      <ADescriptionsItem label="来源行号">
        {{ selectedProduct.sourceRow ?? '—' }}
      </ADescriptionsItem>
    </ADescriptions>
  </ProductModal>
  <VerifyModal :confirm-loading="verifySubmitting">
    <p v-if="published && rejecting" class="text-destructive">{{ warning }}</p>
    <VerifyForm />
  </VerifyModal>
</template>
