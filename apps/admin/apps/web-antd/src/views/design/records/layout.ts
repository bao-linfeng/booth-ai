import type { Layout } from '#/api/core/design/records';

// 保存时客户端已将坐标转为旋转后包围盒的左上角。
export function planShape(item: Layout['fixtures'][number]) {
  const { width, depth, angle = 0 } = item;
  const radians = (angle * Math.PI) / 180;
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  const x = item.x - Math.min(0, width * c) - Math.min(0, -depth * s);
  const y = item.y - Math.min(0, width * s) - Math.min(0, depth * c);
  return {
    ...item,
    transform: `translate(${x} ${y}) rotate(${angle})`,
    cx: x + (width * c - depth * s) / 2,
    cy: y + (width * s + depth * c) / 2,
  };
}

type PlanItem = ReturnType<typeof planShape> & {
  tone: string;
  label?: boolean;
  arches?: { offset: number; y: number; span: number; reach: number }[];
};
export function planItems(layout: Layout): PlanItem[] {
  const walls = layout.walls.map((wall) => {
    const shape = planShape({
      ...wall,
      width: wall.length,
      depth: wall.thickness,
    });
    const radians = (wall.angle * Math.PI) / 180;
    const inward =
      (layout.depth / 2 - shape.cy) * Math.cos(radians) -
      (layout.width / 2 - shape.cx) * Math.sin(radians);
    let tone = 'standard';
    if (wall.bare) tone = 'bare';
    else if (wall.thickness > 62) tone = 'thick';
    return {
      ...shape,
      tone,
      arches: wall.arches?.map((arch) => ({
        ...arch,
        y:
          (arch.side ?? (inward >= 0 ? 1 : -1)) === 1
            ? wall.thickness
            : -arch.reach,
      })),
    };
  });
  const fixtures = layout.fixtures.map((item) => ({
    ...planShape(item),
    tone: item.kind ?? 'other',
    label: true,
  }));
  const columns = layout.columns.map((item) => ({
    ...planShape({ ...item, width: 62, depth: 62 }),
    tone: 'column',
  }));
  const doors = layout.doors.map((item) => ({
    ...planShape({ ...item, width: 992, depth: 62 }),
    tone: 'door',
    label: true,
  }));
  return [...walls, ...fixtures, ...columns, ...doors];
}
