import type { LabelLocation } from './provider-contract';

/** AI lettering uses absolute coordinates on the displayed page, independent of its source word. */
export function validLabelLocation(value: unknown): value is LabelLocation {
  if (!value || typeof value !== 'object') return false;
  const { x, y, x2, y2, side, fontSize } = value as Partial<LabelLocation>;
  const coordinate = (n: unknown): n is number =>
    typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
  return coordinate(x) && coordinate(y) && coordinate(x2) && coordinate(y2) && x < x2 && y < y2 &&
    (side === 'inline' || side === 'above' || side === 'below' || side === 'left-margin' || side === 'right-margin') &&
    typeof fontSize === 'number' && Number.isFinite(fontSize) && fontSize >= 6 && fontSize <= 18;
}
