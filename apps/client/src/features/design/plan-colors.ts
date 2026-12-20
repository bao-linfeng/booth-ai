import { FRAME_THICKNESS_MM } from './product-system'
import type { LayoutEntity } from './types'
import './plan-colors.css'

export function wallTone(thickness: number, bare = false) {
  return bare ? 'bare' : thickness > FRAME_THICKNESS_MM ? 'thick' : 'standard'
}

export function planTone(entity: LayoutEntity) {
  if (entity.kind === 'fixture') return entity.fixtureKind ?? 'other'
  if (entity.kind !== 'wall') return entity.kind
  const vertical = Math.abs(entity.angle ?? (entity.width < entity.depth ? 90 : 0)) % 180 === 90
  return wallTone(vertical ? entity.width : entity.depth, entity.bare)
}
