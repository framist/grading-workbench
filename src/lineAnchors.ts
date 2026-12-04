import type { Region } from './provider-contract';

export interface LineAnchor {
  id: string;
  box: Region;
  words: Region[];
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
  // Delete only long straight runs. Keep their intersections in the unmodified mask for later
  // strike-through checks. Dots, ascenders and descenders on adjoining rows remain available.
  const strip = (rows: number, columns: number, horizontal: boolean) => {
    const limit = Math.max(40, Math.round(columns * (horizontal ? .20 : .36)));
    for (let row = 0; row < rows; row++) {
      let start = 0;
      const at = (col: number) => horizontal ? row * w + col : col * w + row;
      for (let col = 0; col <= columns; col++) {
        if (col < columns && mask[at(col)]) continue;
        if (col - start >= limit)
          for (let k = start; k < col; k++) mask[at(k)] = 0;
        start = col + 1;
      }
    }
  };
  strip(h, w, true);
  strip(w, h, false);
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

function hasCrossing(box: Region, mask: Uint8Array, w: number, scale: number) {
  if (widthOf(box) < scale * 1.6) return false;
  for (let y = Math.ceil(box.y + heightOf(box) * .29); y < box.y + heightOf(box) * .69; y++) {
    let length = 0;
    for (let x = box.x; x < box.x2; x++) {
      length = mask[y * w + x] ? length + 1 : 0;
      if (length >= widthOf(box) * .88) return true;
    }
  }
  return false;
}

function wordBoxes(parts: Component[], scale: number, gray: Uint8Array, rawInk: Uint8Array, w: number): Region[] {
  const line = bounds(parts);
  if (heightOf(line) > scale * 2.15 || widthOf(line) < scale * .85) return [];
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
  const gap = Math.max(2.5, scale * .29);
  for (const p of parts.sort((a, b) => a.x - b.x)) {
    if (!chunks.length || p.x - right >= gap) chunks.push([]);
    chunks[chunks.length - 1].push(p);
    right = Math.max(right, p.x2);
  }
  const boxes = chunks.map(bounds);
  if (!boxes.length || boxes.length > 64 || boxes.some(b => hasCrossing(b, rawInk, w, scale))) return [];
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
  const all = components(mask, w, h);
  const heights = all.filter(p => p.mass >= 6 && heightOf(p) >= 4 && widthOf(p) >= 2 && widthOf(p) < heightOf(p) * 16)
    .map(heightOf).sort((a, b) => a - b);
  if (!heights.length) return empty();
  const scale = heights[Math.floor(heights.length * .65)];
  const parts = all.filter(p => p.mass >= Math.max(3, scale * scale * .015) &&
    heightOf(p) <= scale * 2.1 && heightOf(p) >= Math.max(2, scale * .13) && widthOf(p) < scale * 24);
  const bands: Component[][] = [];
  let bottom = -1;
  for (const p of parts.sort((a, b) => a.y - b.y)) {
    if (!bands.length || p.y > bottom + Math.max(1, scale * .10)) bands.push([]);
    bands[bands.length - 1].push(p);
    bottom = Math.max(bottom, p.y2);
  }
  const lines: LineAnchor[] = [];
  let count = 0;
  for (const band of bands) {
    const box = bounds(band);
    if (heightOf(box) < scale * .5 || widthOf(box) < scale * .85 || band.reduce((sum, p) => sum + p.mass, 0) < scale * 1.7) continue;
    const words = wordBoxes(band, scale, gray, rawInk, w).map(b => normalized(b, w, h));
    lines.push({ id: 'L' + (lines.length + 1), box: normalized(box, w, h), words });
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

/** Snap only when physical word order, model location and the quoted transcription agree. */
export function locateQuote(anchors: LineAnchors | undefined, anchorId: string | null, transcriptLine: string, quote: string, proposed: Region): Region | null {
  if (!anchors || !validBox(proposed) || !quote.trim() || transcriptLine.includes('[?]')) return null;
  const line = anchors.lines.find(l => l.id === anchorId);
  const tokens = Array.from(transcriptLine.matchAll(/\S+/gu));
  if (!line?.words.length || tokens.length !== line.words.length) return null;
  const text = quote.trim(), start = transcriptLine.indexOf(text), end = start + text.length;
  if (start < 0 || transcriptLine.indexOf(text, start + 1) >= 0) return null;
  const first = tokens.findIndex(t => t.index + t[0].length > start);
  const last = tokens.findLastIndex(t => t.index < end);
  if (first < 0 || last < first) return null;
  // Permit adjoining punctuation, never treat the letters of another word as the quoted word.
  const clipped = transcriptLine.slice(tokens[first].index, start) + transcriptLine.slice(end, tokens[last].index + tokens[last][0].length);
  if (/[\p{L}\p{N}'’\-]/u.test(clipped)) return null;
  const unitWidths = tokens.map((t,i) => widthOf(line.words[i]) / tokenWeight(t[0]));
  if (unitWidths.length >= 3) {
    const median = [...unitWidths].sort((a,b) => a-b)[Math.floor(unitWidths.length / 2)];
    if (unitWidths.some(v => v < median * .36 || v > median * 2.7)) return null;
  }
  const box = bounds(line.words.slice(first,last + 1));
  if (box.x < .001 || box.x2 > .999 || box.y < .001 || box.y2 > .999) return null;
  const horizontal = overlap(box.x, box.x2, proposed.x, proposed.x2);
  const vertical = overlap(box.y, box.y2, proposed.y, proposed.y2);
  const cx = (proposed.x + proposed.x2) / 2, cy = (proposed.y + proposed.y2) / 2;
  if (horizontal < .42 || vertical < .32 || cx < box.x || cx > box.x2 ||
    cy < box.y - heightOf(box) * .1 || cy > box.y2 + heightOf(box) * .1) return null;
  // Reject a claimed location spanning another complete word or centered on a neighbouring row.
  if (line.words.some((w,i) => (i < first || i > last) && proposed.x <= (w.x+w.x2)/2 && proposed.x2 >= (w.x+w.x2)/2)) return null;
  if (anchors.lines.some(l => l !== line && cy >= l.box.y && cy <= l.box.y2)) return null;
  return box;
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
