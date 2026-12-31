import { footprint, nearestPlacement } from '../../placement-geometry'
import type { DesignBomLayout } from '@/services/api/design/bom'
import type { LayoutEntity, PlanBlock } from '../../types'
import { ARCH_MODULE_MM } from './arch-geometry'
import { FRAME_HEIGHT_MM } from './modules'

export const FRAME_WIDTH_MM = 992
export const DEFAULT_DECK_MM = 15
export const TOTAL_HEIGHT_MM = FRAME_HEIGHT_MM + DEFAULT_DECK_MM

// 未指定高度的墙由算量引擎按扣除地面后的可用高度取整模数。
export function defaultWallHeight(limitMm: number, deckMm = DEFAULT_DECK_MM) {
  return Math.floor((limitMm - deckMm) / ARCH_MODULE_MM) * ARCH_MODULE_MM
}
export const REAR_PANELS: Record<number, number> = { 3: 2, 4: 3, 5: 4, 6: 5 }
export interface TemplateLayout {
  width: number
  depth: number
  height: number
  wings: 'both' | 'left' | 'right' | 'none'
  stations: number
  carpet: 'gray' | 'charcoal' | 'sand'
  rearPanels?: number
  outer?: boolean
}

export function templateEntities(config: TemplateLayout): LayoutEntity[] {
  const width = config.width * 1000
  const depth = config.depth * 1000
  const maxPanels = REAR_PANELS[config.width] ?? Math.max(2, Math.floor(width / 992))
  const rearWidth = Math.max(1, Math.min(config.rearPanels ?? maxPanels, maxPanels)) * FRAME_WIDTH_MM
  const rearX = (width - rearWidth) / 2
  const result: LayoutEntity[] = [
    { id: 'rear-wall', name: '连续后墙', kind: 'wall', x: rearX, y: depth - 62, width: rearWidth, depth: 62, sku: 'FS62-992x2480', movable: false },
  ]
  for (const side of ['left', 'right'] as const) {
    if (config.wings !== 'both' && config.wings !== side) continue
    const x = side === 'left' ? rearX - 62 : rearX + rearWidth
    const label = side === 'left' ? '左' : '右'
    result.push(
      { id: `${side}-wall`, name: `${label}侧墙`, kind: 'wall', x, y: depth - 1054, width: 62, depth: 992, angle: 90, movable: false },
      { id: `${side}-column`, name: `${label}转角立柱`, kind: 'column', x, y: depth - 62, width: 62, depth: 62, sku: 'W3094', movable: false },
    )
  }
  const deskCount = Math.ceil(config.stations / 3)
  for (let index = 0; index < deskCount; index++) {
    const deskX = deskCount === 1 ? width / 2 : width * (0.175 + index * 0.65 / (deskCount - 1))
    result.push({ id: `display-${index + 1}`, name: deskCount === 1 ? '试听展示台' : index ? '右侧试听展示台' : '左侧试听展示台', kind: 'fixture', x: Math.max(0, Math.min(width - 1556, deskX - 778)), y: depth * .48, width: 1556, depth: 560, height: 938, fixtureKind: 'display', movable: true })
  }
  result.push({ id: 'hero-table', name: '主推样品台', kind: 'fixture', x: width / 2 - 600, y: depth - 650, width: 1200, depth: 480, height: 960, fixtureKind: 'display', movable: true })
  // Narrow booths can have intersecting desks or a desk crossing a side wall.
  const placed: LayoutEntity[] = []
  for (const entity of result) {
    placed.push(entity.movable ? nearestPlacement(entity, placed, width, depth) ?? entity : entity)
  }
  return placed
}

export function toBomLayout(config: TemplateLayout, entities: LayoutEntity[], checks: string[] = []): DesignBomLayout {
  const layout: DesignBomLayout = {
    width: Math.round(config.width * 1000), depth: Math.round(config.depth * 1000), height: Math.round(config.height * 1000),
    carpet: config.carpet, outer: config.outer, walls: [], doors: [], columns: [], fixtures: [], checks: [...checks],
  }
  for (const entity of entities) {
    const { id, kind, x, y, width, depth, height, bare, sku, fixtureKind } = entity
    const name = entity.name.trim().slice(0, 80) || '未命名模块'
    const location = { name, x, y: Math.floor(layout.depth - y - footprint(entity).depth + 1e-7), angle: entity.angle }
    if (entity.unconfirmed) {
      layout.checks?.push(`「${name}」为识别投影，结构、型号或净尺寸待核，未计入物料。`)
      continue
    }
    if (kind === 'wall') {
      const angle = entity.angle ?? (width < depth ? 90 : 0)
      const vertical = Math.abs(angle) % 180 === 90
      layout.walls.push({ ...location, id, length: Math.round(vertical ? depth : width), thickness: Math.round(vertical ? width : depth), angle, height, bare, arches: entity.arches })
    } else if (kind === 'column') {
      if (width === 62 && depth === 62) layout.columns.push({ ...location, height, angle: entity.angle })
      else layout.checks?.push(`「${name}」的规格并非 62 × 62 mm，立柱切长和连接件待核。`)
    } else if (kind === 'door') {
      if (Math.round(width) === 992) layout.doors.push({ ...location, height: height ?? FRAME_HEIGHT_MM })
      else layout.checks?.push(`「${name}」的门宽并非 992 mm，没有匹配的成品门料号。`)
    } else layout.fixtures.push({ ...location, width: Math.round(width), depth: Math.round(depth), height, sku, modelId: entity.modelId, kind: fixtureKind })
  }
  return layout
}

/** BOM 坐标从左上角起算，编辑器预览从左下角起算。 */
export function bomPreview(layout: DesignBomLayout) {
  const blocks: PlanBlock[] = []
  for (const wall of layout.walls) {
    const vertical = Math.abs(wall.angle) % 180 === 90
    blocks.push({ ...wall, kind: 'wall', width: vertical ? wall.thickness : wall.length, depth: vertical ? wall.length : wall.thickness })
  }
  for (const item of layout.columns) blocks.push({ ...item, kind: 'column', width: 62, depth: 62 })
  for (const item of layout.doors) blocks.push({ ...item, kind: 'door', width: FRAME_WIDTH_MM, depth: 62 })
  for (const item of layout.fixtures) blocks.push({ ...item, kind: 'fixture', fixtureKind: item.kind })
  for (const block of blocks) block.y = layout.depth - block.y - footprint(block).depth
  return { width: layout.width, depth: layout.depth, blocks }
}
