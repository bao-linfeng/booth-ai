<script setup lang="ts">
import type { DesignBomRuleSettings } from './types';

import { computed, ref } from 'vue';

import { useMediaQuery } from '@vueuse/core';
import {
  Alert,
  Descriptions,
  DescriptionsItem,
  Input,
  InputNumber,
  Switch,
  Tag,
} from 'ant-design-vue';

import ConnectionRules from './ConnectionRules.vue';
import FrameSplitting from './FrameSplitting.vue';
import SpecificationGrid from './SpecificationGrid.vue';
import SupplementalRules from './SupplementalRules.vue';

defineProps<{ tab: string; disabled: boolean }>();
const settings = defineModel<DesignBomRuleSettings>({ required: true });
const compact = useMediaQuery('(max-width: 1023px)');
const columns = computed(() => (compact.value ? 1 : 2));
const fixtures = {
  meeting: '洽谈桌椅',
  counter: '接待台',
  display: '展示柜',
  other: '其他展具',
};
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
      <Descriptions title="螺栓布置" size="small" bordered :column="columns">
        <DescriptionsItem label="追加中间螺栓">
          <Switch v-model:checked="settings.middleBolt" :disabled="disabled" />
        </DescriptionsItem>
        <DescriptionsItem label="有效短边阈值">
          <InputNumber
            v-model:value="settings.longEdgeThresholdMm"
            :disabled="disabled || !settings.middleBolt"
            :min="992"
            :max="6000"
            :precision="0"
            addon-after="mm"
          />
        </DescriptionsItem>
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
      <Descriptions title="立柱与封盖" :column="columns" size="small" bordered>
        <DescriptionsItem label="立柱料号">
          <Input
            v-model:value="settings.columnSku"
            :maxlength="64"
            :disabled="disabled"
          />
        </DescriptionsItem>
        <DescriptionsItem label="封盖料号">
          <Input
            v-model:value="settings.capSku"
            :maxlength="64"
            :disabled="disabled"
          />
        </DescriptionsItem>
        <DescriptionsItem label="每根上端封盖">
          <InputNumber
            v-model:value="settings.topCaps"
            :min="0"
            :max="20"
            :precision="0"
            addon-after="个"
            :disabled="disabled"
          />
        </DescriptionsItem>
        <DescriptionsItem label="每根下端封盖">
          <InputNumber
            v-model:value="settings.bottomCaps"
            :min="0"
            :max="20"
            :precision="0"
            addon-after="个"
            :disabled="disabled"
          />
        </DescriptionsItem>
        <DescriptionsItem label="每端封盖外露">
          <InputNumber
            v-model:value="settings.columnCapExposureMm"
            :min="0"
            :max="62"
            :precision="0"
            addon-after="mm"
            :disabled="disabled"
          />
        </DescriptionsItem>
        <DescriptionsItem label="立柱截面">62 × 62 mm</DescriptionsItem>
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
      <Descriptions title="画面尺寸" :column="columns" size="small" bordered>
        <DescriptionsItem label="画面料号">
          <Input
            v-model:value="settings.graphicSku"
            :disabled="disabled"
            :maxlength="64"
          />
        </DescriptionsItem>
        <DescriptionsItem label="每个有效柱端外延">
          <InputNumber
            v-model:value="settings.cornerGraphicExtensionMm"
            :min="0"
            :max="62"
            :precision="0"
            addon-after="mm"
            :disabled="disabled"
          />
        </DescriptionsItem>
        <DescriptionsItem label="弧形框外侧展开长">
          <InputNumber
            v-model:value="settings.archOutsideGraphicMm"
            :min="1"
            :max="2000"
            :precision="1"
            addon-after="mm"
            :disabled="disabled"
          />
        </DescriptionsItem>
        <DescriptionsItem label="弧形框内侧展开长">
          <InputNumber
            v-model:value="settings.archInsideGraphicMm"
            :min="1"
            :max="2000"
            :precision="1"
            addon-after="mm"
            :disabled="disabled"
          />
        </DescriptionsItem>
        <DescriptionsItem label="每边包边预留">
          <InputNumber
            v-model:value="settings.hemMm"
            :min="0"
            :max="200"
            :precision="0"
            addon-after="mm"
            :disabled="disabled"
          />
        </DescriptionsItem>
        <DescriptionsItem label="每边裁切预留">
          <InputNumber
            v-model:value="settings.trimMm"
            :min="0"
            :max="200"
            :precision="0"
            addon-after="mm"
            :disabled="disabled"
          />
        </DescriptionsItem>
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
      <Descriptions title="地面与地毯" size="small" bordered :column="columns">
        <DescriptionsItem label="地面厚度">
          <InputNumber
            v-model:value="settings.deckMm"
            :min="0"
            :max="100"
            :precision="0"
            :disabled="disabled"
            addon-after="mm"
          />
          <span class="ml-3 inline-block text-muted-foreground">计入展台总高度</span>
        </DescriptionsItem>
        <DescriptionsItem label="地毯料号">
          <Input
            v-model:value="settings.carpetSku"
            :disabled="disabled"
            :maxlength="64"
            placeholder="可留空"
          />
        </DescriptionsItem>
        <DescriptionsItem label="地毯损耗率">
          <InputNumber
            v-model:value="settings.wastePercent"
            :min="0"
            :max="100"
            :disabled="disabled"
            addon-after="%"
          />
        </DescriptionsItem>
        <DescriptionsItem label="面积保留小数">
          <InputNumber
            v-model:value="settings.areaDecimals"
            :min="0"
            :max="6"
            :precision="0"
            :disabled="disabled"
            addon-after="位"
          />
        </DescriptionsItem>
        <DescriptionsItem label="备料示例" :span="columns">
          净铺设面积 6 × 3 = 18 m²，备料面积 18 ×（1 +
          {{ settings.wastePercent }}%）= {{ area }} m²
        </DescriptionsItem>
      </Descriptions>
      <Descriptions title="展具单位" :column="columns" size="small" bordered>
        <template #extra>
          <span class="text-muted-foreground">按实际摆放数量计量</span>
        </template>
        <DescriptionsItem
          v-for="(label, key) in fixtures"
          :key="key"
          :label="label"
        >
          <Input
            v-model:value="settings.fixtureUnits[key]"
            :disabled="disabled"
            :maxlength="12"
          />
        </DescriptionsItem>
      </Descriptions>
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
