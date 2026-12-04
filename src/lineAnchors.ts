import type { Region } from './provider-contract';

export interface LineAnchor {
  id: string;
  box: Region;
  words: Region[];
  /** Word indices whose visible ink may be crossed out. Never direct-mark these. */
  blocked?: number[];
}
export interface LineAnchors {
  version: 1;
  lines: LineAnchor[];
}
type Pixels = Pick<ImageData, 'width' | 'height' | 'data'>;
type Component = Region & { mass: number };

const empty = (): LineAnchors => ({ version: 1, lines: [] });
const widthOf = (box: Region) => box.x2 - box.x;
const heightOf = (box: Region) => box.y2 - box.y;

function bounds(items: Region[]): Region {
  return items.reduce((box, p) => ({
    x: Math.min(box.x, p.x), y: Math.min(box.y, p.y),
    x2: Math.max(box.x2, p.x2), y2: Math.max(box.y2, p.y2),
  }), { ...items[0] });
}

// Coordinates here are exclusive pixel edges until the final normalization.
function normalized(box: Region, w: number, h: number): Region {
  const q = (n: number) => Math.round(n * 10000) / 10000;
  return { x: q(box.x / w), x2: q(box.x2 / w), y: q(box.y / h), y2: q(box.y2 / h) };
}

function foreground(image: Pixels) {
  const { data, width: w, height: h } = image;
  const gray = new Uint8Array(w * h), sums = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, j = i * 4, a = data[j + 3] / 255;
      gray[i] = Math.round(a * (data[j] * .213 + data[j + 1] * .715 + data[j + 2] * .072) + 255 * (1 - a));
      row += gray[i];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  const mask = new Uint8Array(w * h);
  // Local paper brightness accommodates uneven lighting without treating the whole shadow as a word.
  const radius = Math.max(9, Math.min(38, Math.round(w / 36)));
  for (let y = 0; y < h; y++) {
    const t = Math.max(0, y - radius), b = Math.min(h, y + radius + 1);
    for (let x = 0; x < w; x++) {
      const l = Math.max(0, x - radius), r = Math.min(w, x + radius + 1);
      const sum = sums[b * (w + 1) + r] - sums[b * (w + 1) + l] - sums[t * (w + 1) + r] + sums[t * (w + 1) + l];
      mask[y * w + x] = Number(gray[y * w + x] < Math.min(213, sum / ((b - t) * (r - l)) - 27));
    }
  }
  return { gray, mask };
}

function removeRules(mask: Uint8Array, w: number, h: number) {
  // A sloping or faint rule is rarely a continuous run on a single scanline.
  // Test a short horizontal window with one-pixel vertical tolerance. The raw
  // image remains available for ruling/strike discrimination at candidate words.
  const raw = mask.slice();
  const span = Math.max(18, Math.round(w * .036));
  const prefix = new Int32Array(w + 1);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      prefix[x + 1] = prefix[x] + Number(!!(raw[i] || raw[i - w] || raw[i + w]));
    }
    for (let x = 0; x < w; x++) {
      const left = Math.max(0, x - Math.floor(span / 2));
      const right = Math.min(w, left + span);
      if (right - left >= span * .75 && prefix[right] - prefix[left] > (right - left) * .92)
        mask[row + x] = 0;
    }
  }
  for (let x = 0; x < w; x++) {
    let start = 0;
    for (let y = 0; y <= h; y++) {
      if (y < h && mask[y * w + x]) continue;
      if (y - start >= Math.max(40, h * .36))
        for (let k = start; k < y; k++) mask[k * w + x] = 0;
      start = y + 1;
    }
  }
}

function rowCenters(mask: Uint8Array, w: number, h: number, scale: number): number[] {
  // Ascenders and descenders of adjacent rows often overlap. Search for the
  // centers of the rows by ink mass, rather than joining overlapping rectangles.
  const rows = new Float64Array(h);
  for (let i = 0; i < mask.length; i++) rows[Math.floor(i / w)] += mask[i];
  const radius = Math.max(2, Math.round(scale * .55));
  const smooth = new Float64Array(h);
  for (let y = 0; y < h; y++) {
    let weight = 0;
    for (let j = Math.max(0, y - radius); j <= Math.min(h - 1, y + radius); j++) {
      const k = radius + 1 - Math.abs(j - y);
      smooth[y] += k * rows[j];
      weight += k;
    }
    smooth[y] /= weight;
  }
  const peaks: number[] = [];
  for (let y = 0; y < h; y++) {
    if (smooth[y] >= Math.max(2, scale * .45) && smooth[y] > (smooth[y - 1] ?? 0) &&
        smooth[y] >= (smooth[y + 1] ?? 0)) peaks.push(y);
  }
  const kept: number[] = [];
  for (const y of peaks.sort((a,b) => smooth[b] - smooth[a])) {
    if (kept.some(p => {
      const distance = Math.abs(p - y);
      if (distance < scale * 1.35) return true;
      if (distance > scale * 3.5) return false;
      let valley = smooth[y];
      for (let i = Math.min(y,p); i < Math.max(y,p); i++) valley = Math.min(valley, smooth[i]);
      return valley > smooth[y] * .45;
    })) continue;
    kept.push(y);
    if (kept.length > 56) return [];
  }
  return kept.sort((a,b) => a - b);
}

function components(mask: Uint8Array, w: number, h: number): Component[] {
  const found: Component[] = [], stack = new Int32Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    let n = 1, mass = 0, x = w, y = h, x2 = 0, y2 = 0;
    stack[0] = i;
    mask[i] = 0;
    while (n) {
      const k = stack[--n], row = Math.floor(k / w), col = k % w;
      x = Math.min(col, x); x2 = Math.max(col + 1, x2);
      y = Math.min(row, y); y2 = Math.max(row + 1, y2);
      mass++;
      for (let yy = Math.max(0, row - 1); yy <= Math.min(h - 1, row + 1); yy++) {
        for (let xx = Math.max(0, col - 1); xx <= Math.min(w - 1, col + 1); xx++) {
          const pos = yy * w + xx;
          if (mask[pos]) { mask[pos] = 0; stack[n++] = pos; }
        }
      }
    }
    if (mass >= 3 && y2 - y >= 2 && y2 - y < h * .65 && x2 - x < w * .95) {
      found.push({ x, x2, y, y2, mass });
      if (found.length > 6500) return [];
    }
  }
  return found;
}

function pageRuleAt(box: Region, y: number, mask: Uint8Array, w: number) {
  const center = (box.x + box.x2) / 2;
  const step = Math.max(3, Math.floor(w / 180));
  const tolerance = w >= 600 ? 2 : 1;
  for (let angle = -15; angle <= 15; angle++) {
    let visible = 0, onLine = 0;
    for (let x = 0; x < w; x += step) {
      if (x >= box.x - step && x <= box.x2 + step) continue;
      const row = Math.round(y + .003 * angle * (x - center));
      if (row < 0 || row * w >= mask.length) continue;
      visible++;
      for (let dy = -tolerance; dy <= tolerance; dy++) {
        if (mask[(row + dy) * w + x]) { onLine++; break; }
      }
    }
    if (visible >= 16 && onLine / visible > .76) return true;
  }
  return false;
}

function hasCrossing(box: Region, mask: Uint8Array, w: number, scale: number) {
  const width = widthOf(box);
  if (width < scale * .6) return false;
  // Test for a long continuous pen stroke through the body of this word.
  // A slanted or doubled deletion can have breaks in any single scanline.
  const center = (box.x + box.x2) / 2;
  const pad = scale >= 12 ? 1 : 0;
  const extend = Math.ceil(Math.max(0, scale * 1.45 - width) / 2);
  const left = Math.max(0, box.x - extend), right = Math.min(w, box.x2 + extend);
  for (let y = Math.ceil(box.y + heightOf(box) * .19); y < box.y + heightOf(box) * .73; y++) {
    for (const slope of [0, -.05, .05, -.1, .1]) {
      let occupied = 0, consecutive = 0, longest = 0;
      for (let x = left; x < right; x++) {
        const row = Math.round(y + slope * (x - center));
        const idx = row * w + x;
        const hit = mask[idx] || (pad && (mask[idx - w] || mask[idx + w]));
        if (hit) { occupied++; longest = Math.max(longest, ++consecutive); }
        else consecutive = 0;
      }
      if (occupied < (right - left) * .95 || longest < (right - left) * .82) continue;
      // Ruled paper runs behind the neighbouring words and may end just after
      // this one. A local left/right comparison misses that common edge case.
      if (!pageRuleAt(box, y, mask, w)) return true;
      break;
    }
  }
  return false;
}

function wordBoxes(parts: Component[], scale: number, gray: Uint8Array, rawInk: Uint8Array, w: number): Region[] {
  const line = bounds(parts);
  if (heightOf(line) > scale * 5.0 || widthOf(line) < scale * .85) return [];
  // A local edge must survive sampling. Blurred shadows can otherwise have deceptively
  // clean rectangular bounds even though individual letters have disappeared.
  let sharp = 0, dark = 0;
  for (let y = line.y; y < line.y2; y++) {
    for (let x = line.x; x < line.x2; x++) {
      const i = y * w + x;
      if (!rawInk[i]) continue;
      dark++;
      if ((x > 0 && Math.abs(gray[i] - gray[i - 1]) >= 36) ||
        (y > 0 && Math.abs(gray[i] - gray[i - w]) >= 36) ||
        (x + 1 < w && Math.abs(gray[i] - gray[i + 1]) >= 36) ||
        (i + w < gray.length && Math.abs(gray[i] - gray[i + w]) >= 36)) sharp++;
    }
  }
  if (sharp < Math.max(5, dark * .07)) return [];
  const chunks: Component[][] = [];
  let right = -1;
  const gap = Math.max(2.5, scale * .43);
  for (const p of parts.sort((a, b) => a.x - b.x)) {
    if (!chunks.length || p.x - right >= gap) chunks.push([]);
    chunks[chunks.length - 1].push(p);
    right = Math.max(right, p.x2);
  }
  const boxes = chunks.map(bounds).filter(b => !(heightOf(b) < scale * .35 && widthOf(b) > heightOf(b) * 3));
  if (!boxes.length || boxes.length > 64) return [];
  return boxes;
}

/** Only optical evidence, in the approved crop's own coordinate system. No characters or identities. */
export function detectLineAnchors(image: Pixels): LineAnchors {
  const { width: w, height: h } = image;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 40 || h < 28 || w * h > 1800000 || image.data.length !== 4 * w * h)
    return empty();
  const { gray, mask } = foreground(image);
  const rawInk = mask.slice();
  removeRules(mask, w, h);
  const all = components(mask.slice(), w, h);
  const heights = all.filter(p => p.mass >= 6 && heightOf(p) >= 4 && widthOf(p) >= 2 && widthOf(p) < heightOf(p) * 16)
    .map(heightOf).sort((a, b) => a - b);
  if (!heights.length) return empty();
  const scale = heights[Math.floor(heights.length * .65)];
  const centers = rowCenters(mask, w, h, scale);
  if (!centers.length) return empty();
  const bands: Component[][] = centers.map(() => []);
  for (const p of all) {
    if (p.mass < Math.max(3, scale * .7) || heightOf(p) > scale * 3 ||
      heightOf(p) < Math.max(2, scale * .14) || widthOf(p) > scale * 28) continue;
    const mid = (p.y + p.y2) / 2;
    let nearest = 0;
    for (let i = 1; i < centers.length; i++)
      if (Math.abs(mid - centers[i]) < Math.abs(mid - centers[nearest])) nearest = i;
    if (Math.abs(mid - centers[nearest]) <= scale * 1.65) bands[nearest].push(p);
  }
  const lines: LineAnchor[] = [];
  let count = 0;
  for (const band of bands) {
    if (!band.length) continue;
    const box = bounds(band);
    if (heightOf(box) < scale * .5 || widthOf(box) < scale * .85 || band.reduce((sum, p) => sum + p.mass, 0) < scale * 1.7) continue;
    const boxes = wordBoxes(band, scale, gray, rawInk, w);
    const words = boxes.map(b => normalized(b, w, h));
    const blocked = boxes.flatMap((b,i) => hasCrossing(b, rawInk, w, scale) ? [i] : []);
    lines.push({ id: 'L' + (lines.length + 1), box: normalized(box, w, h), words, ...(blocked.length ? { blocked } : {}) });
    count += words.length;
    if (lines.length > 56 || count > 400) return empty();
  }
  return { version: 1, lines };
}

function validBox(p: Region) {
  return p && [p.x, p.x2, p.y, p.y2].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
    && p.x2 > p.x && p.y2 > p.y;
}

function overlap(a: number, b: number, c: number, d: number) {
  return Math.max(0, Math.min(b, d) - Math.max(a, c)) / (Math.max(b, d) - Math.min(a, c));
}

function tokenWeight(text: string) {
  return [...text].reduce((n,c) => n + (/[ilI1.,'!]/.test(c) ? .47 : /[mMwW]/.test(c) ? 1.35 : 1), 0);
}

export function blockedTarget(anchors: LineAnchors | undefined, anchorId: string | null, proposal: Region): boolean {
  if (!anchors || !validBox(proposal)) return false;
  const row = anchors.lines.find(l => l.id === anchorId);
  return !!row?.blocked?.some(i => {
    const b = row.words[i];
    return b && overlap(b.x,b.x2,proposal.x,proposal.x2) >= .42 && overlap(b.y,b.y2,proposal.y,proposal.y2) >= .3;
  });
}

// Require ordered neighbours of plausible widths as a second check on the
// model's box. A printed starter can be omitted, or the far end of the row may
// contain a deletion. Only an independently corroborated prefix/suffix survives.
function matchesRun(words: Region[], tokens: RegExpMatchArray[], offset: number, first: number, last: number) {
  const aligned = words.length === tokens.length;
  if (!aligned && (tokens.length < 6 || last - first > 2)) return false;
  const start = aligned ? Math.max(0, first - 2) : offset === 0 ? 0 : Math.max(first - 2, -offset);
  const end = aligned ? Math.min(tokens.length, last + 3) :
    offset === 0 ? Math.min(last + 3, words.length, tokens.length) : tokens.length;
  if (!aligned && end - start < 4) return false;
  const units: number[] = [];
  for (let i = start; i < end; i++) {
    const word = words[i + offset];
    if (!word) return false;
    units.push(widthOf(word) / tokenWeight(tokens[i][0]));
  }
  if (units.length < 3) return aligned;
  const sorted = [...units].sort((a,b) => a-b), median = sorted[Math.floor(sorted.length / 2)];
  const low = aligned ? .36 : .48, high = aligned ? 2.7 : 2;
  return units.every(v => v >= median * low && v <= median * high);
}

/** Snap only when physical word order, model location and the quoted transcription agree. */
export function locateQuote(anchors: LineAnchors | undefined, anchorId: string | null, transcriptLine: string, quote: string, proposed: Region): Region | null {
  if (!anchors || !validBox(proposed) || !quote.trim() || transcriptLine.includes('[?]')) return null;
  const line = anchors.lines.find(l => l.id === anchorId);
  const tokens = Array.from(transcriptLine.matchAll(/\S+/gu));
  if (!tokens.length || !line?.words.length) return null;
  const text = quote.trim(), start = transcriptLine.indexOf(text), end = start + text.length;
  if (start < 0 || transcriptLine.indexOf(text, start + 1) >= 0) return null;
  const first = tokens.findIndex(t => t.index + t[0].length > start);
  const last = tokens.findLastIndex(t => t.index < end);
  if (first < 0 || last < first) return null;
  const clipped = transcriptLine.slice(tokens[first].index, start) + transcriptLine.slice(end, tokens[last].index + tokens[last][0].length);
  if (/[\p{L}\p{N}'’\-]/u.test(clipped) || blockedTarget(anchors, anchorId, proposed)) return null;
  const cx = (proposed.x + proposed.x2) / 2, cy = (proposed.y + proposed.y2) / 2;
  for (const offset of new Set([0, line.words.length - tokens.length])) {
    const a = first + offset, b = last + offset;
    if (a < 0 || b >= line.words.length || line.blocked?.some(i => a <= i && i <= b)) continue;
    if (!matchesRun(line.words,tokens,offset,first,last)) continue;
    const box = bounds(line.words.slice(a,b + 1));
    if (box.x < .001 || box.x2 > .999 || box.y < .001 || box.y2 > .999) continue;
    if (proposed.x < box.x - widthOf(box) * .22 || proposed.x2 > box.x2 + widthOf(box) * .22 ||
        overlap(box.x, box.x2, proposed.x, proposed.x2) < .5 ||
        overlap(box.y, box.y2, proposed.y, proposed.y2) < .32 ||
        cx < box.x || cx > box.x2 || cy < box.y - heightOf(box) * .1 || cy > box.y2 + heightOf(box) * .1) continue;
    if (line.words.some((w,i) => (i < a || i > b) && proposed.x <= (w.x+w.x2)/2 && proposed.x2 >= (w.x+w.x2)/2)) continue;
    if (anchors.lines.some(l => l !== line && l.words.some(w => w.x <= cx && cx <= w.x2 && w.y <= cy && cy <= w.y2))) continue;
    return box;
  }
  return null;
}

export async function anchorsFromCrop(image: string, signal?: AbortSignal): Promise<LineAnchors> {
  signal?.throwIfAborted();
  if (!image.startsWith('data:image/jpeg;base64,') || image.length > 14000000) return empty();
  let bitmap: ImageBitmap | undefined;
  try {
    // Decode the same in-memory bytes shown in the consent dialog. Nothing is re-encoded or fetched.
    const raw = atob(image.slice('data:image/jpeg;base64,'.length));
    bitmap = await createImageBitmap(new Blob([Uint8Array.from(raw, c => c.charCodeAt(0))], {type:'image/jpeg'}));
    signal?.throwIfAborted();
    const ratio = Math.min(1, 1250 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext('2d', {willReadFrequently:true});
    if (!ctx) return empty();
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const result = detectLineAnchors(ctx.getImageData(0, 0, canvas.width, canvas.height));
    canvas.width = canvas.height = 0;
    return result;
  } catch {
    signal?.throwIfAborted();
    return empty();
  } finally { bitmap?.close(); }
}
