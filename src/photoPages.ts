import { degrees, PDFBool, PDFDocument } from 'pdf-lib';
import { t } from './i18n';
import { CAMERA_SCAN_KEY } from './pdf';
import { MAX_MB, MAX_PAGES } from './model';

export interface ScanPage {
  original: PageImageData;
  corrected: PageImageData | null;
  mode: 'original' | 'corrected';
  rotation: number;
}
interface PageImageData { full: Blob; thumbnail: Blob }
export function selectedImage(page: ScanPage) {
  return page.mode === 'corrected' && page.corrected ? page.corrected : page.original;
}

export function snapshot(image: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement) {
  const width = image instanceof HTMLVideoElement ? image.videoWidth : image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const height = image instanceof HTMLVideoElement ? image.videoHeight : image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  if (!width || !height) throw new Error(t('照片尚未就绪。', 'The image is not ready.'));
  const scale = Math.min(1, 2560 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function jpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) :
    reject(new Error(t('无法保存此页照片。', 'Could not encode this page.'))), 'image/jpeg', 0.93));
}

export async function encodePage(canvas: HTMLCanvasElement): Promise<PageImageData> {
  const thumb = document.createElement('canvas');
  const scale = Math.min(1, 128 / Math.max(canvas.width, canvas.height));
  thumb.width = Math.max(1, Math.round(canvas.width * scale));
  thumb.height = Math.max(1, Math.round(canvas.height * scale));
  thumb.getContext('2d')!.drawImage(canvas, 0, 0, thumb.width, thumb.height);
  const [full, thumbnail] = await Promise.all([jpeg(canvas), jpeg(thumb)]);
  return { full, thumbnail };
}

export async function correctLight(canvas: HTMLCanvasElement, signal: AbortSignal) {
  signal.throwIfAborted();
  const ctx = canvas.getContext('2d')!;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const worker = new Worker(new URL('./scanLight.worker.ts', import.meta.url), { type: 'module' });
  let abort: () => void = () => {};
  try {
    const corrected = await new Promise<ImageData>((resolve, reject) => {
      const fail = () => reject(new Error(t('光照校正失败，可重试或选择原色。', 'Light correction failed. Retry or keep original colors.')));
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }) => data instanceof ImageData ? resolve(data) : fail();
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.postMessage(data, [data.data.buffer]);
    });
    ctx.putImageData(corrected, 0, 0);
    return await encodePage(canvas);
  } finally {
    worker.terminate();
    signal.removeEventListener('abort', abort);
  }
}

export async function scannedPDF(pages: ScanPage[]) {
  if (!pages.length || pages.length > MAX_PAGES) throw new Error(t('扫描页数超出范围。', 'Invalid number of scanned pages.'));
  const tooLarge = () => new Error(t('本批超过 140 MB，请删减页面后重试。', 'This batch exceeds 140 MB. Remove pages and try again.'));
  if (pages.reduce((sum, p) => sum + selectedImage(p).full.size, 0) > MAX_MB * 1024 ** 2) throw tooLarge();
  const pdf = await PDFDocument.create();
  pdf.catalog.set(CAMERA_SCAN_KEY, PDFBool.True);
  for (const page of pages) {
    const img = await pdf.embedJpg(await selectedImage(page).full.arrayBuffer());
    const scale = 800 / Math.max(img.width, img.height);
    const width = img.width * scale, height = img.height * scale;
    const sheet = pdf.addPage([width, height]);
    sheet.drawImage(img, { x: 0, y: 0, width, height });
    sheet.setRotation(degrees(page.rotation));
  }
  const bytes = await pdf.save();
  if (bytes.byteLength > MAX_MB * 1024 ** 2) throw tooLarge();
  const now = new Date();
  const stamp = now.toLocaleDateString('sv-SE') + ' ' + now.toLocaleTimeString('en-GB').replace(/:/g, '-');
  const name = t('拍照扫描', 'Camera scan') + ' ' + stamp + '.pdf';
  return new File([new Uint8Array(bytes).buffer], name, { type: 'application/pdf' });
}

