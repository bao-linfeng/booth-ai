import { footprint } from '../../placement-geometry'
import type { LayoutArch, LayoutEntity, PlanBlock } from '../../types'

export const ARCH_MODULE_MM = 496
export const ARCH_OFFSET_STEP_MM = 62
const ARCH_REACHES = [992, 1488, 1984, 2480, 2976, 3472, 3968]
type Point = { x: number; y: number }

export function wallFrame(wall: PlanBlock, depth: number) {
  const angle = wall.angle ?? (wall.width < wall.depth ? 90 : 0)
  const vertical = Math.abs(angle) % 180 === 90
  const length = Math.max(ARCH_MODULE_MM, Math.floor((vertical ? wall.depth : wall.width) / ARCH_MODULE_MM) * ARCH_MODULE_MM)
  const thickness = Math.round(vertical ? wall.width : wall.depth)
  const radians = angle * Math.PI / 180
  const along = { x: angle === 0 ? 1 : vertical ? 0 : Math.cos(radians), y: vertical ? Math.sign(Math.sin(radians)) : Math.sin(radians) }
  const normal = { x: -along.y, y: along.x }
  const x = Math.round(wall.x) - Math.min(0, along.x * length) - Math.min(0, normal.x * thickness)
  const y = Math.floor(depth - wall.y - footprint(wall).depth + 1e-7) - Math.min(0, along.y * length) - Math.min(0, normal.y * thickness)
  return { angle, length, thickness, along, normal, x, y }
}

export function inwardArchSide(wall: PlanBlock, width: number, depth: number): -1 | 1 {
  const { x, y, along, normal, length, thickness } = wallFrame(wall, depth)
  return (width / 2 - x - along.x * length / 2) * normal.x
    + (depth / 2 - y - along.y * length / 2) * normal.y >= thickness / 2 ? 1 : -1
}

export function archFrame(wall: PlanBlock, arch: LayoutArch, width: number, depth: number) {
  const frame = wallFrame(wall, depth)
  const side = arch.side ?? inwardArchSide(wall, width, depth)
  const face = side === 1 ? frame.thickness : 0
  const direction = { x: frame.normal.x * side, y: frame.normal.y * side }
  const mount = (offset: number): Point => ({
    x: frame.x + frame.along.x * offset + frame.normal.x * face,
    y: frame.y + frame.along.y * offset + frame.normal.y * face,
  })
  return { ...frame, side, direction, mount }
}

export function archFits(wall: LayoutEntity, arch: LayoutArch, width: number, depth: number) {
  const frame = archFrame(wall, arch, width, depth)
  if (!Number.isInteger(arch.offset) || arch.offset < 0 || arch.offset + arch.span > frame.length) return false
  const inside = ({ x, y }: Point) => x >= -1e-7 && x <= width + 1e-7 && y >= -1e-7 && y <= depth + 1e-7
  return [arch.offset, arch.offset + arch.span].every(offset => {
    const point = frame.mount(offset)
    return inside(point) && inside({ x: point.x + frame.direction.x * arch.reach, y: point.y + frame.direction.y * arch.reach })
  })
}

export function archReachOptions(wall: LayoutEntity, arch: LayoutArch, width: number, depth: number) {
  return ARCH_REACHES.filter(reach => archFits(wall, { ...arch, reach }, width, depth))
}

export function outOfBoundsArchWalls(entities: LayoutEntity[], width: number, depth: number) {
  return entities.filter(wall => wall.kind === 'wall' && wall.arches?.some(arch =>
    !archFits(wall, arch, width, depth) || !ARCH_REACHES.includes(arch.reach)
    || (arch.span !== ARCH_MODULE_MM && arch.span !== 2 * ARCH_MODULE_MM),
  ))
}

// The plan's origin is the front left. Use the outward normal so mirrored
// walls get the same elevation regardless of their drawing direction.
export function artworkDirection(wall: LayoutEntity, width: number, depth: number) {
  const { normal } = wallFrame(wall, depth)
  const outward = -inwardArchSide(wall, width, depth)
  return Math.abs(normal.x) > Math.abs(normal.y)
    ? (normal.x * outward > 0 ? 'right' : 'left')
    : (normal.y * outward > 0 ? 'front' : 'back')
}
