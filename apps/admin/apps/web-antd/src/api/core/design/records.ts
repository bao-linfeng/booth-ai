import type {
  ArtworkConfig,
  StyleValue,
} from '../../../../../../../../packages/fs62-artwork';
import type { ArtworkDirection } from './background-jobs';

import { requestClient } from '#/api/request';

export type DesignStatus = 'archived' | 'discarded' | 'draft' | 'saved';

export interface Design {
  designId: string;
  status: DesignStatus;
  productSystemId: string;
  productSystemLabel: string;
  name: string;
  username: string;
  conceptJobId: null | string;
  backgroundJobId: null | string;
  updatedAt: string;
  createdAt: string;
  bomVersionCount: number;
  modelJobCount: number;
}
interface Position {
  angle?: number;
  name: string;
  x: number;
  y: number;
}
export interface Layout {
  width: number;
  depth: number;
  height: number;
  walls: (Position & {
    angle: number;
    length: number;
    thickness: number;
    bare?: boolean;
    arches?: { span: number; reach: number; offset: number; side?: -1 | 1 }[];
  })[];
  columns: Position[];
  doors: Position[];
  fixtures: (Position & {
    width: number;
    depth: number;
    kind?: 'counter' | 'display' | 'meeting' | 'other';
  })[];
  brief?: { theme: string; decor: string };
}
export interface DesignArtwork extends ArtworkConfig {
  source: 'ai' | 'official';
  activeFace: string;
  faces: Array<{
    id: string;
    name: string;
    direction: ArtworkDirection;
    style?: string;
    title?: string;
    image?: string;
  }>;
  templates: Array<Omit<StyleValue, 'desc'> & { key: string }>;
}
export interface DesignDetail extends Design {
  promotedSchemeCodes?: string[];
  artwork: DesignArtwork | null;
  layout: Layout | null;
  renderingImages: null | Record<'front' | 'left' | 'right', string>;
  renderingUrl: null | string;
}
export interface Filters {
  status?: DesignStatus;
  keyword?: string;
  username?: string;
  conceptJobId?: string;
  backgroundJobId?: string;
  designId?: string;
  productSystemId?: string;
}
const base = '/v1/admin/design/records';
export function listDesigns(
  params: Filters & { page: number; pageSize: number },
) {
  return requestClient.get<{ items: Design[]; total: number }>(base, {
    params,
  });
}
export function getDesign(designId: string) {
  return requestClient.get<DesignDetail>(
    `${base}/${encodeURIComponent(designId)}`,
  );
}
