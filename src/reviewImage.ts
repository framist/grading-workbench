import { basisCurrent } from './assistance.ts';
import { t } from './i18n.ts';
import { renderReviewPage } from './pdf.ts';
import type { AssistanceResult } from './provider-contract';
import type { Batch, DocumentView } from './types';

/** Compose each pass from the authorized page and the latest proposal, before redaction and JPEG encoding. */
export async function renderAnnotatedReviewPage(doc: DocumentView, batch: Batch, index: number,
  result: AssistanceResult, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  if (doc.id !== batch.id || index !== result.basis.sourceIndex || !basisCurrent(batch, result.basis))
    throw new Error(t('批注与原页不匹配，请重新批阅。','The annotations no longer match this page. Start a new review.'));

  const page = batch.pages[index];
  const existing = new Set(page.marks.map(mark => mark.id));
  const proposed = result.ink.map(item => item.mark).filter(mark => !existing.has(mark.id))
    .slice(0, Math.max(0, 100 - page.marks.length));
  const scoring = batch.setup.scoringEnabled !== false;
  const score = scoring ? page.score ?? result.grade?.score ?? null : null;
  return renderReviewPage(doc.pdf, page, signal, {
    marks: [...page.marks, ...proposed],
    score,
    scoreSpot: score === null ? null : page.scoreSpot ?? result.scoreSpot,
    maxScore: batch.maxScore,
  });
}
