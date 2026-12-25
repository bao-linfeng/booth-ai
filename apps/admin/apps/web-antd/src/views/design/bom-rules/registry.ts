import type { Component } from 'vue';

import { fs62Editor } from './fs62';
export interface RuleEditor {
  sections: Record<string, string>;
  component: Component;
  preview?: Component;
  labels: Record<string, string>;
  description: string;
  summaries: (settings: unknown) => Record<string, string> | undefined;
}

export const editors = new Map<string, RuleEditor>([
  ['fs62_fabric', fs62Editor],
]);
