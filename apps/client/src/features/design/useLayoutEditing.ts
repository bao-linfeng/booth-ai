import { computed, ref, type Ref } from 'vue'
import type { DesignFixture } from '@/services/api/design/fixtures'
import type { LayoutEntity, LayoutEntityKind } from './types'
import { footprint, nearestPlacement, rotateEntity, planAngle, positionIsClear } from './placement-geometry'
import { confirmationErrorFor, DEFAULT_DECK_MM, FRAME_THICKNESS_MM, FRAME_WIDTH_MM, outOfBoundsArchWalls, templateEntities, type TemplateLayout } from './product-system'

export function overHeightFixtures(entities: LayoutEntity[], models: DesignFixture[], height: number, deck = DEFAULT_DECK_MM) {
  return entities.filter(entity => {
    if (entity.kind !== 'fixture') return false
    const model = models.find(item => item.id === entity.modelId)
    return (model?.height ?? entity.height ?? 0) + deck > Math.round(height * 1000)
  })
}

export function placementError(entity: LayoutEntity, others: LayoutEntity[], width: number, depth: number) {
  const box = footprint(entity)
  if (![entity.x, entity.y, entity.width, entity.depth].every(Number.isInteger)
    || entity.width <= 0 || entity.depth <= 0) return '位置和尺寸须为整数毫米，尺寸须大于零。'
  if (entity.x < 0 || entity.y < 0 || entity.x + box.width > width || entity.y + box.depth > depth) return '超出展位边界，请调整位置或尺寸。'
  if (!positionIsClear(entity, entity.x, entity.y, others)) return '与其他构件重叠，请调整位置或尺寸。'
  // Recognized walls can need multiple edits before their specifications are confirmed.
  return entity.unconfirmed ? '' : confirmationErrorFor(entity, width, depth)
}

export type AddOptions = Pick<LayoutEntity, 'name' | 'angle' | 'height' | 'bare' | 'fixtureKind'> & { depth?: number }

export function useLayoutEditing(config: TemplateLayout, entities: Ref<LayoutEntity[]>, selectedId: Ref<string | null>) {
  const selected = computed(() => entities.value.find(entity => entity.id === selectedId.value) ?? null)
  const editError = ref('')
  function selectEntity(id: string | null) {
    selectedId.value = id
    editError.value = ''
  }
  function updateSelected(patch: Partial<LayoutEntity>) {
    const entity = selected.value
    if (!entity) return false
    if (entity.locked) {
      editError.value = '请先解锁构件。'
      return false
    }
    const next = { ...entity, ...patch }
    if (entity.kind === 'wall' && next.angle === undefined && ('width' in patch || 'depth' in patch)) next.angle = planAngle(entity)
    const geometryChanged = ['width', 'depth', 'x', 'y', 'angle', 'unconfirmed', 'modelId'].some(key => key in patch)
    const error = geometryChanged ? placementError(next, entities.value, config.width * 1000, config.depth * 1000) : ''
    editError.value = error ? entity.name + '：' + error : ''
    if (error) return false
    Object.assign(entity, next)
    return true
  }
  function makeEntity(kind: LayoutEntityKind, options: AddOptions, point?: { x: number; y: number }): LayoutEntity {
    const vertical = kind === 'wall' && options.angle === 90
    const thickness = options.depth ?? FRAME_THICKNESS_MM
    const width = kind === 'column' ? FRAME_THICKNESS_MM : kind === 'fixture' ? 1200 : vertical ? thickness : FRAME_WIDTH_MM
    const depth = kind === 'fixture' ? 560 : vertical ? FRAME_WIDTH_MM : thickness
    return {
      ...options, id: crypto.randomUUID(), kind, movable: true, angle: options.angle ?? 0,
      x: Math.round((point?.x ?? config.width * 500) - width / 2), y: Math.round((point?.y ?? config.depth * 500) - depth / 2), width, depth,
    }
  }
  function addEntity(kind: LayoutEntityKind, options: AddOptions) {
    place(makeEntity(kind, options))
  }
  function place(candidate: LayoutEntity, exact = false) {
    const width = config.width * 1000, depth = config.depth * 1000
    const entity = exact ? candidate : nearestPlacement(candidate, entities.value, width, depth)
    if (!entity) {
      editError.value = '没有足够的空闲位置添加「' + candidate.name + '」，请先调整布局。'
      return
    }
    editError.value = placementError(entity, entities.value, width, depth)
    if (editError.value) return
    entities.value.push(entity)
    selectEntity(entity.id)
  }

  function duplicate() {
    const item = selected.value
    if (!item) return
    place({ ...item, id: crypto.randomUUID(), movable: true, locked: false,
      arches: item.arches?.map(arch => ({ ...arch })) })
  }
  function toggleLock() {
    const item = selected.value
    if (item) item.locked = !item.locked
    editError.value = ''
  }
  function rotateStep(delta: number) {
    const item = selected.value
    if (!item || item.kind === 'column') return
    const next = rotateEntity(item, planAngle(item) + delta, config.width * 1000, config.depth * 1000)
    if (next) updateSelected(next)
    else editError.value = '旋转后超出展位边界。'
  }
  function changeConfig(patch: Partial<TemplateLayout>) {
    const next = { ...config, ...patch }
    if (![next.width, next.depth].every(size => Number.isFinite(size) && size > 0)) {
      editError.value = '请填写有效的展台宽度和进深。'
      return
    }
    if ('height' in patch && (!Number.isFinite(next.height) || next.height < 2.4 || next.height > 6)) {
      editError.value = '场馆限高须在 2400 至 6000 mm 之间。'
      return
    }
    editError.value = ''
    if ('height' in patch) {
      config.height = next.height
      return
    }
    const width = Math.round(next.width * 1000)
    const depth = Math.round(next.depth * 1000)
    const resizing = config.width !== next.width || config.depth !== next.depth
    const before = new Map(templateEntities(config).map(item => [item.id, item]))
    const after = new Map(templateEntities(next).map(item => [item.id, item]))
    const candidates: LayoutEntity[] = []
    for (const item of entities.value) {
      const old = before.get(item.id)
      const replacement = after.get(item.id)
      const side = /^(left|right)-(wall|column)$/.test(item.id)
      if (!replacement && (old || ('wings' in patch && side))) {
        if (item.locked) {
          editError.value = '请先解锁「' + item.name + '」再更换预设。'
          return
        }
        continue
      }
      if (resizing && old && replacement && !item.movable && !item.locked) {
        // Follow the template only for dimensions and coordinates the user left unchanged.
        const updated = { ...item }
        if (planAngle(item) === planAngle(old)) {
          for (const key of ['x', 'y', 'width', 'depth'] as const) {
            if (item[key] === old[key]) updated[key] = replacement[key]
          }
        }
        candidates.push(updated)
      } else candidates.push(item)
    }
    for (const item of after.values()) {
      const requestedSide = 'wings' in patch && /^(left|right)-(wall|column)$/.test(item.id)
      if ((requestedSide || !before.has(item.id)) && !candidates.some(other => other.id === item.id)) candidates.push(item)
    }
    const placed: LayoutEntity[] = []
    const pending: LayoutEntity[] = []
    function reject(item: LayoutEntity) {
      const existing = entities.value.find(other => other.id === item.id)
      if (existing) selectEntity(existing.id)
      editError.value = '「' + item.name + '」或其顶部造型无法放入，请调整位置或尺寸。已保留原布局。'
    }
    // Keep valid locations first. Only displaced movable items need a new location.
    for (const item of [...candidates].sort((a, b) => Number(!!a.movable && !a.locked) - Number(!!b.movable && !b.locked))) {
      const box = footprint(item)
      if (item.x < 0 || item.y < 0 || item.x + box.width > width || item.y + box.depth > depth
        || !positionIsClear(item, item.x, item.y, placed)) {
        if (!resizing || !item.movable || item.locked) return reject(item)
        pending.push(item)
      } else placed.push(item)
    }
    for (const item of pending) {
      const moved = nearestPlacement(item, placed, width, depth)
      if (!moved) return reject(item)
      placed.push(moved)
    }
    const invalid = outOfBoundsArchWalls(placed, width, depth)[0]
    if (invalid) return reject(invalid)
    const byId = new Map(placed.map(item => [item.id, item]))
    entities.value = candidates.map(item => byId.get(item.id)!)
    Object.assign(config, patch)
    if (selectedId.value && !byId.has(selectedId.value)) selectEntity(null)
  }
  return { selected, editError, selectEntity, updateSelected, addEntity, changeConfig, duplicate, toggleLock, rotateStep, makeEntity, place }
}
