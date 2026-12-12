import { displaySystemMessage } from './i18n.ts';
import { digest } from './catalog';
import { displayAngle, pageId } from './model.ts';
import { renderReviewPage } from './pdf.ts';
import { validPageImage } from './templateDraft.ts';
import type { Batch, DocumentView } from './types';

export { FULL_PAGE } from './model.ts';

export interface PageInputSelection {
  index: number;
  image?: string;
  pageRevision: number;
  setupRevision: number;
  inputKey: string;
}

export interface PageInputPreview extends PageInputSelection {
  image: string;
}

export async function pageImageHash(image: string): Promise<string> {
  if (!validPageImage(image)) throw new Error(displaySystemMessage('整页图像无效，请重新预览。'));
  const decoded = atob(image.slice(image.indexOf(',') + 1));
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return digest(bytes.buffer);
}

// The same source PDF can exist as an example, an upload, or a reset working copy.
// Bind a local preview to the selected copy, visible geometry, masks and task revision.
export function pageInputKey(batch: Batch, index: number): string {
  const page = batch.pages[index];
  if (!Number.isInteger(index) || !page || page.sourceIndex !== index || page.id !== pageId(batch.id, index))
    throw new Error(displaySystemMessage('这页不属于当前作业，请重新选页。'));
  return JSON.stringify([
    batch.kind, batch.id, batch.instance, index, page.revision, batch.setup.revision,
    displayAngle(page), page.meta.width, page.meta.height, page.meta.rotate,
    page.privacyMasks?.map(({ x, y, x2, y2 }) => [x, y, x2, y2]) ?? [],
  ]);
}

export function pageInputSelection(batch: Batch, index: number): PageInputSelection {
  const inputKey = pageInputKey(batch, index);
  return { index, pageRevision: batch.pages[index].revision, setupRevision: batch.setup.revision, inputKey };
}

export function pageInputCurrent(batch: Batch, input: PageInputSelection): boolean {
  const page = batch.pages[input.index];
  return !!page && page.revision === input.pageRevision && batch.setup.revision === input.setupRevision &&
    input.inputKey === pageInputKey(batch, input.index);
}

export async function previewPageInput(doc: DocumentView, batch: Batch, index: number, signal: AbortSignal): Promise<PageInputPreview> {
  if (doc.id !== batch.id) throw new Error(displaySystemMessage('原卷与当前作业不一致，请重新选择原卷。'));
  const selection = pageInputSelection(batch, index);
  signal.throwIfAborted();
  const image = await renderReviewPage(doc.pdf, batch.pages[index], signal);
  signal.throwIfAborted();
  return { ...selection, image };
}
