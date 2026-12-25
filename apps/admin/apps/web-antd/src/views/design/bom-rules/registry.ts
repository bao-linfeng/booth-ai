import type { Component } from 'vue';

import type { ArrayItemKey } from './comparison';

import { fs62Editor } from './fs62';
export interface RuleEditor {
  sections: Record<string, string>;
  component: Component;
  preview?: Component;
  labels: Record<string, string>;
  description: string;
  summaries: (settings: unknown) => Record<string, string> | undefined;
  arrayItemKey?: ArrayItemKey;
  resolvePathTab?: (path: string) => string | undefined;
}

export const editors = new Map<string, RuleEditor>([
  ['fs62_fabric', fs62Editor],
]);
