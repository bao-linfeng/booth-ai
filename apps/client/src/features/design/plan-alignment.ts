import { footprint, planAngle, positionIsClear, WALL_SNAP_MM } from './placement-geometry'
import type { LayoutEntity } from './types'

export type PlanPoint = { x: number; y: number }
type Alignment = PlanPoint & { guideX?: number; guideY?: number }

function anchors(item: LayoutEntity) {
  const box = footprint(item)
  const points = [{ x: item.x, y: item.y }, { x: box.cx, y: box.cy }, { x: item.x + box.width, y: item.y + box.depth }]
  if (item.kind === 'wall' || item.kind === 'door') {
    const angle = planAngle(item) * Math.PI / 180
    const half = item.kind === 'wall' && Math.abs(planAngle(item)) % 180 === 90 ? item.depth / 2 : item.width / 2
    for (const side of [-1, 1]) points.push({ x: box.cx + side * half * Math.cos(angle), y: box.cy - side * half * Math.sin(angle) })
  }
  return points
}

export function alignPlacement(item: LayoutEntity, others: LayoutEntity[], width: number, depth: number): Alignment {
  const moving = anchors(item)
  const targets = [{ x: 0, y: 0 }, { x: width / 2, y: depth / 2 }, { x: width, y: depth }]
  const box = footprint(item)
  const limits = { x: width - box.width, y: depth - box.depth }
  const candidates: Record<'x' | 'y', { value: number; guide: number }[]> = { x: [], y: [] }
  const peers = others.filter(peer => peer.id !== item.id)
  for (const peer of peers) targets.push(...anchors(peer))
  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? box.width : box.depth
    const cross = axis === 'x' ? 'y' : 'x'
    let before = 0, after = axis === 'x' ? width : depth
    for (const peer of peers) {
      const bounds = footprint(peer)
      if (Math.abs((cross === 'x' ? bounds.cx - box.cx : bounds.cy - box.cy)) > (cross === 'x' ? bounds.width + box.width : bounds.depth + box.depth) / 2) continue
      const end = peer[axis] + (axis === 'x' ? bounds.width : bounds.depth)
      if (end <= item[axis]) before = Math.max(before, end)
      if (peer[axis] >= item[axis] + size) after = Math.min(after, peer[axis])
    }
    // Equal gaps between neighbours, or between a neighbour and the floor edge.
    const midpoint = (before + after) / 2
    const centered = Math.round(midpoint - size / 2)
    if (Math.abs(centered - item[axis]) <= WALL_SNAP_MM) candidates[axis].push({ value: centered, guide: midpoint })
    for (const target of targets) {
      for (const anchor of moving) {
        const delta = target[axis] - anchor[axis]
        const value = Math.round(item[axis] + delta)
        if (Math.abs(delta) <= WALL_SNAP_MM && value >= 0 && value <= limits[axis]) candidates[axis].push({ value, guide: target[axis] })
      }
    }
    candidates[axis].sort((a, b) => Math.abs(a.value - item[axis]) - Math.abs(b.value - item[axis]))
  }
  const result: Alignment = { x: item.x, y: item.y }
  for (const axis of ['x', 'y'] as const) {
    const match = candidates[axis].find(candidate => {
      const point = { ...result, [axis]: candidate.value }
      return point.x >= 0 && point.y >= 0 && point.x <= limits.x && point.y <= limits.y && positionIsClear(item, point.x, point.y, others)
    })
    if (match) {
      result[axis] = match.value
      result[axis === 'x' ? 'guideX' : 'guideY'] = match.guide
    }
  }
  return result
}
