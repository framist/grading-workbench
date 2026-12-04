import type {
  AssistanceRequest,
  AssistanceResult,
  CriterionSuggestion,
  InkSuggestion,
} from './provider-contract';
type ObjectValue = Record<string, unknown>;
function object(v: unknown): v is ObjectValue {
  return typeof v === 'object' && v !== null;
}
function breakdown(v: unknown): v is CriterionSuggestion {
  return (
    object(v) && typeof v.id === 'string' && typeof v.points === 'number' && typeof v.reason === 'string'
  );
}
import { scoreOk } from './model.ts';
import { validateResult } from './assistance.ts';
const str = (v: unknown, size: number): v is string => typeof v === 'string' && v.length <= size;
export function interpretReview(
  req: AssistanceRequest,
  v: unknown,
  usage: AssistanceResult['usage'] = null,
): AssistanceResult {
  if (req.setup.scoringEnabled === false && object(v)) v = { ...v, breakdown: [], summary: '' };
  if (
    !object(v) ||
    typeof v.legible !== 'boolean' ||
    !str(v.transcript, 8000) ||
    !str(v.summary, 350) ||
    !Array.isArray(v.corrections) ||
    v.corrections.length > 40 ||
    !Array.isArray(v.uncertainties) ||
    !Array.isArray(v.breakdown) ||
    !v.breakdown.every(breakdown)
  )
    throw new Error('模型输出不符合复核要求。');
  const region = req.setup.region,
    lines = v.transcript.split(/\r?\n/),
    notes: string[] = [],
    ink: InkSuggestion[] = [];
  const addNote = (s: unknown) => {
    if (notes.length < 9 && str(s, 350) && s.trim()) notes.push(s);
  };
  let withheld = 0;
  if (v.legible)
    for (const entry of v.corrections) {
      const c: ObjectValue = object(entry) ? entry : {};
      const { left, top, right, bottom, substitution, reason: explanation } = c;
      const line = typeof c.line === 'number' && Number.isInteger(c.line) ? lines[c.line - 1] : null,
        quote = c.quote;
      const valid =
        c.certain === true &&
        typeof line === 'string' &&
        str(quote, 140) &&
        quote.trim() &&
        line.split(quote).length === 2 &&
        str(substitution, 120) &&
        str(explanation, 180) &&
        typeof left === 'number' &&
        typeof top === 'number' &&
        typeof right === 'number' &&
        typeof bottom === 'number' &&
        [left, top, right, bottom].every((x) => Number.isFinite(x) && x >= 0 && x <= 1) &&
        right - left >= 0.006 &&
        right - left <= 0.8 &&
        bottom - top >= 0.004 &&
        bottom - top <= 0.18;
      if (!valid) {
        withheld++;
        addNote(
          (
            '需人工定位：' +
            String(quote ?? '').slice(0, 90) +
            ' → ' +
            String(substitution ?? '').slice(0, 90)
          ).slice(0, 300),
        );
        continue;
      }
      const X = (a: number) => region.x + (region.x2 - region.x) * a,
        Y = (a: number) => region.y + (region.y2 - region.y) * a;
      const reason = (
        '第 ' +
        c.line +
        ' 行：' +
        quote +
        ' → ' +
        (substitution || '删除') +
        '。' +
        explanation
      ).slice(0, 300);
      const id = 'ai-' + c.line + '-' + Math.round(left * 1000) + '-' + Math.round(top * 1000);
      if (ink.some((m) => m.mark.id === id)) continue;
      ink.push({
        mark: {
          id,
          kind: 'underline',
          x: X(left),
          x2: X(right),
          y: Y(bottom),
          y2: Y(bottom),
          label: (substitution || '∅').slice(0, 60),
          excerpt: quote,
          note: reason,
        },
        reason,
      });
    }
  for (const u of v.uncertainties) addNote(u);
  if (!v.legible) addNote('字迹或内容不足，未给出分数和纸面批注。请人工复核或重扫。');
  const grade = req.setup.scoringEnabled !== false && v.legible
    ? {
        score: v.breakdown.reduce((sum, c) => sum + c.points, 0),
        breakdown: v.breakdown.map(({ id, points, reason }) => ({ id, points, reason })),
        review: v.summary,
      }
    : null;
  if (grade && !scoreOk(grade.score, req.maxScore)) throw new Error('模型分项总分不合法。');
  const result: AssistanceResult = {
    version: 1,
    basis: structuredClone(req.basis),
    provider: 'openai-responses-v2',
    scan: req.scan,
    priority:
      !v.legible || req.scan.quality === 'poor'
        ? 'urgent'
        : ink.length || withheld || notes.length || req.scan.quality === 'check'
          ? 'review'
          : 'normal',
    usage,
    notes,
    transcript: v.transcript.trim()
      ? { text: v.transcript, origin: 'model-crop', review: '请逐行核对原稿；[?] 为未辨识部分。' }
      : null,
    ink,
    scoreSpot: null,
    grade,
  };
  return validateResult(result, req);
}
