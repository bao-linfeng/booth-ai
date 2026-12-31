<script setup lang="ts">
import type {
  PromotionInput,
  PromotionOptions,
} from '#/api/core/design/promotion';

import { onBeforeUnmount, ref } from 'vue';
import { useRouter } from 'vue-router';

import { useAccess } from '@vben/access';
import { useVbenModal } from '@vben/common-ui';

import { Alert, Button, message } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import {
  getPromotionOptions,
  promoteDesign,
} from '#/api/core/design/promotion';
import { reasonMessage } from '#/api/reason-messages';
import { randomUuid } from '#/utils/random-uuid';
import { failureDetails, failureReason } from '#/views/projects/presentation';

const props = defineProps<{ designId: string }>();
const { hasAccessByCodes } = useAccess();
const canSupplement = () =>
  hasAccessByCodes(['assets-masks.upload']) &&
  hasAccessByCodes(['assets-drawings.upload']);
const router = useRouter();
const options = ref<PromotionOptions>();
const failed = ref(false);
const renderError = ref('');
const rendering = ref(false);
const busy = ref(false);
let generation = 0;
let previous = '';
let requestKey = '';

onBeforeUnmount(() => {
  generation++;
});

const [Form, formApi] = useVbenForm({
  commonConfig: { labelWidth: 110 },
  wrapperClass: 'grid-cols-1',
  showDefaultActions: false,
  schema: [
    {
      fieldName: 'mode',
      component: 'RadioGroup',
      label: '转正方式',
      defaultValue: 'structure',
      componentProps: () => ({
        options: [
          { label: '结构转正', value: 'structure' },
          {
            label: '完整转正',
            value: 'full',
            disabled: !options.value?.fullModelJobId,
          },
        ],
      }),
    },
    {
      fieldName: 'includeStructure',
      component: 'Switch',
      label: '附带结构模型',
      defaultValue: false,
      componentProps: () => ({ disabled: !options.value?.structureModelJobId }),
    },
    {
      fieldName: 'supplements',
      component: 'Switch',
      label: '自动补图',
      componentProps: () => ({ disabled: !canSupplement() }),
    },
    {
      fieldName: 'authorizationBasis',
      component: 'Textarea',
      label: '授权依据',
      rules: 'required',
      componentProps: {
        maxlength: 1000,
        rows: 3,
        placeholder: '填写授权文件编号或官方设计来源，确认允许公开和再编辑',
      },
    },
    {
      fieldName: 'authorizedScope',
      component: 'Textarea',
      label: '授权素材范围',
      dependencies: {
        triggerFields: ['mode'],
        resolve: ({ values }) =>
          values.mode === 'full'
            ? { show: true, rules: 'required' }
            : { show: false },
      },
      componentProps: {
        maxlength: 1000,
        rows: 3,
        placeholder:
          '核查 GLB 内嵌纹理、效果图和附件，列出允许公开和再编辑的素材',
      },
    },
  ],
  handleSubmit: async (values) => {
    const current = options.value;
    if (
      !current?.bomVersionId ||
      busy.value ||
      !hasAccessByCodes(['schemes.promote-from-design'])
    )
      return;
    const full = values.mode === 'full';
    if (values.supplements && !canSupplement()) {
      message.warning('自动补图需要蒙版和报馆图上传权限');
      return;
    }
    const authorizationBasis = String(values.authorizationBasis ?? '').trim();
    const authorizedScope = String(values.authorizedScope ?? '').trim();
    if (
      !authorizationBasis ||
      (full && (!authorizedScope || !current.fullModelJobId))
    ) {
      message.warning('请核对模型、授权依据和授权范围');
      return;
    }
    const input: Omit<PromotionInput, 'requestKey'> = {
      expectedRevision: current.revision,
      mode: full ? 'full' : 'structure',
      ...(values.supplements ? { supplements: true } : {}),
      bomVersionId: current.bomVersionId,
      authorizationBasis,
      ...(full && current.fullModelJobId
        ? { fullModelJobId: current.fullModelJobId, authorizedScope }
        : {}),
      ...(values.includeStructure && current.structureModelJobId
        ? { structureModelJobId: current.structureModelJobId }
        : {}),
    };
    const fingerprint = JSON.stringify(input);
    if (!requestKey || previous !== fingerprint) {
      previous = fingerprint;
      requestKey = randomUuid();
    }
    const seq = generation;
    busy.value = true;
    renderError.value = '';
    modalApi.setState({ confirmLoading: true, confirmText: '创建草稿' });
    try {
      for (;;) {
        if (seq !== generation) return;
        const response = await promoteDesign(props.designId, {
          ...input,
          requestKey,
        });
        if (seq !== generation) return;
        if (response.status === 'completed') {
          message.success(`已创建标准方案草稿 ${response.schemeCode}`);
          requestKey = '';
          modalApi.close();
          if (
            hasAccessByCodes(['schemes.read']) &&
            router.hasRoute('SchemeDetail')
          )
            void router.push({
              name: 'SchemeDetail',
              params: { code: response.schemeCode },
              ...(input.supplements ? { query: { tab: 'assets' } } : {}),
            });
          return;
        }
        rendering.value = true;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    } catch (error) {
      if (seq !== generation) return;
      const reason = failureReason(error);
      if (reason === 'DESIGN_PROMOTION_RENDER_FAILED') requestKey = '';
      if (reason?.startsWith('DESIGN_PROMOTION_RENDER')) {
        renderError.value = reasonMessage(reason, failureDetails(error)) ?? '';
        modalApi.setState({ confirmText: '重试创建草稿' });
      }
    } finally {
      busy.value = false;
      rendering.value = false;
      modalApi.setState({ confirmLoading: false });
    }
  },
});
const [Modal, modalApi] = useVbenModal({
  title: '转为标准方案草稿',
  confirmText: '创建草稿',
  closeOnClickModal: false,
  onConfirm: () => formApi.validateAndSubmitForm(),
  onOpenChange: (open) => {
    if (!open) generation++;
  },
});

async function open() {
  if (busy.value) return;
  const seq = ++generation;
  failed.value = false;
  options.value = undefined;
  renderError.value = '';
  modalApi.setState({
    loading: true,
    confirmDisabled: true,
    confirmText: '创建草稿',
  });
  modalApi.open();
  try {
    await formApi.reset();
    const data = await getPromotionOptions(props.designId);
    if (seq !== generation) return;
    options.value = data;
    await formApi.setValues({
      mode: 'structure',
      includeStructure: false,
      supplements: canSupplement(),
    });
  } catch {
    if (seq === generation) failed.value = true;
  } finally {
    if (seq === generation)
      modalApi.setState({
        loading: false,
        confirmDisabled: !options.value?.bomVersionId,
      });
  }
}
</script>
<template>
  <Button type="primary" class="mr-2" :disabled="busy" @click="open">
    转为标准方案
  </Button>
  <Modal class="w-160">
    <div class="space-y-4">
      <Alert
        v-if="failed"
        type="error"
        message="无法获取当前设计版本，请关闭后重试。"
      />
      <template v-if="options">
        <Alert
          v-if="!options.bomVersionId"
          type="warning"
          message="当前版本缺少有效的设计清单，请重新算量并保存。"
        />
        <Alert
          v-else
          type="info"
          show-icon
          message="结构转正将替换为通用画面并重新渲染。完整转正会公开授权模型和效果图。新方案须补齐资料并核验清单后方可发布。"
        />
        <div class="text-muted-foreground space-y-1 break-all text-xs">
          <p>
            {{
              canSupplement()
                ? '开启自动补图将重新渲染效果图，生成 3 张配套蒙版和 3 张报馆底稿。请在方案资源中逐图复核。关闭后需手动补齐。'
                : '缺少蒙版或报馆图上传权限，转正后需手动补齐这两类资源。'
            }}
          </p>
          <p>
            设计版本 v{{ options.revision }} · 清单
            {{ options.bomVersionId ?? '暂无' }}
          </p>
          <p>展台模型 {{ options.fullModelJobId ?? '暂无，无法完整转正' }}</p>
          <p>结构模型 {{ options.structureModelJobId ?? '暂无' }}</p>
        </div>
      </template>
      <Alert
        v-if="rendering"
        show-icon
        message="正在渲染转正资源，请保持弹窗打开。关闭后将停止自动提交。"
      />
      <Form v-show="options?.bomVersionId && !busy" />
      <Alert v-if="renderError" show-icon type="error" :message="renderError" />
    </div>
  </Modal>
</template>
