import type { LabelLocation, Mark, Region } from './provider-contract';
import type { Page, Point } from './types';
import type { InkSurface } from './inkSurface';
import { validCorrectionSize } from './correctionFont.ts';
import { validLabelLocation } from './labelGeometry.ts';

// Measure once in paper units. Zoom, screen pixel ratio and output dpi only scale the result.
import { PAPER_WIDTH, scoreBounds } from './scorePlacement.ts';
export { PAPER_WIDTH };
export const INK_FACE = 'Workbench Kalam';
export const KAI_FACE = 'Workbench Kai';
export function inkFont(size: number, weight: 400 | 700 = 400) {
  // Unbundled Han characters use the device's Kai face or an available CJK text font.
  return `${weight} ${size}px "${INK_FACE}","${KAI_FACE}","Kaiti SC",STKaiti,KaiTi,"Noto Sans CJK SC",sans-serif`;
}
export const PROOF_FONT = inkFont(10);

type PaperMark = Pick<Mark, 'id' | 'kind' | 'label' | keyof Region> & Partial<Pick<Mark, 'sourceBox' | 'excerpt' | 'labelLocation' | 'localLabelFontSize' | 'teacherLabel' | 'teacherStrokeOffset'>>;
export function needsInkLayout(mark: PaperMark) {
  return mark.kind === 'caret' || mark.kind === 'refine' || mark.kind === 'praise' ||
    (mark.kind === 'underline' && Boolean(mark.label || mark.sourceBox || mark.excerpt)) ||
    (mark.kind === 'strike' && Boolean(mark.sourceBox || mark.excerpt || Object.hasOwn(mark,'labelLocation')));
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
  reference?: { number: number; side: 'left-margin' | 'right-margin' };
  privacyBlocked?: true;
  teacherPlaced?: true;
  paperNumber?: number;
  inMargin?: boolean;
  labelSide?: LabelLocation['side'] | 'beside' | 'page-note';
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
// Four endpoints in paper units, ordered as two independent diagonals.
export function deletionCross(mark: Region, height: number) {
  const box = paperBox(mark, height);
  const cx = (box.x + box.x2) / 2, cy = (box.y + box.y2) / 2;
  const rx = Math.max(2.5, (box.x2 - box.x) / 2);
  const ry = Math.max(Math.min(rx, 3.5), (box.y2 - box.y) / 2);
  return [{x:cx-rx,y:cy-ry},{x:cx+rx,y:cy+ry},{x:cx-rx,y:cy+ry},{x:cx+rx,y:cy-ry}];
}
function praiseWave(mark: Region, height: number) {
  const x = mark.x * PAPER_WIDTH, y = mark.y * height;
  const dx = mark.x2 * PAPER_WIDTH - x, dy = mark.y2 * height - y;
  const length = Math.hypot(dx, dy);
  if (length < 1) return [];
  const cycles = Math.max(1, Math.round(length / 6));
  return Array.from({ length: cycles * 8 + 1 }, (_, i) => {
    const t = i / (cycles * 8), offset = Math.sin(i * Math.PI / 4) * Math.min(1.15, length / 5);
    return { x: x + t * dx - offset * dy / length, y: y + t * dy + offset * dx / length };
  });
}
// Include portions of a hand-drawn mark which extend beyond its stored endpoints.
function symbolBounds(mark: PaperMark, height: number) {
  const r = paperBox(mark,height);
  if (mark.kind === 'strike') return expand(envelope(deletionCross(mark,height)),1);
  if (mark.kind === 'note') {
    // Notes rotate by -0.026 and a one-row note can be taller than its drag rectangle.
    return expand({x:r.x, y:r.y-(r.x2-r.x)*.027, x2:r.x2+Math.max(r.y2-r.y,18)*.027,
      y2:Math.max(r.y2,r.y+18)},1.5);
  }
  if (mark.kind === 'circle') return expand(r,Math.max(6,(r.x2-r.x)*.021,(r.y2-r.y)*.021)+1);
  return expand(r,mark.kind === 'caret' ? 4 : 3);
}
export function layoutProofInk(
  surface: InkSurface,
  marks: readonly PaperMark[],
  page: Pick<Page, 'score' | 'scoreSpot' | 'privacyMasks'>,
  measure: (label: string) => TextMetrics,
) {
  const result = new Map<string, InkPlacement>();
  const height = PAPER_WIDTH * surface.height / surface.width;
  const targets = marks.map(mark => {
    const box = paperBox(mark.sourceBox ?? mark, height);
    // Older reviews store the bottom edge alone. Reserve one line of writing above it.
    if (!mark.sourceBox && needsInkLayout(mark)) box.y = Math.max(0, Math.min(box.y, box.y2-9));
    return box;
  });
  const masks = (page.privacyMasks ?? []).map(mask => paperBox(mask, height));
  const symbols = marks.map(mark => symbolBounds(mark,height));
  const reserved = targets.map(r => expand(r, 0.7));
  reserved.push(...masks, ...symbols.filter((_, i) => !needsInkLayout(marks[i])));
  if (page.scoreSpot && page.score !== null) {
    reserved.push(paperBox(scoreBounds(page.scoreSpot, page.score, height), height));
  }
  function available(box: Region, own = -1) {
    return box.x >= .7 && box.y >= .7 && box.x2 <= PAPER_WIDTH-.7 && box.y2 <= height-.7 &&
      !reserved.some((r,i) => i !== own && intersects(r, box));
  }
  function inkFraction(box: Region) {
    return surface.coverage({x:box.x/PAPER_WIDTH,y:box.y/height,x2:box.x2/PAPER_WIDTH,y2:box.y2/height});
  }
  function free(box: Region, own = -1, text = false) {
    if (!available(box,own)) return false;
    const coverage = inkFraction(box);
    if (coverage >= .001) return false;
    if (!text) return true;
    const pixels = (box.x2-box.x)*(box.y2-box.y)*(surface.width/PAPER_WIDTH)**2;
    return coverage*pixels <= .1;
  }
  function size(text: string, scale = 1) {
    const m = measure(text);
    const left = m.actualBoundingBoxLeft * scale, ascent = m.actualBoundingBoxAscent * scale;
    return {text, scale, left, ascent, w:left + m.actualBoundingBoxRight*scale, h:ascent + m.actualBoundingBoxDescent*scale};
  }
  function textAt(glyph: ReturnType<typeof size>, origin: Point, padding: number): InkText {
    return {text:glyph.text, scale:glyph.scale, x:origin.x+glyph.left, y:origin.y+glyph.ascent,
      bounds:expand({x:origin.x,y:origin.y,x2:origin.x+glyph.w,y2:origin.y+glyph.h},padding)};
  }
  const pageNotes: (() => void)[] = [];
  const references: (() => void)[] = [];
  // AI layout is literal. It has first claim on its requested positions; other AI
  // labels may overlap by design. Optical verification concerns the original word only.
  for (const [i,mark] of marks.entries()) {
    if (mark.kind === 'praise') {
      const placed: InkPlacement = { stroke: [], dashed: false, label: null };
      result.set(mark.id, placed);
      const points = praiseWave(mark, height);
      if (!points.length || (mark.sourceBox && surface.coverage(mark.sourceBox) < .001)) continue;
      const bounds = expand(envelope(points), .75);
      if (masks.some(mask => intersects(mask, targets[i]) || intersects(mask, bounds))) {
        placed.privacyBlocked = true;
      } else {
        placed.stroke = points;
        reserved.push(bounds);
      }
      continue;
    }
    if (!needsInkLayout(mark) || !Object.hasOwn(mark,'labelLocation')) continue;
    const placed: InkPlacement = {stroke:[], dashed:mark.kind === 'refine', label:null};
    result.set(mark.id,placed);
    const source = mark.sourceBox, location = mark.labelLocation;
    if (!source || ![source.x,source.y,source.x2,source.y2].every(v=>Number.isFinite(v) && v>=0 && v<=1) ||
        source.x>=source.x2 || source.y>=source.y2 || surface.coverage(source) < .001) continue;
    if (masks.some(r => intersects(r,targets[i]))) {
      placed.privacyBlocked = true;
      continue;
    }

    const text = mark.label.trim();
    if (text) {
      if (!validLabelLocation(location)) continue;
      const area = paperBox(location,height);
      const glyph = size(text,location.fontSize/10);
      const label = textAt(glyph,{x:(area.x+area.x2-glyph.w)/2,y:(area.y+area.y2-glyph.h)/2},.9);
      if (masks.some(r => intersects(r,area) || intersects(r,label.bounds))) {
        placed.privacyBlocked = true;
        continue;
      }
      placed.label = label;
      placed.labelSide = location.side;
      if (location.side === 'left-margin' || location.side === 'right-margin') placed.inMargin = true;
      reserved.push(label.bounds);
    } else if (location !== null || (mark.kind !== 'refine' && mark.kind !== 'strike')) continue;
    const x = mark.x*PAPER_WIDTH, y = mark.y*height;
    const stroke = mark.kind === 'caret' ? [{x:x-1.7,y:y+2.5},{x,y},{x:x+1.7,y:y+2.5}]
      : mark.kind === 'strike' ? deletionCross(mark,height) : [{x,y},{x:mark.x2*PAPER_WIDTH,y:mark.y2*height}];
    const symbol = expand(envelope(stroke),.75);
    if (!masks.some(r => intersects(r,symbol))) {
      placed.stroke = stroke;
      reserved.push(symbol);
    }
  }
  for (const [index, mark] of marks.entries()) {
    if (!needsInkLayout(mark) || result.has(mark.id)) continue;
    const { x, x2, y, y2 } = targets[index];
    const insertion = mark.kind === 'caret';
    const center = insertion ? mark.x*PAPER_WIDTH : (x+x2)/2;
    const placed: InkPlacement = { stroke: [], dashed: mark.kind === 'refine', label: null };
    result.set(mark.id, placed);
    if (mark.kind === 'strike' || (mark.kind === 'underline' && !mark.label && !mark.sourceBox)) {
      const stroke = mark.kind === 'strike' ? deletionCross(mark,height) : [{x:mark.x*PAPER_WIDTH,y:mark.y*height},{x:mark.x2*PAPER_WIDTH,y:mark.y2*height}];
      const bounds = expand(envelope(stroke), .75);
      if (!masks.some(mask => intersects(mask, bounds) || intersects(mask, targets[index]))) {
        placed.stroke = stroke;
        reserved.push(bounds);
      }
      continue;
    }

    const source = mark.sourceBox;
    if (source && ![source.x,source.y,source.x2,source.y2].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) continue;
    if (source && (source.x >= source.x2 || source.y >= source.y2 || masks.some(mask => intersects(mask,targets[index])))) continue;
    const grounded = source && surface.coverage(source) >= .001;
    function place(points: Point[]) {
      if (placed.stroke.length || !free(expand(envelope(points), 0.75), index)) return false;
      placed.stroke = points;
      return true;
    }
    if (insertion) {
      // Do not drift into the next gap. The apex stays at the exact horizontal insertion coordinate.
      const baseline = mark.y*height;
      for (const dy of [0, -2, -4, -6, -1, -3, 1]) {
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
        // If the centre touches a descender, try a short baseline segment under a
        // different part of the same word before settling for a tick beside it.
        const sideSpan = Math.min(6, (x2-x)/3);
        for (const start of [x+1, x2-sideSpan-1]) {
          if (placed.stroke.length || sideSpan < 3) break;
          for (const dy of [0.8, 2, -0.6]) {
            if (place([{x:start, y:y2+dy}, {x:start+sideSpan, y:y2+dy}])) break;
          }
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
    if (placed.stroke.length) reserved.push(expand(envelope(placed.stroke), 0.75));
    const label = mark.label.trim();
    if (!label || /[\r\n]/.test(label)) continue;
    function fitAt(glyph: ReturnType<typeof size>, origin: Point, padding: number): InkText | null {
      const item = textAt(glyph,origin,padding);
      return free(item.bounds,-1,true) ? item : null;
    }
    function fit(glyph: ReturnType<typeof size>, origins: Point[], padding = 0.9, allowBelow = false) {
      for (const origin of origins) {
        if (!allowBelow && origin.y+glyph.h+padding > y2+1) continue;
        const found = fitAt(glyph,origin,padding);
        if (found) return found;
      }
      return null;
    }
    const scale = (mark.localLabelFontSize ?? 10) / 10;
    const glyph = size(label, scale);
    if (!(glyph.w > 0 && glyph.h > 0)) continue;
    const lineMiddle = (y+y2)/2;
    // Touching word boxes on adjacent lines do not share a baseline. Requiring a
    // paired number in that case can needlessly suppress a clear margin correction.
    const sharedLine = targets.some((r,i) => i !== index &&
      Math.min(y2,r.y2) - Math.max(y,r.y) > Math.min(y2-y,r.y2-r.y) * .5);
    const number = String(index+1);
    function sourceTag() {
      const digit = size(number,.72), near: Point[] = [];
      for (const edge of [x2+1.5, x-1.5-digit.w, center-digit.w/2]) {
        for (const top of [y-digit.h-1, lineMiddle-digit.h/2, y2-digit.h-1]) near.push({ x:edge, y:top });
      }
      return fit(digit,near,.6);
    }

    function fitMargin(text: ReturnType<typeof size>) {
      // Keep every candidate in the page's outer tenth, level with the source word.
      // Search both margins in paper units; the photographed edge can be dark.
      const top = Math.min(lineMiddle-text.h/2,y2-text.h);
      const origins: Point[] = [];
      for (const inset of [3,7,12,18,27,36,45]) {
        if (inset+text.w > PAPER_WIDTH*.10) break;
        const right = PAPER_WIDTH-inset-text.w;
        for (const left of (center > PAPER_WIDTH/2 ? [right,inset] : [inset,right])) {
          if (left+text.w > x-3 && left < x2+3) continue;
          for (const dy of [0, -2, 2]) origins.push({x:left, y:top+dy});
        }
      }
      return fit(text,origins);
    }

    function placeLocalLabel() {
      if (glyph.w > PAPER_WIDTH*.22 || glyph.h > 18 || !placed.stroke.length) return;
      // Preserve the established layout of manual and previously adopted marks.
      const origins: Point[] = [];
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
      if (!placed.label && grounded && mark.excerpt?.trim()) {
        // Sample the source row and its upper edge. Light overlap with the ruling or
        // the verified word is acceptable; neighbouring corrections stay reserved.
        const tops = [y-glyph.h/2, y, lineMiddle-glyph.h/2, y2-glyph.h];
        const lefts = [center-glyph.w/2, x, x2-glyph.w, x2+1, x-glyph.w-1];
        let bestCost = Infinity;
        for (const top of tops) for (const left of lefts) {
          const item = textAt(glyph,{x:left,y:top},.9);
          if (top+glyph.h > y2+1 || !available(item.bounds,index)) continue;
          const area = expand(item.bounds,-.9);
          const ink = inkFraction(area);
          // Prefer a point directly aligned with the word (or the actual gap). A sparse
          // patch above the previous word is less informative than a little ink here.
          const distance = Math.abs(left+glyph.w/2-center);
          const cost = ink + .08*distance/Math.max(1,glyph.w,x2-x);
          if (ink > .12 || cost >= bestCost || (insertion && distance > glyph.w)) continue;
          // A sparse full box can still conceal a letter under a dense patch.
          const mid = (area.x+area.x2)/2;
          if (inkFraction({...area,x2:mid}) > .18 || inkFraction({...area,x:mid}) > .18) continue;
          placed.label = item;
          placed.labelSide = 'inline';
          bestCost = cost;
        }
      }
      if (!placed.label) {
        // In a dense paragraph a margin entry stays level with its word. If two marks share a
        // line, the text is only eligible when matching numbers fit both here and at the mark.
        const marginText = sharedLine ? size(number + '. ' + label, scale) : glyph;
        const margin = fitMargin(marginText);
        if (margin && sharedLine) {
          const tag = sourceTag();
          if (tag && !intersects(tag.bounds,margin.bounds)) {
            placed.tag = tag;
            reserved.push(tag.bounds);
            placed.label = margin;
          }
        } else if (margin) placed.label = margin;
        if (placed.label) placed.inMargin = true;
      }
      if (placed.label) {
        placed.labelSide ??= placed.inMargin ? (placed.label.x < x ? 'left-margin' : 'right-margin')
          : placed.label.bounds.y2 <= y ? 'above' : 'beside';
        reserved.push(placed.label.bounds);
      }
    }

    // A detached note quotes the real source word, so paper readers can identify it
    // even when there is no safe caret or underline. Never infer an insertion gap.
    function placePageNote() {
      if (placed.label || !source || !mark.excerpt?.trim()) return;
      const excerpt = mark.excerpt.trim();
      const correction = !insertion ? label : mark.x < source.x ? label+' '+excerpt
        : mark.x > source.x2 ? excerpt+' '+label : null;
      if (!correction) return;
      const text = '['+number+'] '+excerpt+' → '+correction;
      const writing = size(text, scale);
      if (writing.w > PAPER_WIDTH-8 || writing.h > height-8) return;
      // Require clearance for the full note plus a 2 pt border.
      const maxX = PAPER_WIDTH-writing.w-3, maxY = height-writing.h-3;
      const startY = Math.max(3, Math.min(maxY,lineMiddle-writing.h/2));
      function accept(x: number,y: number) {
        const found = fitAt(writing,{x,y},2);
        if (!found) return false;
        placed.label = found;
        placed.labelSide = 'page-note';
        placed.paperNumber = index+1;
        reserved.push(found.bounds);
        const tag = sourceTag();
        if (tag) {
          placed.tag = tag;
          reserved.push(tag.bounds);
        }
        return true;
      }
      // A fixed number of margin and header/footer positions per note avoids a
      // full-page pixel-grid search on every pointer move, even on a black scan.
      for (const dy of [0,-12,12,-24,24,-36,36]) {
        const top = startY+dy;
        if (top >= 3 && top <= maxY && (accept(3,top) || accept(maxX,top))) return;
      }
      for (const top of [maxY-12,15,maxY-28,31,maxY-40,43,maxY,3]) {
        if (top < 3 || top > maxY) continue;
        for (const left of [3,maxX,(PAPER_WIDTH-writing.w)/2]) {
          if (accept(left,top)) return;
        }
      }
    }
    if (grounded) {
      pageNotes.push(placePageNote);
      references.push(() => {
        if (placed.label) return;
        const tag = fitMargin(size('['+number+']',.9));
        if (!tag) return;
        placed.tag = tag;
        placed.reference = {number:index+1, side:tag.x<x ? 'left-margin' : 'right-margin'};
        reserved.push(tag.bounds);
      });
    }
    if (!placed.stroke.length) continue;

    placeLocalLabel();
  }
  for (const placeNote of pageNotes) placeNote();
  for (const placeReference of references) placeReference();
  // Moving one correction must leave its source mark and every other correction where
  // the teacher saw them. Apply intentional overrides after the original layout pass.
  for (const [index, mark] of marks.entries()) {
    const placed = result.get(mark.id);
    if (!placed) continue;
    const offset = mark.teacherStrokeOffset;
    if (offset && placed.stroke.length && [offset.x,offset.y].every(n => Number.isFinite(n) && Math.abs(n) <= 1)) {
      const moved = placed.stroke.map(p => ({x:p.x+offset.x*PAPER_WIDTH,y:p.y+offset.y*height}));
      const bounds = expand(envelope(moved),.75);
      placed.stroke = bounds.x >= 0 && bounds.y >= 0 && bounds.x2 <= PAPER_WIDTH && bounds.y2 <= height &&
        !masks.some(mask => intersects(mask,bounds)) ? moved : [];
    }
    const point = mark.teacherLabel;
    if (!point || !mark.label.trim() || ![point.x,point.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1) ||
        !validCorrectionSize(point.fontSize)) continue;
    if (mark.sourceBox && (surface.coverage(mark.sourceBox) < .001 || masks.some(mask => intersects(mask, targets[index])))) continue;
    const glyph = size(placed.label?.text ?? mark.label.trim(), point.fontSize / 10);
    const label = textAt(glyph, {x:point.x*PAPER_WIDTH - glyph.w/2, y:point.y*height - glyph.h/2}, .9);
    placed.reference = undefined;
    placed.labelSide = undefined;
    placed.inMargin = undefined;
    if (masks.some(mask => intersects(mask, label.bounds))) {
      placed.label = null;
      placed.privacyBlocked = true;
      continue;
    }
    placed.label = label;
    placed.privacyBlocked = undefined;
    placed.teacherPlaced = true;
  }
  return result;
}
