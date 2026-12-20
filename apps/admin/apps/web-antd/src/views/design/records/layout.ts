import type { Layout } from '#/api/core/design/records';

// 设计布局记录的是旋转后包围盒的左上角，SVG 以墙体局部原点旋转。
export function wallTransform(wall: Layout['walls'][number]) {
  const radians = (wall.angle * Math.PI) / 180;
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  const x =
    wall.x - Math.min(0, wall.length * c) - Math.min(0, -wall.thickness * s);
  const y =
    wall.y - Math.min(0, wall.length * s) - Math.min(0, wall.thickness * c);
  return `translate(${x} ${y}) rotate(${wall.angle})`;
}
