import type { Mark, Region } from './provider-contract';
import type { Page, Point } from './types';
import type { InkSurface } from './inkSurface';

// Measure once in paper units. Zoom, screen pixel ratio and output dpi only scale the result.
export const PAPER_WIDTH = 595.2756;
export const PROOF_FONT = 'italic 10px "Bradley Hand","Comic Sans MS","Nimbus Roman","Liberation Serif",Georgia,serif';
type PaperMark = Pick<Mark, 'id' | 'kind' | 'label' | keyof Region> & Partial<Pick<Mark, 'sourceBox' | 'excerpt'>>;
export function needsInkLayout(mark: PaperMark) {
  return mark.kind === 'caret' || mark.kind === 'refine' ||
    (mark.kind === 'underline' && Boolean(mark.label || mark.sourceBox));
}
interface InkText extends Point {
  text: string;
  bounds: Region;
  scale: number;
}
export interface InkPlacement {
  stroke: Point[];
  dashed: boolean;
  label: InkText | null;
  tag?: InkText;
  inMargin?: boolean;
}
/** Hit-test the same painted bounds used by the PDF and preview, including distant margin labels. */
export function hitInkText(placements: Map<string, InkPlacement> | null, surface: InkSurface | null, point: Point) {
  if (!placements || !surface) return null;
  const x = point.x * PAPER_WIDTH, y = point.y * PAPER_WIDTH * surface.height / surface.width;
  for (const [id, placed] of placements) {
    for (const text of [placed.label, placed.tag]) {
      if (!text) continue;
      const b = text.bounds;
      if (x >= b.x && x <= b.x2 && y >= b.y && y <= b.y2) return id;
    }
  }
  return null;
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
  marks: readonly PaperMark[],
  page: Pick<Page, 'score' | 'scoreSpot'>,
  measure: (label: string) => TextMetrics,
) {
  const height = PAPER_WIDTH * surface.height / surface.width;
  const targets = marks.map(mark => {
    const box = paperBox(mark.sourceBox ?? mark, height);
    // Older reviews store the bottom edge alone. Reserve one line of writing above it.
    if (!mark.sourceBox && needsInkLayout(mark)) box.y = Math.max(0, Math.min(box.y, box.y2-9));
    return box;
  });
  const reserved = targets.map(r => expand(r, 0.7));
  if (page.scoreSpot && page.score !== null) {
    const x = page.scoreSpot.x * PAPER_WIDTH, y = page.scoreSpot.y * height;
    reserved.push({ x: x-2, y: y-7, x2: x+16*String(page.score).length+5, y2: y+27 });
  }
  // Each padded rectangle must be free of visible source strokes and other annotations.
  function free(box: Region, own = -1) {
    if (box.x < 0.7 || box.y < 0.7 || box.x2 > PAPER_WIDTH-0.7 || box.y2 > height-0.7 ||
        reserved.some((r,i) => i !== own && intersects(r, box))) return false;
    return surface.coverage({
      x: box.x/PAPER_WIDTH, y: box.y/height, x2: box.x2/PAPER_WIDTH, y2: box.y2/height,
    }) < 0.001;
  }
  const result = new Map<string, InkPlacement>();
  for (const [index, mark] of marks.entries()) {
    if (!needsInkLayout(mark)) continue;
    const { x, x2, y, y2 } = targets[index];
    const insertion = mark.kind === 'caret';
    const center = insertion ? mark.x*PAPER_WIDTH : (x+x2)/2;
    const placed: InkPlacement = { stroke: [], dashed: mark.kind === 'refine', label: null };
    result.set(mark.id, placed);

    function place(points: Point[]) {
      if (placed.stroke.length || !free(expand(envelope(points), 0.75), index)) return false;
      placed.stroke = points;
      return true;
    }
    if (insertion) {
      // Do not drift into the next gap. The apex stays at the exact horizontal insertion coordinate.
      const baseline = mark.y*height;
      for (const dy of [0, -2, -4, -6]) {
        const tip = baseline + dy;
        if (place([{x:center-1.7, y:tip+2.5}, {x:center, y:tip}, {x:center+1.7, y:tip+2.5}])) break;
      }
    } else {
      const manual = !mark.sourceBox && !mark.excerpt;
      if (manual) {
        placed.stroke = [{ x: mark.x*PAPER_WIDTH, y: mark.y*height }, { x: mark.x2*PAPER_WIDTH, y: mark.y2*height }];
      } else {
        // Prefer a baseline underline. Only search a few points vertically to stay on this word.
        for (const span of [1, 0.6, 0.3]) {
          const half = (x2-x)*span/2;
          for (const dy of [0.8, 2, -0.6]) {
            if (place([{x:center-half, y:y2+dy}, {x:center+half, y:y2+dy}])) break;
          }
          if (placed.stroke.length) break;
        }
        // Crowded lines get a short tick beside the word; the full explanation stays in the review.
        for (const cx of [x2+2.5, x-2.5, x2+4, x-4]) {
          for (const cy of [(y+y2)/2, y+1, y2-1]) {
            if (place([{x:cx-0.8, y:cy+1.1}, {x:cx+0.8, y:cy-1.1}])) break;
          }
          if (placed.stroke.length) break;
        }
      }
    }
    if (!placed.stroke.length) continue;
    reserved.push(expand(envelope(placed.stroke), 0.75));
    const label = mark.label.trim();
    if (!label || /[\r\n]/.test(label)) continue;
    function size(text: string, scale = 1) {
      const m = measure(text);
      const left = m.actualBoundingBoxLeft * scale, ascent = m.actualBoundingBoxAscent * scale;
      return { text, scale, left, ascent, w: left + m.actualBoundingBoxRight * scale,
        h: ascent + m.actualBoundingBoxDescent * scale };
    }
    function fit(glyph: ReturnType<typeof size>, origins: Point[], padding = 0.9): InkText | null {
      for (const origin of origins) {
        const bounds = expand({ x: origin.x, y: origin.y, x2: origin.x+glyph.w, y2: origin.y+glyph.h }, padding);
        if (bounds.y2 > y2+1 || !free(bounds)) continue;
        return { text:glyph.text, scale:glyph.scale, x:origin.x+glyph.left, y:origin.y+glyph.ascent, bounds };
      }
      return null;
    }
    const glyph = size(label);
    if (!(glyph.w > 0 && glyph.w <= PAPER_WIDTH*0.22 && glyph.h > 0 && glyph.h <= 18)) continue;
    // No red replacement below the original word. First look above and immediately beside it.
    const lineMiddle = (y+y2)/2, origins: Point[] = [];
    for (const horizontal of [center-glyph.w/2, x, x2-glyph.w]) {
      for (const gap of [1, 2.5, 4, 6]) origins.push({ x: horizontal, y: y-glyph.h-gap });
    }
    for (const sideGap of [2.5, 4, 6]) {
      for (const dy of [0,-1.5]) {
        const top = Math.min(lineMiddle-glyph.h/2,y2-glyph.h) + dy;
        origins.push({ x: x2+sideGap, y: top }, { x: x-sideGap-glyph.w, y: top });
      }
    }
    placed.label = fit(glyph, origins);
    if (!placed.label) {
      // In a dense paragraph a margin entry stays level with its word. If two marks share a
      // line, the text is only eligible when matching numbers fit both here and at the mark.
      const sharedLine = targets.some((r,i) => i !== index && r.y < y2+1.5 && r.y2 > y-1.5);
      const number = String(index+1);
      const marginText = sharedLine ? size(number + '. ' + label) : glyph;
      const marginOrigins: Point[] = [];
      for (const inset of [8, 12, 16, 21, 27, 33]) {
        const right = PAPER_WIDTH-inset-marginText.w;
        for (const horizontal of (center > PAPER_WIDTH/2 ? [right, inset] : [inset, right])) {
          const isLeft = horizontal === inset;
          if ((isLeft && horizontal+marginText.w > x-3) || (!isLeft && horizontal < x2+3)) continue;
          // A left/right note must fit inside the page's outer tenth.
          if (isLeft ? horizontal+marginText.w > PAPER_WIDTH*.10 : horizontal < PAPER_WIDTH*.90) continue;
          const top = Math.min(lineMiddle-marginText.h/2,y2-marginText.h);
          marginOrigins.push({ x: horizontal, y: top }, { x: horizontal, y: top-1 });
        }
      }
      const margin = fit(marginText, marginOrigins);
      if (margin && sharedLine) {
        const digit = size(number, .72), near: Point[] = [];
        for (const edge of [x2+1.5, x-1.5-digit.w, center-digit.w/2]) {
          for (const top of [y-digit.h-1, lineMiddle-digit.h/2, y2-digit.h-1]) near.push({ x: edge, y: top });
        }
        const tag = fit(digit,near,0.6);
        if (tag && !intersects(tag.bounds,margin.bounds)) {
          placed.tag = tag;
          reserved.push(tag.bounds);
          placed.label = margin;
        }
      } else if (margin) placed.label = margin;
      if (placed.label) placed.inMargin = true;
    }
    if (placed.label) reserved.push(placed.label.bounds);
  }
  return result;
}
