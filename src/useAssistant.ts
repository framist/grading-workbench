import { useEffect, useRef, useState } from 'react';
import { useTemplateGeneration } from './useTemplateGeneration';
import { basisCurrent, basisFor, jobDisplay, onlyUnreviewed, setJob } from './assistance.ts';
import { displaySize } from './model.ts';
import { sampleScan } from './pdf.ts';
import { analyzeScan } from './scan.ts';
import { offlineProvider, runQueue } from './provider.ts';
import {
  gradeCrop,
  DEFAULT_MODEL,
  DEFAULT_EFFORT,
  requestEffort,
  validEffort,
  PROMPT_VERSION,
  ReviewResponseError,
  validModel,
} from './responses.ts';
import { gradeInstructions, feedbackInstructions } from './protocol.ts';
import { digest } from './catalog';
import { readModelPreferences, saveLateReviewReceipt, saveModelPreferences } from './store';
import type { ApiConfig, AuthorizedCrop } from './ApiPanels';
import type { Desk, Session } from './useDesk';
import type { Region, Basis } from './provider-contract';
import { messageOf, type Progress, type ReviewQueue, type Run, type Usage } from './types';
import { attachRunReceipt, createReviewQueue, finishReviewQueue, recordQueueReceipt, updateQueuePage } from './reviewQueue';

export async function scanPage(
  s: Session,
  i: number,
  signal: AbortSignal,
  region: Region | null = s.batch.setup.region,
) {
  const p = s.batch.pages[i];
  return analyzeScan(
    await sampleScan(s.doc.pdf, p, signal),
    { ...displaySize(p), printSafe: p.meta.printSafe, photo: s.batch.kind === 'photo' },
    { baselineSize: displaySize(s.batch.pages[0]), region },
  );
}
export function useAssistant(desk: Desk) {
  const config = useRef<ApiConfig>({ key: '', model: DEFAULT_MODEL, reasoningEffort: DEFAULT_EFFORT }),
    [model, setModel] = useState(DEFAULT_MODEL),
    [connected, setConnected] = useState(false);
  const work = useRef<AbortController | null>(null),
    [progress, setProgress] = useState<Progress | null>(null);
  const activeTasks = useRef<Basis[]>([]);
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
    readModelPreferences()
      .then((saved) => {
        if (!live || config.current !== initial) return;
        const model = typeof saved.model === 'string' && validModel(saved.model) ? saved.model : DEFAULT_MODEL;
        const reasoningEffort = validEffort(saved.effort) ? saved.effort : DEFAULT_EFFORT;
        config.current = { ...initial, model, reasoningEffort };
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
    stop();
    config.current = next;
    setConnectionVersion((v) => v + 1);
    setModel(next.model);
    setConnected(!!next.key);
    void saveModelPreferences(next.model, next.reasoningEffort).catch((e) => desk.notify(messageOf(e), true));
  }
  async function run(currentOnly: boolean, crops?: AuthorizedCrop[]) {
    const initial = desk.live.current,
      credentials = config.current;
    if (!initial || !initial.batch.setup.confirmed || work.current || desk.blocked || desk.busy) return;
    if (crops && !credentials.key) return;
    templates.cancel();
    const { batch, doc } = initial;
    const indices = crops
      ? crops.map((c) => c.index)
      : currentOnly
        ? [desk.index]
        : onlyUnreviewed(batch).filter((i) => jobDisplay(batch, i)?.status !== 'ready');
    if (!indices.length) return;
    const tasks = indices.map((i) => basisFor(batch, i, crypto.randomUUID())),
      ctl = new AbortController();
    const isLive = () =>
      !ctl.signal.aborted &&
      work.current === ctl &&
      desk.live.current?.doc === doc &&
      config.current === credentials;
    work.current = ctl;
    activeTasks.current = tasks;
    queueOwner.current = crops ? { doc, instance: batch.instance } : null;
    setQueue(crops ? createReviewQueue(tasks) : null);
    setProgress({ done: 0, total: tasks.length });
    try {
      const runs: Run[] = [];
      if (crops) {
        for (const [i, crop] of crops.entries()) {
          const basis = tasks[i];
          if (crop.pageRevision !== basis.pageRevision || crop.setupRevision !== basis.contextRevision)
            throw new Error('纸面或题干已变更，请重新预览。');
          const bytes = Uint8Array.from(atob(crop.image.split(',')[1]), (c) => c.charCodeAt(0));
          runs.push({
            basis,
            model: credentials.model,
            promptVersion: PROMPT_VERSION,
            reasoningEffort: requestEffort(credentials.model, credentials.reasoningEffort),
            instructions: batch.setup.scoringEnabled === false ? feedbackInstructions : gradeInstructions,
            questionType: '英语作文',
            setup: structuredClone(batch.setup),
            maximum: batch.setup.scoringEnabled === false ? null : batch.maxScore,
            cropHash: await digest(bytes.buffer),
            startedAt: new Date().toISOString(),
            status: 'queued',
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
        byIndex = new Map(crops?.map((c) => [c.index, c]));
      let stopReason = '';
      const receipts = new Map<string, Usage>();
      const skipped = new Set<string>();
      await runQueue(
        tasks,
        async (basis, signal) => {
          if (stopReason) {
            skipped.add(basis.attemptId);
            throw new DOMException(stopReason, 'AbortError');
          }
          const ensureCurrent = () => {
            if (!isLive() || !basisCurrent(desk.live.current?.batch ?? null, basis))
              throw new Error('本页或配置已更新。');
          };
          ensureCurrent();
          const req = {
            version: 1 as const,
            kind: batch.kind,
            basis,
            setup: batch.setup,
            maxScore: batch.maxScore,
            scan: await scanPage(initial, basis.sourceIndex, signal),
          };
          ensureCurrent();
          if (!crops) return offline.run(req, { signal });
          try {
            const result = await gradeCrop(credentials.key, req, byIndex.get(basis.sourceIndex)!.image, {
              signal,
              model: credentials.model,
              reasoningEffort: credentials.reasoningEffort,
              onProgress(event) {
                if (isLive()) setQueue(q => updateQueuePage(q, basis.attemptId, { ...event, sent: true }));
              },
            });
            if (result.usage) receipts.set(basis.attemptId, result.usage);
            return result;
          } catch (e) {
            if (e instanceof ReviewResponseError && e.usage) receipts.set(basis.attemptId, e.usage);
            throw e;
          }
        },
        {
          signal: ctl.signal,
          concurrency: crops ? 1 : 2,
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
            if (stopReason && status === 'running') return;
            if (skipped.has(task.attemptId)) error = stopReason;
            else if (crops) {
              if (status === 'failed') stopReason = '前一页请求失败，本页未发送。';
              if (status === 'cancelled') {
                error = '本次批阅已取消。';
                stopReason = '前一页批阅已取消，本页未发送。';
              }
              if (status === 'running')
                setQueue(q => updateQueuePage(q, task.attemptId, { phase:'queued' }));
            }
            desk.commit((b) => {
              const next = setJob(b, task.sourceIndex, task, status, { result, error });
              if (!crops) return next;
              const j = next.pages[task.sourceIndex].aid.job!;
              return {
                ...next,
                runs: next.runs?.map((r) =>
                  r.basis.attemptId === task.attemptId
                    ? {
                        ...r,
                        status: j.status,
                        error: j.error,
                        usage: result?.usage ?? usage,
                        result: result ?? r.result,
                      }
                    : r,
                ),
              };
            });
            if (crops && status !== 'running') {
              const phase = status === 'ready' ? 'completed' : status === 'cancelled' ? 'cancelled' : 'failed';
              setQueue(q => updateQueuePage(q, task.attemptId, { phase, usage }));
            }
            setProgress({ done, total });
          },
        },
      );
    } catch (e) {
      if (isLive()) {
        if (crops) setQueue(q => updateQueuePage(q, tasks[0].attemptId, { phase: 'failed' }));
        desk.notify(messageOf(e), true);
      }
    } finally {
      if (work.current === ctl) {
        work.current = null;
        activeTasks.current = [];
        setProgress(null);
        if (crops) setQueue(finishReviewQueue);
      }
    }
  }
  function dismissQueue() {
    setQueue(q => q?.active ? q : null);
  }
  return { config, model, connected, connectionVersion, configure, stop, progress,
    queue: queueVisible ? queue : null, dismissQueue, run, templates };
}
