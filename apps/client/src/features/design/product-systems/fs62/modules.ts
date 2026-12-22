import { footprint } from '../../placement-geometry'
import type { LayoutEntity } from '../../types'
import { outOfBoundsArchWalls } from './arch-geometry'

export const PRODUCT_NAME = 'FS62'
export const DOOR_HEIGHTS = [2480, 2418, 1984, 2976]
export const ARCH_SPANS = [496, 992]
export const FRAME_THICKNESS_MM = 62
export const FRAME_HEIGHT_MM = 2480
export const WALL_THICKNESSES = [62, 434, 620, 1116]
export const DEFAULT_ARCH_REACH = 1984
export const wallModules = [
  { name: '标准布画面墙', depth: 62 },
  { name: '厚展示墙', depth: 434 },
  { name: '裸框隔断', depth: 62, bare: true },
]

export function confirmationErrorFor(entity: LayoutEntity, widthMm: number, depthMm: number) {
  const angle = Math.abs(entity.angle ?? (entity.width < entity.depth ? 90 : 0))
  const vertical = angle % 180 === 90
  const length = vertical ? entity.depth : entity.width
  const thickness = vertical ? entity.width : entity.depth
  const bounds = footprint(entity)
  const right = entity.x + bounds.width
  const bottom = entity.y + bounds.depth

  if (![entity.x, entity.y, entity.width, entity.depth].every(Number.isFinite)
    || ![entity.x, entity.y, entity.width, entity.depth].every(Number.isInteger)
    || entity.width <= 0 || entity.depth <= 0) return '请填写有效的整数毫米位置和尺寸。'
  if (entity.x < 0 || entity.y < 0 || right > widthMm || bottom > depthMm) return '构件超出展位边界，请调整位置或尺寸后再确认。'
  if (entity.kind === 'wall' && (angle % 45 !== 0 || length < 496 || length % 496 !== 0 || !WALL_THICKNESSES.includes(thickness))) return '墙体角度须为 45° 的倍数，墙长须为 496 mm 模数，墙厚须符合 FS62 规格。'
  if (entity.kind === 'column' && (entity.width !== 62 || entity.depth !== 62)) return '立柱尺寸须为 62 × 62 mm。'
  if (entity.kind === 'door' && (entity.width !== 992 || entity.depth !== FRAME_THICKNESS_MM || !DOOR_HEIGHTS.includes(entity.height ?? 2480))) return '成品门须为 992 mm 宽、62 mm 厚，并使用标准门高。'
  if (entity.kind === 'wall' && outOfBoundsArchWalls([entity], widthMm, depthMm).length) return '顶部造型超出可用范围或不符合 FS62 模数，请调整后再确认。'
  return ''
}
