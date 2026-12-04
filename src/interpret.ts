import type {
  AssistanceRequest,
  AssistanceResult,
  CriterionSuggestion,
  InkSuggestion,
  PendingInkSuggestion,
  ProofEdit,
  Region,
} from './provider-contract';
import { proofEdits, scoreOk } from './model.ts';
import { validateResult } from './assistance.ts';
import { blockedTarget, locateQuote } from './lineAnchors.ts';
import { placeCorrection } from './proofEdits.ts';

type ObjectValue = Record<string, unknown>;
const object = (v: unknown): v is ObjectValue => typeof v === 'object' && v !== null;
const str = (v: unknown, size: number): v is string => typeof v === 'string' && v.length <= size;
const real = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
function breakdown(v: unknown): v is CriterionSuggestion {
  return object(v) && typeof v.id === 'string' && typeof v.points === 'number' && typeof v.reason === 'string';
}
function completeQuote(line: string, quote: string) {
  const at = line.indexOf(quote);
  if (at < 0 || line.indexOf(quote, at + 1) >= 0) return false;
  const word = /[\p{L}\p{N}'’\-]/u;
  return !(word.test(quote[0]) && word.test(line.charAt(at - 1))) &&
    !(word.test(quote.at(-1)!) && word.test(line.charAt(at + quote.length)));
}
// A supplied passage or paragraph starter can share a row with active handwriting.
// Protect the matching phrase, not every subsequent word written on that row.
function suppliedPhrase(line: string, quote: string, prompt: string) {
  const at = line.indexOf(quote);
  const words = Array.from(line.toLowerCase().matchAll(/[a-z]+(?:['’][a-z]+)*/g));
  const text = ' ' + (prompt.toLowerCase().match(/[a-z]+(?:['’][a-z]+)*/g) ?? []).join(' ') + ' ';
  for (let i = 0; i + 4 <= words.length; i++) {
    const last = words[i + 3];
    if (at >= last.index + last[0].length || at + quote.length <= words[i].index) continue;
    if (text.includes(' ' + words.slice(i,i + 4).map(w => w[0]).join(' ') + ' ')) return true;
  }
  return false;
}
function punctuationEdit(edit: ProofEdit, quote: string, replacement: string) {
  const onlyPunctuation = (s: string) => /^[\p{P}\s]+$/u.test(s) && !!s.trim();
  if (edit === 'insert-before' || edit === 'insert-after') return onlyPunctuation(replacement);
  if (edit === 'delete') return onlyPunctuation(quote);
  // A change in capitalization after a proposed sentence boundary is usually
  // part of the same punctuation decision. Keep the pair together in review.
  const letters = (s: string) => s.toLowerCase().replace(/[\p{P}\s]+/gu,'');
  return edit === 'replace' && letters(quote) === letters(replacement) && /\p{P}/u.test(quote + replacement);
}

// Row and word geometry can corroborate a location, but cannot distinguish
// two similar readings of the same ink. Retain the quoted spelling for review.
function ambiguousWordReading(edit: ProofEdit, quote: string, replacement: string): string | null {
  if (edit !== 'replace') return null;
  const singleWord = (s: string) => /^\p{P}*(\p{L}+)\p{P}*$/u.exec(s.normalize('NFC'))?.[1];
  const before = singleWord(quote);
  const after = singleWord(replacement);
  if (!before || !after) return null;
  const source = [...before.toLowerCase()], revised = [...after.toLowerCase()];
  if (source.length !== revised.length) return null;
  const different = source.flatMap((letter,i) => letter !== revised[i] ? [i] : []);
  if (different.length === 1) return before;
  if (different.length !== 2) return null;
  const [a,b] = different;
  return b === a + 1 && source[a] === revised[b] && source[b] === revised[a] ? before : null;
}

function issueKey(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
}

function smallestEdit(edit: ProofEdit, quote: string, substitution: string) {
  if (edit !== 'replace') return { edit, quote, substitution };
  const source = quote.split(/\s+/), revised = substitution.split(/\s+/).filter(Boolean);
  let first = 0, end = source.length, revisedEnd = revised.length;
  while (first < end && first < revisedEnd && source[first] === revised[first]) first++;
  while (end > first && revisedEnd > first && source[end - 1] === revised[revisedEnd - 1]) { end--; revisedEnd--; }
  const replacement = revised.slice(first,revisedEnd).join(' ');
  if (first === end && first < source.length) return { edit: 'insert-before' as const, quote: source[first], substitution: replacement };
  if (first === end) return { edit: 'insert-after' as const, quote: source[end - 1], substitution: replacement };
  return { edit: replacement ? edit : 'delete' as const, quote: source.slice(first,end).join(' '), substitution: replacement };
}

export function interpretReview(
  req: AssistanceRequest,
  v: unknown,
  usage: AssistanceResult['usage'] = null,
): AssistanceResult {
  if (req.setup.scoringEnabled === false && object(v)) v = { ...v, breakdown: [], summary: '' };
  if (!object(v) || typeof v.legible !== 'boolean' || !str(v.transcript, 8000) ||
    !str(v.summary, 350) || !Array.isArray(v.corrections) || v.corrections.length > 40 ||
    !Array.isArray(v.uncertainties) || !Array.isArray(v.breakdown) || !v.breakdown.every(breakdown))
    throw new Error('模型输出不符合复核要求。');

  const region = req.setup.region, lines = v.transcript.split(/\r?\n/);
  const notes: string[] = [], ink: InkSuggestion[] = [], pendingInk: PendingInkSuggestion[] = [];
  const readingChecks = new Set<string>();
  const seenIssues = new Set<string>(), spans: { line: number; start: number; end: number }[] = [];
  const addNote = (s: unknown) => {
    if (notes.length < 9 && str(s, 350) && s.trim() && !notes.includes(s)) notes.push(s);
  };
  if (v.legible) for (const c of v.corrections) {
    if (!object(c) || !Number.isInteger(c.line) || typeof c.line !== 'number') continue;
    const line = lines[c.line - 1];
    if (typeof line !== 'string' || !str(c.quote,140) || !c.quote.trim() || !str(c.substitution,120) ||
      !str(c.reason,180) || !c.reason.trim() || !completeQuote(line, c.quote.trim())) continue;
    if (c.certain !== true) { addNote('读法或修改理由待核对：' + c.quote); continue; }
    // Historical envelopes lack author/operation evidence. Only an existing
    // saved teacher decision can retain its earlier paper coordinates.
    const legacy = !('writing' in c) && !('edit' in c) && !('anchorId' in c);
    if (!legacy && (c.writing !== 'active' || !proofEdits.some(edit => edit === c.edit))) continue;
    if (suppliedPhrase(line, c.quote.trim(), req.setup.task.prompt)) continue;
    if (/\[\?\]/.test(c.quote + c.substitution)) continue;
    const kind = legacy ? 'replace' : c.edit as ProofEdit;
    const quote = c.quote.trim(), replacement = c.substitution.trim();
    if ((kind === 'replace' && quote === replacement) || (kind === 'delete' ? !!replacement : !replacement && kind !== 'replace')) continue;
    const edit = smallestEdit(kind, quote, replacement);
    if (!edit.quote || !completeQuote(line, edit.quote)) continue;
    if ((edit.edit === 'insert-before' || edit.edit === 'insert-after') &&
      (/\s/.test(edit.quote) || !edit.substitution ||
       edit.substitution.split(/\s+/).includes(edit.quote))) continue;
    const start = line.indexOf(edit.quote), end = start + edit.quote.length;
    const key = typeof c.issueId === 'string' && c.issueId.trim() ? c.issueId.trim() : '';
    if ((key && seenIssues.has(key)) || spans.some(s => s.line === c.line && s.start < end && start < s.end)) continue;
    const proposal = real(c.left) && real(c.top) && real(c.right) && real(c.bottom)
      ? {x:c.left,y:c.top,x2:c.right,y2:c.bottom} : null;
    const anchorId = typeof c.anchorId === 'string' ? c.anchorId : null;
    const opticalConflict = !!proposal && blockedTarget(req.lineAnchors, anchorId, proposal);
    const punctuation = punctuationEdit(edit.edit, edit.quote, edit.substitution);
    const reading = ambiguousWordReading(edit.edit, edit.quote, edit.substitution);
    if (reading) readingChecks.add(reading);
    const marginOnly = opticalConflict || punctuation || edit.edit === 'note';
    let cue = edit.substitution;
    if (opticalConflict || punctuation) {
      const action = edit.edit === 'delete' ? '删除' : edit.edit === 'insert-after' ? '后补 ' :
        edit.edit === 'insert-before' ? '前补 ' : '改为 ';
      cue = (action + edit.substitution).trim().slice(0,120);
    }
    const target = !legacy && !marginOnly && !reading && proposal
      ? locateQuote(req.lineAnchors, anchorId, line, edit.quote, proposal) : null;
    const suggestion: PendingInkSuggestion = {
      id: 'ai-' + c.line + '-' + issueKey(edit.edit + ' ' + edit.quote + ' ' + edit.substitution),
      ...edit, edit: marginOnly ? 'note' : edit.edit, substitution: cue, line: c.line, reason: c.reason.trim(),
      locationReason: reading ? '两种拼法只有一个字母不同或两个相邻字母换位，请先对照原稿核实字形。' :
        opticalConflict ? '原词处疑似已有划除，请核对作者最终保留的写法。' :
        punctuation ? '标点可能与原字笔锋或格线重合，请先核对原稿。' : edit.edit === 'note' ? '仅供右栏复核。' :
        legacy ? '早期回包缺少词框证据，请在原页定位。' : '行号、原词与局部字框未能同时核实，请在原页定位。',
    };
    if (target) {
      const pageBox: Region = {
        x: region.x + target.x * (region.x2 - region.x), x2: region.x + target.x2 * (region.x2 - region.x),
        y: region.y + target.y * (region.y2 - region.y), y2: region.y + target.y2 * (region.y2 - region.y),
      };
      ink.push(placeCorrection(suggestion, pageBox));
    } else pendingInk.push(suggestion);
    if (key) seenIssues.add(key);
    spans.push({line:c.line,start,end});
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
  return validateResult({
    version: 1, basis: structuredClone(req.basis), provider: 'openai-responses-v2', scan: req.scan,
    priority: !v.legible || req.scan.quality === 'poor' ? 'urgent' :
      ink.length || pendingInk.length || notes.length || req.scan.quality === 'check' ? 'review' : 'normal',
    usage, notes, pendingInk, ink, ...(readingChecks.size ? {readingChecks:[...readingChecks]} : {}), scoreSpot: null, grade,
    transcript: v.transcript.trim()
      ? { text: v.transcript, origin: 'model-crop', review: '请逐行核对原稿；[?] 为未辨识部分。' }
      : null,
  }, req);
}
