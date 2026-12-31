import type { DesignFixture } from '@/services/api/design/fixtures'
import { entitiesOverlap, footprint, planAngle } from './placement-geometry'
import { ARCH_MODULE_MM, confirmationErrorFor, DEFAULT_DECK_MM, defaultWallHeight, FRAME_HEIGHT_MM, type TemplateLayout } from './product-system'
import type { LayoutEntity } from './types'
import { overHeightFixtures } from './useLayoutEditing'

export interface LayoutCheck {
  id: string
  message: string
  blocking: boolean
}

export function layoutChecks(entities: LayoutEntity[], config: TemplateLayout, fixtureModels: DesignFixture[] = [], deck = DEFAULT_DECK_MM): LayoutCheck[] {
  const width = Math.round(config.width * 1000)
  const depth = Math.round(config.depth * 1000)
  const height = Math.round(config.height * 1000)
  const autoHeight = defaultWallHeight(height, deck)
  const tallFixtures = new Set(overHeightFixtures(entities, fixtureModels, config.height, deck))
  const bounds = entities.map(footprint)
  const results: LayoutCheck[] = []
  for (const [index, item] of entities.entries()) {
    const report = (message: string, blocking = true) => {
      results.push({ id: item.id, message: '「' + item.name + '」' + message, blocking })
    }
    const error = confirmationErrorFor(item, width, depth)
    // Recognition projections are already excluded by toBomLayout. Do not
    // turn their uncertain geometry into a blocking issue on a confirmed item.
    if (item.unconfirmed) {
      report('待复核，未纳入物料清单。' + error, false)
      continue
    }
    if (error) report(error)
    if (item.kind === 'wall') {
      if (item.height !== undefined && (item.height < ARCH_MODULE_MM || item.height % ARCH_MODULE_MM !== 0)) {
        report('墙高须为 496 mm 的整数倍，否则标准框、连接件与画面不会计入清单。')
      }
      if (planAngle(item) % 90 !== 0) report('请复核斜墙接头位置、孔位和加固件。', false)
    }
    if (item.kind === 'door' && !error) report('成品门计入清单，开向、门扇画面和专用连接件需人工复核。', false)
    const partHeight = item.height ?? (item.kind === 'door' ? FRAME_HEIGHT_MM : autoHeight)
    if (item.kind === 'fixture' ? tallFixtures.has(item) : partHeight + deck > height) {
      report('含地面高度超出场馆限高 ' + height + ' mm，请调整规格或限高。')
    }

    for (let otherIndex = 0; otherIndex < index; otherIndex++) {
      const other = entities[otherIndex]
      if (other.unconfirmed) continue
      // Reject disjoint bounds before running the rotated polygon test.
      if (item.x >= other.x + bounds[otherIndex].width || item.y >= other.y + bounds[otherIndex].depth
        || other.x >= item.x + bounds[index].width || other.y >= item.y + bounds[index].depth) continue
      if (!entitiesOverlap(item, other)) continue
      report('与「' + other.name + '」重叠，请移动或调整尺寸。')
    }
  }
  return results.sort((a, b) => Number(b.blocking) - Number(a.blocking))
}
