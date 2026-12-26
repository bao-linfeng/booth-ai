<script setup lang="ts">
import type { AssignmentItem } from '#/api/core/ai-models';

import { watch } from 'vue';

import { useVbenForm } from '#/adapter/form';

const props = defineProps<{
  disabled: boolean;
  item: AssignmentItem;
  options: { disabled: boolean; label: string; value: string }[];
  unit: string;
}>();
const emit = defineEmits<{ change: [item: AssignmentItem] }>();

const [Form, formApi] = useVbenForm<AssignmentItem>({
  showDefaultActions: false,
  wrapperClass: props.unit
    ? 'grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_11rem]'
    : 'grid-cols-1',
  commonConfig: { hideLabel: true, formItemClass: 'mb-0 min-w-0' },
  schema: [
    {
      fieldName: 'modelId',
      label: '模型',
      component: 'Select',
      defaultValue: props.item.modelId,
      componentProps: () => ({
        'aria-label': '模型',
        disabled: props.disabled,
        options: props.options,
        allowClear: false,
        class: 'w-full',
      }),
    },
    ...(props.unit
      ? [
          {
            fieldName: 'unitCredits' as const,
            label: '积分',
            component: 'InputNumber' as const,
            defaultValue: props.item.unitCredits ?? undefined,
            componentProps: () => ({
              'aria-label': '积分',
              disabled: props.disabled,
              min: 1,
              max: 100_000,
              precision: 0,
              addonAfter: props.unit,
              class: 'w-full',
            }),
          },
        ]
      : []),
  ],
  handleValuesChange(values) {
    if (props.disabled || !values.modelId) return;
    emit('change', {
      modelId: values.modelId,
      unitCredits:
        typeof values.unitCredits === 'number' ? values.unitCredits : null,
    });
  },
});

watch(
  () => props.item,
  (item) => {
    void formApi.setValues(item);
  },
);
</script>

<template>
  <div class="min-w-0 flex-1"><Form /></div>
</template>
