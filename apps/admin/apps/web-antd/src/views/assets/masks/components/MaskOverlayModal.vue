<script setup lang="ts">
import type { SchemeAsset } from '#/api/core/assets';

import { ref } from 'vue';

import { useVbenModal } from '@vben/common-ui';

import { Slider, Spin } from 'ant-design-vue';

import { getAssetDownloadUrlApi } from '#/api/core/assets';

let sequence = 0;
const opacity = ref<number>(60);
const zoom = ref(100);
const renderingUrl = ref<string>('');
const maskUrl = ref<string>('');
const loading = ref<boolean>(false);
const errorMsg = ref<string>('');

const [Modal, modalApi] = useVbenModal({
  onOpenChange: (isOpen) => {
    if (!isOpen) {
      sequence++;
      renderingUrl.value = '';
      maskUrl.value = '';
      opacity.value = 60;
      zoom.value = 100;
      errorMsg.value = '';
    }
  },
});

async function open(maskRow: SchemeAsset, renderingRow: SchemeAsset) {
  const current = ++sequence;
  modalApi.open();
  loading.value = true;
  errorMsg.value = '';

  try {
    const [renderingRes, maskRes] = await Promise.all([
      getAssetDownloadUrlApi(
        renderingRow.schemeCode,
        renderingRow.id,
        'preview',
      ),
      getAssetDownloadUrlApi(maskRow.schemeCode, maskRow.id, 'preview'),
    ]);

    if (current !== sequence) return;
    renderingUrl.value = renderingRes.url;
    maskUrl.value = maskRes.url;
  } catch {
    if (current === sequence) errorMsg.value = '获取预览地址失败';
  } finally {
    if (current === sequence) loading.value = false;
  }
}

defineExpose({ open });
</script>

<template>
  <Modal class="w-[840px]" title="叠加预览" :footer="false">
    <div class="px-4 pb-4">
      <div class="mb-4 flex items-center gap-4">
        <span class="text-sm font-medium">蒙版透明度</span>
        <div class="flex-1">
          <Slider v-model:value="opacity" :min="0" :max="100" />
        </div>
        <span class="w-10 text-right text-sm">{{ opacity }}%</span>
        <span class="text-sm font-medium">放大检查</span>
        <div class="flex-1">
          <Slider v-model:value="zoom" :min="100" :max="400" :step="25" />
        </div>
        <span class="w-12 text-right text-sm">{{ zoom }}%</span>
      </div>

      <div
        class="h-[55vh] w-full overflow-auto rounded-lg bg-gray-100 dark:bg-gray-800"
      >
        <Spin v-if="loading" />
        <div v-else-if="errorMsg" class="text-destructive">{{ errorMsg }}</div>
        <div
          v-else-if="renderingUrl && maskUrl"
          class="relative"
          :style="{ width: `${zoom}%`, height: `${zoom}%` }"
        >
          <img
            :src="renderingUrl"
            class="absolute inset-0 h-full w-full object-contain"
            alt="效果图"
          />
          <img
            :src="maskUrl"
            class="absolute inset-0 h-full w-full object-contain"
            :style="{ opacity: opacity / 100 }"
            alt="蒙版"
          />
        </div>
      </div>
    </div>
  </Modal>
</template>
