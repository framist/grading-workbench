import { displaySystemMessage } from './i18n.ts';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Region } from './provider-contract';
import type { Page } from './types';

export interface InkSurface {
  readonly width: number;
  readonly height: number;
  /** Estimated fraction of the visible, normalized rectangle occupied by source ink. */
  coverage(rect: Region): number;
}

const LONG_EDGE = 1280;
const LIGHT_TILE = 32;
const CELL = 2;
const CACHE_PAGES = 6;

function paperLevel(hist: Uint32Array, offset: number, count: number) {
  const target = Math.ceil(count * 0.85);
  let running = 0;
  for (let level = 0; level < 256; level++) {
    running += hist[offset + level];
    if (running >= target) return level;
  }
  return 255;
}

/** Interpolate paper lightness between tile centers, without seams at tile boundaries. */
function lightAxis(size: number) {
  const tiles = Math.ceil(size / LIGHT_TILE);
  const left = new Uint16Array(size);
  const right = new Uint16Array(size);
  const mix = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const position = Math.max(0, Math.min(tiles - 1, (i + 0.5) / LIGHT_TILE - 0.5));
    left[i] = Math.floor(position);
    right[i] = Math.min(tiles - 1, left[i] + 1);
    mix[i] = position - left[i];
  }
  return { left, right, mix };
}

function sourceMask(image: Pick<ImageData, 'width' | 'height' | 'data'>) {
  const { width, height, data } = image;
  const tileCols = Math.ceil(width / LIGHT_TILE);
  const tileRows = Math.ceil(height / LIGHT_TILE);
  const hist = new Uint32Array(tileCols * tileRows * 256);
  const pageHist = new Uint32Array(256);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const tileRow = Math.floor(y / LIGHT_TILE) * tileCols;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const offset = i * 4;
      const alpha = data[offset + 3] / 255;
      const luma = 0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2];
      const light = Math.round(luma * alpha + 255 * (1 - alpha));
      mask[i] = light;
      pageHist[light]++;
      hist[(tileRow + Math.floor(x / LIGHT_TILE)) * 256 + light]++;
    }
  }

  const paper = new Uint8Array(tileCols * tileRows);
  for (let row = 0; row < tileRows; row++) {
    const h = Math.min(LIGHT_TILE, height - row * LIGHT_TILE);
    for (let col = 0; col < tileCols; col++) {
      const w = Math.min(LIGHT_TILE, width - col * LIGHT_TILE);
      const tile = row * tileCols + col;
      paper[tile] = paperLevel(hist, tile * 256, w * h);
    }
  }
  // A wide printed box or dark scan border can fill its entire local tile.
  // A shadowed sheet can be much darker than the brightest page tiles. Reserve the
  // absolute cutoff for deep ink; judge midtones against their local paper.
  const darkFloor = Math.max(35, Math.min(66, paperLevel(pageHist, 0, width * height) - 90));
  const horizontal = lightAxis(width);
  const vertical = lightAxis(height);
  for (let y = 0; y < height; y++) {
    const top = vertical.left[y] * tileCols;
    const bottom = vertical.right[y] * tileCols;
    for (let x = 0; x < width; x++) {
      const a = horizontal.left[x];
      const b = horizontal.right[x];
      const mix = horizontal.mix[x];
      const upper = paper[top + a] + (paper[top + b] - paper[top + a]) * mix;
      const lower = paper[bottom + a] + (paper[bottom + b] - paper[bottom + a]) * mix;
      const localPaper = upper + (lower - upper) * vertical.mix[y];
      const i = y * width + x;
      const light = mask[i];
      mask[i] = Number(light <= darkFloor || localPaper - light >= Math.max(9, localPaper * 0.046));
    }
  }
  return mask;
}

export function createInkSurface(image: Pick<ImageData, 'width' | 'height' | 'data'>): InkSurface {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > LONG_EDGE || height > LONG_EDGE || data.length !== width * height * 4) {
    throw new Error(displaySystemMessage('扫描采样尺寸无效。'));
  }
  const mask = sourceMask(image);
  const cols = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const stride = cols + 1;
  // Keep pixel counts in a compact summed-area table. No source pixels remain in the cache.
  const sums = new Uint32Array(stride * (rows + 1));
  for (let y = 0; y < height; y++) {
    const offset = (Math.floor(y / CELL) + 1) * stride + 1;
    for (let x = 0; x < width; x++) sums[offset + Math.floor(x / CELL)] += mask[y * width + x];
  }
  for (let y = 1; y <= rows; y++) {
    let rowTotal = 0;
    for (let x = 1; x <= cols; x++) {
      const i = y * stride + x;
      rowTotal += sums[i];
      sums[i] = sums[i - stride] + rowTotal;
    }
  }

  // Partial boundary cells contribute their proportional area, including the final short cells.
  function areaTo(x: number, y: number) {
    const col = Math.min(cols - 1, Math.floor(x / CELL));
    const row = Math.min(rows - 1, Math.floor(y / CELL));
    const dx = (x - col * CELL) / Math.min(CELL, width - col * CELL);
    const dy = (y - row * CELL) / Math.min(CELL, height - row * CELL);
    const i = row * stride + col;
    const upper = sums[i] + (sums[i + 1] - sums[i]) * dx;
    const lower = sums[i + stride] + (sums[i + stride + 1] - sums[i + stride]) * dx;
    return upper + (lower - upper) * dy;
  }
  return {
    width,
    height,
    coverage({ x, y, x2, y2 }) {
      const left = Math.max(0, x) * width;
      const top = Math.max(0, y) * height;
      const right = Math.min(1, x2) * width;
      const bottom = Math.min(1, y2) * height;
      if (![x, y, x2, y2].every(Number.isFinite) || left >= right || top >= bottom)
        throw new RangeError(displaySystemMessage('占用率查询需要与纸面相交的有效矩形。'));
      const ink = areaTo(right, bottom) - areaTo(left, bottom) - areaTo(right, top) + areaTo(left, top);
      return Math.max(0, Math.min(1, ink / ((right - left) * (bottom - top))));
    },
  };
}

type SurfacePage = Pick<Page, 'sourceIndex' | 'angle' | 'meta'>;
interface DocumentCache {
  ready: Map<string, InkSurface>;
  pending: Map<string, Promise<InkSurface>>;
  tail: Promise<void>;
}
const documents = new WeakMap<PDFDocumentProxy, DocumentCache>();

async function renderSurface(pdf: PDFDocumentProxy, index: number, rotation: number) {
  const source = await pdf.getPage(index + 1);
  const size = source.getViewport({ scale: 1, rotation });
  if (![size.width, size.height].every((v) => Number.isFinite(v) && v > 0))
    throw new Error(displaySystemMessage('无法读取扫描页的显示尺寸。'));
  const viewport = source.getViewport({ scale: LONG_EDGE / Math.max(size.width, size.height), rotation });
  const canvas = document.createElement('canvas');
  try {
    // Round to the same physical raster at every zoom and device-pixel ratio.
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error(displaySystemMessage('无法读取本地扫描画布。'));
    await source.render({ canvas, viewport, background: '#ffffff', annotationMode: 0 }).promise;
    return createInkSurface(context.getImageData(0, 0, canvas.width, canvas.height));
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function getInkSurface(pdf: PDFDocumentProxy, page: SurfacePage): Promise<InkSurface> {
  const index = page.sourceIndex;
  // PDF.js rotation is absolute. Include both the file's native rotation and the teacher's turn.
  const rotation = ((page.meta.rotate + page.angle) % 360 + 360) % 360;
  if (!Number.isInteger(index) || index < 0 || index >= pdf.numPages || ![0, 90, 180, 270].includes(rotation))
    throw new Error(displaySystemMessage('扫描页序或方向无效。'));
  const id = index + '/' + rotation;
  let cache = documents.get(pdf);
  if (!cache) {
    cache = { ready: new Map(), pending: new Map(), tail: Promise.resolve() };
    documents.set(pdf, cache);
  }
  const { ready, pending } = cache;
  const hit = ready.get(id);
  if (hit) {
    ready.delete(id);
    ready.set(id, hit);
    return hit;
  }
  const active = pending.get(id);
  if (active) return active;
  // Concurrent crop/layout/export callers share a render. Large scans allocate one canvas per PDF at a time.
  const task = cache.tail.then(() => renderSurface(pdf, index, rotation)).then((surface) => {
    ready.set(id, surface);
    if (ready.size > CACHE_PAGES) {
      const oldest = ready.keys().next();
      if (!oldest.done) ready.delete(oldest.value);
    }
    return surface;
  }).finally(() => pending.delete(id));
  pending.set(id, task);
  cache.tail = task.then(() => {}, () => {});
  return task;
}
