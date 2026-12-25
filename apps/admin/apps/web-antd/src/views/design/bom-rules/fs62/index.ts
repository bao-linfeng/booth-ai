import type { ArrayItemKey } from '../comparison';

import LayoutPreview from '../../records/LayoutPreview.vue';
import { labels } from './labels';
import RuleConfiguration from './RuleConfiguration.vue';
import { summaries } from './summary';

const sections = {
  product: '框架规格',
  frames: '墙体拼装',
  connections: '配件用量',
  columns: '立柱与门',
  graphics: '画面尺寸',
  floor: '地台与展具',
  supplement: '额外物料与提醒',
};

const fieldTabs: Record<string, keyof typeof sections> = {
  frames: 'product',
  splitting: 'frames',
  middleBolt: 'connections',
  longEdgeThresholdMm: 'connections',
  connections: 'connections',
  columnSku: 'columns',
  capSku: 'columns',
  topCaps: 'columns',
  bottomCaps: 'columns',
  columnCapExposureMm: 'columns',
  doors: 'columns',
  graphicSku: 'graphics',
  cornerGraphicExtensionMm: 'graphics',
  archOutsideGraphicMm: 'graphics',
  archInsideGraphicMm: 'graphics',
  hemMm: 'graphics',
  trimMm: 'graphics',
  deckMm: 'floor',
  carpetSku: 'floor',
  wastePercent: 'floor',
  areaDecimals: 'floor',
  fixtureUnits: 'floor',
  rules: 'supplement',
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export const fs62ArrayItemKey: ArrayItemKey = (path, item, index) => {
  const entry = record(item);
  if (path.length === 1 && path[0] === 'frames') {
    if (typeof entry?.width === 'number' && typeof entry?.height === 'number') {
      return `${entry.width}×${entry.height} mm`;
    }
    return text(entry?.sku);
  }
  if (path.length === 1 && path[0] === 'doors') {
    if (typeof entry?.height === 'number') return `${entry.height} mm`;
    return text(entry?.sku);
  }
  if (path.length === 1 && path[0] === 'rules') {
    return text(entry?.name) ?? text(entry?.sku);
  }
  if (path.length === 2 && path[0] === 'connections') {
    const scene = path[1];
    if (index === 0) return '主件';
    if (index === 1 && scene !== 'bolt' && scene !== 'column') {
      return '连接螺丝';
    }
    return text(entry?.sku) ?? text(entry?.name);
  }
  return undefined;
};

export function resolveFs62PathTab(path: string): string | undefined {
  const root = path.split(/[.[]/, 1)[0];
  return root ? fieldTabs[root] : undefined;
}

export const fs62Editor = {
  sections,
  component: RuleConfiguration,
  preview: LayoutPreview,
  summaries,
  labels,
  arrayItemKey: fs62ArrayItemKey,
  resolvePathTab: resolveFs62PathTab,
  description:
    '设计布局 → 规格校验 → 框架拆分 → 连接识别与配件匹配 → 画面及地面计算 → 补充物料 → 汇总清单',
};
