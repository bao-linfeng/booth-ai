<script setup lang="ts">
import type { DesignBomRuleSettings } from './types';

import type { VbenFormSchema } from '#/adapter/form';

import { computed, ref, watch } from 'vue';

import { useMediaQuery } from '@vueuse/core';
import {
  Alert,
  Descriptions,
  DescriptionsItem,
  InputNumber,
  Tag,
} from 'ant-design-vue';

import { useVbenForm } from '#/adapter/form';

import { useMaterialOptions } from '../material-options';
import ConnectionRules from './ConnectionRules.vue';
import FrameSplitting from './FrameSplitting.vue';
import SpecificationGrid from './SpecificationGrid.vue';
import SupplementalRules from './SupplementalRules.vue';

const props = defineProps<{ tab: string; disabled: boolean }>();
const materialOptions = useMaterialOptions();
const settings = defineModel<DesignBomRuleSettings>({ required: true });
const compact = useMediaQuery('(max-width: 1023px)');
const columns = computed(() => (compact.value ? 1 : 2));
const fixtures = {
  meeting: '洽谈桌椅',
  counter: '接待台',
  display: '展示柜',
  other: '其他展具',
};
type ParameterField = Exclude<VbenFormSchema, { type: 'group' }>;
type Values = Pick<
  DesignBomRuleSettings,
  | 'archInsideGraphicMm'
  | 'archOutsideGraphicMm'
  | 'areaDecimals'
  | 'bottomCaps'
  | 'capSku'
  | 'carpetSku'
  | 'columnCapExposureMm'
  | 'columnSku'
  | 'cornerGraphicExtensionMm'
  | 'deckMm'
  | 'graphicSku'
  | 'hemMm'
  | 'longEdgeThresholdMm'
  | 'middleBolt'
  | 'topCaps'
  | 'trimMm'
  | 'wastePercent'
>;
type NumericField = {
  [K in keyof Values]: Values[K] extends number ? K : never;
}[keyof Values];
function numberField(
  fieldName: NumericField,
  label: string,
  min: number,
  max: number,
  addonAfter = 'mm',
  precision: number | undefined = 0,
): ParameterField {
  return {
    component: 'InputNumber',
    fieldName,
    label,
    componentProps: () => ({
      min,
      max,
      addonAfter,
      precision: fieldName === 'wastePercent' ? undefined : precision,
      disabled:
        props.disabled ||
        (fieldName === 'longEdgeThresholdMm' && !settings.value.middleBolt),
    }),
  };
}
function sku(
  fieldName: 'capSku' | 'carpetSku' | 'columnSku' | 'graphicSku',
  label: string,
): ParameterField {
  return {
    component: 'Select',
    fieldName,
    label,
    componentProps: () => ({
      ...materialOptions(fieldName === 'carpetSku'),
      disabled: props.disabled,
    }),
  };
}
const sections: Record<string, ParameterField[]> = {
  connections: [
    {
      component: 'Switch',
      fieldName: 'middleBolt',
      label: '追加中间螺栓',
      componentProps: () => ({ disabled: props.disabled }),
    },
    numberField('longEdgeThresholdMm', '有效短边阈值', 992, 6000),
  ],
  columns: [
    sku('columnSku', '立柱料号'),
    sku('capSku', '封盖料号'),
    numberField('topCaps', '每根上端封盖', 0, 20, '个'),
    numberField('bottomCaps', '每根下端封盖', 0, 20, '个'),
    numberField('columnCapExposureMm', '每端封盖外露', 0, 62),
  ],
  graphics: [
    sku('graphicSku', '画面料号'),
    numberField('cornerGraphicExtensionMm', '每个有效柱端外延', 0, 62),
    numberField('archOutsideGraphicMm', '弧形框外侧展开长', 1, 2000, 'mm', 1),
    numberField('archInsideGraphicMm', '弧形框内侧展开长', 1, 2000, 'mm', 1),
    numberField('hemMm', '每边包边预留', 0, 200),
    numberField('trimMm', '每边裁切预留', 0, 200),
  ],
  floor: [
    { ...numberField('deckMm', '地面厚度', 0, 100), help: '计入展台总高度' },
    sku('carpetSku', '地毯料号'),
    numberField('wastePercent', '地毯损耗率', 0, 100, '%'),
    numberField('areaDecimals', '面积保留小数', 0, 6, '位'),
  ],
};
const fields = sections[props.tab] ?? [];
const [Parameters, parameterApi] = useVbenForm({
  commonConfig: { labelWidth: 154, formItemClass: 'mb-0' },
  wrapperClass: 'grid-cols-1 gap-y-4 lg:grid-cols-2',
  showDefaultActions: false,
  schema: fields.map((field) => ({
    ...field,
    defaultValue: settings.value[field.fieldName as keyof Values],
  })),
  handleValuesChange(values, changed) {
    if (props.disabled) return;
    for (const field of changed) {
      Object.assign(settings.value, { [field]: values[field] });
    }
  },
});
const [Units, unitApi] = useVbenForm({
  commonConfig: { labelWidth: 154, formItemClass: 'mb-0' },
  wrapperClass: 'grid-cols-1 gap-y-4 lg:grid-cols-2',
  showDefaultActions: false,
  schema: Object.entries(fixtures).map(([fieldName, label]) => ({
    component: 'Input' as const,
    fieldName,
    label,
    defaultValue:
      settings.value.fixtureUnits[fieldName as keyof typeof fixtures],
    componentProps: () => ({ disabled: props.disabled, maxlength: 12 }),
  })),
  handleValuesChange(values, changed) {
    if (props.disabled) return;
    for (const field of changed) {
      Object.assign(settings.value.fixtureUnits, { [field]: values[field] });
    }
  },
});
// 保存、恢复或切换版本时，外层会替换整个草稿对象。
watch(settings, (value) => {
  if (fields.length > 0)
    void parameterApi.setValues(
      Object.fromEntries(
        fields.map(({ fieldName }) => [
          fieldName,
          value[fieldName as keyof Values],
        ]),
      ),
    );
  if (props.tab === 'floor') void unitApi.setValues(value.fixtureUnits);
});
const columnHeight = ref(2480);
const cutLength = computed(() => {
  const { topCaps, bottomCaps, columnCapExposureMm } = settings.value;
  return (
    columnHeight.value -
    (Number(topCaps > 0) + Number(bottomCaps > 0)) * columnCapExposureMm
  );
});
const allowance = computed(
  () => 2 * (settings.value.hemMm + settings.value.trimMm),
);
const area = computed(() => {
  const { wastePercent, areaDecimals } = settings.value;
  const scale = 10 ** areaDecimals;
  const prepared = Math.round(
    (6000 * 3000 * (100 + wastePercent) * scale) / 100_000_000,
  );
  return (prepared / scale).toFixed(areaDecimals);
});
</script>
<template>
  <div class="rule-sections flex min-w-0 flex-col gap-5">
    <SupplementalRules
      v-if="tab === 'supplement'"
      v-model="settings.rules"
      :disabled="disabled"
    />
    <template v-if="tab === 'product'">
      <Alert
        show-icon
        type="info"
        message="基础尺寸与设计工作台、模型生成共用，当前仅开放现有规格的物料与启用状态。"
      />
      <Descriptions
        bordered
        size="small"
        title="系统约束"
        :column="{ xs: 1, md: 2, xxl: 3 }"
      >
        <DescriptionsItem label="标准模数">496 mm</DescriptionsItem>
        <DescriptionsItem label="型材厚度">62 mm</DescriptionsItem>
        <DescriptionsItem label="连接孔距">62 mm</DescriptionsItem>
        <DescriptionsItem label="标准框高度">2480 mm</DescriptionsItem>
        <DescriptionsItem label="标准门宽">992 mm</DescriptionsItem>
        <DescriptionsItem label="标准墙厚">
          <div class="flex flex-wrap gap-2">
            <Tag
              class="!m-0"
              v-for="width in [62, 434, 620, 1116]"
              :key="width"
            >
              {{ width }} mm
            </Tag>
          </div>
        </DescriptionsItem>
      </Descriptions>
      <SpecificationGrid
        key="frames"
        v-model="settings.frames"
        :disabled="disabled"
        :door="false"
      />
    </template>
    <FrameSplitting
      v-if="tab === 'frames'"
      v-model="settings.splitting"
      :disabled="disabled"
    />
    <template v-if="tab === 'connections'">
      <h3 class="text-base font-semibold">螺栓布置</h3>
      <Parameters />
      <Descriptions size="small" bordered :column="columns">
        <DescriptionsItem label="布置方式" :span="columns">
          两端固定。{{
            settings.middleBolt
              ? `有效连接短边超过 ${
                  settings.longEdgeThresholdMm
                } mm 时增加中间固定点。`
              : '不追加中间固定点。'
          }}实际用量取决于有效孔位。
        </DescriptionsItem>
      </Descriptions>
      <ConnectionRules v-model="settings.connections" :disabled="disabled" />
    </template>
    <template v-if="tab === 'columns'">
      <h3 class="text-base font-semibold">立柱与封盖</h3>
      <Parameters />
      <Descriptions size="small" bordered :column="columns">
        <DescriptionsItem label="立柱截面" :span="columns">
          62 × 62 mm
        </DescriptionsItem>
        <DescriptionsItem label="下料示例" :span="columns">
          <div class="flex flex-wrap items-center gap-3">
            设计高度<InputNumber
              v-model:value="columnHeight"
              :min="1"
              :max="100000"
              :precision="0"
              addon-after="mm"
            />减去有盖各端的外露长度，下料 {{ cutLength }} mm，封盖
            {{ settings.topCaps + settings.bottomCaps }} 个
          </div>
        </DescriptionsItem>
      </Descriptions>
      <SpecificationGrid
        key="doors"
        v-model="settings.doors"
        :disabled="disabled"
        door
      />
    </template>
    <template v-if="tab === 'graphics'">
      <h3 class="text-base font-semibold">画面尺寸</h3>
      <Parameters />
      <Descriptions size="small" bordered :column="columns">
        <DescriptionsItem label="设计尺寸" :span="columns">
          直框按墙长 × 墙高，厚墙端面按端框及适用外延，弧形框按带宽 ×
          对应展开长。
        </DescriptionsItem>
        <DescriptionsItem label="生产示例" :span="columns">
          2976 × 2480 mm 直框，两端带柱，成品宽 2976 + 2 ×
          {{ settings.cornerGraphicExtensionMm }} =
          {{ 2976 + 2 * settings.cornerGraphicExtensionMm }} mm。宽高各加
          {{ allowance }} mm 预留后，生产尺寸
          {{ 2976 + 2 * settings.cornerGraphicExtensionMm + allowance }} ×
          {{ 2480 + allowance }} mm。
        </DescriptionsItem>
      </Descriptions>
    </template>
    <template v-if="tab === 'floor'">
      <h3 class="text-base font-semibold">地面与地毯</h3>
      <Parameters />
      <Descriptions size="small" bordered :column="columns">
        <DescriptionsItem label="备料示例" :span="columns">
          净铺设面积 6 × 3 = 18 m²，备料面积 18 ×（1 +
          {{ settings.wastePercent }}%）= {{ area }} m²
        </DescriptionsItem>
      </Descriptions>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-base font-semibold">展具单位</h3>
        <span class="text-muted-foreground">按实际摆放数量计量</span>
      </div>
      <Units />
    </template>
  </div>
</template>

<style scoped>
.rule-sections :deep(.ant-descriptions-header) {
  margin-bottom: 12px;
}

.rule-sections :deep(.ant-descriptions-view table) {
  table-layout: fixed;
}

.rule-sections :deep(.ant-descriptions-item-label) {
  width: 160px;
}

.rule-sections
  :deep(
    .ant-descriptions-bordered
      .ant-descriptions-view
      td.ant-descriptions-item-content
  ) {
  padding-block: 12px;
}

.rule-sections :deep(.ant-input-number-group-wrapper) {
  width: 168px;
  max-width: 100%;
}

.rule-sections :deep(.ant-input) {
  max-width: 320px;
}

@media (max-width: 767px) {
  .rule-sections :deep(.ant-descriptions-item-label) {
    width: 110px;
  }
}
</style>
