<script setup lang="ts">
import type { SchemeAssetWithImage } from '#/api/core/assets';
import type { SchemeListRow, SchemeOptionsResult } from '#/api/core/schemes';

import { computed } from 'vue';

import { Button, Image, ImagePreviewGroup, Tag } from 'ant-design-vue';

import { assetItems, bomLabels } from '../list/progress';
import { blocked, spec } from './rules';
const props = defineProps<{
  scheme: SchemeListRow;
  assets: SchemeAssetWithImage[];
  options: SchemeOptionsResult;
  allowed: (tab: string) => boolean;
}>();
defineEmits<{ go: [string] }>();
const images = computed(() =>
  props.assets
    .filter((a) => a.type === 'rendering' && a.isActive && a.previewUrl)
    .toSorted((a, b) => a.sortOrder - b.sortOrder),
);
const tags = computed(() => {
  const s = props.scheme;
  const ids = new Set([
    s.budgetTierId,
    s.styleId,
    ...s.industryIds,
    ...s.zoneIds,
    ...s.featureIds,
  ]);
  return [
    ...Object.values(props.options)
      .flat()
      .filter((o) => ids.has(o.id))
      .map((o) => o.label),
    ...(s.keywords ?? []),
  ];
});
</script>
<template>
  <div class="space-y-5">
    <div class="grid gap-4 md:grid-cols-3">
      <ImagePreviewGroup>
        <Image
          v-for="a of images"
          :key="a.id"
          width="100%"
          :src="a.previewUrl!"
          :alt="a.name"
        />
      </ImagePreviewGroup>
      <div v-if="!images.length" class="text-muted-foreground">
        暂无可预览的效果图
      </div>
    </div>
    <div>
      {{ spec(scheme, options) }}
      <Tag v-for="(t, i) in tags" :key="i">{{ t }}</Tag>
    </div>
    <div class="flex flex-wrap gap-2">
      <Button
        v-for="item in assetItems(scheme)"
        :key="item.type"
        :danger="!!item.issue"
        :disabled="!allowed('assets')"
        @click="$emit('go', 'assets')"
      >
        {{ item.label }} {{ item.count }} / {{ item.target }}{{ item.issue }}
      </Button>
    </div>
    <div>
      物料清单 ·
      {{ scheme.bomStatus ? bomLabels[scheme.bomStatus] : '无可用信息' }} ·
      最近审核 ·
      <template v-if="scheme.latestReview">
        修订 {{ scheme.latestReview.schemeRevision }}
        {{ scheme.latestReview.phase === 'overall' ? '整体审核' : '资源核验'
        }}{{ scheme.latestReview.decision === 'pass' ? '通过' : '驳回' }}
        {{ scheme.latestReview.notes }}
</template><template v-else>暂无可见记录</template>
    </div>
    <div v-if="scheme.lastUnpublishReason">
      最近下架原因 · {{ scheme.lastUnpublishReason }}
    </div>
    <strong>发布阻断项</strong>
    <div v-if="scheme.blockers === null">无发布检查权限</div>
    <div v-else-if="!scheme.blockers?.length">无阻断项</div>
    <div v-else class="flex flex-wrap gap-2">
      <Button
        v-for="r of blocked(scheme)"
        :key="r.code"
        :disabled="!allowed(r.tab)"
        @click="$emit('go', r.tab)"
      >
        {{ r.title }} · {{ allowed(r.tab) ? '去处理' : '无权限' }}
      </Button>
    </div>
  </div>
</template>
