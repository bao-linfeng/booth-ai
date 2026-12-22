export type LayoutEntityKind = 'wall' | 'column' | 'fixture' | 'door'

export interface LayoutArch {
  span: number
  reach: number
  offset: number
  side?: -1 | 1
}

export interface LayoutBrief {
  theme: string
  decor: string
}

export interface LayoutEntity {
  id: string
  name: string
  kind: LayoutEntityKind
  x: number
  y: number
  width: number
  depth: number
  color?: string
  sku?: string
  modelId?: string
  movable?: boolean
  locked?: boolean
  angle?: number
  height?: number
  bare?: boolean
  fixtureKind?: 'counter' | 'display' | 'meeting' | 'other'
  unconfirmed?: boolean
  arches?: LayoutArch[]
}

export type PlanBlock = Pick<LayoutEntity, 'kind' | 'x' | 'y' | 'width' | 'depth' | 'angle' | 'bare' | 'fixtureKind' | 'arches'>

export interface GeneratedLayoutDraft {
  width: number
  depth: number
  height: number
  entrance: 'bottom' | 'top' | 'left' | 'right' | 'unknown'
  summary: string
  checks: string[]
  entities: LayoutEntity[]
}
