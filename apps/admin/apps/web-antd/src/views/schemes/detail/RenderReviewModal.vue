<script setup lang="ts">
import type { SchemeAssetWithImage as Asset } from '#/api/core/assets';
import type { RenderReview, RenderReviews } from '#/api/core/reviews';

import { ref } from 'vue';

import { useAccess } from '@vben/access';
import { useVbenModal } from '@vben/common-ui';
import { formatDateTime } from '@vben/utils';

import { Alert, message, Tag } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import { createRenderReviewApi } from '#/api/core/reviews';

const props = defineProps<{
  schemeCode: string;
  assets: Asset[];
  reviews: RenderReviews;
}>();
const emit = defineEmits<{ refresh: [] }>();
const { hasAccessByCodes } = useAccess();
const selected = ref<RenderReview>();
const submitting = ref(false);
const [History, historyModal] = useVbenModal({
  title: '逐图复核记录',
  footer: false,
});
const [Modal, modalApi] = useVbenModal({
  confirmText: '提交复核',
  onConfirm: () => formApi.validateAndSubmitForm(),
});
const [Form, formApi] = useVbenForm({
  layout: 'vertical',
  wrapperClass: 'grid-cols-1',
  showDefaultActions: false,
  schema: [
    {
      fieldName: 'decision',
      component: 'RadioGroup',
      label: '复核结论',
      rules: 'selectRequired',
      componentProps: () => ({
        options: [
          {
            label: '通过',
            value: 'pass',
            disabled: selected.value?.coverage === 0,
          },
          { label: '驳回', value: 'reject' },
        ],
      }),
    },
    {
      fieldName: 'notes',
      component: 'Textarea',
      label: '复核意见',
      componentProps: {
        rows: 3,
        maxlength: 1000,
        placeholder: '驳回时请填写原因和修改建议',
      },
      dependencies: {
        triggerFields: ['decision'],
        resolve: ({ values }) =>
          values.decision === 'reject' ? { rules: 'required' } : {},
      },
    },
  ],
  handleSubmit: async (values) => {
    const item = selected.value;
    const decision = values.decision;
    const notes = String(values.notes ?? '').trim();
    if (
      !item ||
      submitting.value ||
      (decision !== 'pass' && decision !== 'reject')
    )
      return;
    const permissions =
      item.type === 'drawing'
        ? ['assets-drawings.download', 'assets-drawings.read']
        : [
            'assets-masks.read',
            'assets-masks.preview',
            'assets-renderings.read',
            'assets-renderings.preview',
          ];
    if (
      !['schemes.review', ...permissions].every((code) =>
        hasAccessByCodes([code]),
      )
    ) {
      message.warning('复核权限已变化，请刷新后重试');
      return;
    }
    if (decision === 'reject' && !notes) {
      message.warning('请填写驳回原因');
      return;
    }
    if (decision === 'pass' && item.coverage === 0) {
      message.warning('蒙版没有可编辑区域，请替换后再复核');
      return;
    }
    submitting.value = true;
    modalApi.setState({ confirmLoading: true });
    try {
      await createRenderReviewApi(props.schemeCode, {
        assetId: item.assetId,
        assetRevision: item.assetRevision,
        type: item.type,
        versionId: item.versionId,
        renderingVersionId: item.renderingVersionId,
        decision,
        notes: notes || null,
      });
      message.success(decision === 'pass' ? '复核通过' : '已记录驳回意见');
      modalApi.close();
      emit('refresh');
    } catch (error) {
      if (
        (error as { response?: { data?: { error?: { reason?: string } } } })
          ?.response?.data?.error?.reason === 'SCHEME_RENDER_REVIEW_STALE'
      ) {
        modalApi.close();
        emit('refresh');
      }
    } finally {
      submitting.value = false;
      modalApi.setState({ confirmLoading: false });
    }
  },
});

async function open(asset: Asset, review: RenderReview) {
  if (submitting.value) return;
  selected.value = review;
  modalApi.setState({ title: `复核 · ${asset.name}` });
  modalApi.open();
  await formApi.reset();
}
defineExpose({ open, history: () => historyModal.open() });
</script>

<template>
  <Modal
    :closable="!submitting"
    :cancel-disabled="submitting"
    :close-on-click-modal="false"
  >
    <Alert
      class="mb-4"
      type="info"
      show-icon
      :message="
        selected?.type === 'mask'
          ? '通过前请叠加检查画面边缘和遮挡，确保蒙版没有覆盖框架、商品和品牌保护区域。'
          : '通过前请确认图纸可用于本方案的报馆资料，核对视向、尺寸和图纸内容。'
      "
    />
    <Form />
  </Modal>
  <History class="w-[720px]">
    <div
      v-for="(row, index) in reviews.history"
      :key="index"
      class="space-y-1 break-all border-b py-3"
    >
      <div>
        <Tag :color="row.decision === 'pass' ? 'success' : 'error'">
          {{ row.decision === 'pass' ? '通过' : '驳回' }}
        </Tag>
        {{
          assets.find((asset) => asset.id === row.assetId)?.name ?? row.assetId
        }}
        · 修订 {{ row.assetRevision }}
      </div>
      <div>
        {{ row.adminName || row.adminId || '管理员' }} ·
        {{ row.createdAt && formatDateTime(row.createdAt) }}
      </div>
      <div v-if="row.notes">{{ row.notes }}</div>
      <div class="text-muted-foreground text-xs">
        {{ row.type === 'mask' ? '蒙版' : '报馆图' }}版本 {{ row.versionId }}
        <span v-if="row.renderingVersionId">
          · 效果图版本 {{ row.renderingVersionId }}</span>
      </div>
    </div>
  </History>
</template>
