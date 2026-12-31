import { entitiesOverlap, nearestPlacement, verticalWall } from '../../placement-geometry'
import type { LayoutEntity } from '../../types'
import { ARCH_MODULE_MM as step } from './arch-geometry'
import { TOTAL_HEIGHT_MM } from './bom-layout'
import { confirmationErrorFor, FRAME_THICKNESS_MM as post, WALL_THICKNESSES } from './modules'

// Keep projections against the booth perimeter when their thickness changes.
function anchor(start: number, size: number, next: number, limit: number) {
  const center = Math.round(start + (size - next) / 2)
  if (size >= limit) return center
  if (start === 0) return 0
  if (start + size === limit) return limit - next
  return Math.max(0, Math.min(center, limit - next))
}

export function fitGeneratedStructure(item: LayoutEntity, fixed: LayoutEntity[], width: number, depth: number, height: number) {
  if (height < TOTAL_HEIGHT_MM || item.arches?.length || item.height !== undefined || item.angle !== undefined) return
  const vertical = verticalWall(item)
  const length = vertical ? item.depth : item.width
  const thickness = vertical ? item.width : item.depth
  const column = /立柱|柱子|column|post/i.test(item.name) && length <= 2 * post && thickness >= post / 2
  const stock = WALL_THICKNESSES.reduce((best, size) =>
    Math.abs(size - thickness) < Math.abs(best - thickness) ? size : best)
  if (!column && (length < step / 2 || thickness < post / 2 || Math.abs(stock - thickness) > post)) return
  const joint = !column && fixed.find(other => other.kind === 'wall' && !other.unconfirmed
    && verticalWall(other) !== vertical && entitiesOverlap(item, other))

  // At a corner the second wall may need one fewer module to clear the first.
  const target = column ? post : Math.round(length / step) * step
  for (let span = target; span > 0 && span >= target - step; span -= step) {
    const w = column ? post : vertical ? stock : span
    const d = column ? post : vertical ? span : stock
    const candidate: LayoutEntity = {
      ...item, kind: column ? 'column' : 'wall', width: w, depth: d,
      x: anchor(item.x, item.width, w, width), y: anchor(item.y, item.depth, d, depth),
      angle: vertical && !column ? 90 : 0, unconfirmed: false,
    }
    // Preserve the joint when a full-length side is shortened to fit the rear wall.
    if (joint) {
      // A partial overlap at the end of a panel has no mounting holes.
      const alignEnd = (pos: number, size: number, start: number, run: number) => {
        if (Math.abs(pos - start) <= post) return start
        if (Math.abs(pos + size - start - run) <= post) return start + run - size
        return undefined
      }
      if (vertical) {
        candidate.y = joint.y > item.y + length / 2 ? joint.y - d : joint.y + joint.depth
        const x = alignEnd(candidate.x, w, joint.x, joint.width)
        if (x === undefined) return
        candidate.x = x
      } else {
        candidate.x = joint.x > item.x + length / 2 ? joint.x - w : joint.x + joint.width
        const y = alignEnd(candidate.y, d, joint.y, joint.depth)
        if (y === undefined) return
        candidate.y = y
      }
    }
    if (candidate.x < 0 || candidate.y < 0 || candidate.x + w > width || candidate.y + d > depth) continue
    const result = nearestPlacement(candidate, fixed, width, depth)
    if (!result || confirmationErrorFor(result, width, depth)) continue
    if (joint && (result.x !== candidate.x || result.y !== candidate.y)) continue
    const dx = Math.abs(result.x - candidate.x), dy = Math.abs(result.y - candidate.y)
    if ((vertical ? dx : dy) > post || (vertical ? dy : dx) > step / 2) continue
    return result
  }
}
