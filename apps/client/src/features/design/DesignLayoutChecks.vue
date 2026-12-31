<script setup lang="ts">
import { computed, ref } from 'vue'
import { ClipboardCheck, LocateFixed } from 'lucide-vue-next'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'radix-vue'
import Button from '@/components/ui/button/Button.vue'
import type { DesignFixture } from '@/services/api/design/fixtures'
import { layoutChecks } from './layout-checks'
import { fitGeneratedLayout } from './generated-layout'
import type { TemplateLayout } from './product-system'
import type { LayoutEntity } from './types'

const props = defineProps<{
  entities: LayoutEntity[]
  config: TemplateLayout
  fixtureModels: DesignFixture[]
}>()
const emit = defineEmits<{ select: [id: string]; fit: [items: LayoutEntity[]] }>()
const open = ref(false)
const issues = computed(() => layoutChecks(props.entities, props.config, props.fixtureModels))
const blocking = computed(() => issues.value.filter(issue => issue.blocking).length)
const proposal = computed(() => {
  if (!open.value || !issues.value.length || !props.entities.some(item => item.id.startsWith('generated-'))) return
  const result = fitGeneratedLayout(props.entities, props.config)
  if (!result.checks.length || layoutChecks(result.entities, props.config, props.fixtureModels).length >= issues.value.length) return
  return result
})
function locate(id: string) {
  open.value = false
  emit('select', id)
}
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger as-child>
      <Button type="button" size="xs" variant="ghost" class="gap-1 text-xs" :class="{ 'text-destructive': blocking }">
        <ClipboardCheck aria-hidden="true" />布局检查<span v-if="issues.length">{{ issues.length }}</span>
      </Button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        aria-label="布局检查结果" side="top" align="end" :side-offset="8" :collision-padding="12"
        class="z-50 w-80 max-w-[calc(100vw-1.5rem)] rounded-lg border bg-card p-3 text-sm text-card-foreground shadow-lg"
      >
        <template v-if="issues.length">
          <p class="font-medium">{{ blocking }} 项必须修复 · {{ issues.length - blocking }} 项需复核</p>
          <p class="my-1 text-xs text-muted-foreground">可先保存草稿。点击问题定位构件。</p>
          <div v-if="proposal" class="my-2 space-y-2 rounded-md bg-muted p-2 text-xs">
            <div class="max-h-32 overflow-auto">
              <p v-for="(note, index) in proposal.checks" :key="index">{{ note }}</p>
            </div>
            <Button size="sm" @click="emit('fit', proposal.entities)">应用调整并将标准构件纳入清单</Button>
          </div>
          <ul class="max-h-[min(50dvh,20rem)] divide-y overflow-y-auto">
            <li v-for="(issue, index) in issues" :key="index">
              <Button
                type="button" variant="ghost" class="h-auto w-full justify-between whitespace-normal px-1 py-2 text-left text-xs"
                @click="locate(issue.id)"
              >
                <span><strong :class="{ 'text-destructive': issue.blocking }">{{ issue.blocking ? '须修复' : '待复核' }}</strong>{{ issue.message }}</span>
                <LocateFixed aria-hidden="true" />
              </Button>
            </li>
          </ul>
        </template>
        <p v-else>{{ entities.length ? '当前布局未发现需要处理的问题。' : '添加构件后即可检查布局。' }}</p>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
