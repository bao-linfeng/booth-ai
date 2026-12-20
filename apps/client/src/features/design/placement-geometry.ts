import type { LayoutEntity } from './types'

export const WALL_SNAP_MM = 120

export function entitiesOverlap(a: Pick<LayoutEntity, 'x' | 'y' | 'width' | 'depth'>, b: Pick<LayoutEntity, 'x' | 'y' | 'width' | 'depth'>) {
  return a.x < b.x + b.width && a.x + a.width > b.x
    && a.y < b.y + b.depth && a.y + a.depth > b.y
}

export function positionIsClear(entity: LayoutEntity, x: number, y: number, others: LayoutEntity[]) {
  const candidate = { ...entity, x, y }
  return others.every(other => other.id === entity.id || !entitiesOverlap(candidate, other))
}

export function resolveEntityPosition(entity: LayoutEntity, x: number, y: number, others: LayoutEntity[], widthMm: number, depthMm: number) {
  if (entity.kind === 'wall') {
    const snaps: Array<{ x: number; y: number; distance: number }> = []
    for (const other of others) {
      if (other.kind !== 'wall' || other.id === entity.id) continue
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

  let resolvedX = x
  let resolvedY = y
  if (!positionIsClear(entity, resolvedX, entity.y, others)) resolvedX = entity.x
  if (!positionIsClear(entity, resolvedX, resolvedY, others)) resolvedY = entity.y
  if (!positionIsClear(entity, resolvedX, resolvedY, others)) return { x: entity.x, y: entity.y }

  return { x: resolvedX, y: resolvedY }
}
