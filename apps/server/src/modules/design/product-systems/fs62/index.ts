import { fs62Renderer } from './model.js';
import { fs62BomRules } from './bom-provider.js';

export const fs62 = {
  code: 'fs62_fabric',
  dictionaryValues: ['fs62_fabric', 'FS62布框'],
  renderer: fs62Renderer,
  bomRules: fs62BomRules,
} as const;
