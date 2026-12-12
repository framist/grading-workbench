import { t } from './i18n.ts';
import { PDFDocument } from 'pdf-lib';
import { assistedNew, checkStoredAssist, withAssist } from './assistance.ts';
import { MIXED_SAMPLE_HASH, RIVER_SAMPLE_HASH } from './mixedSample.ts';
import { newBatch, validateBinding } from './model.ts';
import { inspectPDF } from './pdf.ts';
import { REAL_SAMPLE_HASH } from './realSample.ts';
import { assetUrl } from './sitePaths.ts';
import type { Batch, DocumentView, Fixture } from './types';

// A different original needs its own working copy, including the saved page and ink.
export const SYNTHETIC = 'builtin:synthetic:v4';
export const EARLY = 'builtin:early:v2';
const legacyPracticeKey = 'builtin:synthetic';
const gardenPractice = {
  key: 'builtin:synthetic:v2',
  hash: 'cfb934603fb808b510f1455819f2024ddda920ac0ef6a1c883906829d0d76d64',
  fixture: 'results.json',
};
const riverPractice = {
  key: 'builtin:synthetic:v3',
  hash: RIVER_SAMPLE_HASH,
  fixture: 'mixed-river-results.json',
};
export const builtins = [
  {
    key: EARLY,
    kind: 'photo',
    title: '手写作文',
    detail: '2 页 · 免费试批',
    asset: 'real.pdf',
    fixture: 'real-results.json',
    hash: REAL_SAMPLE_HASH,
  },
  {
    key: SYNTHETIC,
    kind: 'demo',
    title: '试批样卷',
    detail: '5 页 · 高中五科主观题与应用题',
    asset: 'mixed.pdf',
    fixture: 'mixed-results.json',
    hash: MIXED_SAMPLE_HASH,
  },
] as const;
export const builtin = (key: string) => builtins.find((item) => item.key === key);
export function practiceKeyForHash(hash: string) {
  if (hash === MIXED_SAMPLE_HASH) return SYNTHETIC;
  if (hash === riverPractice.hash) return riverPractice.key;
  return hash === gardenPractice.hash ? gardenPractice.key : legacyPracticeKey;
}
export function builtinDisplay(item: (typeof builtins)[number]) {
  const early = item.key === EARLY;
  return { ...item,
    title: t(item.title, early ? 'Handwritten essays' : 'Sample assignment'),
    detail: t(item.detail, early ? '2 pages · Free' : '5 pages · Written responses and problems in 5 high school subjects'),
  };
}
// Older originals are available only if this browser saved a copy. Keep the original
// byte hash and matching fixtures even when the current examples have the same topic.
export function archivedSample(key: string) {
  if (key === riverPractice.key) return {
    ...riverPractice, kind: 'demo' as const, title: t('旧版试批样卷 · 河岸调查', 'Previous sample · River study'),
  };
  if (key === gardenPractice.key) return {
    ...gardenPractice, kind: 'demo' as const, title: t('旧版试批样卷 · 英语续写', 'Previous sample · English continuation'),
  };
  if (key === legacyPracticeKey) return {
    kind: 'demo' as const, title: t('旧版试批样卷', 'Previous sample assignment'),
    hash: '862b7330c836dee4827d8e72ea11521e7286cab0e2a063a501669604e018caf1',
    fixture: 'results-v1.json',
  };
  if (key === 'builtin:early') return {
    kind: 'photo' as const, title: t('旧版手写作文', 'Previous handwritten essay'),
    hash: '69177878e91a3134bf3277e1b7bb159a714b79bfa432d87da55a8f06e95147a2',
  };
}
export async function readAsset(file: string) {
  const response = await fetch(assetUrl('demo/' + file), { credentials: 'same-origin', cache: 'no-cache' });
  if (!response.ok) throw new Error(t('内置材料载入失败，请重试。', 'The built-in material could not be loaded. Try again.'));
  return response;
}
export async function digest(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('');
}
async function inspectLegacyPhoto(blob: Blob, hash: string) {
  const bytes = await blob.arrayBuffer();
  const id = await digest(bytes);
  if (id !== hash) throw new Error(t('照片与已发布的原稿不一致。', 'The photo does not match the published original.'));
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
  const kind = builtin(key)?.kind ?? 'upload';
  const batch = assistedNew(newBatch(doc.id, name, kind, doc.infos));
  if (doc.fixture)
    batch.pages.forEach((p, i) => {
      p.reference = doc.fixture![i].reference;
    });
  if (kind === 'photo') batch.setup.task = { title: '', prompt: '' };
  return batch;
}
export async function prepare(key: string, blob: Blob, name: string, stored?: Batch) {
  const archive = archivedSample(key);
  const item = builtin(key) ?? archive;
  const doc: DocumentView = archive?.kind === 'photo' ? await inspectLegacyPhoto(blob, archive.hash) : await inspectPDF(blob);
  try {
    if (item && doc.id !== item.hash) throw new Error(t('内置来源校验失败。', 'The built-in source failed verification.'));
    if (!item && key !== doc.id) throw new Error(t('上传文件与存储来源不匹配。', 'The uploaded file does not match the stored source.'));
    const kind = item?.kind ?? 'upload';
    if (item?.fixture) {
      const fixture = (await (await readAsset(item.fixture)).json()) as {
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
    if (batch.kind !== kind) throw new Error(t('这份作业和所选文件不一致，请重新选择。', 'This assignment does not match the file you selected. Choose it again.'));
    validateBinding(batch, doc.id, doc.infos);
    checkStoredAssist(batch);
    return { doc, batch };
  } catch (error) {
    await doc.dispose();
    throw error;
  }
}
