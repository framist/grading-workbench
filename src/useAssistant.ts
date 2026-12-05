import { displaySystemMessage, getLocale, instructionsForLanguage } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { useTemplateGeneration } from './useTemplateGeneration';
import { basisCurrent, basisFor, jobDisplay, onlyUnreviewed, setJob } from './assistance.ts';
import { displaySize } from './model.ts';
import { FULL_PAGE, pageImageHash, pageInputCurrent, type PageInputPreview } from './pageInput';
import { sampleScan } from './pdf.ts';
import { getInkSurface } from './inkSurface.ts';
import { analyzeScan } from './scan.ts';
import { offlineProvider } from './provider.ts';
import { ReviewPool, validReviewParallelism } from './reviewPool.ts';
import {
  gradePage,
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
} from './responses.ts';
import { reviewInstructions } from './protocol.ts';
import { getSetting, setSetting, readModelPreferences, saveLateReviewReceipt, saveModelPreferences } from './store';
import type { ApiConfig } from './ApiPanels';
import type { Desk, Session } from './useDesk';
import type { Basis, ProofLayout } from './provider-contract';
import { messageOf, type Progress, type ReviewQueue, type Run, type Usage } from './types';
import { attachRunReceipt, createReviewQueue, finishReviewQueue, recordQueueReceipt, updateQueuePage } from './reviewQueue';

export async function scanPage(
  s: Session,
  i: number,
  signal: AbortSignal,
) {
  const p = s.batch.pages[i];
  return analyzeScan(
    await sampleScan(s.doc.pdf, p, signal),
    { ...displaySize(p), printSafe: p.meta.printSafe, photo: s.batch.kind === 'photo' },
    { baselineSize: displaySize(s.batch.pages[0]) },
  );
}
export function useAssistant(desk: Desk, { proofLayout }: { proofLayout: ProofLayout }) {
  const config = useRef<ApiConfig>({
    key: '', model: DEFAULT_MODEL, reasoningEffort: DEFAULT_EFFORT, serviceSpeed: DEFAULT_SPEED,
  }),
    [model, setModel] = useState(DEFAULT_MODEL),
    [serviceSpeed, setServiceSpeed] = useState(DEFAULT_SPEED),
    [connected, setConnected] = useState(false);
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
  const templates = useTemplateGeneration(desk, config);
  const [connectionVersion, setConnectionVersion] = useState(0);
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
        config.current = { ...initial, model, reasoningEffort, serviceSpeed: speed };
        setServiceSpeed(speed);
        setModel(model);
        setConnectionVersion(v => v + 1);
      })
      .catch((e) => desk.notify(messageOf(e), true));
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
  function configure(next: ApiConfig) {
    const current = config.current;
    // Active requests own their speed snapshot. Other connection changes invalidate the whole run.
    if (current.key !== next.key || current.model !== next.model || current.reasoningEffort !== next.reasoningEffort) {
      stop();
      setConnectionVersion((v) => v + 1);
    }
    config.current = next;
    setServiceSpeed(next.serviceSpeed);
    setModel(next.model);
    setConnected(!!next.key);
    void saveModelPreferences(next.model, next.reasoningEffort, next.serviceSpeed).catch((e) => desk.notify(messageOf(e), true));
  }
  async function run(currentOnly: boolean, previews?: PageInputPreview[]) {
    const initial = desk.live.current,
      credentials = config.current;
    if (!initial || !initial.batch.setup.confirmed || work.current || desk.blocked || desk.busy) return;
    if (previews && !credentials.key) return;
    templates.cancel();
    const { batch, doc } = initial;
    // The authorization binds independent, immutable JPEG strings and snapshot fields.
    previews = previews?.map(preview => ({ ...preview }));
    const language = getLocale();
    const speed = requestSpeed(credentials.model, credentials.serviceSpeed);
    const requestSetup = { ...batch.setup, region: { ...FULL_PAGE } };
    const indices = previews
      ? previews.map((c) => c.index)
      : currentOnly
        ? [desk.index]
        : onlyUnreviewed(batch).filter((i) => jobDisplay(batch, i)?.status !== 'ready');
    if (!indices.length) return;
    if (previews && (new Set(indices).size !== previews.length || previews.some(p => !pageInputCurrent(batch, p)))) {
      desk.notify(displaySystemMessage('所选页面、遮挡或任务已变更，请重新预览。'), true);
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
    if (previews) preferenceEdited.current = true;
    const executor = new ReviewPool(previews ? parallelTarget.current : 2);
    pool.current = previews ? executor : null;
    queueOwner.current = previews ? { doc, instance: batch.instance } : null;
    setQueue(previews ? createReviewQueue(tasks) : null);
    setProgress({ done: 0, total: tasks.length });
    try {
      const runs: Run[] = [];
      if (previews) {
        for (const [i, preview] of previews.entries()) {
          const basis = tasks[i];
          runs.push({
            basis,
            model: credentials.model,
            promptVersion: PROMPT_VERSION,
            reasoningEffort: requestEffort(credentials.model, credentials.reasoningEffort),
            serviceSpeed: speed,
            proofLayout,
            instructions: instructionsForLanguage(reviewInstructions(batch.setup.scoringEnabled !== false, proofLayout), language),
            questionType: '英语作文',
            setup: structuredClone(requestSetup),
            inputScope: 'whole-page',
            maskCount: batch.pages[basis.sourceIndex].privacyMasks?.length ?? 0,
            maximum: batch.setup.scoringEnabled === false ? null : batch.maxScore,
            cropHash: await pageImageHash(preview.image),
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
        byIndex = new Map(previews?.map((c) => [c.index, c]));
      const receipts = new Map<string, Usage>();
      await executor.run(
        tasks,
        async (basis, signal) => {
          const preview = byIndex.get(basis.sourceIndex);
          const ensureCurrent = () => {
            const active = desk.live.current?.batch;
            if (!isLive() || !active || !basisCurrent(active, basis) || (preview && !pageInputCurrent(active, preview)))
              throw new Error(displaySystemMessage('本页、遮挡或配置已更新，请重新预览。'));
          };
          ensureCurrent();
          const page = batch.pages[basis.sourceIndex];
          const inspectSpot = !!preview && batch.setup.scoringEnabled !== false && !page.scoreSpot;
          const surface = inspectSpot ? await getInkSurface(doc.pdf, page).catch(() => null) : null;
          signal.throwIfAborted();
          const req = {
            scorePaper: surface ? { surface, marks:page.marks } : undefined,
            version: 1 as const,
            proofLayout,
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
            if (!preview) return offline.run(req, { signal });
            try {
              const result = await gradePage(credentials.key, req, preview.image, {
                signal, language, model: credentials.model, reasoningEffort: credentials.reasoningEffort, serviceSpeed: speed,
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
                        throw new Error(displaySystemMessage('本页批阅已变更，请重新预览。'));
                      const next = setJob(b, basis.sourceIndex, basis, 'running');
                      return { ...next, runs: next.runs?.map(run => run.basis.attemptId === basis.attemptId
                        ? { ...run, status:'running', sent:true } : run) };
                    });
                    if (!saved) throw new Error(displaySystemMessage('未能登记本页发送，本页未发送。'));
                  }
                  setQueue(q => updateQueuePage(q, basis.attemptId, { ...event, sent: true }));
                },
              });
              if (result.usage) receipts.set(basis.attemptId, result.usage);
              return result;
            } catch (e) {
              if (e instanceof ReviewResponseError && e.usage) receipts.set(basis.attemptId, e.usage);
              throw e;
            }
          };
        },
        {
          signal: ctl.signal,
          stopOnError: !!previews,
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
            if (previews && status === 'running') return;
            let phase: 'completed' | 'cancelled' | 'failed' =
              status === 'ready' ? 'completed' : status === 'cancelled' ? 'cancelled' : 'failed';
            desk.commit((b) => {
              const currentBasis = basisCurrent(b, task);
              const next = setJob(b, task.sourceIndex, task, currentBasis ? status : 'stale', {
                result: currentBasis ? result : null,
                error: currentBasis ? error : displaySystemMessage('教师已更新本页，本轮结果已过期。'),
              });
              if (!previews) return next;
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
            if (previews && status !== 'running')
              setQueue(q => updateQueuePage(q, task.attemptId, { phase, usage }));
            setProgress({ done, total });
          },
        },
      );
    } catch (e) {
      if (isLive()) {
        if (previews) setQueue(q => updateQueuePage(q, tasks[0].attemptId, { phase: 'failed' }));
        desk.notify(messageOf(e), true);
      }
    } finally {
      if (work.current === ctl) {
        work.current = null;
        pool.current = null;
        activeTasks.current = [];
        setProgress(null);
        if (previews) setQueue(finishReviewQueue);
      }
    }
  }
  function dismissQueue() {
    setQueue(q => q?.active ? q : null);
  }
  return { config, model, serviceSpeed, connected, connectionVersion, configure, stop, progress, parallelism, setParallelism,
    queue: queueVisible ? queue : null, dismissQueue, run, templates };
}
