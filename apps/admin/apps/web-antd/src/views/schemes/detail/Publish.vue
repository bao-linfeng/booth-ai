<script setup lang="ts">
import type { SchemeListRow } from '#/api/core/schemes';

import { computed, ref } from 'vue';

import { useAccess } from '@vben/access';
import { useVbenModal } from '@vben/common-ui';

import { Button, message, Tag } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import {
  createSchemeReviewApi,
  publishSchemeApi,
  unpublishSchemeApi,
} from '#/api/core/reviews';
import { randomUuid } from '#/utils/random-uuid';

import { resultFor, rules } from './rules';
const props = defineProps<{
  scheme: SchemeListRow;
  dirty: boolean;
  busy: boolean;
  allowed: (tab: string) => boolean;
}>();
const emit = defineEmits<{ refresh: []; go: [string] }>();
const { hasAccessByCodes } = useAccess();
const result = (code: string) => resultFor(code, props.scheme.blockers ?? []);
const currentCode = computed(() => props.scheme.code);
const reviewBlocked = computed(
  () =>
    props.scheme.blockers === null ||
    props.scheme.blockers.some(
      (code) =>
        !['ASSETS_CHANGED_AFTER_REVIEW', 'NO_OVERALL_REVIEW'].includes(code),
    ),
);
const operation = computed(() => {
  if (props.scheme.publishStatus === 'published') return 'unpublish';
  if (props.scheme.canPublish) return 'publish';
  return 'review';
});
const disabled = computed(
  () =>
    props.busy ||
    reviewSubmitting.value ||
    publishLoading.value ||
    unpublishSubmitting.value,
);

const reviewChecks = [
  {
    value: 'assetsComplete',
    label: '六类资产内容正确：效果图、蒙版、模型、清单、报馆图、平面素材',
  },
  { value: 'bomVerified', label: '清单条目与模型逐项对应，配套项完整' },
  { value: 'renderingsAndMasks', label: '效果图与蒙版逐一对齐，换色区域准确' },
  { value: 'drawingsComplete', label: '报馆图覆盖必需视向，图纸内容正确' },
];
type ReviewValues = {
  decision: 'pass' | 'reject';
  checks: string[];
  notes: string;
};
function incomplete(values: ReviewValues) {
  return values.decision === 'pass'
    ? reviewBlocked.value ||
        !reviewChecks.every(({ value }) => values.checks?.includes(value))
    : !values.notes?.trim();
}
const reject = ref(false);
const reviewSubmitting = ref(false);
const reviewRequestKey = ref('');
const [ReviewForm, reviewApi] = useVbenForm<ReviewValues>({
  showDefaultActions: false,
  layout: 'vertical',
  wrapperClass: 'grid-cols-1',
  schema: [
    {
      fieldName: 'decision',
      label: '审核结论',
      component: 'RadioGroup',
      defaultValue: 'pass',
      componentProps: {
        options: [
          { label: '通过', value: 'pass' },
          { label: '不通过', value: 'reject' },
        ],
      },
    },
    {
      fieldName: 'checks',
      label: '审核确认（需全部勾选）',
      component: 'CheckboxGroup',
      defaultValue: [],
      componentProps: { options: reviewChecks, class: 'flex flex-col gap-2' },
      dependencies: {
        triggerFields: ['decision'],
        resolve: ({ values }) => ({ show: values.decision === 'pass' }),
      },
    },
    {
      fieldName: 'notes',
      label: () => (reject.value ? '不通过原因' : '审核意见（可选）'),
      component: 'Textarea',
      defaultValue: '',
      componentProps: { rows: 3, placeholder: '可填写补充说明' },
      dependencies: {
        triggerFields: ['decision'],
        resolve: ({ values }) =>
          values.decision === 'reject'
            ? {
                rules: 'required',
                componentProps: { placeholder: '请填写具体问题，便于整改' },
              }
            : {},
      },
    },
  ],
  handleValuesChange(values) {
    reject.value = values.decision === 'reject';
    reviewModal.setState({ confirmDisabled: incomplete(values) });
  },
  handleSubmit: handleReviewSubmit,
});
const [ReviewModal, reviewModal] = useVbenModal({
  title: '整体审核',
  confirmText: '提交',
  confirmDisabled: true,
  onConfirm: async () => {
    await reviewApi.validateAndSubmitForm();
  },
});
function openReviewModal() {
  reviewRequestKey.value = randomUuid();
  reject.value = false;
  reviewModal.setState({ confirmDisabled: true }).open();
  void reviewApi.reset({ values: { decision: 'pass', checks: [], notes: '' } });
}

async function handleReviewSubmit(reviewForm: ReviewValues) {
  if (disabled.value || incomplete(reviewForm)) return;
  reviewSubmitting.value = true;
  try {
    await createSchemeReviewApi(currentCode.value, {
      requestKey: reviewRequestKey.value,
      schemeRevision: props.scheme.editRevision,
      phase: 'overall',
      decision: reviewForm.decision,
      checks: {
        assetsComplete: reviewForm.checks?.includes('assetsComplete') ?? false,
        bomVerified: reviewForm.checks?.includes('bomVerified') ?? false,
        renderingsAndMasks:
          reviewForm.checks?.includes('renderingsAndMasks') ?? false,
        drawingsComplete:
          reviewForm.checks?.includes('drawingsComplete') ?? false,
      },
      notes: reviewForm.notes?.trim() || null,
    });
    message.success(
      reviewForm.decision === 'pass'
        ? '审核通过，可发布方案'
        : '审核不通过已记录',
    );
    reviewModal.close();
    emit('refresh');
  } catch (error: any) {
    if (error?.response?.data?.error?.reason === 'IDEMPOTENCY_CONFLICT') {
      // 本次弹窗的审核已提交过（如上次响应丢失），提示由全局拦截器给出
      reviewModal.close();
      emit('refresh');
    } else if (error?.response?.status === 409 || error?.status === 409) {
      reviewModal.close();
      emit('refresh');
      message.error('方案已被修改，请刷新后重试');
    } else {
      message.error(error?.message || '提交审核失败');
    }
  } finally {
    reviewSubmitting.value = false;
  }
}

async function handlePublish() {
  if (disabled.value) return;
  publishLoading.value = true;
  try {
    await publishSchemeApi(currentCode.value, props.scheme.editRevision);
    message.success('方案已发布');
    emit('refresh');
  } catch (error: any) {
    message.error(error?.message || '发布失败');
  } finally {
    publishLoading.value = false;
  }
}

const unpublishSubmitting = ref(false);
const [UnpublishForm, unpublishApi] = useVbenForm<{ reason: string }>({
  showDefaultActions: false,
  layout: 'vertical',
  wrapperClass: 'grid-cols-1',
  schema: [
    {
      fieldName: 'reason',
      label: '下架原因（可选）',
      component: 'Textarea',
      componentProps: { rows: 3, placeholder: '请填写下架原因' },
    },
  ],
  handleSubmit: handleUnpublishSubmit,
});
const [UnpublishModal, unpublishModal] = useVbenModal({
  title: '下架方案',
  confirmText: '确认下架',
  onConfirm: async () => {
    await unpublishApi.validateAndSubmitForm();
  },
});
function openUnpublishModal() {
  unpublishModal.open();
  void unpublishApi.reset({ values: { reason: '' } });
}

async function handleUnpublishSubmit({ reason }: { reason: string }) {
  if (disabled.value) return;
  unpublishSubmitting.value = true;
  try {
    await unpublishSchemeApi(
      currentCode.value,
      props.scheme.editRevision,
      reason || undefined,
    );
    message.success('方案已下架');
    unpublishModal.close();
    emit('refresh');
  } catch (error: any) {
    message.error(error?.message || '下架失败');
  } finally {
    unpublishSubmitting.value = false;
  }
}

// 发布 loading
const publishLoading = ref(false);
</script>
<template>
  <div class="space-y-4">
    <div class="flex items-center gap-3">
      <strong>{{
        scheme.canSelect
          ? '在线可匹配'
          : scheme.canPublish
            ? '可发布'
            : reviewBlocked
              ? '内容未完成'
              : '待整体审核'
      }}</strong>
      <Button @click="emit('refresh')" :loading="busy">刷新检查</Button>
      <span v-if="!hasAccessByCodes([`schemes.${operation}`])">当前账号无{{
          { review: '审核', publish: '发布', unpublish: '下架' }[operation]
        }}权限</span>
      <Button
        v-else-if="operation === 'unpublish'"
        danger
        :disabled="disabled"
        @click="openUnpublishModal"
      >
        下架
      </Button>
      <Button
        v-else-if="operation === 'publish'"
        type="primary"
        :disabled="dirty || disabled"
        @click="handlePublish"
      >
        发布
      </Button>
      <Button
        v-else
        type="primary"
        :disabled="dirty || disabled || reviewBlocked"
        @click="openReviewModal"
      >
        整体审核
      </Button>
      <span v-if="dirty">请先保存基础信息，再审核或发布</span>
    </div>
    <div
      v-for="rule in rules"
      :key="rule.code"
      class="flex items-center gap-3 border-b py-2"
    >
      <Tag :color="result(rule.code) === '通过' ? 'success' : 'warning'">
        {{ result(rule.code) }}
</Tag>{{ rule.title }}
      <template
        v-if="scheme.blockers?.includes(rule.code) && rule.tab !== 'publish'"
      >
        <Button
          v-if="allowed(rule.tab)"
          type="link"
          @click="emit('go', rule.tab)"
        >
          去处理
        </Button>
        <span v-else>无对应页面权限</span>
      </template>
    </div>
    <p>
      修改业务字段、资源或清单可能导致自动下线，需重新审核发布。仅修改备注不影响发布。
    </p>
  </div>
  <ReviewModal :confirm-loading="reviewSubmitting">
    <p class="text-muted-foreground mb-4 text-sm">
      系统已自动检查资产数量、清单核验与配对规格。以下确认项由审核人对实际内容质量逐项确认。审核结论绑定当前修订，后续修改业务内容或资产会使其失效。
    </p>
    <ReviewForm />
  </ReviewModal>
  <UnpublishModal :confirm-loading="unpublishSubmitting">
    <p class="text-muted-foreground mb-3">
      下架后，客户端将无法匹配和使用该方案。历史项目引用不受影响。
    </p>
    <UnpublishForm />
  </UnpublishModal>
</template>
