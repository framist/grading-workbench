import { t } from './i18n.ts';
import type { AssistanceProvider, AssistanceResult } from './provider-contract';
import type { Fixture } from './types';
import { ReviewPool, type QueueEvent } from './reviewPool.ts';
export type { QueueEvent } from './reviewPool.ts';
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
      if (req?.version !== 1) throw new Error(t('不支持该助手协议版本。', 'This assistant protocol version is unsupported.'));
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
          t('本地验页已完成，请核对原页并定位批注。', 'Local page checks are complete. Verify the source page and place the annotations.'),
        );
        return validateResult(result, req);
      }
      const f = fixturesByPage[req.basis.sourceIndex];
      if (!f || f.sourceIndex !== req.basis.sourceIndex || typeof f.transcript !== 'string')
        throw new Error(t('合成样页与预置证据不匹配；仍可人工批阅。', 'The synthetic page does not match the preset evidence. You can review it manually.'));
      if (req.basis.angle !== 0) {
        result.priority = 'review';
        result.notes.push(t('合成样页方向已改变，暂不返回可能错位的内容建议。', 'The sample page has been rotated. Content suggestions were withheld to avoid misplaced marks.'));
        return validateResult(result, req);
      }
      result.notes.push(t('内容来自合成预置证据。', 'The content comes from preset synthetic sample evidence.'));
      const sameTask = normalize(req.setup.task.title) === normalize(DEMO_TASK.title) &&
        normalize(req.setup.task.prompt) === normalize(DEMO_TASK.prompt);
      if (!sameTask) {
        result.priority = 'urgent';
        result.notes.push(t('当前批次任务与合成样页不匹配，请人工复核。', 'The batch task does not match the synthetic sample. Review the page manually.'));
        return validateResult(result, req);
      }
      result.transcript = {
        origin: 'synthetic-fixture',
        text: f.transcript,
        review: t('文字来自生成扫描时的虚构稿。对照纸面核对标点及词语。', 'This text comes from the fictional source used to generate the scan. Check punctuation and words against the page.'),
      };
      if (req.setup.task.reviewGuidance?.trim() &&
          req.setup.task.reviewGuidance.trim() !== DEMO_TASK.reviewGuidance) {
        result.priority = 'review';
        result.notes.push(t('本批批阅要求已改变，请按当前要求复核原稿。', 'The review requirements have changed. Check the source against the current requirements.'));
        return validateResult(result, req);
      }
      result.ink = f.marks.map((mark) => ({
        mark,
        reason: mark.note || t('对照样例词句定位，结合评分标准判断。', 'Locate the words on the sample page and evaluate them against the rubric.'),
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
          review: t('先对照分项证据，确认总分或按自己的判断修改。', 'Check the evidence for each criterion, then confirm or adjust the total.'),
          breakdown: req.setup.rubric.map((c, i) => ({
            id: c.id,
            points: f.points[i],
            reason: f.reasons?.[i] ?? t('请人工复核。', 'Review manually.'),
          })),
        };
        if (f.score <= 18 && result.priority === 'normal') result.priority = 'review';
      } else {
        result.priority = 'review';
        result.scoreSpot = null;
        result.notes.push(t('评分细则已变，请按当前批次规则人工评分。', 'The rubric has changed. Score this page manually using the current batch criteria.'));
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
  return new ReviewPool(concurrency).run(tasks, (task) => () => worker(task, signal), { signal, onEvent });
}
