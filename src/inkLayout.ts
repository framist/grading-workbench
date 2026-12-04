import type { Mark, Region } from './provider-contract';
import type { InkSurface } from './inkSurface';
import type { Page, Point } from './types';

// One logical coordinate system and font for all canvas and PDF raster sizes.
export const PAPER_WIDTH = 595.2756;
export const PROOF_FONT = 'italic 10px "Bradley Hand","Comic Sans MS","Nimbus Roman","Liberation Serif",Georgia,serif';
export function needsInkLayout(mark: Mark) {
  return Boolean(mark.edit || (mark.kind === 'underline' && mark.label));
}
export interface InkPlacement {
  stroke: Point[];
  label: (Point & { bounds: Region }) | null;
}
const intersects = (a: Region, b: Region) => a.x < b.x2 && a.x2 > b.x && a.y < b.y2 && a.y2 > b.y;
const expand = (r: Region, d: number) => ({ x: r.x-d, y: r.y-d, x2: r.x2+d, y2: r.y2+d });
function envelope(points: Point[]) {
  return {
    x: Math.min(...points.map(p => p.x)), y: Math.min(...points.map(p => p.y)),
    x2: Math.max(...points.map(p => p.x)), y2: Math.max(...points.map(p => p.y)),
  };
}
function paperBox(r: Region, height: number): Region {
  return {
    x: Math.min(r.x, r.x2) * PAPER_WIDTH, y: Math.min(r.y, r.y2) * height,
    x2: Math.max(r.x, r.x2) * PAPER_WIDTH, y2: Math.max(r.y, r.y2) * height,
  };
}
export function layoutProofInk(
  surface: InkSurface,
  page: Pick<Page, 'marks' | 'score' | 'scoreSpot'>,
  measure: (label: string) => TextMetrics,
) {
  const height = PAPER_WIDTH * surface.height / surface.width;
  const reserved = page.marks.map(m => expand(paperBox(m.target ?? m, height), 0.8));
  if (page.scoreSpot && page.score !== null) {
    const x = page.scoreSpot.x * PAPER_WIDTH, y = page.scoreSpot.y * height;
    reserved.push({ x: x - 2, y: y - 7, x2: x + 16 * String(page.score).length + 5, y2: y + 27 });
  }
  function vacant(box: Region, maxCoverage: number, own = -1) {
    if (box.x < 0.7 || box.y < 0.7 || box.x2 > PAPER_WIDTH-0.7 || box.y2 > height-0.7 ||
        reserved.some((r, i) => i !== own && intersects(r, box))) return false;
    return surface.coverage({ x: box.x/PAPER_WIDTH, y: box.y/height, x2: box.x2/PAPER_WIDTH, y2: box.y2/height }) <= maxCoverage;
  }
  const result = new Map<string, InkPlacement>();
  for (const [index, mark] of page.marks.entries()) {
    if (!needsInkLayout(mark)) continue;
    const target = paperBox(mark.target ?? mark, height);
    const { x, x2, y, y2 } = target;
    const before = mark.edit === 'insert-before';
    const insertion = before || mark.edit === 'insert-after';
    const center = insertion ? (before ? x : x2) : (x+x2)/2;
    let stroke: Point[] = [];
    if (mark.edit === 'delete') {
      const mid = (y+y2)/2;
      stroke = [{ x, y: mid+0.5 }, { x: x2, y: mid-0.5 }];
    } else if (insertion) {
      // The caret's apex points into the gap on the requested side of the visible neighbor.
      for (const shift of [2.5, 4, 5.5, 1]) {
        const cx = center + (before ? -shift : shift);
        for (const base of [y2, y+(y2-y)*0.72, y+(y2-y)*0.24, y2+1.5]) {
          const points = [{ x: cx-1.6, y: base+2.4 }, { x: cx, y: base-0.4 }, { x: cx+1.6, y: base+2.4 }];
          if (vacant(expand(envelope(points), 0.45), 0.035, index)) { stroke = points; break; }
        }
        if (stroke.length) break;
      }
    } else if (!mark.edit) {
      // Keep a teacher's original line endpoints, including slopes in older records.
      stroke = [{ x: mark.x*PAPER_WIDTH, y: mark.y*height }, { x: mark.x2*PAPER_WIDTH, y: mark.y2*height }];
    } else {
      // Avoid ruled baselines and nearby descenders; shorten the stroke when the full width is busy.
      for (const fraction of [1, 0.55, 0.22]) {
        const half = (x2-x)*fraction/2;
        for (const offset of [1, 2.5, 4]) {
          const points = [{ x: center-half, y: y2+offset }, { x: center+half, y: y2+offset }];
          if (vacant(expand(envelope(points), 0.55), 0.025, index)) { stroke = points; break; }
        }
        if (stroke.length) break;
      }
    }
    if (!stroke.length && !insertion) {
      // When a crowded baseline cannot take a line, leave a short marginal tick beside the word.
      for (const cx of [x2+2.5, x-2.5]) {
        for (const cy of [(y+y2)/2, y+1, y2-1]) {
          const tick = [{ x: cx-0.8, y: cy+1.2 }, { x: cx+0.8, y: cy-1.2 }];
          if (vacant(expand(envelope(tick), 0.5), 0.01, index)) { stroke = tick; break; }
        }
        if (stroke.length) break;
      }
    }
    if (!stroke.length) {
      const sides = insertion ? [before ? -1 : 1] : [1, -1];
      for (const side of sides) {
        const edge = side < 0 ? x : x2;
        for (const offset of [1.5, 3, 5]) {
          const cx = edge + side * offset;
          for (const cy of [y2-1, (y+y2)/2, y+1]) {
            const dot = [{ x: cx, y: cy }, { x: cx+0.25, y: cy }];
            if (vacant(expand(envelope(dot), 0.7), 0.002, index)) { stroke = dot; break; }
          }
          if (stroke.length) break;
        }
        if (stroke.length) break;
      }
    }
    const placement: InkPlacement = { stroke, label: null };
    result.set(mark.id, placement);
    if (!stroke.length) continue;
    reserved.push(expand(envelope(stroke), 0.75));
    const label = mark.label.trim();
    if (mark.edit === 'delete' || !label || /[\r\n]/.test(label)) continue;
    // Use painted glyph extents, including italic overhang and descenders. Keep the full label in review.
    const metrics = measure(label);
    const left = metrics.actualBoundingBoxLeft, right = metrics.actualBoundingBoxRight;
    const ascent = metrics.actualBoundingBoxAscent, descent = metrics.actualBoundingBoxDescent;
    const w = left+right, h = ascent+descent;
    if (!(w > 0 && w <= PAPER_WIDTH * 0.22 && h > 0 && h <= 18)) continue;
    const gap = 1.4;
    const cx = insertion ? stroke[1].x : center;
    const upper = mark.target ? y : y-8;
    const origins: Point[] = [];
    if (insertion) {
      for (const shift of [0, before ? -2 : 2, before ? -4 : 4]) {
        for (const top of [stroke[1].y-gap-h, upper-2, upper+0.5]) {
          origins.push({ x: cx-w/2+shift, y: top });
        }
      }
    }
    for (const horizontal of [cx-w/2, x, x2-w]) {
      for (const extra of [0, 2.5]) {
        origins.push({ x: horizontal, y: upper-gap-h-extra }, { x: horizontal, y: y2+gap+extra+1.5 });
      }
    }
    // A narrow gap immediately beside the word can be safer than either neighboring line.
    origins.push({ x: x2+3, y: (upper+y2-h)/2 }, { x: x-3-w, y: (upper+y2-h)/2 });
    for (const origin of origins) {
      const bounds = expand({ x: origin.x, y: origin.y, x2: origin.x+w, y2: origin.y+h }, 0.9);
      if (!vacant(bounds, 0.002)) continue;
      placement.label = { x: origin.x+left, y: origin.y+ascent, bounds };
      reserved.push(bounds);
      break;
    }
  }
  return result;
}
