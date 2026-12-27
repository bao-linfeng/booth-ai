<script setup lang="ts">
import type { BomItem, DesignSnapshot } from '#/api/core/projects';

import { computed, ref } from 'vue';

import { useAccess } from '@vben/access';

import {
  Alert,
  Button,
  Card,
  Image,
  ImagePreviewGroup,
  Tag,
} from 'ant-design-vue';

import { useVbenVxeGrid } from '#/adapter/vxe-table';

import DesignBomDetailModal from '../design/bom/components/DesignBomDetailModal.vue';
import DesignModelViewer from '../design/model-jobs/components/DesignModelViewer.vue';
import LayoutPreview from '../design/records/LayoutPreview.vue';
import { referenceText } from './design-review';

const props = defineProps<{ snapshot: DesignSnapshot; items: BomItem[] }>();
const emit = defineEmits<{ reload: [] }>();
const { hasAccessByCodes } = useAccess();
const bomModal = ref<InstanceType<typeof DesignBomDetailModal>>();
const labels: Record<string, string> = {
  full: '完整模型',
  structure: '结构模型',
  front: '正面效果图',
  left: '左侧效果图',
  right: '右侧效果图',
  background: '背景图',
  reference: '参考附件',
  logo: '品牌标志',
  product: '产品图',
  face: '墙面贴图',
  bom: '工程清单',
};
const measurementLabels = { count: '件数', length: '长度', area: '面积' };
const models = computed(() =>
  props.snapshot.files.filter(
    (file) => file.kind === 'full' || file.kind === 'structure',
  ),
);
const images = computed(() =>
  props.snapshot.files.filter((file) =>
    [
      'background',
      'face',
      'front',
      'left',
      'logo',
      'product',
      'reference',
      'right',
    ].includes(file.kind),
  ),
);
const omissions = computed(() =>
  props.snapshot.omissions.map((item) => {
    const [kind = '', reason] = item.split(':');
    return (
      (labels[kind] ?? kind) +
      (reason === 'stale' ? '版本不匹配，已省略' : '未提供')
    );
  }),
);
const [MaterialGrid] = useVbenVxeGrid<BomItem>({
  gridClass: 'p-0',
  gridOptions: {
    columns: [
      { field: 'ordinal', title: '行号', width: 70 },
      { field: 'productName', title: '物料', minWidth: 150 },
      { field: 'sku', title: '原始 SKU', minWidth: 130 },
      { field: 'productModel', title: '型号', minWidth: 120 },
      { field: 'specificationMm', title: '规格/mm', minWidth: 140 },
      { title: '原始计量', minWidth: 120, slots: { default: 'source' } },
      { title: '计价数量', minWidth: 160, slots: { default: 'measurement' } },
      { title: 'ERP 编码', minWidth: 130, slots: { default: 'erp' } },
      { title: '询价时参考单价', minWidth: 200, slots: { default: 'price' } },
      { title: '位置与算量依据', minWidth: 240, slots: { default: 'sources' } },
    ],
    pagerConfig: { enabled: false },
    showOverflow: false,
  },
});
</script>
<template>
  <div class="space-y-4">
    <Card :title="`${snapshot.title} · 设计 v${snapshot.revision}`">
      <template #extra>
        <Button @click="emit('reload')">刷新快照与文件链接</Button>
      </template>
      <div class="grid gap-4 xl:grid-cols-2">
        <LayoutPreview :layout="snapshot.layout" />
        <div
          v-if="hasAccessByCodes(['projects.asset-download'])"
          class="space-y-3"
        >
          <ImagePreviewGroup>
            <div class="flex flex-wrap gap-3">
              <figure v-for="file in images" :key="file.url">
                <Image :src="file.url" :width="180" :alt="file.name" />
                <figcaption>
                  {{ labels[file.kind] }} · {{ file.name }}
                </figcaption>
              </figure>
            </div>
          </ImagePreviewGroup>
          <div v-for="file in models" :key="file.kind">
            <Button :href="file.url" target="_blank" class="mb-2">
              下载{{ labels[file.kind] }} GLB
            </Button>
            <DesignModelViewer
              :src="file.url"
              :show-artwork="file.kind === 'full'"
            />
          </div>
          <p class="text-muted-foreground">{{ omissions.join('，') }}</p>
        </div>
        <Alert
          v-else
          type="info"
          message="需要项目资料下载权限才能查看冻结文件"
        />
      </div>
    </Card>
    <Card :title="`物料快照 · 清单 v${snapshot.bomRevision ?? '—'}`">
      <template #extra>
        <Button
          v-if="snapshot.bomVersionId && hasAccessByCodes(['design-bom.read'])"
          @click="bomModal?.open(snapshot.bomVersionId)"
        >
          工程清单与复核
        </Button>
      </template>
      <Alert
        v-if="snapshot.issues.length"
        class="mb-3"
        show-icon
        :type="snapshot.reviewed ? 'success' : 'warning'"
        :message="
          snapshot.reviewed
            ? '工程复核已放行'
            : '工程警告待复核，放行后请重新保存报价'
        "
        :description="snapshot.issues.map((item) => item.message).join('；')"
      />
      <MaterialGrid :table-data="props.items">
        <template #source="{ row }">
          {{ row.sourceQuantity }} {{ row.sourceUnit }}
        </template>
        <template #measurement="{ row }">
          <span v-if="row.measurementKind">{{
              measurementLabels[
                row.measurementKind as keyof typeof measurementLabels
              ]
            }}
            · {{ row.quantity }} {{ row.pricingUnit }}</span>
          <Tag v-else color="orange">待核计量</Tag>
        </template>
        <template #erp="{ row }">
          <span v-if="row.erpCode">{{ row.erpCode }}</span><Tag v-else color="orange">待核物料</Tag>
        </template>
        <template #price="{ row }">
          <span v-if="row.referencePrice != null">{{
            referenceText(row, row.quantity)
          }}</span>
          <Tag v-else color="orange">缺参考价，待核</Tag>
        </template>
        <template #sources="{ row }">
          <details
            v-for="(source, index) in (row as BomItem).sources"
            :key="index"
          >
            <summary class="cursor-pointer">
              {{ source.location }} · {{ source.qty }} {{ source.unit }}
            </summary>
            <p>{{ source.name }} {{ source.spec }}</p>
            <p v-for="(basis, i) in source.basis" :key="i">
              {{ basis.location }} · {{ basis.rule }} · {{ basis.formula }} =
              {{ basis.qty }}
            </p>
          </details>
        </template>
      </MaterialGrid>
    </Card>
    <DesignBomDetailModal
      v-if="hasAccessByCodes(['design-bom.read'])"
      ref="bomModal"
      @confirmed="emit('reload')"
    />
  </div>
</template>
