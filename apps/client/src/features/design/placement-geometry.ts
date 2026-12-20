import type { LayoutEntity } from './types'

export const WALL_SNAP_MM = 120

type Box = Pick<LayoutEntity, 'x' | 'y' | 'width' | 'depth' | 'kind' | 'angle'>

export function planAngle(entity: Box) {
  return entity.angle ?? (entity.kind === 'wall' && entity.width < entity.depth ? 90 : 0)
}

export function verticalWall(entity: Box) {
  return entity.kind === 'wall' && Math.abs(planAngle(entity)) % 180 === 90
}

// x/y locate the lower left of the rotated bounds. Vertical walls already store swapped dimensions.
export function footprint(entity: Box) {
  const angle = planAngle(entity) - (verticalWall(entity) ? 90 : 0)
  const radians = angle * Math.PI / 180
  const c = Math.cos(radians)
  const s = Math.sin(radians)
  const width = Math.round((Math.abs(c) * entity.width + Math.abs(s) * entity.depth) * 1e8) / 1e8
  const depth = Math.round((Math.abs(s) * entity.width + Math.abs(c) * entity.depth) * 1e8) / 1e8
  return { width, depth, angle, cx: entity.x + width / 2, cy: entity.y + depth / 2,
    axes: [[c, -s], [s, c]], halves: [entity.width / 2, entity.depth / 2] }
}

export function entitiesOverlap(a: Box, b: Box) {
  const first = footprint(a)
  const second = footprint(b)
  // Separating axis test, allowing edge contact.
  return [...first.axes, ...second.axes].every(([x, y]) => {
    const radius = (box: typeof first) => box.axes.reduce((sum, [u, v], i) =>
      sum + box.halves[i] * Math.abs(x * u + y * v), 0)
    return Math.abs((first.cx - second.cx) * x + (first.cy - second.cy) * y) < radius(first) + radius(second) - 1e-7
  })
}

export function rotateEntity(entity: LayoutEntity, degrees: number, width: number, depth: number) {
  const angle = ((Math.round(degrees / 45) * 45 % 360) + 360) % 360
  const next = { ...entity, angle }
  if (verticalWall(entity) !== verticalWall(next)) {
    next.width = entity.depth
    next.depth = entity.width
  }
  const before = footprint(entity)
  const after = footprint(next)
  if (after.width > width || after.depth > depth) return null
  next.x = Math.max(0, Math.min(Math.floor(width - after.width), Math.round(before.cx - after.width / 2)))
  next.y = Math.max(0, Math.min(Math.floor(depth - after.depth), Math.round(before.cy - after.depth / 2)))
  return next
}

export function positionIsClear(entity: LayoutEntity, x: number, y: number, others: LayoutEntity[]) {
  const candidate = { ...entity, x, y }
  return others.every(other => other.id === entity.id || !entitiesOverlap(candidate, other))
}

export function resolveEntityPosition(entity: LayoutEntity, x: number, y: number, others: LayoutEntity[], widthMm: number, depthMm: number) {
  const bounds = footprint(entity)
  x = Math.max(0, Math.min(Math.floor(widthMm - bounds.width), x))
  y = Math.max(0, Math.min(Math.floor(depthMm - bounds.depth), y))
  if (entity.kind === 'wall' && planAngle(entity) % 90 === 0) {
    const snaps: Array<{ x: number; y: number; distance: number }> = []
    for (const other of others) {
      if (other.kind !== 'wall' || planAngle(other) % 90 !== 0 || other.id === entity.id) continue
      const horizontalOverlap = y < other.y + other.depth && y + entity.depth > other.y
      const verticalOverlap = x < other.x + other.width && x + entity.width > other.x
      if (horizontalOverlap) {
        for (const candidateX of [other.x - entity.width, other.x + other.width]) {
          const distance = Math.abs(candidateX - x)
          if (distance <= WALL_SNAP_MM) snaps.push({ x: candidateX, y, distance })
        }
      }
      if (verticalOverlap) {
        for (const candidateY of [other.y - entity.depth, other.y + other.depth]) {
          const distance = Math.abs(candidateY - y)
          if (distance <= WALL_SNAP_MM) snaps.push({ x, y: candidateY, distance })
        }
      }
    }
    snaps.sort((a, b) => a.distance - b.distance)
    const snap = snaps.find(candidate => candidate.x >= 0 && candidate.y >= 0
      && candidate.x + entity.width <= widthMm && candidate.y + entity.depth <= depthMm
      && positionIsClear(entity, candidate.x, candidate.y, others))
    if (snap) return { x: snap.x, y: snap.y }
  }

  if (positionIsClear(entity, x, y, others)) return { x, y }
  let resolvedX = x
  let resolvedY = y
  if (!positionIsClear(entity, resolvedX, entity.y, others)) resolvedX = entity.x
  if (!positionIsClear(entity, resolvedX, resolvedY, others)) resolvedY = entity.y
  if (!positionIsClear(entity, resolvedX, resolvedY, others)) return { x: entity.x, y: entity.y }

  return { x: resolvedX, y: resolvedY }
}
