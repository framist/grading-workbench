import { displaySystemMessage, t } from './i18n.ts';
import type {
  AssistanceRequest,
  AssistanceResult,
  CriterionSuggestion,
  InkSuggestion,
  Mark,
  Region,
} from './provider-contract';
import { PAGE_COMMENT_ID, pointOk, scoreOk, touchesPrivacyMask } from './model.ts';
import { DEFAULT_CORRECTION_RANGE } from './correctionFont.ts';
import { validLabelLocation } from './labelGeometry.ts';
import { fitScoreLocation } from './scorePlacement.ts';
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

export function pageBox(c: ObjectValue): Region | null {
  const { left, right, top, bottom } = c;
  if (typeof left !== 'number' || typeof right !== 'number' ||
      typeof top !== 'number' || typeof bottom !== 'number') return null;
  if (![left, right, top, bottom].every(n => Number.isFinite(n) && n >= 0 && n <= 1))
    return null;
  const width = right - left, height = bottom - top;
  if (width < 0.006 || width > 0.8 || height < 0.004 || height > 0.09) return null;
  return { x: left, x2: right, y: top, y2: bottom };
}

export function readCommentBox(value: unknown, masks?: readonly Region[]): Region | null {
  if (!object(value)) return null;
  const {left:x, top:y, right:x2, bottom:y2} = value;
  if (!pointOk(x) || !pointOk(y) || !pointOk(x2) || !pointOk(y2) || x2 - x < .08 || y2 - y < .02) return null;
  const region = {x, y, x2, y2};
  return touchesPrivacyMask(region, masks) ? null : region;
}

export function readLabelLocation(value: unknown, masks?: readonly Region[], range = DEFAULT_CORRECTION_RANGE):
  Pick<Mark, 'labelLocation' | 'labelLocationIssue'> {
  if (value === null) return { labelLocation: null, labelLocationIssue: 'not-proposed' };
  if (object(value)) {
    const { side, fontSize, left: x, top: y, right: x2, bottom: y2 } = value;
    const location = { side, x, y, x2, y2, fontSize };
    if (validLabelLocation(location) && location.fontSize >= range.min && location.fontSize <= range.max && !touchesPrivacyMask(location, masks))
      return { labelLocation: location };
  }
  return { labelLocation: null, labelLocationIssue: 'invalid' };
}

// Han text needs no spaces around an exact quote. Keep neighboring words,
// quantities and identifiers intact, including both sides of a decimal point.
const wordPart = (char: string) => /[\p{L}\p{M}\p{N}]/u.test(char) && !/\p{Script=Han}/u.test(char);
const splitsWord = (text: string, offset: number) =>
  offset > 0 && offset < text.length && wordPart(text[offset - 1]) && wordPart(text[offset]);

function splitsToken(text: string, offset: number) {
  if (splitsWord(text, offset)) return true;
  const dot = /[.．]/u.test(text[offset - 1]) ? offset - 1 : offset;
  return dot > 0 && /\p{Nd}[.．]\p{Nd}/u.test(text.slice(dot - 1, dot + 2));
}

// In an equation, a coefficient or a subscripted variable may touch the next
// factor. Only a like-for-like replacement can use this internal boundary.
function startsProduct(context: string, offset: number, literal: string, replacement?: unknown) {
  if (typeof replacement !== 'string' || !/[=＝+＋−×÷(（-]\s*$/u.test(context.slice(0, offset))) return false;
  const rest = context.slice(offset + literal.length);
  const number = /^\d+(?:[.．]\d+)?$/u;
  const variable = /^[a-zA-Z]_[A-Z]$/u;
  if (number.test(literal) && number.test(replacement))
    return /^(?:[a-zA-Z][₀-₉]+)+(?![\p{L}\p{M}\p{N}_])/u.test(rest);
  return variable.test(literal) && variable.test(replacement) && /^[a-z](?![\p{L}\p{M}\p{N}_])/u.test(rest);
}

function uniqueOffset(text: string, literal: string, replacement?: unknown): number {
  let found = -1;
  for (let i = text.indexOf(literal); i !== -1; i = text.indexOf(literal, i + 1)) {
    if (splitsToken(text, i)) continue;
    if (splitsToken(text, i + literal.length) && !startsProduct(text, i, literal, replacement)) continue;
    if (found !== -1) return -1;
    found = i;
  }
  return found;
}

function locateQuote(line: string, quote: string, context: unknown, replacement?: unknown) {
  if (!str(context, 450) || !context.trim() || context.includes('[?]')) return -1;
  const start = uniqueOffset(line, context);
  if (start < 0) return -1;
  const inContext = uniqueOffset(context, quote, /[=＝]/u.test(line) ? replacement : undefined);
  if (inContext < 0) return -1;
  // A lone word is evidence only on a line with no other words to quote.
  if (!/[\p{L}\p{N}]/u.test(context.replace(quote, '')) &&
      /[\p{L}\p{N}]/u.test(line.replace(context, ''))) return -1;
  return start + inContext;
}

// A value can change without its unit changing. For a whole calculation,
// allow variables and operators but no prose around the expression.
const quantity = /^[+−-]?\p{Nd}+(?:[.．]\p{Nd}+)?\s+([\p{L}\p{N}·/%°]+)$/u;
function isFormula(text: string) {
  return /\p{Nd}/u.test(text) && /[\p{Sm}*/-]/u.test(text) &&
    /^[\p{L}\p{N}\p{Sm}\s.()*/%°-]+$/u.test(text) && !/\p{L}{2}/u.test(text);
}

type PaperEdit = 'replace' | 'delete' | 'insert-before' | 'insert-after' | 'optional' | 'praise';
function validEdit(edit: unknown, quote: string, substitution: string): edit is PaperEdit {
  if (edit === 'delete' || edit === 'praise') return substitution === '';
  if (edit === 'optional') return quote !== substitution;
  if (!substitution || quote === substitution) return false;
  if (edit === 'insert-before' || edit === 'insert-after') {
    return /^[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*$/u.test(quote);
  }
  if (edit !== 'replace') return false;
  const unit = quantity.exec(quote)?.[1];
  if (unit && unit === quantity.exec(substitution)?.[1]) return true;
  if (isFormula(quote) && isFormula(substitution)) return true;
  // An unchanged outer word needs its own measured anchor for an insertion/deletion.
  const original = quote.split(/\s+/), proposed = substitution.split(/\s+/);
  return original.length === 1 && proposed.length === 1 ||
    (original[0] !== proposed[0] && original.at(-1) !== proposed.at(-1));
}

function isAdjacentText(text: string, insertion: string, before: boolean) {
  const side = before ? text.trimEnd() : text.trimStart();
  const found = before ? side.endsWith(insertion) : side.startsWith(insertion);
  return found && !splitsWord(side, before ? side.length - insertion.length : insertion.length);
}

export function markPosition(edit: PaperEdit, box: Region, gapX: unknown, quote: string):
  (Region & Pick<Mark, 'kind'>) | null {
  if (edit === 'insert-after' || edit === 'insert-before') {
    if (typeof gapX !== 'number' || !Number.isFinite(gapX) || gapX < 0 || gapX > 1) return null;
    const distance = edit === 'insert-before' ? box.x - gapX : gapX - box.x2;
    const letterWidth = (box.x2 - box.x) / Array.from(quote).length;
    if (distance <= 0 || distance > Math.min(.035, Math.max(.008, 2 * letterWidth))) return null;
    return {kind:'caret', x:gapX, x2:gapX, y:box.y2, y2:box.y2};
  }
  if (gapX !== null) return null;
  const y = edit === 'delete' ? (box.y + box.y2) / 2 : box.y2;
  return {
    kind: edit === 'delete' ? 'strike' : edit === 'optional' ? 'refine' : edit === 'praise' ? 'praise' : 'underline',
    x:box.x, x2:box.x2, y, y2:y,
  };
}

function editDescription(edit: PaperEdit, quote: string, substitution: string) {
  switch (edit) {
    case 'delete': return t(`删除「${quote}」`, `Delete “${quote}”`);
    case 'insert-before': return t(`在「${quote}」前补「${substitution}」`, `Insert “${substitution}” before “${quote}”`);
    case 'insert-after': return t(`在「${quote}」后补「${substitution}」`, `Insert “${substitution}” after “${quote}”`);
    case 'praise': return t(`亮点「${quote}」`, `Strength: “${quote}”`);
    case 'optional': return t(`可选润色「${quote}」`, `Optional refinement: “${quote}”`) + (substitution ? ' → ' + substitution : '');
    case 'replace': return quote + ' → ' + substitution;
  }
}

const editPriority = (entry: unknown) => object(entry) && entry.edit === 'praise' ? 2 : Number(object(entry) && entry.edit === 'optional');

// Handle copied printed sentences even when a student continues on the same line.
// Preserve original student spelling and the model's source-line reference.
function studentTranscript(transcript: string, prompt: string) {
  const printed = normalize(prompt);
  const lines: { number: number; text: string }[] = [];
  const student: string[] = [];
  let removedPrint = false;
  for (const line of transcript.split(/\r?\n/)) {
    // A decimal point is not a sentence stop, even if the prefix matches the prompt.
    const parts = line.match(/(?:\p{Nd}\.(?=\p{Nd})|[^.!?。！？])+(?:[.!?。！？]+|$)|[.!?。！？]+/gu) ?? [line];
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

// Some transcripts preserve paragraph breaks while the model numbers only written
// lines. Use that convention only if no verified entry relies on counting blanks.
// Retain each original line number for the teacher and subsequent visual reviews.
function correctionLines(lines: {number: number; text: string}[], entries: unknown[]) {
  const written = lines.filter(line => line.text.trim());
  if (written.length === lines.length) return lines;
  for (const entry of entries) {
    if (!object(entry) || entry.source !== 'student' || typeof entry.line !== 'number' ||
        !Number.isInteger(entry.line) || !str(entry.quote, 140) || !entry.quote.trim()) continue;
    const i = entry.line - 1;
    if (lines[i] && lines[i] !== written[i] && locateQuote(lines[i].text, entry.quote, entry.context,
      entry.edit === 'replace' ? entry.substitution : undefined) >= 0)
      return lines;
  }
  return written;
}

export function interpretReview(
  req: AssistanceRequest,
  value: unknown,
  usage: AssistanceResult['usage'] = null,
): AssistanceResult {
  if (!object(value)) throw new Error(displaySystemMessage('模型输出不符合复核要求。'));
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
    notes.push(match === 'mismatch' ? displaySystemMessage('这页可能答了其他题目，请对照原卷核对。') :
      displaySystemMessage('还不能确定这页是否对应所选题目，请核对原卷。'));
    if (evidence) notes.push(evidence);
    return validateResult(result, req);
  }

  const scoring = req.setup.scoringEnabled !== false;
  const v = scoring ? value : { ...value, breakdown: [], summary: '' };
  if (typeof v.legible !== 'boolean' || !str(v.transcript, 8000) || !str(v.summary, 350) ||
      !Array.isArray(v.corrections) ||
      !Array.isArray(v.uncertainties) || v.uncertainties.length > 12 ||
      !v.uncertainties.every(note => str(note, 350)) || !Array.isArray(v.breakdown) ||
      v.breakdown.length > 10 || !v.breakdown.every(breakdown))
    throw new Error(displaySystemMessage('模型输出不符合复核要求。'));

  const addNote = (s: string) => {
    if (notes.length < 10 && s.trim() && !notes.includes(s)) notes.push(s.slice(0, 350));
  };
  const { text, lines: original, removedPrint } = studentTranscript(v.transcript, req.setup.task.prompt);
  const lines = removedPrint ? original : correctionLines(original, v.corrections);
  if (removedPrint) addNote(displaySystemMessage('转写中与印刷题干相同的文字已略去，请人工复核评分依据。'));
  const readable = v.legible && /[\p{L}\p{N}]/u.test(text.replaceAll('[?]', ''));
  if (text.trim()) {
    result.transcript = {
      text, origin: 'model-page', review: displaySystemMessage('请对照整页原稿核对学生笔迹。[?] 表示未辨识部分。'),
    };
  }

  const proposals = new Map<string, InkSuggestion>();
  const conflicts = new Set<string>();
  // Confirmed corrections take precedence when a refinement covers the same words.
  const ordered = [...v.corrections].sort((a, b) => editPriority(a) - editPriority(b));
  if (readable) for (const entry of ordered) {
    const c = object(entry) ? entry : {};
    const index = typeof c.line === 'number' && Number.isInteger(c.line) ? c.line - 1 : -1;
    const line = lines[index];
    if (c.source === 'printed' || line?.number === 0) {
      addNote(displaySystemMessage('印刷文字的修改候选已略去。'));
      continue;
    }
    const { edit, quote, substitution, reason } = c;
    const shifted = line && line !== original[index];
    const offset = line && str(quote, 140) && quote.trim() && quote === quote.trim() &&
        (!shifted || (str(c.context, 450) && c.context.trim() && uniqueOffset(text, c.context) >= 0))
      ? locateQuote(line.text, quote, c.context, edit === 'replace' ? substitution : undefined) : -1;
    if (c.source !== 'student' || !str(quote, 140) || !quote.trim() ||
        !line || offset < 0) {
      addNote(displaySystemMessage('有一处候选无法唯一对应学生原词，请在原页核对。'));
      continue;
    }
    if (!str(substitution, 120) || substitution !== substitution.trim() || /[\r\n]/.test(substitution) ||
        !str(reason, 180) || !reason.trim() || !validEdit(edit, quote, substitution)) {
      addNote(displaySystemMessage('有一处修改缺少依据，请对照学生原词复核。'));
      continue;
    }
    const box = pageBox(c);
    const position = box && markPosition(edit, box, c.gapX, quote);
    // A privacy mask can cover the interword space without reaching the anchor itself.
    const footprint = box && position?.kind === 'caret'
      ? { ...box, x: Math.min(box.x, position.x), x2: Math.max(box.x2, position.x) }
      : box;
    if (footprint && touchesPrivacyMask(footprint, req.privacyMasks)) {
      addNote(displaySystemMessage('有一处候选与已遮挡位置相交，请人工核对。'));
      continue;
    }
    const explanation = (t(`第 ${line.number} 行：`, `Line ${line.number}: `) +
      editDescription(edit, quote, substitution) + t('。', '. ') + reason).slice(0, 300);
    if (c.certain !== true || !box || !position) {
      addNote(t('需人工定位：', 'Check placement: ') + explanation);
      continue;
    }
    let target = 'word-' + offset + '-' + quote.length;
    if (edit === 'insert-before' || edit === 'insert-after') {
      const before = edit === 'insert-before';
      const nearby = before ? line.text.slice(0, offset) : line.text.slice(offset + quote.length);
      // A wrap can place the supposedly missing word first or last on the adjacent line.
      const adjacentLine = before
        ? lines.slice(0, index).reverse().find(r => r.text.trim())
        : lines.slice(index + 1).find(r => r.text.trim());
      const surrounding = before
        ? (adjacentLine?.text ?? '') + ' ' + nearby
        : nearby + ' ' + (adjacentLine?.text ?? '');
      if (isAdjacentText(surrounding.replace(/\s+/g, ' '), substitution, before)) {
        addNote(displaySystemMessage('转写中已有拟补内容，请对照原页复核。'));
        continue;
      }
      // Both sides of the same interword space refer to the same insertion.
      target = 'gap-' + (before ? nearby.trimEnd().length : offset + quote.length);
    }
    const id = 'ai-' + line.number + '-' + target;
    if (conflicts.has(id)) continue;
    const previous = proposals.get(id)?.mark;
    if (previous) {
      if (edit === 'praise' || (edit === 'optional' && previous.kind !== 'refine')) continue;
      if (previous.kind === position.kind && previous.label === substitution) continue;
      conflicts.add(id);
      proposals.delete(id);
      addNote(displaySystemMessage('同一处有不同的修改建议，请对照原页核对「') + quote + t('」。', '”.'));
      continue;
    }
    proposals.set(id, {
      reason: explanation,
      mark: {
        id, ...position, sourceBox:box, label:substitution, excerpt:quote, note:explanation,
        ...(req.proofLayout !== 'ai' && req.correctionFontRange && substitution && {
          localLabelFontSize: Math.min(req.correctionFontRange.max, Math.max(req.correctionFontRange.min, 10)),
        }),
        ...(req.proofLayout === 'ai' && (substitution
          ? readLabelLocation(c.labelLocation, req.privacyMasks, req.correctionFontRange)
          : { labelLocation: null })),
      },
    });
  }
  if (proposals.size > 100) {
    ink.push(...[...proposals.values()].slice(0, 100));
    notes.unshift(displaySystemMessage('本页有 ') + proposals.size + displaySystemMessage(' 处定位建议，超过纸面批注容量；已保留前 100 处，优先保留纠错，请核对余项。'));
    notes.splice(10);
  } else {
    ink.push(...proposals.values());
  }

  const comment = v.pageComment;
  if (!req.pageCommentPresent && readable && !removedPrint && ink.length < 100 && object(comment) && str(comment.text, 300) && comment.text.trim()) {
    const box = readCommentBox(comment, req.privacyMasks);
    if (box) ink.push({
      mark: {id:PAGE_COMMENT_ID, kind:'comment', ...box, label:comment.text.trim(), excerpt:'', note:''},
      reason:'',
    });
  }

  if (!readable) addNote(displaySystemMessage('缺少可核对的学生作答，请人工复核或重扫。'));
  for (const note of v.uncertainties) addNote(note);
  if (scoring && readable && !removedPrint) {
    const score = v.breakdown.reduce((sum, item) => sum + item.points, 0);
    if (!scoreOk(score, req.maxScore)) throw new Error(displaySystemMessage('模型分项总分不合法。'));
    result.grade = {
      score, breakdown: v.breakdown.map(({ id, points, reason }) => ({ id, points, reason })),
      review: v.summary,
    };
    result.scoreSpot = fitScoreLocation(v.scoreLocation, req.scorePaper, req.privacyMasks ?? [],
      ink.map(item => item.mark), req.maxScore, req.scan.height/req.scan.width);
  }
  result.priority = !readable || req.scan.quality === 'poor' ? 'urgent'
    : notes.length || ink.length || req.scan.quality === 'check' ? 'review' : 'normal';
  return validateResult(result, req);
}
