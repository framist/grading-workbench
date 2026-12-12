import type { CorrectionFontRange } from './correctionFont';
import { displaySystemMessage, getLocale, instructionsForLanguage, t } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { useTemplateGeneration } from './useTemplateGeneration';
import { basisCurrent, basisFor, setJob } from './assistance.ts';
import { displaySize } from './model.ts';
import { FULL_PAGE, pageImageHash, pageInputCurrent, previewPageInput, type PageInputSelection } from './pageInput';
import { sampleScan } from './pdf.ts';
import { getInkSurface } from './inkSurface.ts';
import { analyzeScan } from './scan.ts';
import { offlineProvider } from './provider.ts';
import { ReviewPool, validReviewParallelism } from './reviewPool.ts';
import {
  gradePage,
  revisePageAnnotations,
  DEFAULT_MODEL,
  DEFAULT_EFFORT,
  DEFAULT_SPEED,
  requestEffort,
  requestSpeed,
  validEffort,
  validSpeed,
  PROMPT_VERSION,
  ReviewResponseError,
  validModel,
  type ModelConnection,
} from './responses.ts';
import { useSiteCredits } from './useSiteCredits';
import type { SiteCreditError } from './siteCredits';
import { reviewInstructions } from './protocol.ts';
import { getSetting, setSetting, readModelPreferences, saveLateReviewReceipt, saveLateVisualReview, saveModelPreferences } from './store';
import { renderAnnotatedReviewPage } from './reviewImage';
import { reviewAnnotatedPage } from './visualReview';
import type { ApiConfig } from './ApiPanels';
import type { Desk, Session } from './useDesk';
import type { Basis, ProofLayout } from './provider-contract';
import { messageOf, type Progress, type ReviewQueue, type Run, type Usage } from './types';
import { attachRunReceipt, attachVisualReview, createReviewQueue, finishReviewQueue, recordQueueReceipt, updateQueuePage } from './reviewQueue';

export async function scanPage(
  s: Session,
  i: number,
  signal: AbortSignal,
) {
  const p = s.batch.pages[i];
  return analyzeScan(
    await sampleScan(s.doc.pdf, p, signal),
    { ...displaySize(p), printSafe: p.meta.printSafe, photo: s.batch.kind === 'photo' || s.doc.cameraScan },
    { baselineSize: displaySize(s.batch.pages[0]) },
  );
}
export function useAssistant(desk: Desk, { proofLayout, reviewRounds, correctionFontRange }: { proofLayout: ProofLayout; reviewRounds: number; correctionFontRange: CorrectionFontRange }) {
  const credit = useSiteCredits();
  const config = useRef<ApiConfig>({
    source: 'managed', key: '', rememberKey: true, model: DEFAULT_MODEL, reasoningEffort: DEFAULT_EFFORT, serviceSpeed: DEFAULT_SPEED,
  }),
    [serviceSpeed, setServiceSpeed] = useState(DEFAULT_SPEED);
  const source = credit.actions.status === 'unavailable' ? 'personal' : config.current.source;
  const model = source === 'managed' ? DEFAULT_MODEL : config.current.model;
  const connected = source === 'managed' ? !!credit.actions.balance : !!config.current.key;
  const cardId = source === 'managed' ? credit.actions.balance?.cardId : undefined;
  function connection(onBlocked?: (error: SiteCreditError) => void): ModelConnection | null {
    const prefs = config.current;
    const settings = { model, reasoningEffort: prefs.reasoningEffort, serviceSpeed: prefs.serviceSpeed };
    if (source === 'personal') return prefs.key ? { ...settings, credential: prefs.key } : null;
    if (!cardId) return null;
    return { ...settings, credential: {
      cardId, beforeSend: () => credit.assertCanSend(cardId), trackRequest: credit.trackRequest, onBlocked,
    } };
  }
  const work = useRef<AbortController | null>(null),
    [progress, setProgress] = useState<Progress | null>(null);
  const activeTasks = useRef<Basis[]>([]);
  const pool = useRef<ReviewPool | null>(null);
  const parallelTarget = useRef(1), preferenceEdited = useRef(false);
  const [parallelism, showParallelism] = useState(1);
  function setParallelism(value: number) {
    if (!validReviewParallelism(value)) return;
    preferenceEdited.current = true;
    parallelTarget.current = value;
    showParallelism(value);
    pool.current?.setLimit(value);
    void setSetting('reviewParallelism', value).catch(e => desk.notify(messageOf(e), true));
  }
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const queueOwner = useRef<Pick<Session, 'doc'> & { instance?: string } | null>(null);
  const queueVisible = queueOwner.current?.doc === desk.session?.doc &&
    queueOwner.current?.instance === desk.session?.batch.instance;
  useEffect(() => {
    if (queueOwner.current && (queueOwner.current.doc !== desk.session?.doc ||
        queueOwner.current.instance !== desk.session?.batch.instance)) {
      queueOwner.current = null;
      setQueue(null);
    }
  }, [desk.session?.doc, desk.session?.batch.instance]);
  const templates = useTemplateGeneration(desk, connection);
  const [connectionVersion, setConnectionVersion] = useState(0);
  const [preferencesReady, setPreferencesReady] = useState(false);
  useEffect(() => { setConnectionVersion(v => v + 1); }, [source, cardId]);
  useEffect(() => {
    let live = true;
    const initial = config.current;
    void getSetting<unknown>('reviewParallelism').then(saved => {
      if (!live || preferenceEdited.current || !validReviewParallelism(saved)) return;
      parallelTarget.current = saved;
      showParallelism(saved);
    }).catch(e => desk.notify(messageOf(e), true));
    readModelPreferences()
      .then((saved) => {
        if (!live || config.current !== initial) return;
        const model = typeof saved.model === 'string' && validModel(saved.model) ? saved.model : DEFAULT_MODEL;
        const reasoningEffort = validEffort(saved.effort) ? saved.effort : DEFAULT_EFFORT;
        const speed = validSpeed(saved.speed) ? saved.speed : DEFAULT_SPEED;
        config.current = { source: saved.source, key: saved.key, rememberKey: saved.rememberKey, model, reasoningEffort, serviceSpeed: speed };
        setServiceSpeed(speed);
        setConnectionVersion(v => v + 1);
      })
      .catch((e) => desk.notify(messageOf(e), true))
      .finally(() => { if (live) setPreferencesReady(true); });
    return () => {
      live = false;
      templates.cancel();
      work.current?.abort();
      config.current.key = '';
    };
  }, []);
  function stop() {
    templates.cancel();
    if (!work.current) return;
    work.current.abort();
    work.current = null;
    pool.current = null;
    setProgress(null);
    setQueue(finishReviewQueue);
    const tasks = activeTasks.current;
    activeTasks.current = [];
    desk.commit((b) => {
      let next = b;
      for (const basis of tasks) {
        const j = next.pages[basis.sourceIndex]?.aid.job;
        if (j?.basis.attemptId === basis.attemptId && ['queued', 'running'].includes(j.status))
          next = setJob(next, basis.sourceIndex, basis, 'cancelled');
      }
      if (next === b) return b;
      const ids = new Set(tasks.map((t) => t.attemptId));
      return {
        ...next,
        runs: next.runs?.map((r) =>
          ids.has(r.basis.attemptId) && ['queued', 'running'].includes(r.status)
            ? { ...r, status: 'cancelled' }
            : r,
        ),
      };
    });
  }
  desk.cancel.current = stop;
  async function configure(next: ApiConfig) {
    const current = config.current;
    // Active requests own their speed snapshot. Other connection changes invalidate the whole run.
    const changed = current.source !== next.source || current.key !== next.key || current.model !== next.model ||
      current.reasoningEffort !== next.reasoningEffort;
    if (changed) stop();
    await saveModelPreferences(next.model, next.reasoningEffort, next.serviceSpeed, next.rememberKey, next.key, next.source);
    if (changed) setConnectionVersion((v) => v + 1);
    config.current = next;
    setServiceSpeed(next.serviceSpeed);
  }
  async function run(pages?: PageInputSelection[]) {
    const initial = desk.live.current;
    if (!initial || !initial.batch.setup.confirmed || work.current || desk.blocked || desk.busy) return;
    const executor = new ReviewPool(pages ? parallelTarget.current : 2);
    let dispatchBlocked: SiteCreditError | undefined;
    const online = pages ? connection(error => {
      dispatchBlocked = error;
      executor.halt(error.message);
    }) : null;
    if (pages ? !online : !initial.doc.fixture) return;
    templates.cancel();
    const { batch, doc } = initial;
    // Bind the selected pages and their masks at the time the teacher starts the run.
    const selections = pages?.map(page => ({ ...page }));
    const language = getLocale();
    const speed = online ? requestSpeed(online.model, online.serviceSpeed) : DEFAULT_SPEED;
    const requestSetup = { ...batch.setup, region: { ...FULL_PAGE } };
    const indices = selections
      ? selections.map(page => page.index)
      : [desk.index];
    if (!indices.length) return;
    if (selections && (new Set(indices).size !== selections.length || selections.some(p => !pageInputCurrent(batch, p)))) {
      desk.notify(displaySystemMessage('所选页面、遮挡或任务已变更，请重新选择批阅页。'), true);
      return;
    }
    const tasks = indices.map((i) => basisFor(batch, i, crypto.randomUUID())),
      ctl = new AbortController();
    const isLive = () =>
      !ctl.signal.aborted &&
      work.current === ctl &&
      desk.live.current?.doc === doc &&
      desk.live.current?.batch.instance === batch.instance;
    work.current = ctl;
    activeTasks.current = tasks;
    // A slow preference read must not raise the limit shown at the moment of authorization.
    if (selections) preferenceEdited.current = true;
    pool.current = selections ? executor : null;
    queueOwner.current = selections ? { doc, instance: batch.instance } : null;
    setQueue(selections ? createReviewQueue(tasks) : null);
    setProgress({ done: 0, total: tasks.length });
    try {
      const runs: Run[] = [];
      if (selections && online) {
        for (const basis of tasks) {
          runs.push({
            basis,
            model: online.model,
            promptVersion: PROMPT_VERSION,
            reasoningEffort: requestEffort(online.model, online.reasoningEffort),
            serviceSpeed: speed,
            proofLayout, correctionFontRange,
            reviewRounds,
            instructions: instructionsForLanguage(reviewInstructions(batch.setup.scoringEnabled !== false, proofLayout, correctionFontRange), language),
            questionType: requestSetup.task.title,
            setup: structuredClone(requestSetup),
            inputScope: 'whole-page',
            maskCount: batch.pages[basis.sourceIndex].privacyMasks?.length ?? 0,
            maximum: batch.setup.scoringEnabled === false ? null : batch.maxScore,
            cropHash: null,
            startedAt: new Date().toISOString(),
            status: 'queued',
            sent: false,
            usage: null,
            result: null,
            error: '',
          });
        }
      }
      if (!isLive()) return;
      if (
        !desk.commit((b) => ({
          ...tasks.reduce((v, t) => setJob(v, t.sourceIndex, t, 'queued'), b),
          runs: [...(b.runs ?? []), ...runs],
        }))
      )
        return;
      if (!(await desk.flush()) || !isLive()) return;
      const offline = offlineProvider(doc.fixture),
        byIndex = new Map(selections?.map(page => [page.index, page]));
      const receipts = new Map<string, Usage>();
      await executor.run(
        tasks,
        async (basis, signal) => {
          const selection = byIndex.get(basis.sourceIndex);
          const ensureCurrent = () => {
            const active = desk.live.current?.batch;
            if (!isLive() || !active || !basisCurrent(active, basis) || (selection && !pageInputCurrent(active, selection)))
              throw new Error(displaySystemMessage('本页、遮挡或配置已更新，请重新选择批阅页。'));
          };
          ensureCurrent();
          const page = batch.pages[basis.sourceIndex];
          const image = selection
            ? selection.image ?? (await previewPageInput(doc, batch, selection.index, signal)).image
            : null;
          const cropHash = image === null ? null : await pageImageHash(image);
          const inspectSpot = !!selection && batch.setup.scoringEnabled !== false && !page.scoreSpot;
          const surface = inspectSpot ? await getInkSurface(doc.pdf, page).catch(() => null) : null;
          signal.throwIfAborted();
          const req = {
            pageCommentPresent: page.marks.some(mark => mark.kind === 'comment'),
            scorePaper: surface ? { surface, marks:page.marks } : undefined,
            version: 1 as const,
            proofLayout, correctionFontRange,
            kind: batch.kind,
            basis,
            setup: requestSetup,
            maxScore: batch.maxScore,
            privacyMasks: batch.pages[basis.sourceIndex].privacyMasks,
            scan: await scanPage(initial, basis.sourceIndex, signal),
          };
          return async () => {
            // A lowered limit may leave a prepared scan waiting. Revalidate at the send boundary.
            ensureCurrent();
            if (image === null || !online) return offline.run(req, { signal });
            const settings = { signal, language, model:online.model, reasoningEffort:online.reasoningEffort, serviceSpeed:speed };
            if (dispatchBlocked) throw dispatchBlocked;
            const result = await gradePage(online.credential, req, image, {
              ...settings,
              onProgress(event) {
                if (!isLive()) return;
                if ('reportedInput' in event) {
                  const {reportedInput} = event;
                  // Keep this input-only measurement available even if this page
                  // is later cancelled or disconnected without a terminal receipt.
                  desk.commit(b => {
                    const run = b.runs?.find(r => r.basis.attemptId === basis.attemptId);
                    if (!run?.sent || run.reportedInput === reportedInput) return b;
                    return {...b, revision:b.revision + 1, runs:b.runs?.map(r =>
                      r === run ? {...r, reportedInput} : r)};
                  });
                }
                if (event.phase === 'sending') {
                  const saved = desk.commit(b => {
                    if (!basisCurrent(b, basis) || b.pages[basis.sourceIndex].aid.job?.basis.attemptId !== basis.attemptId)
                      throw new Error(displaySystemMessage('本页批阅已变更，请重新选择批阅页。'));
                    const next = setJob(b, basis.sourceIndex, basis, 'running');
                    return { ...next, runs: next.runs?.map(run => run.basis.attemptId === basis.attemptId
                      ? { ...run, status:'running', sent:true, cropHash } : run) };
                  });
                  if (!saved) throw new Error(displaySystemMessage('未能登记本页发送，本页未发送。'));
                }
                setQueue(q => updateQueuePage(q, basis.attemptId, { ...event, sent: true }));
              },
            }).catch(error => {
              if (error instanceof ReviewResponseError && error.usage) receipts.set(basis.attemptId,error.usage);
              throw error;
            });
            if (result.usage) receipts.set(basis.attemptId, result.usage);
            if (!reviewRounds || !result.ink.length) return result;
            ensureCurrent();
            return await reviewAnnotatedPage(result, {
              rounds:reviewRounds, signal, ensureCurrent,
              render:proposal => renderAnnotatedReviewPage(doc,batch,basis.sourceIndex,proposal,signal),
              hash:pageImageHash,
              revise(proposal,image,onSend) {
                if (dispatchBlocked) throw dispatchBlocked;
                return revisePageAnnotations(online.credential,req,proposal,image,{
                  ...settings, onProgress(event) {
                    if (event.phase === 'sending') onSend();
                    if (isLive() && event.phase)
                      setQueue(q => updateQueuePage(q,basis.attemptId,event));
                  },
                });
              },
              record(pass) {
                const sameCopy = desk.live.current?.doc === doc && desk.live.current.batch.instance === batch.instance;
                const saved = sameCopy && desk.commit(b => {
                  const next = attachVisualReview(b,basis.attemptId,pass);
                  if (next === b) return b;
                  const withReceipt = result.usage ? attachRunReceipt(next,basis.attemptId,result.usage) : next;
                  return { ...withReceipt,revision:b.revision+1 };
                });
                if (!saved) {
                  if (pass.status === 'sent' || pass.status === 'preparing')
                    throw new Error(t('无法登记复核请求。','Could not register the review request.'));
                  void saveLateVisualReview(initial.key,batch.instance,basis.attemptId,pass)
                    .catch(e => desk.notify(messageOf(e),true));
                }
                if (isLive() && pass.status === 'preparing')
                  setQueue(q => updateQueuePage(q,basis.attemptId,{
                    phase:'waiting',usage:result.usage ?? null,tokensPerSecond:null,visibleTokens:null,
                  }));
              },
            });
          };
        },
        {
          signal: ctl.signal,
          stopOnError: !!selections,
          onEvent: ({ task, status, done, total, result, error }) => {
            const usage = receipts.get(task.attemptId) ?? null;
            if (!isLive()) {
              if (!usage) return;
              setQueue(q => recordQueueReceipt(q, task.attemptId, usage));
              const sameCopy = desk.live.current?.key === initial.key && desk.live.current.batch.instance === batch.instance;
              const saved = sameCopy && desk.commit(b => {
                const next = attachRunReceipt(b, task.attemptId, usage);
                return next === b ? b : { ...next, revision: b.revision + 1 };
              });
              if (!saved) void saveLateReviewReceipt(initial.key, batch.instance, task.attemptId, usage)
                .catch(e => desk.notify(messageOf(e), true));
              return;
            }
            // An online scan remains queued until gradePage reaches its synchronous fetch boundary.
            if (selections && status === 'running') return;
            let phase: 'completed' | 'cancelled' | 'failed' =
              status === 'ready' ? 'completed' : status === 'cancelled' ? 'cancelled' : 'failed';
            desk.commit((b) => {
              const currentBasis = basisCurrent(b, task);
              const next = setJob(b, task.sourceIndex, task, currentBasis ? status : 'stale', {
                result: currentBasis ? result : null,
                error: currentBasis ? error : displaySystemMessage('教师已更新本页，本轮结果已过期。'),
              });
              if (!selections) return next;
              const job = next.pages[task.sourceIndex]?.aid.job;
              const matching = job?.basis.attemptId === task.attemptId;
              const recorded = matching ? job.status : 'stale';
              if (recorded === 'stale') phase = 'cancelled';
              return {
                ...next,
                revision: next === b ? b.revision + 1 : next.revision,
                runs: next.runs?.map(r => r.basis.attemptId !== task.attemptId ? r : {
                  ...r,
                  status: recorded,
                  error: matching ? job.error : displaySystemMessage('教师已更新本页，本轮结果已过期。'),
                  usage: result?.usage ?? usage ?? r.usage ?? null,
                  result: recorded === 'ready' ? result ?? null : null,
                }),
              };
            });
            if (selections && status !== 'running')
              setQueue(q => updateQueuePage(q, task.attemptId, { phase, usage }));
            setProgress({ done, total });
          },
        },
      );
    } catch (e) {
      if (isLive()) {
        if (selections) setQueue(q => updateQueuePage(q, tasks[0].attemptId, { phase: 'failed' }));
        desk.notify(messageOf(e), true);
      }
    } finally {
      if (work.current === ctl) {
        work.current = null;
        pool.current = null;
        activeTasks.current = [];
        setProgress(null);
        if (selections) setQueue(finishReviewQueue);
      }
    }
  }
  function dismissQueue() {
    setQueue(q => q?.active ? q : null);
  }
  let visibleQueue = queueVisible ? queue : null;
  if (visibleQueue && desk.session?.batch.runs) {
    const runs = new Map(desk.session.batch.runs.map(run => [run.basis.attemptId,run]));
    visibleQueue = { ...visibleQueue, pages:visibleQueue.pages.map(page => {
      const run = runs.get(page.attemptId);
      return run?.visualReviews?.length ? { ...page, reviewRounds:run.reviewRounds, visualReviews:run.visualReviews } : page;
    }) };
  }
  return { config, model, serviceSpeed, source, credit: credit.actions, connected, connectionVersion,
    imported: credit.imported, setImported: credit.setImported,
    preferencesReady: preferencesReady && (credit.actions.status !== 'checking' || source === 'personal'),
    configure, stop, progress, parallelism, setParallelism,
    queue: visibleQueue, dismissQueue, run, templates };
}
