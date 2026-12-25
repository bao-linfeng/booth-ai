// Millimetres. Keep the request schema and the calculator's input types in sync.
export const fs62Dimensions = {
  angles: [0, 45, 60, 90, 135, 180, 225, 270, 315, -45, -60, -90],
  archSpans: [496, 992],
  doorHeights: [1984, 2418, 2480, 2976],
  minimumPanelHeight: 496,
  minimumArchReach: 992,
  minimumHeight: 511,
} as const;

// Curved arch stock SKUs intentionally use full-width `×` (matching renderer STL assets and migration 137 backfill),
// whereas straight frame SKUs use ASCII `x`.
export function fs62ArchFrameSku(span: (typeof fs62Dimensions.archSpans)[number]) {
  return `FS62-4Y992×${span}` as const;
}
