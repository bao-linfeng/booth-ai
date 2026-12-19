import { describe, expect, it } from 'vitest';

import { wallTransform } from '../layout';

describe('工作台 FS62 方案墙体投影', () => {
  it.each([
    [0, 100, 200],
    [90, 162, 200],
    [-90, 100, 1192],
  ])('将 %i 度墙体的包围盒坐标还原为旋转原点', (angle, x, y) => {
    expect(
      wallTransform({
        x: 100,
        y: 200,
        name: '背墙',
        thickness: 62,
        length: 992,
        angle,
      }),
    ).toBe(`translate(${x} ${y}) rotate(${angle})`);
  });
});
