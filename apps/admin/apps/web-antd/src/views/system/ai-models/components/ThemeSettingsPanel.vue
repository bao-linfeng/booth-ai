<script setup lang="ts">
import type {
  ThemeGenerationOptions,
  ThemeGenerationSettings,
} from '#/api/core/ai-models';

import { computed, h, onMounted, ref } from 'vue';

import { useAccess } from '@vben/access';
import { formatDateTime } from '@vben/utils';

import { Alert, Button, Card, message, Tag } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';
import {
  getThemeGenerationSettingsApi,
  saveThemeGenerationSettingsApi,
} from '#/api/core/ai-models';

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const { hasAccessByCodes } = useAccess();
const canEdit = computed(() => hasAccessByCodes(['ai-models.assign']));

const saved = ref<ThemeGenerationSettings>();
const draft = ref<ThemeGenerationOptions>();
const loading = ref(false);
const saving = ref(false);

function optionsOf(settings: ThemeGenerationOptions): ThemeGenerationOptions {
  const { sendMask, composite, backgroundMode, backgroundColor } = settings;
  return { sendMask, composite, backgroundMode, backgroundColor };
}

const dirty = computed(
  () =>
    !!saved.value &&
    !!draft.value &&
    JSON.stringify(optionsOf(saved.value)) !==
      JSON.stringify(optionsOf(draft.value)),
);
const colorValid = computed(() =>
  HEX_COLOR.test(draft.value?.backgroundColor ?? ''),
);

const [Form, formApi] = useVbenForm<ThemeGenerationOptions>({
  layout: 'vertical',
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1',
  commonConfig: { componentProps: { disabled: !canEdit.value } },
  schema: [
    {
      fieldName: 'sendMask',
      component: 'Switch',
      label: '发送蒙版',
      description:
        '把方案蒙版（品红区域）作为可编辑区域发给模型。只有支持蒙版的协议（OpenAI 兼容）会使用；实测 gpt-image 只把蒙版当参考，不保证蒙版外不变。',
    },
    {
      fieldName: 'composite',
      component: 'Switch',
      label: '出图后蒙版合成',
      description:
        '出图后自动对齐原图，只保留蒙版区域的新画面，结构、家具、展品与背景还原为原图。模型改了视角或变形过大无法对齐时，该张保留模型原图；方案没有蒙版时不合成。',
    },
    {
      fieldName: 'backgroundMode',
      component: 'RadioGroup',
      label: '原图透明背景',
      description:
        '效果图多为透明背景 PNG，直接发送时模型会自行补画天空、地面等环境。铺纯色后再发送可减少这种情况；开启合成时，结果的背景会还原为透明。',
      componentProps: {
        optionType: 'button',
        options: [
          { value: 'fill', label: '铺纯色后发送' },
          { value: 'transparent', label: '保持透明' },
        ],
      },
    },
    {
      fieldName: 'backgroundColor',
      component: 'Input',
      label: '铺底颜色',
      description: '使用 #RRGGBB 格式',
      dependencies: {
        triggerFields: ['backgroundMode'],
        show: (values) => values.backgroundMode === 'fill',
      },
      componentProps: { maxlength: 7, class: 'w-48', allowClear: false },
      renderComponentContent: () => ({
        prefix: () =>
          h('input', {
            type: 'color',
            'aria-label': '铺底颜色',
            class: 'h-6 w-9 cursor-pointer',
            disabled: !canEdit.value,
            value: draft.value?.backgroundColor,
            onInput: (event: Event) =>
              formApi.setFieldValue(
                'backgroundColor',
                (event.target as HTMLInputElement).value,
              ),
          }),
      }),
    },
  ],
  handleValuesChange(values) {
    if (draft.value) draft.value = { ...draft.value, ...values };
  },
});

async function load() {
  loading.value = true;
  try {
    saved.value = await getThemeGenerationSettingsApi();
    draft.value = optionsOf(saved.value);
    await formApi.setValues(draft.value);
  } finally {
    loading.value = false;
  }
}

async function save() {
  if (!canEdit.value || saving.value || !saved.value || !draft.value) return;
  if (!colorValid.value) {
    message.warning('请填写 #RRGGBB 格式的铺底颜色');
    return;
  }
  saving.value = true;
  try {
    saved.value = await saveThemeGenerationSettingsApi({
      ...draft.value,
      expectedRevision: saved.value.revision,
    });
    draft.value = optionsOf(saved.value);
    await formApi.setValues(draft.value);
    message.success('换主题设置已保存，之后提交的任务生效');
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div v-loading="loading">
    <Card v-if="draft && saved" title="AI 换主题 · 生图设置" size="small">
      <template #extra>
        <Tag v-if="dirty" color="warning">未保存</Tag>
      </template>
      <Alert
        class="mb-4"
        type="info"
        show-icon
        message="设置在用户报价时冻结：只影响之后报价并提交的任务，已提交或已报价的任务仍按当时的设置执行。"
      />
      <Form />
      <div class="flex items-center justify-between">
        <span class="text-xs text-muted-foreground">
          最后修改：{{ formatDateTime(saved.updatedAt) }}
        </span>
        <Button
          v-access:code="['ai-models.assign']"
          type="primary"
          :disabled="!dirty"
          :loading="saving"
          @click="save"
        >
          保存
        </Button>
      </div>
    </Card>
  </div>
</template>
