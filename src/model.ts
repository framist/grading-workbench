import { displaySystemMessage, t } from './i18n.ts';
import { validScoreSpot } from './scorePlacement.ts';
import type { Mark, PageGeometry, Region, ScoreSpot } from './provider-contract';
import { validCorrectionSize } from './correctionFont.ts';
import { validLabelLocation } from './labelGeometry.ts';
import type { Batch, Kind, Mode, Page, Point } from './types';
export type SourcePage = Omit<Page, 'aid'>;
export type SourceBatch = Omit<Batch, 'pages' | 'setup'> & { pages: SourcePage[] };
interface Proposal {
  pageId: string;
  baseRevision: number;
  geometry: PageGeometry;
  angle: number;
  score: number;
  marks: Mark[];
  scoreSpot?: ScoreSpot;
  reference?: string;
  time?: string;
}
export const FULL_PAGE: Readonly<Region> = Object.freeze({ x: 0, y: 0, x2: 1, y2: 1 });
export const STORE_VERSION = 1;
export const MIN_PAGES = 1;
export const MAX_PAGES = 120;
export const MAX_MB = 140;
export const PAGE_COMMENT_ID = 'page-comment';
export const MARK_KINDS = { underline: '下划线', circle: '圈画', strike: '删除号', note: '文字', caret: '插入号', refine: '润色虚线', praise: '波浪线', comment: '总评' };
export const BASE_TOOLS = { select: '选择', ...MARK_KINDS, score: '标分' };
const toolNames: Record<keyof typeof BASE_TOOLS, string> = {
  select: 'Select', underline: 'Underline', circle: 'Circle', strike: 'Deletion cross',
  note: 'Text note', comment: 'Page comment', caret: 'Insertion mark', refine: 'Style suggestion', praise: 'Wavy underline', score: 'Place score',
};
export function toolLabel(id: keyof typeof BASE_TOOLS) {
  return t(BASE_TOOLS[id], toolNames[id]);
}

function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
export function pointOk(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1;
}
export function scoreOk(s: unknown, max: number): s is number {
  return typeof s === 'number' && Number.isFinite(s) && s >= 0 && s <= max && Number.isInteger(s * 2);
}
export function touchesPrivacyMask(rect: Region, masks?: readonly Region[]) {
  return masks?.some(mask =>
    rect.x <= mask.x2 && rect.x2 >= mask.x && rect.y <= mask.y2 && rect.y2 >= mask.y) ?? false;
}
export function markOk(m: Mark) {
  return (
    m &&
    Object.hasOwn(MARK_KINDS, m.kind) &&
    typeof m.id === 'string' &&
    !!m.id &&
    (m.kind === 'comment' ? m.id === PAGE_COMMENT_ID && m.x < m.x2 && m.y < m.y2 : m.id !== PAGE_COMMENT_ID) &&
    [m.x, m.y, m.x2, m.y2].every(pointOk) &&
    (['label', 'note', 'excerpt'] as const).every(
      (k) => typeof m[k] === 'string' && m[k].length <= 300,
    ) &&
    (m.sourceBox === undefined || (m.sourceBox !== null &&
      [m.sourceBox.x, m.sourceBox.y, m.sourceBox.x2, m.sourceBox.y2].every(pointOk) &&
      m.sourceBox.x < m.sourceBox.x2 && m.sourceBox.y < m.sourceBox.y2)) &&
    (!Object.hasOwn(m, 'labelLocation') || m.labelLocation === null ||
      !!m.label.trim() && (m.kind === 'underline' || m.kind === 'refine' || m.kind === 'caret') &&
      !!m.sourceBox && validLabelLocation(m.labelLocation)) &&
    (m.localLabelFontSize === undefined || validCorrectionSize(m.localLabelFontSize)) &&
    (m.teacherLabel === undefined || (m.teacherLabel !== null &&
      ['underline','refine','caret'].includes(m.kind) && pointOk(m.teacherLabel.x) && pointOk(m.teacherLabel.y) &&
      validCorrectionSize(m.teacherLabel.fontSize))) &&
    (m.teacherStrokeOffset === undefined || (m.teacherStrokeOffset !== null &&
      ['underline','refine','caret','strike','praise'].includes(m.kind) &&
      [m.teacherStrokeOffset.x,m.teacherStrokeOffset.y].every(n=>Number.isFinite(n) && Math.abs(n)<=1))) &&
    (m.labelLocationIssue === undefined || (m.labelLocation === null &&
      (m.labelLocationIssue === 'not-proposed' || m.labelLocationIssue === 'invalid'))) &&
    (m.kind !== 'caret' || (m.x === m.x2 && m.y === m.y2)) &&
    (m.kind !== 'note' || (m.x2 > m.x && m.y2 > m.y))
  );
}
export function validatePrivacyMasks(masks: unknown): asserts masks is Region[] {
  need(Array.isArray(masks), displaySystemMessage('遮挡区域格式无效。'));
  for (const r of masks) {
    need(r && [r.x, r.y, r.x2, r.y2].every(pointOk) && r.x2 > r.x && r.y2 > r.y, displaySystemMessage('遮挡区域须在纸面内且有正面积。'));
  }
}

export function pageId(batchId: string, index: number) {
  return `${batchId}:${index + 1}`;
}
type ReviewSettings = { maxScore: number; setup?: { scoringEnabled?: boolean } };
export function ready(p: SourcePage, settings: ReviewSettings | number) {
  if (typeof settings === 'number') return scoreOk(p.score, settings);
  return settings.setup?.scoringEnabled === false || scoreOk(p.score, settings.maxScore);
}
export function approved(p: SourcePage, settings: ReviewSettings | number) {
  return p.checked && ready(p, settings) && p.approvedRevision === p.revision;
}

export function newBatch(
  id: string,
  fileName: string,
  kind: Kind,
  pageInfos: PageGeometry[],
  maxScore = 25,
): SourceBatch {
  need(pageInfos.length >= MIN_PAGES && pageInfos.length <= MAX_PAGES, t(`PDF 须有 1–${MAX_PAGES} 页。`, `The PDF must contain 1–${MAX_PAGES} pages.`));
  return {
    v: STORE_VERSION,
    id,
    fileName,
    kind,
    maxScore,
    revision: 0,
    pages: pageInfos.map((meta, i) => ({
      id: pageId(id, i),
      sourceIndex: i,
      reference: '',
      time: '',
      meta,
      angle: 0,
      checked: false,
      revision: 0,
      approvedRevision: null,
      score: null,
      scoreSpot: null,
      marks: [],
      comment: '',
    })),
  };
}

export function changePage<B extends SourceBatch>(
  batch: B,
  index: number,
  patch: Partial<B['pages'][number]>,
): B {
  const p = batch.pages[index];
  need(p && index === p.sourceIndex, displaySystemMessage('找不到对应原页。'));
  if ('privacyMasks' in patch) {
    validatePrivacyMasks(patch.privacyMasks);
    patch = { ...patch, privacyMasks: patch.privacyMasks.map(({ x, y, x2, y2 }) => ({ x, y, x2, y2 })) };
  }
  const pages = batch.pages.slice();
  pages[index] = { ...p, ...patch, revision: p.revision + 1, approvedRevision: null };
  return { ...batch, pages, revision: batch.revision + 1 };
}
export function pageApproval<B extends SourceBatch & ReviewSettings>(batch: B, index: number): B {
  const p = batch.pages[index];
  need(p && p.sourceIndex === index, displaySystemMessage('找不到对应原页。'));
  need(ready(p, batch), displaySystemMessage('请填入 0 到满分之间的分数（以 0.5 分为步长）。'));
  const pages = batch.pages.slice();
  // Older clients also require the legacy flag to recognize an approved revision.
  pages[index] = { ...p, checked: true, approvedRevision: p.revision };
  return { ...batch, pages, revision: batch.revision + 1 };
}
export function setMaxScore<B extends SourceBatch>(batch: B, value: number): B {
  need(Number.isInteger(value) && value >= 1 && value <= 150, displaySystemMessage('满分须为 1–150 的整数。'));
  if (value === batch.maxScore) return batch;
  return {
    ...batch,
    maxScore: value,
    revision: batch.revision + 1,
    pages: batch.pages.map((p) => ({
      ...p,
      score: p.score !== null && p.score > value ? null : p.score,
      revision: p.revision + 1,
      approvedRevision: null,
    })),
  };
}
export function setPrivacyMasks(batch: Batch, index: number, masks: Region[]): Batch {
  validatePrivacyMasks(masks);
  const p = batch.pages[index];
  need(p && p.sourceIndex === index, displaySystemMessage('找不到对应原页。'));
  const current = p.privacyMasks ?? [];
  if (masks.length === current.length && masks.every((r, i) => {
    const c = current[i];
    return r.x === c.x && r.y === c.y && r.x2 === c.x2 && r.y2 === c.y2;
  })) return batch;
  return changePage(batch, index, { privacyMasks: masks });
}

export function rotatePage(batch: Batch, index: number): Batch {
  const p = batch.pages[index];
  // An existing paper mark is not silently remapped to a different orientation.
  need(p.marks.length === 0 && p.scoreSpot === null, displaySystemMessage('请先移除本页的卷面批注和分数标记，再调整方向。'));
  return changePage(batch, index, {
    angle: (p.angle + 90) % 360,
    checked: false,
    ...(p.privacyMasks && {
      privacyMasks: p.privacyMasks.map(r => ({ x: 1 - r.y2, y: r.x, x2: 1 - r.y, y2: r.x2 })),
    }),
  });
}

export function correctionBounds(kind: 'score', start: Point, end: Point): Point;
export function correctionBounds(kind: Mark['kind'], start: Point, end: Point): Region | null;
export function correctionBounds(kind: Mark['kind'] | 'score', start: Point, end: Point) {
  if (kind === 'score') return { x: Math.min(start.x, 0.87), y: Math.min(start.y, 0.94) };
  if (kind === 'caret') return { ...start, x2: start.x, y2: start.y };
  if (kind === 'comment') {
    const tap = Math.hypot(end.x - start.x, end.y - start.y) < .012;
    const width = tap ? .44 : Math.max(.12, Math.abs(end.x - start.x));
    const height = tap ? .09 : Math.max(.035, Math.abs(end.y - start.y));
    const x = Math.min(start.x, end.x, 1 - width), y = Math.min(start.y, end.y, 1 - height);
    return { x, y, x2: x + width, y2: y + height };
  }
  if (kind === 'note') {
    const x = Math.min(start.x, 0.75),
      y = Math.min(start.y, 0.94);
    return { x, y, x2: Math.max(x + 0.23, end.x), y2: Math.max(y + 0.04, end.y) };
  }
  if (Math.hypot(end.x - start.x, end.y - start.y) < 0.012) return null;
  return { x: start.x, y: start.y, x2: end.x, y2: end.y };
}

/**
 * A proposal adapter is intentionally offline here. A later adapter must bind its
 * proposal to exact page bytes/index/geometry and the initiating teacher revision.
 * This pure gate never approves, edits a reviewed revision, or writes to storage.
 */
export function applyProposal(batch: SourceBatch & ReviewSettings, idx: number, proposal: Proposal) {
  const p = batch.pages[idx];
  const scoring = batch.setup?.scoringEnabled !== false;
  need(
    p &&
      proposal &&
      proposal.pageId === p.id &&
      proposal.baseRevision === p.revision &&
      JSON.stringify(proposal.geometry) === JSON.stringify(p.meta) &&
      proposal.angle === p.angle,
    displaySystemMessage('建议对应其他页或已过时。'),
  );
  need(
    !p.checked &&
      p.approvedRevision === null &&
      !p.marks.length &&
      (!scoring || (p.score === null && !p.scoreSpot)) &&
      !p.comment,
    displaySystemMessage('已有教师进度，未覆盖。'),
  );
  need(
    (!scoring || scoreOk(proposal.score, batch.maxScore)) &&
      Array.isArray(proposal.marks) &&
      proposal.marks.length <= 40 &&
      proposal.marks.every(markOk),
    displaySystemMessage('建议的分数或批注位置无效。'),
  );
  need(new Set(proposal.marks.map((m) => m.id)).size === proposal.marks.length, displaySystemMessage('建议批注重复。'));
  const spot = scoring ? proposal.scoreSpot ?? null : null;
  need(
    !spot || validScoreSpot(spot, displaySize(p).height/displaySize(p).width, proposal.score),
    displaySystemMessage('建议的标分位置无效，请在卷面上重新选位置。'),
  );
  const proposed = changePage(batch, idx, {
    ...(scoring ? { score: proposal.score, scoreSpot: spot } : {}),
    marks: structuredClone(proposal.marks),
  });
  const upd = proposed.pages[idx];
  upd.reference = String(proposal.reference ?? '').slice(0, 60);
  upd.time = String(proposal.time ?? '').slice(0, 10);
  return proposed;
}

export function validateBinding(batch: SourceBatch, sourceId: string, pageInfos: PageGeometry[]) {
  need(
    batch?.v === STORE_VERSION &&
      batch.id === sourceId &&
      Number.isInteger(batch.revision) &&
      batch.revision >= 0 &&
      Array.isArray(batch.pages) &&
      batch.pages.length === pageInfos.length &&
      Number.isInteger(batch.maxScore) &&
      batch.maxScore >= 1 &&
      batch.maxScore <= 150,
    displaySystemMessage('这份作业与当前 PDF 不匹配，请重新选择原卷。'),
  );
  batch.pages.forEach((p, i) => {
    if (p.privacyMasks !== undefined) validatePrivacyMasks(p.privacyMasks);
    need(
      p.id === pageId(sourceId, i) &&
        p.sourceIndex === i &&
        JSON.stringify(p.meta) === JSON.stringify(pageInfos[i]),
      t(`第 ${i + 1} 页的身份、顺序或纸面尺寸不匹配。`, `Page ${i + 1} has a different identity, order or size.`),
    );
    need(
      [0, 90, 180, 270].includes(p.angle) &&
        typeof p.checked === 'boolean' &&
        Number.isInteger(p.revision) &&
        p.revision >= 0 &&
        (p.approvedRevision === null || p.approvedRevision === p.revision) &&
        (p.score === null || scoreOk(p.score, batch.maxScore)) &&
        typeof p.comment === 'string' &&
        p.comment.length <= 300 &&
        Array.isArray(p.marks) &&
        p.marks.length <= 100 &&
        p.marks.every(markOk) &&
        new Set(p.marks.map((m) => m.id)).size === p.marks.length &&
        (p.scoreSpot === null ||
          validScoreSpot(p.scoreSpot, displaySize(p).height/displaySize(p).width, p.score ?? 0)),
      t(`第 ${i + 1} 页的复核数据无效。`, `Invalid review data on page ${i + 1}.`),
    );
  });
}

export function exportManifest(batch: Batch, sourceId: string, infos: PageGeometry[], mode: Mode) {
  need(['annotated', 'red'].includes(mode), displaySystemMessage('不支持的导出格式。'));
  validateBinding(batch, sourceId, infos);
  const remaining = batch.pages.filter((p) => !approved(p, batch));
  need(!remaining.length, t(`还有 ${remaining.length} 页未确认，请逐页确认后再导出。`, `Confirm the remaining ${remaining.length} page(s) to export.`));
  return structuredClone({
    id: batch.id,
    revision: batch.revision,
    maxScore: batch.maxScore,
    mode,
    pages: batch.setup?.scoringEnabled === false
      ? batch.pages.map((p) => ({ ...p, score: null, scoreSpot: null }))
      : batch.pages,
  });
}

export function sourceTitle(fileName: string) {
  return (
    fileName
      .replace(/\.pdf$/iu, '')
      .replace(/[/\\:*?"<>|\u0000-\u001f]/gu, '-')
      .slice(0, 90) || displaySystemMessage('批阅批次')
  );
}
export function displayAngle(p: SourcePage) {
  return (p.meta.rotate + p.angle) % 360;
}
export function displaySize(p: SourcePage) {
  const { width, height } = p.meta;
  return p.angle % 180 === 0 ? { width, height } : { width: height, height: width };
}
