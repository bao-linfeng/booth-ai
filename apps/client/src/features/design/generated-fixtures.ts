import { nearestPlacement } from './placement-geometry'
import type { LayoutEntity } from './types'

export function movableGeneratedFixture(item: LayoutEntity) {
  return item.kind === 'fixture' && item.id.startsWith('generated-fixture-') && !item.locked && item.movable !== false
}

export function placeGeneratedFixtures(entities: LayoutEntity[], widthMm: number, depthMm: number, checks: string[]): void {
  const placed: LayoutEntity[] = []
  const fixtures: LayoutEntity[] = []
  for (const entity of entities) {
    if (movableGeneratedFixture(entity)) {
      fixtures.push(entity)
    } else {
      placed.push(entity)
    }
  }

  // Keep large pieces such as tables in place before fitting chairs around them.
  fixtures.sort((a, b) => b.width * b.depth - a.width * a.depth)
  let moved = 0
  for (const fixture of fixtures) {
    const position = nearestPlacement(fixture, placed, widthMm, depthMm)
    if (!position) {
      checks.push(`「${fixture.name}」没有足够的可用空间，已保留识别位置，请手动调整。`)
    } else if (position.x !== fixture.x || position.y !== fixture.y) {
      fixture.x = position.x
      fixture.y = position.y
      moved++
    }
    placed.push(fixture)
  }
  if (moved) checks.push(`已自动调整 ${moved} 件展具的位置，请核对通行空间。`)
}
