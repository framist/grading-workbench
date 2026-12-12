import { jobDisplay } from './assistance.ts';
import { t } from './i18n.ts';
import { approved } from './model.ts';
import type { Batch, Page } from './types.ts';

/** The rail, the phone shortcut and the review column share the same page state. */
export function pageWorkflow(batch: Batch, page: Page, queueActive = false) {
  const job = jobDisplay(batch, page.sourceIndex);
  const decision = page.aid.decision;
  if (approved(page, batch)) return { state: 'approved', label: t('已确认', 'Confirmed') };
  if (!batch.setup.confirmed && !batch.setup.legacy) return { state: 'setup', label: t('待批阅', 'To grade') };
  if (batch.setup.legacy && !batch.setup.confirmed || decision?.contextRevision === batch.setup.revision &&
      (!job || decision.attemptId === job.basis.attemptId || job.status === 'stale')) {
    return { state: 'editing', label: t('待确认', 'To confirm') };
  }
  switch (job?.status) {
    case 'queued':
    case 'running': return queueActive
      ? { state: 'working', label: t('批阅中', 'Grading') }
      : { state: 'problem', label: t('上次批阅中断', 'Interrupted') };
    case 'ready': return { state: 'suggestions', label: job.result?.taskMatch && job.result.taskMatch !== 'match'
      ? t('核对题目', 'Check task') : t('待核对', 'To check') };
    case 'failed':
    case 'cancelled':
    case 'stale': return { state: 'problem', label: t('需处理', 'Needs attention') };
    default: return { state: 'start', label: t('待批阅', 'To grade') };
  }
}

export function nextPending(batch: Batch, index: number) {
  const { pages } = batch;
  for (let offset = 1; offset <= pages.length; offset++) {
    const i = (index + offset) % pages.length;
    if (!approved(pages[i], batch)) return i;
  }
  return null;
}
