import type {
  AssistanceRequest,
  AssistanceResult,
  CriterionSuggestion,
  InkSuggestion,
  Region,
} from './provider-contract';
import { scoreOk } from './model.ts';
import { validateResult } from './assistance.ts';

type ObjectValue = Record<string, unknown>;
const object = (v: unknown): v is ObjectValue =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown, size: number): v is string => typeof v === 'string' && v.length <= size;
const normalize = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

function breakdown(v: unknown): v is CriterionSuggestion {
  return object(v) && str(v.id, 65) && typeof v.points === 'number' &&
    str(v.reason, 350) && !!v.reason.trim();
}

function pageBox(c: ObjectValue): Region | null {
  const { left, right, top, bottom } = c;
  if (typeof left !== 'number' || typeof right !== 'number' ||
      typeof top !== 'number' || typeof bottom !== 'number') return null;
  if (![left, right, top, bottom].every(n => Number.isFinite(n) && n >= 0 && n <= 1))
    return null;
  const width = right - left, height = bottom - top;
  if (width < 0.006 || width > 0.8 || height < 0.004 || height > 0.09) return null;
  return { x: left, x2: right, y: top, y2: bottom };
}

const overlaps = (a: Region, b: Region) =>
  a.x <= b.x2 && a.x2 >= b.x && a.y <= b.y2 && a.y2 >= b.y;

function uniqueQuote(line: string, quote: string): boolean {
  const offset = line.indexOf(quote);
  if (offset < 0 || line.indexOf(quote, offset + 1) >= 0) return false;
  const letter = /[\p{L}\p{N}]/u;
  return !(letter.test(quote[0]) && letter.test(line[offset - 1] ?? '')) &&
    !(letter.test(quote[quote.length - 1]) && letter.test(line[offset + quote.length] ?? ''));
}

// Handle copied printed sentences even when a student continues on the same line.
// Preserve original student spelling and the model's source-line reference.
function studentTranscript(transcript: string, prompt: string) {
  const printed = normalize(prompt);
  const lines: { number: number; text: string }[] = [];
  const student: string[] = [];
  let removedPrint = false;
  for (const line of transcript.split(/\r?\n/)) {
    const parts = line.match(/[^.!?。！？]+(?:[.!?。！？]+|$)|[.!?。！？]+/gu) ?? [line];
    const kept = parts.filter(part => {
      const literal = normalize(part);
      const isPrinted = literal.length >= 8 && printed.includes(literal) &&
        (/[.!?。！？]$/.test(literal) || literal.split(' ').length >= 4);
      if (isPrinted) removedPrint = true;
      return !isPrinted;
    });
    const text = kept.length === parts.length ? line : kept.join('').trim();
    const number = kept.length ? student.push(text) : 0;
    lines.push({ number, text });
  }
  return { text: student.join('\n'), lines, removedPrint };
}

export function interpretReview(
  req: AssistanceRequest,
  value: unknown,
  usage: AssistanceResult['usage'] = null,
): AssistanceResult {
  if (!object(value)) throw new Error('模型输出不符合复核要求。');
  const evidence = str(value.taskEvidence, 250) ? value.taskEvidence.trim() : '';
  const match = value.taskMatch === 'mismatch' ? 'mismatch' :
    value.taskMatch === 'match' && evidence ? 'match' : 'uncertain';
  const notes: string[] = [], ink: InkSuggestion[] = [];
  const result: AssistanceResult = {
    version: 1,
    basis: structuredClone(req.basis),
    provider: 'openai-responses-v2',
    scan: req.scan,
    priority: 'urgent',
    usage,
    taskMatch: match,
    taskEvidence: evidence,
    notes,
    ink,
    grade: null,
    transcript: null,
    scoreSpot: null,
  };
  if (match !== 'match') {
    notes.push(match === 'mismatch' ? '这页与批次任务不匹配，请核对对应试题。' :
      '这页与批次任务的对应关系待核，请检查原页。');
    if (evidence) notes.push(evidence);
    return validateResult(result, req);
  }

  const scoring = req.setup.scoringEnabled !== false;
  const v = scoring ? value : { ...value, breakdown: [], summary: '' };
  if (typeof v.legible !== 'boolean' || !str(v.transcript, 8000) || !str(v.summary, 350) ||
      !Array.isArray(v.corrections) || v.corrections.length > 12 ||
      !Array.isArray(v.uncertainties) || v.uncertainties.length > 12 ||
      !v.uncertainties.every(note => str(note, 350)) || !Array.isArray(v.breakdown) ||
      v.breakdown.length > 10 || !v.breakdown.every(breakdown))
    throw new Error('模型输出不符合复核要求。');

  const addNote = (s: string) => {
    if (notes.length < 10 && s.trim() && !notes.includes(s)) notes.push(s.slice(0, 350));
  };
  const { text, lines, removedPrint } = studentTranscript(v.transcript, req.setup.task.prompt);
  if (removedPrint) addNote('转写中与印刷题干相同的文字已略去，请人工复核评分依据。');
  const readable = v.legible && /[\p{L}\p{N}]/u.test(text.replaceAll('[?]', ''));
  if (text.trim()) {
    result.transcript = {
      text, origin: 'model-page', review: '请对照整页原稿核对学生笔迹。[?] 表示未辨识部分。',
    };
  }

  if (readable) for (const entry of v.corrections) {
    const c = object(entry) ? entry : {};
    const index = typeof c.line === 'number' && Number.isInteger(c.line) ? c.line - 1 : -1;
    const line = lines[index];
    if (c.source === 'printed' || line?.number === 0) {
      addNote('印刷文字的修改候选已略去。');
      continue;
    }
    const { quote, substitution, reason } = c;
    if (c.source !== 'student' || !str(quote, 140) || !quote.trim() ||
        !line || !uniqueQuote(line.text, quote)) {
      addNote('有一处候选无法唯一对应学生原词，请在原页核对。');
      continue;
    }
    if (!str(substitution, 120) || !str(reason, 180) || !reason.trim()) {
      addNote('有一处修改缺少依据，请对照学生原词复核。');
      continue;
    }
    if (quote === substitution) continue;
    const box = pageBox(c);
    if (box && req.privacyMasks?.some(mask => overlaps(box, mask))) {
      addNote('有一处候选与已遮挡位置相交，请人工核对。');
      continue;
    }
    const explanation = ('第 ' + line.number + ' 行：' + quote + ' → ' +
      (substitution || '删除') + '。' + reason).slice(0, 300);
    if (c.certain !== true || !box) {
      addNote('需人工定位：' + explanation);
      continue;
    }
    const id = 'ai-' + line.number + '-' + Math.round(box.x * 1000) + '-' + Math.round(box.y * 1000);
    if (ink.some(s => s.mark.id === id)) continue;
    ink.push({
      reason: explanation,
      mark: {
        id, kind: 'underline', x: box.x, x2: box.x2, y: box.y2, y2: box.y2,
        label: (substitution || '∅').slice(0, 60), excerpt: quote, note: explanation,
      },
    });
  }

  if (!readable) addNote('缺少可核对的学生作答，请人工复核或重扫。');
  for (const note of v.uncertainties) addNote(note);
  if (scoring && readable && !removedPrint) {
    const score = v.breakdown.reduce((sum, item) => sum + item.points, 0);
    if (!scoreOk(score, req.maxScore)) throw new Error('模型分项总分不合法。');
    result.grade = {
      score, breakdown: v.breakdown.map(({ id, points, reason }) => ({ id, points, reason })),
      review: v.summary,
    };
  }
  result.priority = !readable || req.scan.quality === 'poor' ? 'urgent'
    : notes.length || ink.length || req.scan.quality === 'check' ? 'review' : 'normal';
  return validateResult(result, req);
}
