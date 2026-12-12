import { t } from './i18n.ts';
import type { AssistanceProvider, AssistanceResult } from './provider-contract';
import type { Fixture } from './types';
import { ReviewPool, type QueueEvent } from './reviewPool.ts';
export type { QueueEvent } from './reviewPool.ts';
import { CRITERIA, practiceTemplate, rubricMaximum, validateResult } from './assistance.ts';
import { mixedTemplate } from './mixedSample.ts';
import { REAL_SAMPLE_HASH, REAL_TASK } from './realSample.ts';
import { touchesPrivacyMask } from './model.ts';
import { PAPER_WIDTH, scoreBounds } from './scorePlacement.ts';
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
      const real = req.kind === 'photo' && req.basis.batchId === REAL_SAMPLE_HASH;
      if (!real && req.kind !== 'demo') {
        result.notes.push(
          t('本地验页已完成，请核对原页并定位批注。', 'Local page checks are complete. Verify the source page and place the annotations.'),
        );
        return validateResult(result, req);
      }
      const mixed = mixedTemplate(req.basis.batchId);
      const f = fixturesByPage[req.basis.sourceIndex];
      if (!f || f.sourceIndex !== req.basis.sourceIndex || typeof f.transcript !== 'string' ||
          !!f.ai !== real || !!f.question !== !!mixed || (mixed && f.points?.length !== mixed.rubric.length))
        throw new Error(t('样卷与示例建议不匹配，你仍可自己批阅。', 'The example suggestions don’t match this page. You can still grade it yourself.'));
      if (req.basis.angle !== 0) {
        result.priority = 'review';
        result.notes.push(t('样卷已经旋转，请转回原方向再载入建议，以免批注错位。', 'Rotate the example back before loading suggestions so the annotations line up.'));
        return validateResult(result, req);
      }
      const { task, rubric } = real ? { task: REAL_TASK, rubric: CRITERIA } : practiceTemplate(req.basis.batchId);
      const sameTask = normalize(req.setup.task.title) === normalize(task.title) &&
        normalize(req.setup.task.prompt) === normalize(task.prompt);
      if (!sameTask) {
        result.priority = 'urgent';
        result.notes.push(t('当前题目与样卷不匹配，请核对原卷。', 'The question does not match the example. Check the original.'));
        return validateResult(result, req);
      }
      result.transcript = {
        origin: real ? 'model-page' : 'synthetic-fixture',
        text: f.transcript,
        review: real
          ? t('请对照原卷核对 AI 转写和涂改处。', 'Check the AI transcription and crossed-out words against the scan.')
          : t('文字来自生成扫描时的虚构稿。对照纸面核对标点及词语。', 'This text comes from the fictional source used to generate the scan. Check punctuation and words against the page.'),
      };
      if (!real) result.notes.push(t('内容来自合成预置证据。', 'The content comes from preset synthetic sample evidence.'));
      const guidance = req.setup.task.reviewGuidance?.trim();
      if ((real || mixed || guidance) && guidance !== task.reviewGuidance) {
        result.priority = 'review';
        result.notes.push(t('批阅要求已更改，请按新要求核对原卷。', 'The review requirements have changed. Check the source against the current requirements.'));
        return validateResult(result, req);
      }
      if (f.question) {
        result.taskMatch = 'match';
        result.taskEvidence = f.question;
      }
      if (f.ai) {
        result.model = f.ai.model;
        result.taskMatch = 'match';
        result.taskEvidence = f.ai.taskEvidence;
        result.notes.push(...f.ai.notes);
      }
      result.ink = f.marks.filter(mark =>
        !(req.pageCommentPresent && mark.kind === 'comment') &&
        ![mark, mark.sourceBox, mark.labelLocation].some(box => box && touchesPrivacyMask(box, req.privacyMasks))
      ).map(mark => ({
        mark: structuredClone(mark),
        reason: mark.note,
      }));
      if (req.setup.scoringEnabled === false) return validateResult(result, req);
      const paperHeight = PAPER_WIDTH * req.scan.height / req.scan.width;
      if (f.scoreSpot && !touchesPrivacyMask(scoreBounds(f.scoreSpot, f.score, paperHeight), req.privacyMasks))
        result.scoreSpot = { ...f.scoreSpot };
      const sameRubric =
        req.maxScore === rubricMaximum(rubric) &&
        req.setup.rubric.length === rubric.length &&
        req.setup.rubric.every(
          (r, i) =>
            r.id === rubric[i].id &&
            r.weight === rubric[i].weight &&
            r.label === rubric[i].label &&
            r.guidance === rubric[i].guidance,
        );
      if (sameRubric) {
        result.grade = {
          score: f.score,
          review: f.ai?.summary ?? t('先对照分项证据，确认总分或按自己的判断修改。', 'Check the evidence for each criterion, then confirm or adjust the total.'),
          breakdown: req.setup.rubric.map((c, i) => ({
            id: c.id,
            points: f.points[i],
            reason: f.reasons?.[i] ?? t('请人工复核。', 'Review manually.'),
          })),
        };
        if (f.score / req.maxScore <= 0.72 && result.priority === 'normal') result.priority = 'review';
      } else {
        result.priority = 'review';
        result.scoreSpot = null;
        result.notes.push(t('评分标准已更改，请按新标准给这页打分。', 'The rubric changed. Score this page using the new criteria.'));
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
