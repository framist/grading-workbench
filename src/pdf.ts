import { displaySystemMessage, t } from './i18n.ts';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { DocumentView, Manifest, Page } from './types';
// Both contexts need PDF.js compatibility helpers on older mobile browsers.
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { PDFBool, PDFDocument, PDFName, PrintScaling, rgb, StandardFonts } from 'pdf-lib';
import { displayAngle, displaySize, MAX_MB, MAX_PAGES, validatePrivacyMasks } from './model.ts';
import { drawInk } from './ink.ts';
import { ensureInkFont, hasChineseInk } from './inkFontLoader.ts';
import { needsInkLayout } from './inkLayout.ts';
import { getInkSurface } from './inkSurface.ts';

GlobalWorkerOptions.workerSrc = worker;
const absolute = (p: string) => new URL(import.meta.env.BASE_URL + p, window.location.href).href;
const eq = (a: number, b: number) => Math.abs(a - b) < 0.015;
const normalized = (n: number) => Math.round(n * 10000) / 10000;

export const CAMERA_SCAN_KEY = PDFName.of('GradingWorkbenchCameraScan');
export async function inspectPDF(blob: Blob): Promise<DocumentView> {
  if (!(blob?.size > 0) || blob.size > MAX_MB * 1024 * 1024)
    throw new Error(t(`请选择不超过 ${MAX_MB} MB 的 PDF。`, `Choose a PDF of up to ${MAX_MB} MB.`));
  const bytes = await blob.arrayBuffer();
  if (!new TextDecoder().decode(bytes.slice(0, 1024)).includes('%PDF-'))
    throw new Error(displaySystemMessage('这不是有效的 PDF 文件。'));
  const id = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('');
  const task = getDocument({
    data: new Uint8Array(bytes.slice(0)),
    isEvalSupported: false,
    enableXfa: false,
    cMapUrl: absolute('pdfjs/cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: absolute('pdfjs/standard_fonts/'),
    wasmUrl: absolute('pdfjs/wasm/'),
    disableFontFace: false,
    useSystemFonts: true,
    maxImageSize: 60_000_000,
    stopAtErrors: true,
  });
  task.onPassword = () => {
    task.destroy().catch(() => {});
  };
  try {
    let pdf;
    try {
      pdf = await task.promise;
    } catch (e) {
      if (/password|destroyed|decrypt/i.test(String(e)))
        throw new Error(displaySystemMessage('暂不支持加密或有打开密码的 PDF。请导入解密后的扫描件。'));
      throw e;
    }
    if (pdf.numPages === 0 || pdf.numPages > MAX_PAGES)
      throw new Error(t(`请导入 1–${MAX_PAGES} 页的 PDF；如果页数更多，请先拆分文件。`, `Import 1–${MAX_PAGES} pages at a time. Split larger PDFs first.`));
    const geometry = await PDFDocument.load(bytes, {
      ignoreEncryption: false,
      updateMetadata: false,
    }).catch(() => null);
    const raw = geometry?.getPages();
    const cameraScan = geometry?.catalog.get(CAMERA_SCAN_KEY) === PDFBool.True;
    const infos = [];
    for (let i = 0; i < pdf.numPages; i++) {
      const p = await pdf.getPage(i + 1),
        view = p.getViewport({ scale: 1 }),
        box = p.view;
      const media = raw?.[i]?.getMediaBox(),
        crop = raw?.[i]?.getCropBox();
      if (![view.width, view.height].every((n) => Number.isFinite(n) && n >= 60 && n <= 2000))
        throw new Error(t(`第 ${i + 1} 页纸面尺寸异常，无法安全画批注。`, `Page ${i + 1} has invalid dimensions for annotations.`));
      const printSafe =
        !cameraScan &&
        !!media &&
        !!crop &&
        eq(p.userUnit, 1) &&
        eq(media.x, 0) &&
        eq(media.y, 0) &&
        eq(crop.x, 0) &&
        eq(crop.y, 0) &&
        eq(crop.width, media.width) &&
        eq(crop.height, media.height) &&
        eq(box[0], 0) &&
        eq(box[1], 0) &&
        eq(box[2], media.width) &&
        eq(box[3], media.height);
      infos.push({
        width: normalized(view.width),
        height: normalized(view.height),
        rotate: p.rotate,
        printSafe,
      });
    }
    return { id, pdf, infos, cameraScan, dispose: () => task.destroy().catch(() => {}) };
  } catch (err) {
    task.destroy().catch(() => {});
    throw err;
  }
}

export function makeRender(page: PDFPageProxy, canvas: HTMLCanvasElement, p: Page, scale: number) {
  const viewport = page.getViewport({ scale, rotation: displayAngle(p) });
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  return page.render({ canvas, viewport, background: '#ffffff', annotationMode: 0 });
}
async function renderForExport(pdf: PDFDocumentProxy, p: Page, width: number, height: number) {
  const source = await pdf.getPage(p.sourceIndex + 1);
  const scale = 192 / 72;
  const viewport = source.getViewport({ scale, rotation: displayAngle(p) });
  if (!eq(viewport.width / scale, width) || !eq(viewport.height / scale, height))
    throw new Error(t(`第 ${p.sourceIndex + 1} 页纸面尺寸已不匹配。`, `The dimensions of page ${p.sourceIndex + 1} have changed.`));
  const canvas = document.createElement('canvas');
  await makeRender(source, canvas, p, scale).promise;
  return canvas;
}
function canvasBytes(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? b.arrayBuffer().then(resolve, reject) : reject(new Error(displaySystemMessage('浏览器无法生成纸面图层。')))),
      type,
      quality,
    ),
  );
}
export async function buildPDF(
  pdf: PDFDocumentProxy,
  manifest: Manifest,
  onProgress?: (done: number, total: number) => void,
) {
  await ensureInkFont(manifest.pages.some(p => hasChineseInk(p.marks)));
  const dst = await PDFDocument.create();
  if (manifest.mode === 'red') dst.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  dst.setTitle(manifest.mode === 'red' ? 'Red-mark overprint' : 'Reviewed writing batch');
  dst.setProducer('Essay Grader / browser-local');
  for (const [i, p] of manifest.pages.entries()) {
    onProgress?.(i + 1, manifest.pages.length);
    // A click/render is allowed between pages; independent canvases are promptly released.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { width, height } = displaySize(p);
    const dstPage = dst.addPage([width, height]),
      stretch = { x: 0, y: 0, width, height };
    const pixelsWidth = Math.ceil((width * 192) / 72),
      pixelsHeight = Math.ceil((height * 192) / 72);
    if (manifest.mode === 'annotated') {
      const original = await renderForExport(pdf, p, width, height);
      const image = await dst.embedJpg(await canvasBytes(original, 'image/jpeg', 0.93));
      dstPage.drawImage(image, stretch);
      original.width = 0;
      original.height = 0;
    }
    const layer = document.createElement('canvas');
    layer.width = pixelsWidth;
    layer.height = pixelsHeight;
    const surface = p.marks.some(needsInkLayout) ? await getInkSurface(pdf, p) : null;
    drawInk(layer.getContext('2d')!, pixelsWidth, pixelsHeight, p, manifest.maxScore, { surface });
    const overlay = await dst.embedPng(await canvasBytes(layer, 'image/png'));
    dstPage.drawImage(overlay, stretch);
    layer.width = 0;
    layer.height = 0;
  }
  return new Blob([new Uint8Array(await dst.save()).buffer], { type: 'application/pdf' });
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

export async function sampleScan(pdf: PDFDocumentProxy, p: Page, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const source = await pdf.getPage(p.sourceIndex + 1);
  signal?.throwIfAborted();
  const { width, height } = displaySize(p),
    canvas = document.createElement('canvas');
  const task = makeRender(source, canvas, p, Math.min(1, 500 / Math.max(width, height)));
  function abort() {
    task.cancel();
  }
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await task.promise;
    signal?.throwIfAborted();
    return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    signal?.removeEventListener('abort', abort);
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function calibrationPDF(width: number, height: number) {
  const pdf = await PDFDocument.create(),
    p = pdf.addPage([width, height]);
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  const ink = rgb(0.63, 0.13, 0.2),
    font = await pdf.embedFont(StandardFonts.Helvetica);
  const mm = 72 / 25.4,
    margin = 10 * mm;
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    p.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, color: ink, thickness: 0.55 });
  for (const x of [margin, width / 2, width - margin])
    for (const y of [margin, height / 2, height - margin]) {
      line(x - 3 * mm, y, x + 3 * mm, y);
      line(x, y - 3 * mm, x, y + 3 * mm);
    }
  const run = Math.min(100, Math.floor((width - 2.5 * margin) / mm / 10) * 10);
  if (run >= 10) {
    const x = margin * 1.25,
      y = height * 0.29;
    line(x, y, x + run * mm, y);
    for (let i = 0; i <= run; i += 10) line(x + i * mm, y, x + i * mm, y - 2 * mm);
    p.drawText('This line should measure ' + run + ' mm at Actual Size.', {
      x,
      y: y + 7,
      font,
      color: ink,
      size: 8,
      maxWidth: width - 2.5 * margin,
    });
    p.drawText('Calibration only - never load a student solution sheet.', {
      x,
      y: y + 21,
      font,
      color: ink,
      size: 8,
      maxWidth: width - 2.5 * margin,
    });
  }
  return new Blob([new Uint8Array(await pdf.save()).buffer], { type: 'application/pdf' });
}

/** Rasterize the visible CropBox in the same orientation as the paper and its ink.
 * Outbound JPEGs contain only these pixels, with masks painted before encoding.
 */
export async function renderReviewPage(pdf: PDFDocumentProxy, page: Page, signal?: AbortSignal,
  overlay?: Pick<Page, 'marks' | 'score' | 'scoreSpot'> & {maxScore: number}) {
  const masks = page.privacyMasks === undefined ? [] : page.privacyMasks;
  validatePrivacyMasks(masks);
  signal?.throwIfAborted();
  const source = await pdf.getPage(page.sourceIndex + 1);
  signal?.throwIfAborted();
  const { width, height } = displaySize(page);
  const canvas = document.createElement('canvas');
  const task = makeRender(source, canvas, page, Math.min(3, 2050 / Math.max(width, height)));
  const stop = () => task.cancel();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    await task.promise;
    signal?.throwIfAborted();
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(displaySystemMessage('浏览器无法生成整页图像。'));
    if (overlay) {
      const [surface] = await Promise.all([
        overlay.marks.some(needsInkLayout) ? getInkSurface(pdf, page) : null,
        ensureInkFont(hasChineseInk(overlay.marks)),
      ]);
      signal?.throwIfAborted();
      drawInk(ctx, canvas.width, canvas.height, {...overlay, privacyMasks: masks}, overlay.maxScore, {surface});
    }
    ctx.fillStyle = '#000';
    for (const r of masks) {
      // Cover every touched pixel, including edges of sub-pixel or rotated masks.
      const left = Math.floor(r.x * canvas.width);
      const top = Math.floor(r.y * canvas.height);
      const right = Math.ceil(r.x2 * canvas.width);
      const bottom = Math.ceil(r.y2 * canvas.height);
      ctx.fillRect(left, top, right - left, bottom - top);
    }
    const image = canvas.toDataURL('image/jpeg', 0.91);
    if (!image.startsWith('data:image/jpeg;base64,')) throw new Error(displaySystemMessage('浏览器无法编码整页图像。'));
    return image;
  } finally {
    signal?.removeEventListener('abort', stop);
    canvas.width = 0;
    canvas.height = 0;
  }
}
