import { t } from './i18n.ts';
import { PDFDocument } from 'pdf-lib';
import { assistedNew, checkStoredAssist, withAssist } from './assistance.ts';
import { newBatch, validateBinding } from './model.ts';
import { inspectPDF } from './pdf.ts';
import type { Batch, DocumentView, Fixture } from './types';

export const SYNTHETIC = 'builtin:synthetic';
export const EARLY = 'builtin:early';
export const builtins = [
  {
    key: SYNTHETIC,
    title: '合成演示批次',
    detail: '5 页 · 原卷、预设批注与套印',
    asset: 'practice.pdf',
    hash: '862b7330c836dee4827d8e72ea11521e7286cab0e2a063a501669604e018caf1',
  },
  {
    key: EARLY,
    title: '早期实卷案例',
    detail: '1 页 · 脱敏原稿与历史红批',
    asset: 'case-a-source.jpg',
    hash: '69177878e91a3134bf3277e1b7bb159a714b79bfa432d87da55a8f06e95147a2',
  },
] as const;
export const builtin = (key: string) => builtins.find((item) => item.key === key);
export function builtinDisplay(item: (typeof builtins)[number]) {
  const early = item.key === EARLY;
  return { ...item,
    title: t(item.title, early ? 'Early writing sample' : 'Synthetic demo batch'),
    detail: t(item.detail, early ? '1 page · anonymized original and earlier annotations' : '5 pages · originals, sample annotations and ink overlays'),
  };
}
export const assetUrl = (file: string) => import.meta.env.BASE_URL + 'demo/' + file;
export async function readAsset(file: string) {
  const response = await fetch(assetUrl(file), { credentials: 'same-origin' });
  if (!response.ok) throw new Error(t('内置材料载入失败，请重试。', 'The built-in material could not be loaded. Try again.'));
  return response;
}
export async function digest(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('');
}
async function inspectPhoto(blob: Blob) {
  const bytes = await blob.arrayBuffer();
  const id = await digest(bytes);
  if (id !== builtins[1].hash) throw new Error(t('照片与已发布的脱敏原稿不一致。', 'The photo does not match the published anonymized original.'));
  // A screen-coordinate PDF allows the same page rendering, ink and review pipeline.
  // The image aspect ratio is exact. This canvas has no physical calibration.
  const pdf = await PDFDocument.create();
  const image = await pdf.embedJpg(bytes);
  const width = 576,
    height = (width * image.height) / image.width;
  pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  const doc = await inspectPDF(
    new Blob([new Uint8Array(await pdf.save()).buffer], { type: 'application/pdf' }),
  );
  return { ...doc, id, infos: doc.infos.map((info) => ({ ...info, printSafe: false })) };
}
export interface Source {
  batch: Batch;
  blob: Blob;
}
export function freshBatch(key: string, doc: DocumentView, name: string): Batch {
  const kind = key === EARLY ? 'photo' : key === SYNTHETIC ? 'demo' : 'upload';
  const batch = assistedNew(newBatch(doc.id, name, kind, doc.infos));
  if (doc.fixture)
    batch.pages.forEach((p, i) => {
      p.reference = doc.fixture![i].reference;
    });
  if (kind === 'photo') batch.setup.task = { title: '早期英语作文', prompt: '' };
  return batch;
}
export async function prepare(key: string, blob: Blob, name: string, stored?: Batch) {
  const item = builtin(key);
  const doc: DocumentView = key === EARLY ? await inspectPhoto(blob) : await inspectPDF(blob);
  try {
    if (item && doc.id !== item.hash) throw new Error(t('内置来源校验失败。', 'The built-in source failed verification.'));
    const kind = key === EARLY ? 'photo' : key === SYNTHETIC ? 'demo' : 'upload';
    if (kind === 'demo') {
      const fixture = (await (await readAsset('results.json')).json()) as {
        version: number;
        sha256: string;
        pages: Fixture[];
      };
      if (
        fixture.version !== 1 ||
        fixture.sha256 !== doc.id ||
        fixture.pages.length !== doc.infos.length ||
        !fixture.pages.every((page, i) => page.sourceIndex === i)
      )
        throw new Error(t('预设批注与原卷不匹配。', 'The sample annotations do not match the original pages.'));
      doc.fixture = fixture.pages;
    }
    const batch = stored ? withAssist(stored) : freshBatch(key, doc, name);
    if (batch.kind !== kind) throw new Error(t('批次来源与当前目录不匹配。', 'The batch source does not match this library entry.'));
    validateBinding(batch, doc.id, doc.infos);
    checkStoredAssist(batch);
    return { doc, batch };
  } catch (error) {
    await doc.dispose();
    throw error;
  }
}
