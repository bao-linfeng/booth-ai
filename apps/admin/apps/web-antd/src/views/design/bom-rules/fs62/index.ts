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

export const fs62Editor = {
  sections,
  component: RuleConfiguration,
  preview: LayoutPreview,
  summaries,
  labels,
  description:
    '设计布局 → 规格校验 → 框架拆分 → 连接识别与配件匹配 → 画面及地面计算 → 补充物料 → 汇总清单',
};
