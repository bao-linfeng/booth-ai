import type {
  ArtworkConfig,
  StyleValue,
} from '../../../../../../../packages/fs62-artwork';
import type { ArtworkDirection } from './artwork-jobs';

import { requestClient } from '#/api/request';

export interface Design {
  designId: string;
  name: string;
  username: string;
  conceptJobId: null | string;
  artworkJobId: null | string;
  updatedAt: string;
  createdAt: string;
  versionCount: number;
  modelCount: number;
}
interface Position {
  name: string;
  x: number;
  y: number;
}
export interface Layout {
  width: number;
  depth: number;
  height: number;
  walls: (Position & { angle: number; length: number; thickness: number })[];
  columns: Position[];
  doors: Position[];
  fixtures: (Position & { width: number; depth: number })[];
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
  artwork: DesignArtwork | null;
  layout: Layout | null;
  renderingImages: null | Record<'front' | 'left' | 'right', string>;
  renderingUrl: null | string;
}
export interface Filters {
  keyword?: string;
  username?: string;
  conceptJobId?: string;
  artworkJobId?: string;
  designId?: string;
}
const base = '/v1/admin/fs62-designs';
export function listDesigns(
  params: Filters & { page: number; pageSize: number },
) {
  return requestClient.get<{ items: Design[]; total: number }>(base, {
    params,
  });
}
export function getDesign(id: string) {
  return requestClient.get<DesignDetail>(`${base}/${encodeURIComponent(id)}`);
}
