<script setup lang="ts">
import type { DesignBomRuleSettings } from './types';

import { ref } from 'vue';

import { Alert, Button, Card, Tag, Tooltip } from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';

defineProps<{ disabled: boolean }>();
type Splitting = DesignBomRuleSettings['splitting'];
const priorities = defineModel<Splitting>({ required: true });
const long = [2976, 2480, 1984, 1488, 992, 496];
const categories = [
  { key: 'horizontal', title: '墙体横向', sizes: [992, 496] },
  { key: 'wide', title: '992 mm 宽框竖向', sizes: [2480, 992, 496] },
  { key: 'narrow', title: '496 mm 宽框竖向', sizes: [992, 496] },
  { key: 'end', title: '厚墙端框', sizes: long },
  { key: 'arch', title: '拱带直段', sizes: long },
] as const;
const lengthMm = ref(2976);

const [ExampleForm] = useVbenForm<{ lengthMm: number }>({
  commonConfig: { formItemClass: 'mb-0' },
  showDefaultActions: false,
  wrapperClass: 'grid-cols-1 max-w-xs',
  schema: [
    {
      fieldName: 'lengthMm',
      component: 'InputNumber',
      label: '示例长度',
      defaultValue: lengthMm.value,
      componentProps: { min: 1, max: 100_000, precision: 0, addonAfter: 'mm' },
    },
  ],
  handleValuesChange(values) {
    lengthMm.value = values.lengthMm;
  },
});

function move(list: number[], index: number, offset: number) {
  const [value] = list.splice(index, 1);
  if (value !== undefined) list.splice(index + offset, 0, value);
}

function preview(sizes: number[]) {
  let remaining = lengthMm.value;
  if (!Number.isInteger(remaining) || remaining < 1) return '请输入正整数长度';
  const parts: string[] = [];
  let count = 0;
  for (const size of sizes) {
    const n = Math.floor(remaining / size);
    if (n > 0) parts.push(n === 1 ? String(size) : `${size} × ${n}`);
    count += n;
    remaining %= size;
  }
  return `${parts.join(' + ') || 0} = ${lengthMm.value - remaining} mm，共 ${count} 片，剩余 ${remaining} mm`;
}
</script>
<template>
  <Alert
    type="info"
    show-icon
    message="从左到右按优先级拆分，每种尺寸尽量用足。保留 496 mm 以覆盖最小模数。示例只计算长度，请通过计算预览核对实际规格及连接件。"
  />
  <ExampleForm />
  <div class="grid gap-4 xl:grid-cols-2">
    <Card
      v-for="{ key, title, sizes } in categories"
      :key="key"
      class="flex flex-col"
      :body-style="{ display: 'flex', flexDirection: 'column', flex: 1 }"
      size="small"
      :class="{ 'xl:col-span-2': key === 'arch' }"
      :title="title"
    >
      <div class="flex flex-1 flex-wrap content-start items-center gap-2">
        <Tag
          class="priority"
          v-for="(size, index) in priorities[key]"
          :key="size"
        >
          <span class="mr-2 tabular-nums">{{ index + 1 }}. {{ size }} mm</span>
          <Tooltip title="提高优先级">
            <Button
              size="small"
              type="link"
              aria-label="提高优先级"
              :disabled="disabled || index === 0"
              @click="move(priorities[key], index, -1)"
            >
              <span class="icon-[lucide--arrow-left]"></span>
            </Button>
          </Tooltip>
          <Tooltip title="降低优先级">
            <Button
              size="small"
              type="link"
              aria-label="降低优先级"
              :disabled="disabled || index === priorities[key].length - 1"
              @click="move(priorities[key], index, 1)"
            >
              <span class="icon-[lucide--arrow-right]"></span>
            </Button>
          </Tooltip>
          <Tooltip title="移除规格">
            <Button
              danger
              type="link"
              size="small"
              aria-label="移除规格"
              :disabled="disabled || size === 496"
              @click="priorities[key].splice(index, 1)"
            >
              <span class="icon-[lucide--trash-2]"></span>
            </Button>
          </Tooltip>
        </Tag>
        <Button
          v-for="size in sizes.filter((n) => !priorities[key].includes(n))"
          :key="size"
          size="small"
          type="dashed"
          :disabled="disabled"
          @click="priorities[key].push(size)"
        >
          + {{ size }} mm
        </Button>
      </div>
      <div class="mt-3 border-t pt-3 text-muted-foreground tabular-nums">
        {{ preview(priorities[key]) }}
      </div>
    </Card>
  </div>
</template>

<style scoped>
.priority {
  display: inline-flex;
  align-items: center;
  padding: 3px 6px 3px 10px;
  margin: 0;
  font-size: 14px;
}
</style>
