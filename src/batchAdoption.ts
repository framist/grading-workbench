import { basisCurrent, decide, validateResult } from './assistance.ts';
import { approved, scoreOk } from './model.ts';
import type { AssistanceResult } from './provider-contract';
import type { Batch, Page, ReviewOptions } from './types';

export interface SuggestionDraft {
  score?: boolean;
  scoreSpot?: boolean;
  transcript?: boolean;
  intake?: boolean;
  ink?: string[];
  humanScore?: string;
  edited?: string;
  reason?: string;
}
export type SuggestionDrafts = Map<string, { attempt: string; draft: SuggestionDraft }>;
export const suggestionDraftKey = (batch: Batch, pageId: string) =>
  JSON.stringify([batch.instance ?? batch.id, pageId]);

export function suggestionInkChoices(
  page: Page, result: AssistanceResult | null, selected: string[] | undefined, usable: boolean,
) {
  const existing = new Set(page.marks.map(mark => mark.id));
  const capacity = Math.max(0, 100 - page.marks.length);
  const ink = result?.ink ?? [];
  const marksToAdd = ink.filter(({ mark }) => !existing.has(mark.id));
  const selectedInk = selected && new Set(selected);
  const previewInk = usable
    ? marksToAdd.filter(({ mark }) => !selectedInk || selectedInk.has(mark.id)).slice(0, capacity)
    : ink.filter(({ mark }) => existing.has(mark.id));
  return {capacity, marksToAdd, previewInk};
}

export function suggestionChoices(
  batch: Batch, page: Page, result: AssistanceResult | null, draft: SuggestionDraft = {}, usable = true,
  inkChoices = suggestionInkChoices(page, result, draft.ink, usable),
) {
  const scoring = batch.setup.scoringEnabled !== false;
  const scoreAvailable = scoring && !!result?.grade && page.score === null;
  const transcriptAvailable = !!result?.transcript?.text.trim() && !page.aid.transcript;
  const score = usable && scoreAvailable && (draft.score ?? true);
  const canPlaceScore = usable && scoring && !!result?.scoreSpot && !page.scoreSpot && (score || page.score !== null);
  const include = {
    score,
    scoreSpot: canPlaceScore && (draft.scoreSpot ?? true),
    transcript: usable && transcriptAvailable && (draft.transcript ?? true),
    intake: usable && (draft.intake ?? false),
    ink: usable ? inkChoices.previewInk.map(({ mark }) => mark.id) : [],
  };
  const humanScore = draft.humanScore ?? String(result?.grade?.score ?? '');
  const edited = draft.edited ?? result?.transcript?.text ?? '';
  const reason = draft.reason ?? '';
  let invalid: 'empty' | 'score' | 'transcript' | null = null;
  if (!include.score && !include.scoreSpot && !include.transcript && !include.intake && !include.ink.length)
    invalid = 'empty';
  else if (include.score && (!humanScore.trim() || !scoreOk(Number(humanScore), batch.maxScore)))
    invalid = 'score';
  else if (include.transcript && (!edited.trim() || edited.length > 8000))
    invalid = 'transcript';
  return { scoreAvailable, transcriptAvailable, ...inkChoices, canPlaceScore,
    include, humanScore, edited, reason, invalid };
}

function* adoptablePages(batch: Batch, drafts?: SuggestionDrafts) {
  if (!batch.setup.confirmed) return;
  const decidedAttempts = new Set(batch.runs?.filter(run => run.decision).map(run => run.basis.attemptId));
  for (const [index, page] of batch.pages.entries()) {
    const job = page.aid.job;
    if (page.aid.decision || approved(page, batch) || job?.status !== 'ready' || !job.result ||
        decidedAttempts.has(job.basis.attemptId) || job.basis.sourceIndex !== index || !basisCurrent(batch, job.basis))
      continue;
    const raw = job.result;
    if ((raw.provider === 'offline-assistant-v1' && batch.kind !== 'demo') ||
        (raw.taskMatch !== undefined && raw.taskMatch !== 'match')) continue;
    // Saved jobs from older clients may contain unvalidated results. One invalid page
    // must not prevent applying the other pages or be counted by the bulk action.
    let result: AssistanceResult;
    try {
      result = validateResult(raw, { basis: job.basis, kind: batch.kind, setup: batch.setup,
        maxScore: batch.maxScore, privacyMasks: page.privacyMasks });
    } catch {
      continue;
    }
    if (!result.grade && !result.transcript?.text.trim() && !result.ink.length) continue;
    const pending = drafts?.get(suggestionDraftKey(batch, page.id));
    const draft = pending?.attempt === job.basis.attemptId ? pending.draft : undefined;
    const choices = suggestionChoices(batch, page, result, draft);
    if (choices.invalid) continue;
    const options: ReviewOptions = {
      selections: { ...choices.include, scoreValue: Number(choices.humanScore), transcriptText: choices.edited },
      reason: choices.reason,
    };
    yield { index, pageId: page.id, attempt: job.basis.attemptId, options };
  }
}

export function countAdoptablePages(batch: Batch, drafts?: SuggestionDrafts) {
  return Array.from(adoptablePages(batch, drafts)).length;
}

export function planBatchAdoption(batch: Batch, drafts?: SuggestionDrafts) {
  const adoptedPages: { pageId: string; attempt: string }[] = [];
  let next = batch;
  for (const { index, pageId, attempt, options } of adoptablePages(batch, drafts)) {
    next = decide(next, index, 'adopted', options);
    adoptedPages.push({ pageId, attempt });
  }
  const adopted = adoptedPages.length;
  return { batch: next, adopted, skipped: batch.pages.length - adopted, adoptedPages };
}
