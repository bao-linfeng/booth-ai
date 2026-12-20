import type { CreditJob } from '../credits/service.js';

// Queue, billing and provider identifiers remain stable across storage renames.
export const generationPrefix = {
  theme: 'scheme_theme',
  artwork: 'scheme_artwork',
  booth_concept: 'design_concept',
  canvas_artwork: 'design_background',
} as const satisfies Record<CreditJob['kind'], string>;
