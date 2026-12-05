import type { Basis } from './provider-contract';
export { MAX_REVIEW_PARALLELISM, validReviewParallelism } from './reviewPool.ts';
import type { Batch, ReviewQueue, ReviewQueuePage, Usage } from './types';

export function createReviewQueue(tasks: Basis[]): ReviewQueue {
  return {
    active: true,
    currentIndex: 0,
    pages: tasks.map(({ attemptId, sourceIndex }) => ({
      attemptId, sourceIndex, phase: 'queued', sent: false,
      reportedInput: null, visibleTokens: null, tokensPerSecond: null, usage: null,
    })),
  };
}

type PageUpdate = Partial<Pick<ReviewQueuePage, 'phase' | 'sent' | 'reportedInput' | 'visibleTokens' | 'tokensPerSecond' | 'usage'>>;

export function updateQueuePage(queue: ReviewQueue | null, attemptId: string, update: PageUpdate): ReviewQueue | null {
  if (!queue?.active) return queue;
  const index = queue.pages.findIndex(p => p.attemptId === attemptId);
  if (index < 0) return queue;
  // A final page is immutable while its siblings are still streaming. Late billing uses recordQueueReceipt.
  if (['completed','failed','cancelled'].includes(queue.pages[index].phase)) return queue;
  const pages = queue.pages.slice();
  pages[index] = { ...pages[index], ...update };
  // Keep the affected page selected when a failure prevents later pages from being sent.
  const currentIndex = update.phase === 'cancelled' && !pages[index].sent ? queue.currentIndex : index;
  return { ...queue, pages, currentIndex };
}

export function finishReviewQueue(queue: ReviewQueue | null): ReviewQueue | null {
  if (!queue?.active) return queue;
  return {
    ...queue,
    active: false,
    pages: queue.pages.map(page =>
      ['completed', 'failed', 'cancelled'].includes(page.phase) ? page : { ...page, phase: 'cancelled' }),
  };
}

// A terminal receipt may become available during cancellation. Update only the original
// attempt, without reviving its result or the queue.
export function recordQueueReceipt(queue: ReviewQueue | null, attemptId: string, usage: Usage): ReviewQueue | null {
  const index = queue?.pages.findIndex(page => page.attemptId === attemptId && !page.usage) ?? -1;
  if (!queue || index < 0) return queue;
  const pages = queue.pages.slice();
  pages[index] = { ...pages[index], usage };
  return { ...queue, pages };
}

export function attachRunReceipt(batch: Batch, id: string, usage: Usage): Batch {
  const index = batch.runs?.findIndex(r => r.basis.attemptId === id && !r.usage && !r.result) ?? -1;
  if (!batch.runs || index < 0) return batch;
  const runs = batch.runs.slice();
  runs[index] = { ...runs[index], usage };
  return { ...batch, runs };
}

// A receipt-only write in another tab must survive a later save of the teacher's
// already-open copy. Receipts have their own attempt IDs and never replace a grade.
export function retainRunReceipts(next: Batch, stored: Batch): Batch {
  if (!next.runs?.length || !stored.runs || next.instance !== stored.instance) return next;
  const receipts = new Map(stored.runs.flatMap(r => r.usage && !r.result ? [[r.basis.attemptId, r.usage] as const] : []));
  if (!receipts.size) return next;
  return { ...next, runs: next.runs.map(r => {
    const usage = receipts.get(r.basis.attemptId);
    return usage && !r.usage && !r.result ? { ...r, usage } : r;
  }) };
}
