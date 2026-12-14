<script setup lang="ts">
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'radix-vue'
import { X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = withDefaults(defineProps<{
  open: boolean
  src?: string
  alt?: string
  title?: string
  description?: string
  imageError?: boolean
  errorMessage?: string
}>(), {
  src: undefined,
  alt: '',
  title: undefined,
  description: undefined,
  imageError: false,
  errorMessage: undefined,
})

const emit = defineEmits<{
  'update:open': [open: boolean]
  'close-auto-focus': [event: Event]
  'image-error': [event: Event]
}>()
</script>

<template>
  <DialogRoot :open="props.open" @update:open="emit('update:open', $event)">
    <DialogPortal>
      <DialogOverlay
        class="fixed inset-0 z-50 bg-black/90 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
      />
      <DialogContent
        class="fixed inset-0 z-50 flex flex-col items-center justify-center outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
        @close-auto-focus="emit('close-auto-focus', $event)"
      >
        <!-- 顶部栏：标题 + 关闭按钮 -->
        <div class="absolute inset-x-0 top-0 flex items-start justify-between p-4">
          <div class="max-w-[calc(100%-3.5rem)]">
            <DialogTitle
              v-if="props.title"
              class="text-sm font-medium leading-tight text-white/90 drop-shadow"
            >{{ props.title }}</DialogTitle>
            <DialogDescription
              v-if="props.description"
              class="mt-0.5 text-xs text-white/55"
            >{{ props.description }}</DialogDescription>
          </div>
          <DialogClose
            class="shrink-0 rounded-full bg-white/10 p-2 text-white/80 backdrop-blur-sm transition-colors hover:bg-white/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            :aria-label="t('common.close')"
          >
            <X class="size-5" />
          </DialogClose>
        </div>

        <!-- 图片 -->
        <slot v-if="$slots.content" name="content" />
        <template v-else-if="props.src">
          <p
            v-if="props.imageError"
            role="alert"
            class="text-center text-sm text-white/70"
          >{{ props.errorMessage || t('controls.imageLoadError') }}</p>
          <img
            v-else
            :src="props.src"
            :alt="props.alt"
            class="max-h-[90dvh] w-auto object-contain"
            style="max-width: min(90vw, 1800px)"
            @error="emit('image-error', $event)"
          />
        </template>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
