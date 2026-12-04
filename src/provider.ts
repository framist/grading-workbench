import type { AssistanceProvider, AssistanceResult } from './provider-contract';
import type { Fixture, JobStatus } from './types';
export interface QueueEvent<T, R> {
  task: T;
  status: JobStatus;
  done: number;
  total: number;
  result?: R;
  error?: string;
}
import { CRITERIA, DEMO_TASK, validateResult } from './assistance.ts';
const normalize = (s: string) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[\s.,!?;:]+/g, ' ')
    .trim();
export function offlineProvider(fixturesByPage: Fixture[] = []): AssistanceProvider {
  return {
    async run(req, { signal } = {}) {
      signal?.throwIfAborted();
      if (req?.version !== 1) throw new Error('不支持该助手协议版本。');
      const result: AssistanceResult = {
        version: 1,
        basis: structuredClone(req.basis),
        provider: 'offline-assistant-v1',
        scan: structuredClone(req.scan),
        priority:
          req.scan.quality === 'poor' ? 'urgent' : req.scan.quality === 'check' ? 'review' : 'normal',
        transcript: null,
        grade: null,
        ink: [],
        scoreSpot: null,
        notes: [],
      };
      if (req.kind !== 'demo') {
        result.notes.push(
          '本地验页已完成，请核对原页并定位批注。',
        );
        return validateResult(result, req);
      }
      const f = fixturesByPage[req.basis.sourceIndex];
      if (!f || f.sourceIndex !== req.basis.sourceIndex || typeof f.transcript !== 'string')
        throw new Error('合成样页与预置证据不匹配；仍可人工批阅。');
      if (req.basis.angle !== 0) {
        result.priority = 'review';
        result.notes.push('合成样页方向已改变，暂不返回可能错位的内容建议。');
        return validateResult(result, req);
      }
      result.notes.push('内容来自合成预置证据。');
      const sameTask = normalize(req.setup.task.title) === normalize(DEMO_TASK.title) &&
        normalize(req.setup.task.prompt) === normalize(DEMO_TASK.prompt);
      if (!sameTask) {
        result.priority = 'urgent';
        result.notes.push('当前批次任务与合成样页不匹配，请人工复核。');
        return validateResult(result, req);
      }
      result.transcript = {
        origin: 'synthetic-fixture',
        text: f.transcript,
        review: '文字来自生成扫描时的虚构稿。对照纸面核对标点及词语。',
      };
      if (req.setup.task.reviewGuidance?.trim() &&
          req.setup.task.reviewGuidance.trim() !== DEMO_TASK.reviewGuidance) {
        result.priority = 'review';
        result.notes.push('本批批阅要求已改变，请按当前要求复核原稿。');
        return validateResult(result, req);
      }
      result.ink = f.marks.map((mark) => ({
        mark,
        reason: mark.note || '对照样例词句定位，结合评分标准判断。',
      }));
      if (req.setup.scoringEnabled === false) return validateResult(result, req);
      result.scoreSpot = f.scoreSpot;
      const sameRubric =
        req.maxScore === 25 &&
        req.setup.rubric.length === CRITERIA.length &&
        req.setup.rubric.every(
          (r, i) =>
            r.id === CRITERIA[i].id &&
            r.weight === CRITERIA[i].weight &&
            r.label === CRITERIA[i].label &&
            r.guidance === CRITERIA[i].guidance,
        );
      if (sameRubric) {
        result.grade = {
          score: f.score,
          review: '先对照分项证据，确认总分或按自己的判断修改。',
          breakdown: req.setup.rubric.map((c, i) => ({
            id: c.id,
            points: f.points[i],
            reason: f.reasons?.[i] ?? '请人工复核。',
          })),
        };
        if (f.score <= 18 && result.priority === 'normal') result.priority = 'review';
      } else {
        result.priority = 'review';
        result.scoreSpot = null;
        result.notes.push('评分细则已变，请按当前批次规则人工评分。');
      }
      signal?.throwIfAborted();
      return validateResult(result, req);
    },
  };
}
export function runQueue<T, R>(
  tasks: T[],
  worker: (task: T, signal: AbortSignal) => Promise<R>,
  {
    concurrency = 2,
    signal = new AbortController().signal,
    onEvent = () => {},
  }: { concurrency?: number; signal?: AbortSignal; onEvent?: (e: QueueEvent<T, R>) => void } = {},
) {
  if (
    !Array.isArray(tasks) ||
    tasks.length > 120 ||
    !Number.isInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > 4
  )
    throw new Error('助手队列参数无效。');
  let next = 0,
    complete = 0;
  const results = new Array<QueueEvent<T, R>>(tasks.length);
  function put(task: T, i: number, status: JobStatus, extra: { result?: R; error?: string } = {}) {
    complete++;
    results[i] = { task, status, done: complete, total: tasks.length, ...extra };
    onEvent({ task, status, done: complete, total: tasks.length, ...extra });
  }
  async function drain() {
    while (next < tasks.length) {
      const i = next++,
        task = tasks[i];
      if (signal?.aborted) {
        put(task, i, 'cancelled');
        continue;
      }
      onEvent({ task, status: 'running', done: complete, total: tasks.length });
      try {
        const result = await worker(task, signal);
        if (signal?.aborted) put(task, i, 'cancelled');
        else put(task, i, 'ready', { result });
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && error.name === 'AbortError'))
          put(task, i, 'cancelled');
        else
          put(task, i, 'failed', {
            error: String(error instanceof Error ? error.message : error).slice(0, 220),
          });
      }
    }
  }
  return Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, drain)).then(
    () => results,
  );
}
