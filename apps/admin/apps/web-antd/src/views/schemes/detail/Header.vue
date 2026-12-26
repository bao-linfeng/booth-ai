<script setup lang="ts">
import type { SchemeListRow, SchemeOptionsResult } from '#/api/core/schemes';

import { computed } from 'vue';

import { Button, Image, Tag } from 'ant-design-vue';

import { progressLabels } from '../list/progress';
import { blocked, spec } from './rules';
const props = defineProps<{
  scheme: SchemeListRow;
  options: SchemeOptionsResult;
  allowed: (tab: string) => boolean;
}>();
defineEmits<{ go: [string]; back: [] }>();
const next = computed(() =>
  props.scheme.publishStatus === 'published' && props.scheme.canSelect
    ? 'publish'
    : (blocked(props.scheme)[0]?.tab ?? 'publish'),
);
const actions: Record<string, string> = {
  basic: '完善基础信息',
  assets: '维护方案资源',
  checklist: '维护物料清单',
  publish: '查看审核发布',
};
</script>
<template>
  <div class="flex flex-wrap items-center gap-4">
    <Image v-if="scheme.coverUrl" :width="120" :src="scheme.coverUrl" />
    <div v-else class="bg-muted rounded p-5 text-sm">
      {{ scheme.coverFailed ? '封面加载失败' : '暂无封面' }}
    </div>
    <div class="flex-1 space-y-2">
      <div class="flex flex-wrap items-center gap-2">
        <strong class="text-lg">{{ scheme.name }}</strong>{{ scheme.code }} · 修订 {{ scheme.editRevision }}
        <Tag
          :color="scheme.publishStatus === 'published' ? 'success' : 'default'"
        >
          {{
            { draft: '草稿', published: '已发布', unpublished: '已下架' }[
              scheme.publishStatus
            ]
          }}
        </Tag>
        <Tag v-if="scheme.maintenanceStatus" color="processing">
          {{ progressLabels[scheme.maintenanceStatus] }}
        </Tag>
      </div>
      <div class="text-muted-foreground">{{ spec(scheme, options) }}</div>
    </div>
    <Button
      v-access:code="['match-analytics.read']"
      @click="
        $router.push({
          name: 'MatchAnalytics',
          query: { schemeCode: scheme.code },
        })
      "
    >
      匹配表现
    </Button>
    <Button @click="$emit('back')">返回列表</Button>
    <Button v-if="allowed(next)" type="primary" @click="$emit('go', next)">
      {{ actions[next] }}
    </Button>
  </div>
</template>
