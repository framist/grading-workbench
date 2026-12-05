import type { LabelLocation, Region } from './provider-contract';

/** A display rectangle describes the lettering, never the source word's location. */
export function labelTiedToSource(location: LabelLocation, source: Region, gapX?: number) {
  const { x, y, x2, y2, side } = location;
  const valid = (r: Region) => [r.x,r.y,r.x2,r.y2].every(v => Number.isFinite(v) && v >= 0 && v <= 1) &&
    r.x < r.x2 && r.y < r.y2;
  if (!valid(location) || !valid(source) || x2-x > .28 || y2-y > .05 ||
      !Number.isFinite(location.fontSize) || location.fontSize < 6 || location.fontSize > 18) return false;
  const h = source.y2-source.y, cx = (x+x2)/2, cy = (y+y2)/2;
  if (side === 'left-margin' || side === 'right-margin') {
    const sameRow = Math.abs(cy-(source.y+source.y2)/2) <= Math.min(.016, Math.max(.004,h/2));
    return sameRow && (side === 'left-margin' ? x2 <= .23 && x2 < source.x : x >= .77 && x > source.x2);
  }
  if (side !== 'above' && side !== 'below') return false;
  const closeGap = gapX !== undefined && Number.isFinite(gapX) &&
    gapX >= source.x-.035 && gapX <= source.x2+.035 && x <= gapX && x2 >= gapX;
  const acrossWord = Math.min(x2,source.x2) > Math.max(x,source.x);
  const offset = side === 'above' ? source.y-y2 : y-source.y2;
  return (acrossWord || closeGap) && cx >= source.x-.035 && cx <= source.x2+.035 &&
    offset >= 0 && offset <= Math.min(.022,Math.max(.006,.9*h));
}
