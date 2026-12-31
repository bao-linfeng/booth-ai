import type { RuleIssue } from '../types.js';
import { connectionLabels as labels, defaultFs62BomRules, findFrame, type Fs62BomRuleVersion } from './bom-rules.js';
import { fs62ArchFrameSku } from './dimensions.js';

import type { DesignLayout, Wall } from '../../layouts/types.js';
import type { BomRow, DesignBom } from '../../bom/types.js';

export interface Fs62DesignBom extends DesignBom {
  notes: string[];
  frames: number;
  columns: number;
  fixtures: number;
  doors: number;
  walls: number;
  arches: number;
  area: number;
  heightMm: number;
}

type Interval = [number, number];
type Point = [number, number];
type Rail = { x: number; y: number; length: number; thickness: number; angle: number };

const MODULE = 496;
const POST = 62;
const END_STOCK = [434, 620, 1116];
const EPS = 0.00001;
const dim = (width: number, height: number) => `${width} × ${height} mm`;
const near = (a: number, b: number) => Math.abs(a - b) < EPS;
const basis = (angle: number): Point => [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
const dot = ([x, y]: Point, [u, v]: Point) => x * u + y * v;
const position = ({ x, y }: { x: number; y: number }) => `X ${Math.round(x)} / Y ${Math.round(y)} mm`;

function split(length: number, sizes: number[]) {
  const parts: number[] = [];
  for (const size of sizes) {
    const count = Math.floor(length / size);
    parts.push(...Array<number>(count).fill(size));
    length %= size;
  }
  if (length !== 0) throw Object.assign(new Error('Incomplete frame split'), { statusCode: 400, reason: 'DESIGN_BOM_RULES_INVALID' });
  return parts;
}

function intervals(lengths: number[], start: number) {
  return lengths.map((size): Interval => {
    const end = start + size;
    const interval: Interval = [start, end];
    start = end;
    return interval;
  });
}

function holePositions(start: number, end: number, vertical: boolean, longEdgeThresholdMm: number) {
  const holes = (end - start) / POST;
  const indices = new Set([3, holes - 2]);
  if (end - start > longEdgeThresholdMm) indices.add(Math.floor(holes / 2) + (vertical || holes % 2 ? 1 : 0));
  return [...indices].map(index => start + (index - 0.5) * POST);
}

type Placement = { count: number; detail: string };
function edgeHoles(start: number, end: number, vertical: boolean, threshold: number) {
  const holes = holePositions(start, end, vertical, threshold);
  const length = end - start;
  const condition = Number.isFinite(threshold)
    ? `${length > threshold ? '>' : '≤'} ${threshold} mm，${length > threshold ? '追加中间孔' : '两端固定'}`
    : vertical
      ? '中间螺栓已关闭'
      : '两端固定';
  return { holes, count: holes.length, detail: `${vertical ? '竖' : '横'}边 ${length} mm ${condition}，孔位 ${holes.join('、')} mm` };
}
function matchingSeats(longEdgeThresholdMm: number, ...edges: Interval[][]) {
  let intersections = edges[0] ?? [];
  for (const edge of edges.slice(1)) {
    intersections = intersections.flatMap(([a, b]) =>
      edge.flatMap(([c, d]) => {
        const lo = Math.max(a, c),
          hi = Math.min(b, d);
        return hi - lo >= MODULE && (a - c) % POST === 0 ? [[lo, hi] as Interval] : [];
      }),
    );
  }
  const sections = intersections.map(([start, end]) => edgeHoles(start, end, true, longEdgeThresholdMm));
  const holes = sections.flatMap(section => section.holes);
  return { holes, count: holes.length, detail: sections.map(section => section.detail).join('；') };
}

function box(rail: Rail): Point[] {
  const [c, s] = basis(rail.angle);
  const x = rail.x - Math.min(0, rail.length * c) - Math.min(0, -rail.thickness * s);
  const y = rail.y - Math.min(0, rail.length * s) - Math.min(0, rail.thickness * c);
  return [0, rail.length].flatMap(u => [0, rail.thickness].map((v): Point => [x + u * c - v * s, y + u * s + v * c]));
}

function extent(rail: Rail, axis: Point): Interval {
  const values = box(rail).map(point => dot(point, axis));
  return [Math.min(...values), Math.max(...values)];
}

function overlap(a: Interval, b: Interval) {
  return Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
}

export function calculateFs62Bom(
  layout: DesignLayout,
  { version, settings }: Pick<Fs62BomRuleVersion, 'version' | 'settings'> = defaultFs62BomRules,
  issues?: RuleIssue[],
): Fs62DesignBom {
  const { deckMm, splitting, columnCapExposureMm, cornerGraphicExtensionMm, archOutsideGraphicMm, archInsideGraphicMm } = settings;
  const longEdgeThresholdMm = settings.middleBolt ? settings.longEdgeThresholdMm : Infinity;
  const spans = (length: number) => split(length, splitting.horizontal);
  const layers = (span: number, height: number, base: number) =>
    intervals(split(height, span === MODULE ? splitting.narrow : splitting.wide), base);
  function edgeAt(wall: Wall, height: number, projection: number, direction: number) {
    const axis = basis(wall.angle);
    const start = dot(box(wall)[0]!, axis);
    const offset = projection - start + (direction * POST) / 2;
    const panels = intervals(spans(wall.length), 0);
    const panel = panels.find(([left, right]) => offset >= left && offset < right) ?? (offset < 0 ? panels[0] : panels.at(-1));
    return layers(panel ? panel[1] - panel[0] : MODULE, height, wall.baseZ ?? 0);
  }

  function raisedConnectorSeats(host: Wall, hostHeight: number, branch: Wall, branchHeight: number, middle: number, side: number) {
    const axis = basis(host.angle);
    const start = dot(box(host)[0]!, axis);
    const panel = intervals(spans(host.length), start).find(([left, right]) => middle > left + EPS && middle < right - EPS);
    if (!panel) return { count: 0, detail: '', extraBolts: 0 };
    const [left, right] = panel;
    const adjacent = middle - POST * side;
    const offset = middle - left;
    if (!near(offset, Math.round((offset - POST / 2) / POST) * POST + POST / 2) || adjacent <= left + EPS || adjacent >= right - EPS)
      return { count: 0, detail: '', extraBolts: 0 };
    const bottom = branch.baseZ ?? 0;
    const seats = layers(right - left, hostHeight, 0)
      .slice(0, -1)
      .filter(([, seam]) => bottom < seam && seam < bottom + branchHeight && (seam - bottom) % POST === 0)
      .map(([, seam]) => seam);
    const shared = holePositions(left, right, false, Infinity).some(hole => near(hole, adjacent));
    return {
      count: seats.length,
      detail: `侧框高 ${branchHeight} mm，主框横缝 ${seats.join('、')} mm，相邻孔位距框端 ${Math.round(adjacent - left)} mm，${shared ? '共用' : '追加'}螺栓`,
      extraBolts: shared ? 0 : seats.length,
    };
  }

  const matchingHoles = (...edges: Interval[][]) => matchingSeats(longEdgeThresholdMm, ...edges);
  const groups = new Map<string, Map<string, BomRow>>();
  const notes = new Set<string>();
  function note(code: string, severity: RuleIssue['severity'], message: string) {
    if (notes.has(message) && severity === 'warning') return;
    notes.add(message);
    issues?.push({ code, severity, message });
  }
  for (const check of layout.checks ?? []) note('FS62_LAYOUT_CHECK', 'warning', check);
  const add = (
    group: string,
    sku: string,
    name: string,
    spec: string,
    qty: number,
    unit: string,
    location: string,
    rule = group,
    formula = spec,
  ) => {
    if (!qty) return;
    const rows = groups.get(group) ?? new Map<string, BomRow>();
    groups.set(group, rows);
    const key = JSON.stringify([sku, name, spec, unit]);
    const row = rows.get(key);
    const entry = { rule, location, formula, qty };
    if (row) {
      const previous = row.basis?.at(-1);
      if (group !== '连接与紧固件' && previous && previous.location === location && previous.rule === rule && previous.formula === formula)
        previous.qty += qty;
      else row.basis?.push(entry);
      row.qty += qty;
      const places = new Set(row.location.split('；'));
      if (location && !places.has(location)) row.location += `；${location}`;
    } else rows.set(key, { group, sku, name, spec, qty, unit, location, basis: [entry] });
  };

  const frame = (span: number, section: number, location: string, rule: string, source: number, parts: number[]) => {
    const item = findFrame(settings, span, section);
    if (!item) throw Object.assign(new Error('Frame not available'), { statusCode: 400, reason: 'DESIGN_BOM_RULES_INVALID' });
    add(
      '实体直框',
      item.sku,
      item.name,
      dim(item.width, item.height),
      1,
      '片',
      location,
      rule,
      `${source} mm → ${parts.join(' + ')} mm，取 ${span} × ${section} mm`,
    );
  };
  const codes = (key: keyof typeof labels) => settings.connections[key].map(item => item.sku.replace(/^FS62-/, '')).join(' 和 ');
  const hardware = (key: keyof typeof labels, placement: Placement, location: string, repeat = 1) => {
    const seats = placement.count * repeat;
    if (!seats) return 0;
    for (const item of settings.connections[key]) {
      add(
        '连接与紧固件',
        item.sku,
        item.name,
        item.spec,
        seats * item.quantity,
        item.unit,
        location,
        labels[key],
        `${placement.detail}，${repeat > 1 ? repeat + ' 组 × ' + placement.count + ' 孔 = ' : ''}${seats} 个有效位置 × ${item.quantity} ${item.unit}`,
      );
    }
    return seats;
  };
  const fixedEdge = (width: number) => edgeHoles(0, width, false, Infinity);
  const graphic = (name: string, width: number, height: number, location: string, extension = 0) => {
    const allowance = 2 * (settings.hemMm + settings.trimMm);
    const size = dim(width + allowance, Math.round((height + allowance) * 10) / 10);
    add(
      '画面排版',
      settings.graphicSku,
      name,
      size,
      1,
      '面',
      location,
      name,
      `设计 ${dim(width - extension, Math.round(height * 10) / 10)}，外延 ${extension} mm，宽高各预留 ${allowance} mm，生产 ${size}`,
    );
  };
  const column = (height: number, location: string) => {
    const { topCaps, bottomCaps } = settings;
    const top = topCaps ? columnCapExposureMm : 0,
      bottom = bottomCaps ? columnCapExposureMm : 0;
    add(
      '立柱与封盖',
      settings.columnSku,
      '62 立柱',
      `截面 ${dim(POST, POST)} · 下料长 ${height - top - bottom} mm`,
      1,
      '根',
      location,
      '立柱下料',
      `${height} − ${top} − ${bottom} mm`,
    );
    const spec =
      topCaps === bottomCaps
        ? `每根立柱上、下各装 ${topCaps} 个，每端外露 ${columnCapExposureMm} mm`
        : `上端 ${topCaps} 个，外露 ${top} mm，下端 ${bottomCaps} 个，外露 ${bottom} mm`;
    add(
      '立柱与封盖',
      settings.capSku,
      '62 立柱封盖',
      spec,
      topCaps + bottomCaps,
      '个',
      location,
      '立柱封盖',
      `${topCaps} + ${bottomCaps} 个`,
    );
  };
  let heightMm = deckMm;
  let archCount = 0;
  let standardArchCount = 0;
  let postCount = 0;
  const updateHeight = (height: number) => {
    heightMm = Math.max(heightMm, height + deckMm);
  };
  const defaultHeight = Math.floor((layout.height - deckMm) / MODULE) * MODULE;
  const walls = layout.walls.flatMap(wall => {
    const base = wall.baseZ ?? 0;
    const height = wall.height ?? Math.floor((layout.height - deckMm - base) / MODULE) * MODULE;
    if (
      wall.length % MODULE ||
      height < MODULE ||
      height % MODULE ||
      ![POST, ...END_STOCK].includes(wall.thickness) ||
      (wall.posts && wall.thickness === POST)
    ) {
      note('FS62_WALL_UNSUPPORTED', 'error', `「${wall.name}」的墙长、墙高或墙厚没有匹配的标准框，未计入实体、连接件与画面。`);
      return [];
    }
    updateHeight(base + height);
    return [{ wall, height, panels: spans(wall.length).map(span => ({ span, edges: layers(span, height, base) })) }];
  });

  const faceExtensions = new Map<Wall, { front: number; back: number }>();
  const postJoints = new Set<string>();
  const pairKey = (a: Wall, b: Wall) => JSON.stringify([a.id, b.id].sort());
  for (const post of layout.columns) {
    const rail = { ...post, length: POST, thickness: POST, angle: post.angle ?? 0 };
    const contacts = walls.flatMap(({ wall, height }) => {
      if (wall.posts || (wall.angle - rail.angle) % 90 !== 0) return [];
      const [c, s] = basis(wall.angle);
      const axis: Point = [c, s],
        normal: Point = [-s, c];
      const run = extent(wall, axis),
        across = extent(wall, normal);
      const postRun = extent(rail, axis),
        postAcross = extent(rail, normal);
      const start = near(postRun[1], run[0]);
      if (!start && !near(postRun[0], run[1])) return [];
      if (!near(postAcross[0], across[0]) && !near(postAcross[1], across[1])) return [];
      return [{ wall, height, edge: edgeAt(wall, height, start ? run[0] : run[1], start ? 1 : -1), normal, across, postAcross }];
    });
    for (const [i, a] of contacts.entries()) for (const b of contacts.slice(i + 1)) postJoints.add(pairKey(a.wall, b.wall));
    const height =
      post.height ?? (contacts.length ? Math.max(...contacts.map(({ wall, height }) => height + (wall.baseZ ?? 0))) : defaultHeight);
    if (height < MODULE) {
      note('FS62_COLUMN_HEIGHT_INVALID', 'error', `「${post.name}」没有可用的立柱高度，未计量。`);
      continue;
    }
    updateHeight(height);
    column(height, `${post.name}（${position(post)}）`);
    postCount++;
    const mounted = contacts.filter(contact => {
      const ranges = contact.edge
        .map(([low, high]): Interval => [low, Math.min(high, height)])
        .filter(([low, high]) => high - low >= MODULE);
      const seats = hardware('column', matchingHoles(ranges), `${contact.wall.name} / ${post.name}`);
      if (!seats) note('FS62_COLUMN_HOLES', 'warning', `「${contact.wall.name}」与「${post.name}」间没有足够的共同螺孔，连接件待核。`);
      return seats > 0;
    });
    if (!mounted.length) note('FS62_COLUMN_UNMOUNTED', 'warning', `「${post.name}」未匹配到安装孔位，仅计入立柱和封盖。`);
    const [a, b] = mounted;
    if (mounted.length !== 2 || !a || !b || !near(dot(a.normal, b.normal), 0)) continue;
    for (const [side, other] of [
      [a, b],
      [b, a],
    ] as const) {
      if (height < side.height + (side.wall.baseZ ?? 0)) continue;
      const otherAcross = extent(other.wall, side.normal);
      const face = otherAcross[1] > side.postAcross[1] + EPS ? 'front' : 'back';
      if (!near(face === 'front' ? side.postAcross[1] : side.postAcross[0], side.across[face === 'front' ? 1 : 0])) continue;
      const extension = faceExtensions.get(side.wall) ?? { front: 0, back: 0 };
      extension[face]++;
      faceExtensions.set(side.wall, extension);
    }
  }

  for (const { wall, height, panels } of walls) {
    const { name, thickness } = wall;
    const location = `${name}（${position(wall)}）`;
    const endWidth = thickness - 2 * POST;
    const lanes = thickness > POST ? 2 : 1;
    if (
      box({ ...wall, length: wall.length + (wall.posts ? 2 * POST : 0) }).some(
        ([x, y]) => x < -EPS || y < -EPS || x > layout.width + EPS || y > layout.depth + EPS,
      )
    ) {
      note('FS62_OUTSIDE_BOUNDARY', 'warning', `「${name}」超出展位边界，搭建位置待核。`);
    }
    let previous: Interval[] = [];
    for (const { span, edges } of panels) {
      for (const [lo, hi] of edges)
        for (let lane = 0; lane < lanes; lane++) {
          frame(
            span,
            hi - lo,
            location,
            `墙体横向 ${wall.length} → ${panels.map(p => p.span).join(' + ')} mm，纵向拆分`,
            height,
            edges.map(([a, b]) => b - a),
          );
        }
      hardware('bolt', fixedEdge(span), location, lanes * (edges.length - 1));
      hardware('bolt', matchingHoles(previous, edges), location, lanes);
      previous = edges;
    }

    if (lanes === 2) {
      const endSections = intervals(split(height, splitting.end), wall.baseZ ?? 0);
      for (const [lo, hi] of endSections)
        for (let end = 0; end < 2; end++) {
          frame(
            endWidth,
            hi - lo,
            location,
            '厚墙端框',
            height,
            endSections.map(([a, b]) => b - a),
          );
        }
      hardware('bolt', edgeHoles(0, endWidth, false, longEdgeThresholdMm), location, (endSections.length - 1) * 2);
      for (const edge of [panels[0]?.edges ?? [], panels.at(-1)?.edges ?? []]) {
        if (wall.posts) {
          column(height, location);
          column(height, location);
          postCount += 2;
          hardware('column', matchingHoles(edge), location, 2);
          hardware('column', matchingHoles(endSections), location, 2);
        } else hardware('side', matchingHoles(edge, endSections), location, 2);
      }
      note(
        'FS62_THICK_WALL_GRAPHIC',
        'warning',
        wall.posts
          ? `四角立柱厚墙已计入 ${settings.columnSku}、${settings.topCaps && settings.bottomCaps ? '上下封盖及' : settings.topCaps || settings.bottomCaps ? '封盖及' : ''}各框端的 ${codes('column')}。`
          : `${settings.connections.side[0]!.sku.replace(/^FS62-/, '')} 厚墙的端面画面按中间端框计量，两侧 62 mm 型材外露。`,
      );
    }

    if (!wall.bare) {
      const [c, s] = basis(wall.angle);
      const [front, back] = extent(wall, [-s, c]);
      const inside = dot([layout.width / 2, layout.depth / 2], [-s, c]) >= (front + back) / 2;
      const extensions = faceExtensions.get(wall);
      const extra = wall.posts ? { front: 2, back: 2 } : (extensions ?? { front: 0, back: 0 });
      const inward = !wall.posts && extensions?.front ? 'back' : !wall.posts && extensions?.back ? 'front' : inside ? 'front' : 'back';
      const double = Boolean(extensions?.front && extensions?.back);
      for (const face of ['front', 'back'] as const) {
        if (face === inward || layout.outer !== false) {
          const label = double ? (face === 'front' ? '正面' : '背面') : face === inward ? '内侧' : '外侧';
          graphic(
            `${name} · ${label}`,
            wall.length + extra[face] * cornerGraphicExtensionMm,
            height,
            location,
            extra[face] * cornerGraphicExtensionMm,
          );
        }
      }
      if (cornerGraphicExtensionMm && (extensions?.front || extensions?.back || wall.posts))
        note('FS62_CORNER_EXTENSION', 'warning', `带柱 90° 转角的外侧画面尺寸已按每个柱端计入 ${cornerGraphicExtensionMm} mm 外延。`);
      if (lanes === 2 && layout.outer !== false)
        for (const face of ['起点端面', '终点端面']) {
          graphic(
            `${name} · ${face}`,
            endWidth + (wall.posts ? 2 * cornerGraphicExtensionMm : 0),
            height,
            location,
            wall.posts ? 2 * cornerGraphicExtensionMm : 0,
          );
        }
    }

    for (const [index, arch] of (wall.arches ?? []).entries()) {
      archCount++;
      const archName = `${name} · 拱形 ${index + 1}`;
      if (arch.offset + arch.span > wall.length || arch.reach < 992 || arch.reach % MODULE || height < 992) {
        note('FS62_ARCH_UNSUPPORTED', 'error', `「${archName}」没有匹配的标准拱带尺寸，未计入实体与画面。`);
        continue;
      }
      standardArchCount++;
      const top = arch.reach - MODULE,
        leg = height - MODULE;
      for (const reach of [top, leg])
        for (const section of split(reach, splitting.arch)) {
          frame(arch.span, section, archName, '拱带直框', reach, split(reach, splitting.arch));
          hardware('bolt', fixedEdge(arch.span), archName);
        }
      add('实体弧形框', fs62ArchFrameSku(arch.span), '带孔弧形框', `${arch.span} mm 带宽 · 门架弯段`, 1, '片', archName);
      const overlaps =
        arch.offset % POST
          ? []
          : intervals(spans(wall.length), 0)
              .map(range => overlap(range, [arch.offset, arch.offset + arch.span]))
              .filter(length => length >= 6 * POST);
      const seats = hardware(
        'arch',
        {
          count: overlaps.length * 2,
          detail: `拱带偏移 ${arch.offset} mm，孔距 ${POST} mm，重叠边长 ${overlaps.join('、')} mm ≥ ${6 * POST} mm，每段 2 孔`,
        },
        archName,
      );
      note(
        'FS62_ARCH_CONNECTIONS',
        'warning',
        `拱带内部直框和弧框按同轴孔位计入 ${codes('bolt')}。拱带接墙按已对齐的孔位计入 ${codes('arch')}。`,
      );
      if (!seats) note('FS62_ARCH_HOLES', 'warning', `「${archName}」接墙处未找到可固定的共同孔位，需调整拱带位置并复核。`);
      if (!wall.bare) {
        for (const [side, arc] of [
          ['外侧', archOutsideGraphicMm],
          ['内侧', archInsideGraphicMm],
        ] as const) {
          if (side === '外侧' && layout.outer === false) continue;
          for (const [part, length] of [
            ['顶段', top],
            ['弧形框', arc],
            ['落地段', leg],
          ] as const) {
            graphic(`${archName} ${part} · ${side}`, arch.span, length, archName);
          }
        }
        note('FS62_ARCH_GRAPHIC', 'warning', '弧形框按每片框的内、外侧独立展开和计量。');
      }
    }
  }

  const fixedRaisedWalls = new Set<Wall>();
  for (const [index, first] of walls.entries())
    for (const second of walls.slice(index + 1)) {
      const a = first.wall,
        b = second.wall;
      if (postJoints.has(pairKey(a, b))) continue;
      const [c, s] = basis(a.angle);
      const axis: Point = [c, s],
        normal: Point = [-s, c];
      const ar = extent(a, axis),
        br = extent(b, axis),
        an = extent(a, normal),
        bn = extent(b, normal);
      const run = overlap(ar, br),
        across = overlap(an, bn);
      if (run < -EPS || across < -EPS) continue;
      const label = `${a.name} / ${b.name}`;
      const angle = Math.abs(a.angle - b.angle) % 180;
      if (run > EPS && across > EPS) {
        const [u, v] = basis(b.angle);
        if (
          [axis, normal, [u, v] as Point, [-v, u] as Point].every(direction => overlap(extent(a, direction), extent(b, direction)) > EPS)
        ) {
          note('FS62_WALL_OVERLAP', 'warning', `「${label}」墙体投影重叠，连接和安装方式待核。`);
        } else note('FS62_ANGLED_JOINT', 'warning', `「${label}」斜接孔位与加固件待核。`);
        continue;
      }
      if (angle === 0 && near(run, 0) && across > EPS && !a.baseZ && !b.baseZ && !a.posts && !b.posts) {
        const lanes = (normalRange: Interval, thickness: number) =>
          thickness === POST ? [normalRange[0]] : [normalRange[0], normalRange[1] - POST];
        const matches = lanes(an, a.thickness).filter(lane => lanes(bn, b.thickness).some(candidate => near(lane, candidate))).length;
        const tip = Math.max(ar[0], br[0]);
        const sameDirection = dot(axis, basis(b.angle)) > 0 ? 1 : -1;
        const seats = matchingHoles(
          edgeAt(a, first.height, tip, near(ar[0], tip) ? 1 : -1),
          edgeAt(b, second.height, tip * sameDirection, (near(br[0], tip) ? 1 : -1) * sameDirection),
        );
        if (!hardware('bolt', seats, label, matches)) note('FS62_SPLICE_UNCOUNTED', 'error', `「${label}」墙端拼接孔位待核，配件未计量。`);
      } else if (angle === 90 && a.thickness === POST && b.thickness === POST && !a.baseZ && !b.baseZ && near(run, 0) && near(across, 0)) {
        const tip = Math.max(ar[0], br[0]),
          contact = Math.max(an[0], bn[0]);
        const sign = dot(normal, basis(b.angle)) > 0 ? 1 : -1;
        const seats = matchingHoles(
          edgeAt(a, first.height, tip, near(ar[0], tip) ? 1 : -1),
          edgeAt(b, second.height, contact * sign, (near(bn[0], contact) ? 1 : -1) * sign),
        );
        if (!hardware('corner', seats, label)) note('FS62_CORNER_UNCOUNTED', 'error', `「${label}」直角接头孔位待核，配件未计量。`);
      } else if (
        angle === 90 &&
        a.thickness === POST &&
        b.thickness === POST &&
        ((near(run, POST) && near(across, 0)) || (near(across, POST) && near(run, 0)))
      ) {
        const host = near(across, 0) ? first : second,
          branch = host === first ? second : first;
        const [u, v] = basis(host.wall.angle);
        const along: Point = [u, v],
          cross: Point = [-v, u];
        const hostRun = extent(host.wall, along),
          branchRun = extent(branch.wall, along);
        const hostCross = extent(host.wall, cross),
          branchCross = extent(branch.wall, cross);
        const middle = (branchRun[0] + branchRun[1]) / 2;
        if (host.wall.baseZ) {
          note('FS62_RAISED_SIDE', 'warning', `「${label}」主框已抬高，侧接固定方式待核。`);
          continue;
        }
        if (branch.wall.baseZ) {
          const side = near(branchCross[0], hostCross[1]) ? 1 : -1;
          const placement = raisedConnectorSeats(host.wall, host.height, branch.wall, branch.height, middle, side);
          const seats = hardware('raised', placement, label);
          hardware('bolt', { count: placement.extraBolts, detail: placement.detail }, label);
          if (seats) fixedRaisedWalls.add(branch.wall);
          else note('FS62_SIDE_ALIGNMENT', 'warning', `「${label}」侧接框未对齐主框横缝和相邻孔位。`);
          continue;
        }
        const sign = dot(cross, basis(branch.wall.angle)) > 0 ? 1 : -1;
        const plane = Math.max(hostCross[0], branchCross[0]);
        const internal = intervals(spans(host.wall.length), dot(box(host.wall)[0]!, along))
          .slice(0, -1)
          .map(([, end]) => end);
        const seam = branchRun.find(tip => internal.some(value => near(value, tip)));
        const atEnd = branchRun.some(tip => hostRun.some(value => near(value, tip)));
        const branchEdge = edgeAt(branch.wall, branch.height, plane * sign, (near(branchCross[0], plane) ? 1 : -1) * sign);
        let seats = 0;
        if (seam === undefined) {
          if (atEnd) seats = hardware('side', matchingHoles(edgeAt(host.wall, host.height, middle, 0), branchEdge), label);
        } else {
          const left = edgeAt(host.wall, host.height, seam, -1),
            right = edgeAt(host.wall, host.height, seam, 1);
          const shared = new Set(matchingHoles(left, right).holes);
          const mounted = matchingHoles(left, right, branchEdge);
          seats = hardware('seam', mounted, label);
          const extra = mounted.holes.filter(hole => !shared.has(hole));
          hardware('bolt', { count: extra.length, detail: `${mounted.detail}，竖缝未共用孔位 ${extra.join('、')} mm` }, label);
        }
        if (!seats) note('FS62_SIDE_UNCOUNTED', 'error', `「${label}」侧接位置未与标准端部或竖缝孔位对齐，配件未计量。`);
      } else note('FS62_CONNECTION_UNCOUNTED', 'error', `「${label}」墙体连接或加固件待核，配件未计量。`);
    }
  for (const { wall } of walls)
    if (wall.baseZ && !fixedRaisedWalls.has(wall))
      note('FS62_RAISED_WALL', 'warning', `「${wall.name}」为抬高侧接框，固定方式及专用配件待核。`);

  let doorCount = 0;
  for (const door of layout.doors) {
    updateHeight(door.height);
    const item = settings.doors.find(d => d.enabled && d.height === door.height);
    if (!item) {
      note('FS62_DOOR_DISABLED', 'error', `「${door.name}」${door.height} mm 成品门规格未启用，未计入门模块。`);
      continue;
    }
    doorCount++;
    add('门模块', item.sku, item.name, dim(992, door.height), 1, '樘', `${door.name}（${position(door)}）`);
  }
  if (doorCount) note('FS62_DOOR_REVIEW', 'warning', '门模块计入实体门，门扇画面、开向、专用连接件和实际孔位待核对。');

  for (const fixture of layout.fixtures) {
    if (fixture.height !== undefined) updateHeight(fixture.height);
    const location = position(fixture);
    const spec = fixture.height ? `${fixture.width} × ${fixture.depth} × ${fixture.height} mm` : dim(fixture.width, fixture.depth);
    add('展具', fixture.sku ?? '', fixture.name, spec, 1, settings.fixtureUnits[fixture.kind ?? 'other'], location);
    if (fixture.kind === 'counter' && !fixture.sku && defaultHeight > 0)
      graphic(`${fixture.name} · 正面`, fixture.width, Math.min(950, defaultHeight) * 0.945, location);
  }

  const area = Math.round((layout.width * layout.depth) / 1000) / 1000;
  const carpet = { gray: '灰色', charcoal: '炭灰色', sand: '沙色' }[layout.carpet ?? 'gray'];
  const scale = 10 ** settings.areaDecimals;
  const prepared = Math.round((layout.width * layout.depth * (100 + settings.wastePercent) * scale) / 100_000_000) / scale;
  add(
    '地面',
    settings.carpetSku,
    `${carpet}植绒地毯`,
    `${dim(layout.width, layout.depth)} · ${settings.wastePercent ? '备料' : '净铺设'}面积`,
    prepared,
    'm²',
    '展位地面',
    '地毯备料',
    `${layout.width} × ${layout.depth} mm²，净面积 ${(layout.width * layout.depth) / 1_000_000} m² × (1 + ${settings.wastePercent}%)`,
  );
  if (groups.has('画面排版')) note('FS62_GRAPHIC_REVIEW', 'warning', '画面包边及裁切损耗待下单前复核。');
  if (heightMm > layout.height)
    note('FS62_HEIGHT_EXCEEDED', 'warning', `搭建含地面总高 ${heightMm} mm，超过场馆限高 ${layout.height} mm。`);
  const counts = {
    plan: 1,
    wall: walls.length,
    arch: standardArchCount,
    column: postCount,
    door: doorCount,
    fixture: layout.fixtures.length,
  };
  const scopeLabels = { plan: '整套方案', wall: '按标准墙体', arch: '按标准拱带', column: '按立柱', door: '按成品门', fixture: '按展具' };
  for (const rule of settings.rules) {
    const count = counts[rule.per];
    if (!count) continue;
    if (rule.kind === 'review') note('FS62_SUPPLEMENTAL_REVIEW', 'warning', rule.name);
    else
      add(
        '补充物料',
        rule.sku,
        rule.name,
        rule.spec,
        rule.quantity * count,
        rule.unit,
        scopeLabels[rule.per],
        rule.name,
        `${count} × ${rule.quantity} ${rule.unit}`,
      );
  }
  const rows = ['实体直框', '实体弧形框', '立柱与封盖', '连接与紧固件', '门模块', '画面排版', '展具', '地面', '补充物料'].flatMap(group => {
    const values = [...(groups.get(group)?.values() ?? [])];
    return ['画面排版', '展具'].includes(group) ? values : values.sort((a, b) => a.sku.localeCompare(b.sku));
  });
  const frames = rows.filter(row => row.group === '实体直框' || row.group === '实体弧形框').reduce((sum, row) => sum + row.qty, 0);
  return {
    ruleVersion: version,
    rows,
    notes: [...notes],
    frames,
    columns: postCount,
    fixtures: layout.fixtures.length,
    doors: layout.doors.length,
    walls: layout.walls.length,
    arches: archCount,
    area,
    heightMm,
  };
}
