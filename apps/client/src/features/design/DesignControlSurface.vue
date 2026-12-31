<script setup lang="ts">
import { ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { SlidersHorizontal } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet'

defineProps<{ title: string }>()
const narrow = useMediaQuery('(max-width: 800px)')
const open = ref(false)
watch(narrow, () => { open.value = false })
defineExpose({ reveal: () => { open.value = narrow.value } })
</script>

<template>
  <div class="design-control-host min-h-0 min-w-0">
    <slot v-if="!narrow" />
    <Sheet v-else v-model:open="open">
      <SheetTrigger as-child>
        <Button variant="outline" class="w-full"><SlidersHorizontal aria-hidden="true" />{{ title }}</Button>
      </SheetTrigger>
      <SheetContent side="bottom" :aria-describedby="undefined"
        class="flex h-[82dvh] flex-col gap-3 rounded-t-xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))] data-[state=closed]:duration-200 data-[state=open]:duration-200">
        <SheetTitle class="pe-6 text-lg font-semibold">{{ title }}</SheetTitle>
        <slot />
      </SheetContent>
    </Sheet>
  </div>
</template>
