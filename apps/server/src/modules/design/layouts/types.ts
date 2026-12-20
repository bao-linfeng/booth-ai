import { fs62Dimensions } from '../product-systems/fs62/dimensions.js';

// Accepted dimensions for the currently supported editor.
export const layoutDimensions = fs62Dimensions;

export type Wall = {
  id: string;
  name: string;
  x: number;
  y: number;
  length: number;
  thickness: number;
  angle: (typeof layoutDimensions.angles)[number];
  height?: number;
  baseZ?: number;
  bare?: boolean;
  posts?: boolean;
  arches?: { span: (typeof layoutDimensions.archSpans)[number]; reach: number; offset: number }[];
};

export type DesignLayout = {
  width: number;
  depth: number;
  height: number;
  carpet?: 'gray' | 'charcoal' | 'sand';
  outer?: boolean;
  brief?: { theme: string; decor: string };
  walls: Wall[];
  doors: { name: string; x: number; y: number; height: (typeof layoutDimensions.doorHeights)[number]; angle?: Wall['angle'] }[];
  columns: { name: string; x: number; y: number; height?: number; angle?: Wall['angle'] }[];
  fixtures: {
    name: string;
    x: number;
    y: number;
    width: number;
    depth: number;
    angle?: Wall['angle'];
    height?: number;
    sku?: string;
    modelId?: string;
    kind?: 'counter' | 'display' | 'meeting' | 'other';
  }[];
  checks?: string[];
};
