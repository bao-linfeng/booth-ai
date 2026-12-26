<script setup lang="ts">
import type { SchemeListRow } from '#/api/core/schemes';

import { computed, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import {
  Checkbox as ACheckbox,
  Form as AForm,
  Input as AInput,
  Modal as AModal,
  Radio as ARadio,
  Button,
  message,
  Tag,
} from 'ant-design-vue';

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

const AFormItem = AForm.Item;
const ARadioGroup = ARadio.Group;
const ATextarea = AInput.TextArea;
function openReviewModal() {
  reviewRequestKey.value = randomUuid();
  reviewForm.decision = 'pass';
  reviewForm.checks.assetsComplete = false;
  reviewForm.checks.bomVerified = false;
  reviewForm.checks.renderingsAndMasks = false;
  reviewForm.checks.drawingsComplete = false;
  reviewForm.notes = '';
  reviewModalVisible.value = true;
}

async function handleReviewSubmit() {
  if (disabled.value || reviewSubmitDisabled.value) return;
  reviewSubmitting.value = true;
  try {
    await createSchemeReviewApi(currentCode.value, {
      requestKey: reviewRequestKey.value,
      schemeRevision: props.scheme.editRevision,
      phase: 'overall',
      decision: reviewForm.decision,
      checks: { ...reviewForm.checks },
      notes: reviewForm.notes.trim() || null,
    });
    message.success(
      reviewForm.decision === 'pass'
        ? '审核通过，可发布方案'
        : '审核不通过已记录',
    );
    reviewModalVisible.value = false;
    emit('refresh');
  } catch (error: any) {
    if (error?.response?.data?.error?.reason === 'IDEMPOTENCY_CONFLICT') {
      // 本次弹窗的审核已提交过（如上次响应丢失），提示由全局拦截器给出
      reviewModalVisible.value = false;
      emit('refresh');
    } else if (error?.response?.status === 409 || error?.status === 409) {
      reviewModalVisible.value = false;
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

function openUnpublishModal() {
  unpublishReason.value = '';
  unpublishModalVisible.value = true;
}

async function handleUnpublishSubmit() {
  if (disabled.value) return;
  unpublishSubmitting.value = true;
  try {
    await unpublishSchemeApi(
      currentCode.value,
      props.scheme.editRevision,
      unpublishReason.value || undefined,
    );
    message.success('方案已下架');
    unpublishModalVisible.value = false;
    emit('refresh');
  } catch (error: any) {
    message.error(error?.message || '下架失败');
  } finally {
    unpublishSubmitting.value = false;
  }
}

// 整体审核弹窗（阶段固定为 overall，确认项为审核人对人工判断部分的确认）
const reviewModalVisible = ref(false);
const reviewSubmitting = ref(false);
const reviewRequestKey = ref('');
const reviewForm = reactive({
  decision: 'pass' as 'pass' | 'reject',
  checks: {
    assetsComplete: false,
    bomVerified: false,
    renderingsAndMasks: false,
    drawingsComplete: false,
  },
  notes: '',
});
const reviewSubmitDisabled = computed(() =>
  reviewForm.decision === 'pass'
    ? reviewBlocked.value || !Object.values(reviewForm.checks).every(Boolean)
    : !reviewForm.notes.trim(),
);

// 下架弹窗
const unpublishModalVisible = ref(false);
const unpublishSubmitting = ref(false);
const unpublishReason = ref('');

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
  <!-- 整体审核弹窗 -->
  <AModal
    v-model:open="reviewModalVisible"
    title="整体审核"
    :confirm-loading="reviewSubmitting"
    :ok-button-props="{ disabled: reviewSubmitDisabled }"
    @ok="handleReviewSubmit"
    ok-text="提交"
    cancel-text="取消"
  >
    <div class="space-y-4">
      <p class="text-muted-foreground m-0 text-sm">
        系统已自动检查资产数量、清单核验与配对规格；以下确认项由审核人对实际内容质量逐项确认。审核结论绑定当前修订，后续修改业务内容或资产会使其失效。
      </p>
      <AForm layout="vertical">
        <AFormItem label="审核结论">
          <ARadioGroup v-model:value="reviewForm.decision">
            <ARadio value="pass">通过</ARadio>
            <ARadio value="reject">不通过</ARadio>
          </ARadioGroup>
        </AFormItem>

        <AFormItem
          v-if="reviewForm.decision === 'pass'"
          label="审核确认（需全部勾选）"
          required
        >
          <div class="flex flex-col gap-2">
            <ACheckbox v-model:checked="reviewForm.checks.assetsComplete">
              六类资产内容正确：效果图、蒙版、模型、清单、报馆图、平面素材
            </ACheckbox>
            <ACheckbox v-model:checked="reviewForm.checks.bomVerified">
              清单条目与模型逐项对应，配套项完整
            </ACheckbox>
            <ACheckbox v-model:checked="reviewForm.checks.renderingsAndMasks">
              效果图与蒙版逐一对齐，换色区域准确
            </ACheckbox>
            <ACheckbox v-model:checked="reviewForm.checks.drawingsComplete">
              报馆图覆盖必需视向，图纸内容正确
            </ACheckbox>
          </div>
        </AFormItem>

        <AFormItem
          :label="
            reviewForm.decision === 'pass' ? '审核意见（可选）' : '不通过原因'
          "
          :required="reviewForm.decision === 'reject'"
        >
          <ATextarea
            v-model:value="reviewForm.notes"
            :rows="3"
            :placeholder="
              reviewForm.decision === 'pass'
                ? '可填写补充说明'
                : '请填写具体问题，便于整改'
            "
          />
        </AFormItem>
      </AForm>
    </div>
  </AModal>

  <!-- 下架弹窗 -->
  <AModal
    v-model:open="unpublishModalVisible"
    title="下架方案"
    :confirm-loading="unpublishSubmitting"
    @ok="handleUnpublishSubmit"
    ok-text="确认下架"
    cancel-text="取消"
    ok-type="danger"
  >
    <div class="space-y-3">
      <p class="text-muted-foreground">
        下架后，客户端将无法匹配和使用该方案。历史项目引用不受影响。
      </p>
      <AForm layout="vertical">
        <AFormItem label="下架原因（可选）">
          <ATextarea
            v-model:value="unpublishReason"
            :rows="3"
            placeholder="请填写下架原因"
          />
        </AFormItem>
      </AForm>
    </div>
  </AModal>
</template>
