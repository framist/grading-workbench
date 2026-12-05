import { getLocale, instructionsForLanguage, t } from './i18n.ts';
import { useRef, type RefObject } from 'react';
import type { ApiConfig } from './ApiPanels';
import type { Desk } from './useDesk';
import type { Batch, SetupInput, TemplateRun } from './types';
import type { TemplateSource } from './templateDraft';
import { draftTemplate, requestEffort, ReviewResponseError } from './responses';
import { templateInstructions, taskOnlyInstructions, TEMPLATE_PROMPT_VERSION } from './protocol';
import { digest } from './catalog';
import { FULL_PAGE, pageImageHash, pageInputKey } from './pageInput';
import { displayAngle } from './model';
import { reviseSetup } from './assistance';

const changed = () => new Error(t('批次、模板或 API 配置已改变，请重新预览并起草。', 'The batch, template, or API settings have changed. Preview the inputs and draft again.'));
const hashText = (s: string) => digest(new TextEncoder().encode(s).buffer);
export function useTemplateGeneration(desk: Desk, config: RefObject<ApiConfig>) {
  const pending = useRef<AbortController | null>(null);
  const adoptable = useRef<{ id: string; batch: Batch; config: ApiConfig } | null>(null);
  function cancel() {
    pending.current?.abort();
    pending.current = null;
    adoptable.current = null;
  }
  async function generate(source: TemplateSource, index: number, panelSignal: AbortSignal) {
    cancel();
    const current = desk.live.current;
    const credentials = config.current;
    if (!current || !credentials.key || desk.busy || desk.blocked) throw changed();
    const { batch, doc } = current;
    const page = batch.pages[index];
    if (!page || panelSignal.aborted || (source.crop && source.crop.inputKey !== pageInputKey(batch, index)))
      throw changed();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, panelSignal]);
    pending.current = controller;
    let expectedBatch = batch;
    let trackedId: string | undefined;
    const live = () =>
      !signal.aborted &&
      pending.current === controller &&
      desk.live.current?.doc === doc &&
      desk.live.current.batch === expectedBatch &&
      config.current === credentials;
    function finish(result: Partial<TemplateRun>) {
      const id = trackedId;
      if (!id || desk.live.current?.doc !== doc || desk.live.current.batch.instance !== batch.instance)
        return false;
      const run = desk.live.current.batch.templateRuns?.find(r => r.id === id);
      if (!run) return false;
      if (run.status !== 'running') {
        // A late receipt can update the cancelled attempt without restoring its draft.
        if (run.status !== 'cancelled' || run.usage || !result.usage) return false;
        result = { usage: result.usage };
      }
      return desk.commit((b) => ({
        ...b,
        revision: b.revision + 1,
        templateRuns: b.templateRuns?.map((r) => (r.id === id ? { ...r, ...result } : r)),
      }));
    }
    const onAbort = () => {
      finish({ status: 'cancelled' });
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const language = getLocale();
      const cropHash = source.crop ? await pageImageHash(source.crop.image) : null;
      const reasoningEffort = requestEffort(credentials.model, credentials.reasoningEffort);
      const inputHash = await hashText(
        JSON.stringify({
          cropHash,
          scoringEnabled: source.scoringEnabled !== false,
          inputScope: source.crop ? 'whole-page' : 'text-only',
          questionRegion: source.crop ? { ...FULL_PAGE } : null,
          materials: source.materials,
          answerRegion: source.answerRegion,
          model: credentials.model,
          reasoningEffort,
          language, promptVersion: TEMPLATE_PROMPT_VERSION,
        }),
      );
      if (!(await desk.flush()) || !live()) throw changed();
      const id = crypto.randomUUID();
      const entry: TemplateRun = {
        id,
        requestedModel: credentials.model,
        reasoningEffort,
        startedAt: new Date().toISOString(),
        promptVersion: TEMPLATE_PROMPT_VERSION,
        instructions: instructionsForLanguage(source.scoringEnabled === false ? taskOnlyInstructions : templateInstructions, language),
        pageIndex: index,
        sourceHash: doc.id,
        instance: batch.instance,
        batchRevision: batch.revision,
        pageRevision: page.revision,
        setupRevision: batch.setup.revision,
        angle: displayAngle(page),
        inputScope: source.crop ? 'whole-page' : 'text-only',
        maskCount: source.crop ? (page.privacyMasks?.length ?? 0) : 0,
        questionRegion: source.crop ? { ...FULL_PAGE } : null,
        answerRegion: source.answerRegion,
        materials: source.materials,
        cropHash,
        inputHash,
        status: 'running',
      };
      if (
        !desk.commit((b) => ({
          ...b,
          revision: b.revision + 1,
          templateRuns: [...(b.templateRuns ?? []), entry],
        }))
      )
        throw changed();
      trackedId = id;
      expectedBatch = desk.live.current!.batch;
      if (!(await desk.flush()) || !live()) throw changed();
      const result = await draftTemplate(credentials.key, source, {
        signal, language, model: credentials.model, reasoningEffort: credentials.reasoningEffort,
      });
      if (!live()) throw new ReviewResponseError(changed().message, result.usage);
      if (!finish({ status: 'ready', usage: result.usage, model: result.model, draft: result.draft }))
        throw changed();
      const saved = desk.live.current!.batch;
      if (
        !(await desk.flush()) ||
        desk.live.current?.batch !== saved ||
        config.current !== credentials ||
        signal.aborted
      )
        throw changed();
      adoptable.current = { id, batch: saved, config: credentials };
      return { ...result, requestId: id };
    } catch (e) {
      if (trackedId)
        finish(
          live()
            ? {
                status: 'failed',
                error: e instanceof Error ? e.message : t('起草失败，请重试。', 'Drafting failed. Try again.'),
                usage: e instanceof ReviewResponseError ? e.usage : null,
              }
            : { status: 'cancelled', usage: e instanceof ReviewResponseError ? e.usage : null },
        );
      throw e;
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (pending.current === controller) pending.current = null;
    }
  }
  function adopt(b: Batch, setup: SetupInput, max: number, id?: string): Batch {
    const ready = adoptable.current;
    if (id && (ready?.id !== id || ready.batch !== b || ready.config !== config.current))
      throw changed();
    const over = b.pages.find((p) => p.score !== null && p.score > max);
    if (over)
      throw new Error(
        t(`第 ${over.sourceIndex + 1} 页已有分数超过新满分，请调整满分或先复核该页。`,
          `The existing score on page ${over.sourceIndex + 1} exceeds the new maximum. Adjust the maximum or review that page first.`),
      );
    const next = reviseSetup(b, setup, max);
    const displayTitle = b.kind === 'upload' ? setup.task.title.trim() : b.displayTitle;
    if (next === b && !id && b.displayTitle === displayTitle) return b;
    return {
      ...next,
      revision: b.revision + 1,
      displayTitle,
      templateRuns: id
        ? b.templateRuns?.map((t) =>
            t.id === id
              ? {
                  ...t,
                  adoptedRevision: next.setup.revision,
                  adoptedSetup: {
                    value: structuredClone(setup),
                    maximum: max,
                    at: new Date().toISOString(),
                  },
                }
              : t,
          )
        : b.templateRuns,
    };
  }
  return { generate, cancel, adopt };
}
