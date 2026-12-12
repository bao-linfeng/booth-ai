<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, Plus, Trash2 } from 'lucide-vue-next'
import type { LayoutEntity, LayoutEntityKind } from './types'

const props = defineProps<{
  width: number
  depth: number
  height: number
  wings: 'both' | 'left' | 'right' | 'none'
  stations: number
  entities: LayoutEntity[]
  selected: LayoutEntity | null
  checks: string[]
  summary: string
  activeTab: 'layout' | 'art'
  heightMm?: number
}>()

const emit = defineEmits<{
  'update:width': [value: number]
  'update:depth': [value: number]
  'update:height': [value: number]
  'update:wings': [value: 'both' | 'left' | 'right' | 'none']
  'update:stations': [value: number]
  'update:activeTab': [value: 'layout' | 'art']
  add: [kind: LayoutEntityKind, options: { name: string; depth?: number; height?: number; bare?: boolean; fixtureKind?: LayoutEntity['fixtureKind'] }]
  select: [id: string]
  updateSelected: [payload: Partial<LayoutEntity>]
  removeSelected: []
}>()

const wallEntities = computed(() => props.entities.filter(entity => entity.kind === 'wall' || entity.kind === 'column'))
const fixtureEntities = computed(() => props.entities.filter(entity => entity.kind === 'fixture' || entity.kind === 'door'))
const selectedName = computed(() => props.selected?.name || '未选择模块')
const doorHeight = ref(2480)
const archSpan = ref(496)
const archReach = ref(1984)
const archOffset = ref(0)
const wallModules = [
  { name: '标准布画面墙', depth: 62 },
  { name: '厚展示墙', depth: 434 },
  { name: '裸框隔断', depth: 62, bare: true },
]
const fixtureModules = [
  { name: '展柜', fixtureKind: 'display' }, { name: '接待台', fixtureKind: 'counter' },
  { name: '洽谈桌椅', fixtureKind: 'meeting' }, { name: '通用家具', fixtureKind: 'other' },
] as const
const selectedAngle = computed(() => props.selected?.angle ?? (props.selected && props.selected.width < props.selected.depth ? 90 : 0))
const wallLength = computed(() => selectedAngle.value === 90 ? props.selected?.depth ?? 0 : props.selected?.width ?? 0)
const canAddArch = computed(() => Number.isInteger(archOffset.value) && archOffset.value >= 0 && archOffset.value + archSpan.value <= wallLength.value && (props.selected?.arches?.length ?? 0) < 12)

function addArch() {
  if (!canAddArch.value || props.selected?.kind !== 'wall') return
  emit('updateSelected', { arches: [...(props.selected.arches ?? []), { span: archSpan.value, reach: archReach.value, offset: archOffset.value }] })
  archOffset.value += archSpan.value
}
</script>

<template>
  <section class="fs62-control-panel" aria-label="平面布局设置">
    <header class="fs62-control-header">
      <h2><span class="fs62-control-icon">☷</span> 方案微调</h2>
      <div class="fs62-control-tabs" role="tablist">
        <button type="button" :class="{ active: activeTab === 'layout' }" @click="emit('update:activeTab', 'layout')">布局设置</button>
        <button type="button" :class="{ active: activeTab === 'art' }" @click="emit('update:activeTab', 'art')">画面设置</button>
      </div>
    </header>

    <div class="fs62-control-scroll">
      <details class="fs62-control-section fs62-control-section--recognition" open>
        <summary><span>▸ 识别结果与待核对项</span><ChevronDown class="size-4" /></summary>
        <p>{{ summary || '当前为手动画布，可继续添加墙体和功能模块。' }}</p>
        <ul v-if="checks.length"><li v-for="check in checks" :key="check">{{ check }}</li></ul>
      </details>

      <template v-if="activeTab === 'layout'">
        <section class="fs62-control-section">
          <h3>展台尺寸</h3>
          <label>正面宽
            <select :value="width" @change="emit('update:width', Number(($event.target as HTMLSelectElement).value))">
              <option :value="3">3 米</option><option :value="4">4 米</option><option :value="5">5 米</option><option :value="6">6 米</option>
            </select>
          </label>
          <label>展位进深
            <select :value="depth" @change="emit('update:depth', Number(($event.target as HTMLSelectElement).value))">
              <option :value="3">3 米</option><option :value="4">4 米</option>
            </select>
          </label>
          <label>场馆限高
            <span class="fs62-input-unit"><input :value="Math.round(height * 1000)" type="number" min="2400" max="6000" step="50" @change="emit('update:height', Number(($event.target as HTMLInputElement).value) / 1000)" /><small>mm</small></span>
          </label>
          <p v-if="heightMm" class="fs62-control-hint">搭建含地面总高 {{ heightMm }} mm</p>
        </section>

        <section class="fs62-control-section">
          <h3>墙体与入口</h3>
          <div class="fs62-pill-grid">
            <button v-for="option in [{ value: 'both', label: '左右都有' }, { value: 'left', label: '仅左侧' }, { value: 'right', label: '仅右侧' }, { value: 'none', label: '仅后墙' }]" :key="option.value" type="button" :class="{ active: wings === option.value }" @click="emit('update:wings', option.value as typeof wings)">{{ option.label }}</button>
          </div>
        </section>

        <section class="fs62-control-section">
          <h3>墙体构件 <span>{{ wallEntities.length }}</span></h3>
          <div class="fs62-component-list">
            <button v-for="entity in wallEntities" :key="entity.id" type="button" :class="['fs62-component-row', selected?.id === entity.id && 'active']" @click="emit('select', entity.id)">
              <i :class="entity.kind === 'column' ? 'column' : 'wall'" />
              <span><strong>{{ entity.name }}</strong><small>{{ entity.sku || 'FS62 模块' }}</small></span><b>＋</b>
            </button>
          </div>
          <div class="fs62-module-grid">
            <button v-for="module in wallModules" :key="module.name" type="button" @click="emit('add', 'wall', module)">{{ module.name }} ＋</button>
            <button type="button" @click="emit('add', 'column', { name: '62 立柱' })">62 立柱 ＋</button>
          </div>
        </section>

        <section class="fs62-control-section">
          <h3>门模块</h3>
          <label>成品门尺寸<select v-model.number="doorHeight"><option v-for="size in [2480, 2418, 1984, 2976]" :key="size" :value="size">992 × {{ size }} mm</option></select></label>
          <button type="button" class="fs62-outline-button" @click="emit('add', 'door', { name: '成品门', height: doorHeight })"><Plus class="size-4" /> 添加成品门</button>
        </section>

        <section class="fs62-control-section">
          <h3>功能模块 <span>{{ fixtureEntities.length }}</span></h3>
          <div class="fs62-module-grid">
            <button v-for="module in fixtureModules" :key="module.name" type="button" @click="emit('add', 'fixture', module)">{{ module.name }} ＋</button>
          </div>
        </section>

        <section v-if="selected" class="fs62-control-section fs62-selected-section">
          <div class="fs62-selected-heading"><h3>已选模块</h3><button type="button" title="删除模块" @click="emit('removeSelected')"><Trash2 class="size-4" /></button></div>
          <strong>{{ selectedName }}</strong>
          <button v-if="selected.unconfirmed && selected.kind === 'wall'" type="button" class="fs62-outline-button" @click="emit('updateSelected', { unconfirmed: false })">确认墙体尺寸并纳入清单</button>
          <div class="fs62-selected-grid">
            <label>X <input :value="Math.round(selected.x)" type="number" @change="emit('updateSelected', { x: Number(($event.target as HTMLInputElement).value) })" /></label>
            <label>Y <input :value="Math.round(selected.y)" type="number" @change="emit('updateSelected', { y: Number(($event.target as HTMLInputElement).value) })" /></label>
            <label>宽 <input :value="Math.round(selected.width)" type="number" @change="emit('updateSelected', { width: Number(($event.target as HTMLInputElement).value) })" /></label>
            <label>深 <input :value="Math.round(selected.depth)" type="number" @change="emit('updateSelected', { depth: Number(($event.target as HTMLInputElement).value) })" /></label>
          </div>
          <button v-if="selected.kind === 'wall'" type="button" class="fs62-outline-button mt-2" @click="emit('updateSelected', { angle: selectedAngle === 90 ? 0 : 90, width: selected.depth, depth: selected.width })">旋转墙体 90°</button>
          <details v-if="selected.kind === 'wall' && !selected.unconfirmed" class="mt-3">
            <summary class="cursor-pointer text-sm font-medium">单端拱带（{{ selected.arches?.length ?? 0 }}）</summary>
            <div class="mt-2 grid grid-cols-2 gap-2">
              <label>带宽<select v-model.number="archSpan"><option :value="496">496 mm</option><option :value="992">992 mm</option></select></label>
              <label>进深<select v-model.number="archReach"><option v-for="size in [992, 1488, 1984, 2480, 2976]" :key="size" :value="size">{{ size }} mm</option></select></label>
              <label class="col-span-2">距墙起点（mm）<input v-model.number="archOffset" type="number" min="0" :max="Math.max(0, wallLength - archSpan)" step="62" /></label>
            </div>
            <button type="button" class="fs62-outline-button mt-2 disabled:opacity-50" :disabled="!canAddArch" @click="addArch"><Plus class="size-4" /> 添加单端拱带</button>
            <ul v-if="selected.arches?.length" class="mt-2 space-y-1 text-xs text-muted-foreground">
              <li v-for="(arch, index) in selected.arches" :key="index" class="flex items-center justify-between gap-2">
                <span>{{ arch.span }} × {{ arch.reach }} mm · 偏移 {{ arch.offset }} mm</span>
                <button type="button" class="p-1" :aria-label="`移除拱带 ${index + 1}`" @click="emit('updateSelected', { arches: selected.arches.filter((_, i) => i !== index) })"><Trash2 class="size-4" /></button>
              </li>
            </ul>
          </details>
        </section>
      </template>

      <section v-else class="fs62-control-section fs62-art-placeholder">
        <h3>墙面画面</h3>
        <p>进入画面设置后，可为后墙、侧墙逐面选择模板并调整品牌色。</p>
        <button type="button" class="fs62-outline-button" @click="emit('update:activeTab', 'layout')">返回布局设置</button>
      </section>
    </div>

    <footer class="fs62-control-footer">
      <button type="button" @click="emit('update:activeTab', 'art')">填写主题与装饰</button>
      <button type="button" @click="emit('update:activeTab', 'layout')">检查三维布局</button>
      <button type="button" class="primary" @click="emit('update:activeTab', 'art')">画面设计 <span>→</span></button>
    </footer>
  </section>
</template>

<style scoped>
.fs62-control-panel { display: flex; min-height: 0; flex-direction: column; background: hsl(var(--card)); }
.fs62-control-header { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: 1rem; border-bottom: 1px solid hsl(var(--border)); }
.fs62-control-header h2 { margin: 0; font-size: 1rem; font-weight: 700; }
.fs62-control-icon { color: hsl(var(--primary)); font-size: 1.15rem; }
.fs62-control-tabs { display: flex; gap: .2rem; padding: .2rem; border-radius: .55rem; background: hsl(var(--muted) / .7); }
.fs62-control-tabs button { padding: .4rem .65rem; border-radius: .4rem; color: hsl(var(--muted-foreground)); font-size: .75rem; }
.fs62-control-tabs button.active { background: hsl(var(--card)); color: hsl(var(--foreground)); box-shadow: 0 1px 3px hsl(var(--foreground) / .08); font-weight: 650; }
.fs62-control-scroll { max-height: calc(100vh - 290px); overflow: auto; padding: .7rem; scrollbar-gutter: stable; }
.fs62-control-section { display: grid; gap: .55rem; margin-bottom: .65rem; padding: .75rem; border: 1px solid hsl(var(--border)); border-radius: .65rem; background: hsl(var(--card)); }
.fs62-control-section h3 { display: flex; justify-content: space-between; margin: 0; font-size: .9rem; }
.fs62-control-section h3 span { color: hsl(var(--muted-foreground)); font-size: .75rem; font-weight: 500; }
.fs62-control-section label { display: grid; grid-template-columns: 5rem 1fr; align-items: center; gap: .55rem; color: hsl(var(--muted-foreground)); font-size: .75rem; }
.fs62-control-section select,.fs62-control-section input { width: 100%; height: 2.15rem; border: 1px solid hsl(var(--border)); border-radius: .45rem; background: hsl(var(--background)); padding: 0 .55rem; color: hsl(var(--foreground)); font-size: .8rem; }
.fs62-input-unit { display: flex; align-items: center; gap: .3rem; }
.fs62-input-unit small { color: hsl(var(--muted-foreground)); }
.fs62-control-hint { margin: 0; color: hsl(var(--muted-foreground)); font-size: .72rem; }
.fs62-control-section--recognition summary { display: flex; justify-content: space-between; cursor: pointer; list-style: none; color: hsl(var(--primary)); font-size: .78rem; font-weight: 700; }
.fs62-control-section--recognition summary::-webkit-details-marker { display: none; }
.fs62-control-section--recognition p,.fs62-control-section--recognition ul { margin: 0; color: hsl(var(--muted-foreground)); font-size: .72rem; line-height: 1.6; }
.fs62-control-section--recognition ul { padding-left: 1rem; }
.fs62-pill-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: .35rem; }
.fs62-pill-grid button,.fs62-module-grid button { min-height: 2rem; border: 1px solid hsl(var(--border)); border-radius: .4rem; background: hsl(var(--background)); color: hsl(var(--muted-foreground)); font-size: .75rem; }
.fs62-pill-grid button.active { border-color: hsl(var(--warning)); background: hsl(var(--warning) / .1); color: hsl(var(--foreground)); }
.fs62-component-list { display: grid; gap: .3rem; }
.fs62-component-row { display: flex; align-items: center; gap: .55rem; padding: .4rem; border-radius: .4rem; text-align: left; }
.fs62-component-row:hover,.fs62-component-row.active { background: hsl(var(--muted) / .65); }
.fs62-component-row i { width: 1.55rem; height: .8rem; border-radius: .2rem; background: hsl(202 24% 30%); }
.fs62-component-row i.column { background: hsl(163 24% 38%); }
.fs62-component-row span { display: grid; flex: 1; gap: .1rem; min-width: 0; }
.fs62-component-row strong { overflow: hidden; font-size: .76rem; text-overflow: ellipsis; white-space: nowrap; }
.fs62-component-row small { color: hsl(var(--muted-foreground)); font-size: .67rem; }
.fs62-component-row b { color: hsl(var(--muted-foreground)); font-size: 1rem; }
.fs62-outline-button { display: inline-flex; align-items: center; justify-content: center; gap: .35rem; min-height: 2.1rem; border: 1px solid hsl(var(--border)); border-radius: .45rem; background: hsl(var(--card)); color: hsl(var(--foreground)); font-size: .76rem; }
.fs62-outline-button:hover { border-color: hsl(var(--primary) / .6); background: hsl(var(--muted) / .45); }
.fs62-module-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: .35rem; }
.fs62-module-grid button:nth-child(1) { background: hsl(210 40% 88%); }
.fs62-module-grid button:nth-child(2) { background: hsl(30 60% 90%); }
.fs62-module-grid button:nth-child(3) { background: hsl(145 28% 88%); }
.fs62-module-grid button:nth-child(4) { background: hsl(190 15% 90%); }
.fs62-selected-heading { display: flex; align-items: center; justify-content: space-between; }
.fs62-selected-heading h3 { margin: 0; }
.fs62-selected-heading button { color: hsl(var(--destructive)); }
.fs62-selected-section > strong { font-size: .8rem; }
.fs62-selected-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: .4rem; }
.fs62-selected-grid label { display: grid; grid-template-columns: 1rem 1fr; gap: .25rem; font-size: .7rem; }
.fs62-art-placeholder p { margin: 0; color: hsl(var(--muted-foreground)); font-size: .78rem; line-height: 1.7; }
.fs62-control-footer { display: grid; grid-template-columns: 1fr 1fr 1.3fr; gap: .45rem; padding: .7rem; border-top: 1px solid hsl(var(--border)); }
.fs62-control-footer button { min-height: 2.4rem; border: 1px solid hsl(var(--border)); border-radius: .45rem; background: hsl(var(--card)); color: hsl(var(--foreground)); font-size: .72rem; }
.fs62-control-footer .primary { border-color: hsl(var(--warning)); background: hsl(var(--warning)); color: hsl(var(--foreground)); font-weight: 700; }
@media (max-width: 700px) { .fs62-control-scroll { max-height: none; } .fs62-control-footer { grid-template-columns: 1fr; } }
</style>
