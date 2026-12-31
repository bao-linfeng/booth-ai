import type { BoothPlan, LayoutGenerationInput } from '@/services/api/design/layouts'
import { fitGeneratedStructure, inwardArchSide } from './product-system'
import { movableGeneratedFixture, placeGeneratedFixtures } from './generated-fixtures'
import type { GeneratedLayoutDraft, LayoutEntity } from './types'

export function fitGeneratedLayout(source: LayoutEntity[], { width, depth, height }: Pick<LayoutGenerationInput, 'width' | 'depth' | 'height'>) {
  const entities = source.map(item => ({ ...item }))
  const checks: string[] = []
  const w = Math.round(width * 1000), d = Math.round(depth * 1000)
  const generated = entities.filter(item => item.kind === 'wall' && item.unconfirmed && item.id.startsWith('generated-wall-')
    && !item.locked && item.movable !== false)
  const fixed = entities.filter(item => !generated.includes(item) && !movableGeneratedFixture(item))
  generated.sort((a, b) => Math.max(b.width, b.depth) - Math.max(a.width, a.depth))
  for (const item of generated) {
    const fitted = fitGeneratedStructure(item, fixed, w, d, Math.round(height * 1000))
    if (fitted) {
      checks.push(`「${item.name}」按标准${fitted.kind === 'column' ? '立柱' : '墙体'} ${fitted.width} × ${fitted.depth} mm 估算，请核对现场尺寸。`)
      Object.assign(item, fitted)
    }
    fixed.push(item)
  }
  placeGeneratedFixtures(entities, w, d, checks)
  return { entities, checks }
}

export function generatedLayout(plan: BoothPlan, { width, depth, height }: LayoutGenerationInput): GeneratedLayoutDraft {
  const checks = [...plan.checks]
  const toMm = (part: { x: number; y: number; width: number; depth: number }) => ({ x: Math.round(part.x * width), y: Math.round(part.y * depth), width: Math.round(part.width * width), depth: Math.round(part.depth * depth) })
  const mapped: LayoutEntity[] = []
  plan.walls.forEach((part, index) => {
    const footprint = toMm(part)
    const vertical = footprint.width < footprint.depth
    if (part.lengthMm) {
      if (vertical) {
        footprint.depth = Math.min(part.lengthMm, depth * 1000)
        footprint.y = Math.min(footprint.y, depth * 1000 - footprint.depth)
      } else {
        footprint.width = Math.min(part.lengthMm, width * 1000)
        footprint.x = Math.min(footprint.x, width * 1000 - footprint.width)
      }
      checks.push(`「${part.name || '识别墙体'}」识别标注或场地边界为 ${part.lengthMm} mm，请核对现场尺寸。`)
    }
    mapped.push({ id: `generated-wall-${index}`, name: part.name || '识别墙体', kind: 'wall', ...footprint, movable: true, unconfirmed: true })
  })
  for (const structure of plan.topStructures) {
    const wall = mapped[structure.hostWall]
    if (!wall || wall.kind !== 'wall') {
      checks.push(`「${structure.name}」未能匹配依附墙，顶部构件位置待核。`)
      continue
    }
    const vertical = Math.abs(wall.angle ?? (wall.width < wall.depth ? 90 : 0)) === 90
    const span = Math.min(structure.spanMm, vertical ? wall.depth : wall.width)
    const reach = structure.reachMm
    const direction = structure.direction
    const inward = inwardArchSide(wall, width * 1000, depth * 1000)
    const side: -1 | 1 = vertical
      ? direction === 'left' ? 1 : direction === 'right' ? -1 : inward
      : direction === 'front' ? 1 : direction === 'back' ? -1 : inward
    wall.arches = [...(wall.arches ?? []), { span, reach, offset: Math.min(structure.offsetMm, Math.max(0, (vertical ? wall.depth : wall.width) - span)), side }]
    checks.push(`「${structure.name}」按图片投影添加至「${wall.name}」，伸出方向、弧段连接及尺寸待复核。`)
  }
  plan.storageRooms.forEach((part, index) => mapped.push({ id: `generated-storage-${index}`, name: part.name || '储藏间', kind: 'fixture', color: 'hsl(161 32% 78%)', ...toMm(part), movable: true, unconfirmed: true }))
  plan.fixtures.forEach((part, index) => mapped.push({ id: `generated-fixture-${index}`, name: part.name || '功能模块', kind: 'fixture', ...toMm(part), movable: true }))
  const fitted = fitGeneratedLayout(mapped, { width, depth, height })
  // The BOM also adds a note for each excluded projection. Keep room for those.
  const available = 80 - checks.length - fitted.entities.filter(item => item.unconfirmed).length
  if (fitted.checks.length <= available) checks.push(...fitted.checks)
  else if (available > 0) checks.push('已按标准规格和可用空间排布识别构件，请核对现场尺寸、展具间距及布局检查结果。')
  return { width, depth, height, checks, summary: plan.summary, entrance: plan.entrance, entities: fitted.entities }
}
