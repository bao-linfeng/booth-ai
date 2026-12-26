<script setup lang="ts">
import type { BackgroundJobDetail } from '#/api/core/design/background-jobs';
import type { DesignArtwork } from '#/api/core/design/records';

import { computed, ref, watch } from 'vue';

import { VbenSelect } from '@vben/common-ui';

import { Alert, Image, Spin } from 'ant-design-vue';

import {
  DEFAULT_STYLES,
  paintArtwork,
} from '../../../../../../../../packages/fs62-artwork';

const props = defineProps<{
  config: DesignArtwork;
  job?: BackgroundJobDetail;
}>();
const selected = ref(props.config.activeFace);
const face = computed(
  () =>
    props.config.faces.find((item) => item.id === selected.value) ??
    props.config.faces[0],
);
const template = computed(() => {
  const { templates, style } = props.config;
  const key = face.value?.style ?? style;
  const selectedStyle =
    templates.find((item) => item.key === key) ??
    templates.find((item) => item.key === style) ??
    templates[0] ??
    DEFAULT_STYLES[key] ??
    DEFAULT_STYLES[style] ??
    DEFAULT_STYLES.coast;
  if (!selectedStyle) throw new Error('缺少画面预览模板');
  return selectedStyle;
});
const background = computed(() =>
  props.config.source === 'ai' && !face.value?.image
    ? props.job?.directions.find(
        (item) => item.direction === face.value?.direction,
      )?.previewUrl
    : undefined,
);
const preview = ref('');
const failed = ref(false);

watch(
  [face, background, template],
  async ([wall, url, style], _, cleanup) => {
    let current = true;
    cleanup(() => {
      current = false;
    });
    preview.value = '';
    failed.value = false;
    if (!wall) return;
    const config = props.config;
    try {
      const images = new Map<string, HTMLImageElement>();
      const sources = wall.image
        ? [wall.image]
        : [url, config.logo, config.product];
      await Promise.all(
        sources.map(async (src) => {
          if (!src) return;
          const image = new window.Image();
          image.crossOrigin = 'anonymous';
          image.src = src;
          await image.decode();
          images.set(src, image);
        }),
      );
      if (!current) return;
      const canvas = document.createElement('canvas');
      canvas.width = 1500;
      canvas.height = 680;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      paintArtwork(
        ctx,
        canvas.width,
        canvas.height,
        2,
        config,
        wall,
        style,
        url,
        (src) => images.get(src),
      );
      preview.value = canvas.toDataURL('image/png');
    } catch {
      if (current) failed.value = true;
    }
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex flex-col items-start gap-4">
    <div class="flex flex-wrap items-center gap-4">
      <VbenSelect
        v-if="face"
        aria-label="选择画面"
        class="w-auto min-w-52"
        :model-value="face.id"
        :options="
          config.faces.map((item) => ({ label: item.name, value: item.id }))
        "
        @update:model-value="(value) => (selected = String(value))"
      />
      <strong v-if="face?.image">自定义上传</strong>
      <strong v-else-if="background">AI 自定义画面</strong>
      <template v-else>
        <strong>官方模板 · {{ template.name }}</strong>
        <span class="flex items-center gap-2">
          <span
            class="inline-block size-4 rounded"
            :style="{ backgroundColor: config.accent || template.accent }"
          ></span>
          强调色 {{ config.accent || template.accent }}
        </span>
      </template>
      <a v-if="preview && face" :href="preview" :download="`${face.name}.png`">下载本面预览稿</a>
    </div>
    <div class="flex flex-wrap gap-4">
      <span>品牌 {{ config.brand || '—' }}</span>
      <span>主标题 {{ face?.title || config.title || '—' }}</span>
      <span>副标题 {{ config.subtitle || '—' }}</span>
    </div>
    <Alert v-if="!face" type="info" message="设计尚未配置可预览的墙面" />
    <template v-else>
      <Alert
        v-if="config.source === 'ai' && !background && !face.image"
        type="info"
        message="当前方向没有 AI 底图，显示模板预览"
      />
      <Alert
        v-if="failed"
        type="error"
        message="画面加载失败，请重新加载设计"
      />
      <Image
        v-else-if="preview"
        :src="preview"
        :alt="face.name"
        class="max-w-full"
        width="min(100%, 900px)"
      />
      <Spin v-else />
    </template>
  </div>
</template>
