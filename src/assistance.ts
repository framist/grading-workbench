import type {
  AssistanceRequest,
  AssistanceResult,
  Basis,
  Criterion,
  PageGeometry,
  PendingInkSuggestion,
  Region,
} from './provider-contract';
import type {
  Batch,
  Decision,
  Disposition,
  Job,
  JobStatus,
  Kind,
  Page,
  Point,
  ReviewOptions,
  Selections,
  SetupInput,
} from './types';
import type { SourceBatch } from './model.ts';
type ValidationRequest = Pick<AssistanceRequest, 'basis' | 'kind' | 'setup' | 'maxScore'>;
import { approved, changePage, displayAngle, displaySize, markOk, proofEdits, scoreOk, targetOk } from './model.ts';
import { placeCorrection } from './proofEdits.ts';

export const DEMO_TASK = {
  title: 'A Place to Learn',
  prompt:
    'Read the garden passage, then continue the story in about 150 words. Begin the first paragraph with “On Friday, the rain finally stopped.” and the second with “When I came back on Monday, the small things looked different.” Keep the narrator’s perspective and build on the events in the passage.\n\nThe school garden was no bigger than our classroom. From the gate I could see two wooden beds, a row of metal pails and a crooked sign. I had walked past the sign almost every day. Until that term, I had never thought to open the gate.\n\nOne afternoon someone taped a list of small jobs to the library door. I always did projects that had clear instructions, and I hoped looking after plants would be the same. I took the last pencil on the ledge and wrote my initials beside the garden.\n\nThe first week, I filled a notebook with neat measurements. On Monday I counted six leaves on a bean plant. On Wednesday there were still six. I put a little star beside the number because I was sure the next count would be different.\n\nThen it rained for three days. The path disappeared under a shallow brown puddle. I wanted to start again with new seeds, but the caretaker shook his head. “Before you change anything,” he said, “look closely at what you already have.”\n\nI slid my notebook into a pocket. Along the edge of the nearest bed I saw signs of several people’s work: a wooden label, a dry patch under a leaf and half a row of shallow holes. I wondered what the other volunteers had noticed, and whether they had written it down.',
};
export const DEMO_REGION = { x: 0.073, y: 0.42, x2: 0.931, y2: 0.917 };
export const DEFAULT_REGION = { x: 0.08, y: 0.2, x2: 0.92, y2: 0.85 };
export const CRITERIA = [
  {
    id: 'task',
    label: '内容与任务',
    weight: 10,
    guidance: '接续阅读材料与两段给定首句，保留人物视角，写成完整故事。',
  },
  {
    id: 'structure',
    label: '组织与衔接',
    weight: 5,
    guidance: '段落和叙事顺序清晰，前文线索与续写自然衔接。',
  },
  {
    id: 'accuracy',
    label: '语言准确',
    weight: 7,
    guidance: '关注时态、主谓一致、指代和可定位的语法错误；避免同错重复扣分。',
  },
  {
    id: 'expression',
    label: '表达与可读性',
    weight: 3,
    guidance: '措辞明确、连贯易读；仅按本次标准评价书写。',
  },
];
const ALLOWED_ANGLES = [0, 90, 180, 270];
const PRIORITIES = ['normal', 'review', 'urgent'];
const JOB_STATES = ['queued', 'running', 'ready', 'failed', 'stale', 'cancelled'];
const DISPOSITIONS = ['adopted', 'rejected', 'manual'];
const snap = <T>(value: T): T => structuredClone(value);
const trimmed = (x: unknown) => String(x ?? '').trim();
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const inside = (n: unknown): n is number => finite(n) && n >= 0 && n <= 1;
const validText = (s: unknown, length: number): s is string =>
  typeof s === 'string' && s.length <= length;
function need(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const round = (n: number) => Math.round(n * 10000) / 10000;
export const regionOk = (r: Region | null | undefined): r is Region =>
  !!r && [r.x, r.y, r.x2, r.y2].every(inside) && r.x2 - r.x >= 0.2 && r.y2 - r.y >= 0.2;
const spotOk = (s: Point) => s && inside(s.x) && inside(s.y) && s.x <= 0.88 && s.y <= 0.95;
export function wordTargetOk(r: Region, crop: Region) {
  return targetOk(r) && r.x >= crop.x && r.y >= crop.y && r.x2 <= crop.x2 && r.y2 <= crop.y2 &&
    r.x2 - r.x >= .001 && r.y2 - r.y >= .001 &&
    r.x2 - r.x <= (crop.x2 - crop.x) * .7 && r.y2 - r.y <= (crop.y2 - crop.y) * .14;
}
function feedbackOk(n: PendingInkSuggestion) {
  return n && proofEdits.includes(n.edit) && Number.isInteger(n.line) && n.line >= 1 && n.line <= 8000 &&
    validText(n.id, 160) && !!n.id && validText(n.quote, 140) && !!n.quote.trim() &&
    validText(n.substitution, 120) && validText(n.reason, 300) && !!n.reason.trim() &&
    validText(n.locationReason, 350);
}
const geometryOk = (g: PageGeometry) =>
  g &&
  finite(g.width) &&
  finite(g.height) &&
  g.width >= 60 &&
  g.width <= 2000 &&
  g.height >= 60 &&
  g.height <= 2000 &&
  ALLOWED_ANGLES.includes(g.rotate) &&
  typeof g.printSafe === 'boolean';
const sameGeo = (a: PageGeometry, b: PageGeometry) =>
  geometryOk(a) &&
  geometryOk(b) &&
  a.width === b.width &&
  a.height === b.height &&
  a.rotate === b.rotate &&
  a.printSafe === b.printSafe;
const blankPageAid = () => ({ job: null, decision: null, transcript: '', criterionScores: null });
const BASE_TOTAL = 25;

/** Scale exact default rubric weights to any supported integer total without drift. */
export function suggestedRubric(max: number, title = '', prompt = '') {
  need(Number.isInteger(max) && max >= 1 && max <= 150, '满分须为 1–150 的整数。');
  const exact = CRITERIA.map((x) => (max * x.weight) / BASE_TOTAL),
    weights = exact.map(Math.floor);
  let rest = max - weights.reduce((a, b) => a + b, 0);
  const order = weights
    .map((_, i) => i)
    .sort((a, b) => exact[b] - weights[b] - (exact[a] - weights[a]) || a - b);
  for (const i of order) {
    if (rest-- <= 0) break;
    weights[i]++;
  }
  const words = (title + ' ' + prompt).toLowerCase(),
    continuation = /续写|(?:continue|complete|finish) (?:the |this )?story\b|story continuation\b/.test(words),
    report = /report|survey|data|图表|调查/.test(words);
  const opinion = /opinion|agree|argument|whether|观点|议论/.test(words);
  return CRITERIA.map((x, i) => ({
    ...x,
    weight: weights[i],
    guidance:
      i !== 0 || continuation
        ? x.guidance
        : report
          ? '回应题目、准确说明数据或事实，并总结可支持的结论。'
          : opinion
            ? '提出明确观点，用合适理由或例子支撑，回应题干中的限制。'
            : /story|learn|describe|experience|故事|经历|描写/.test(words)
              ? x.guidance
              : '覆盖题干要求和关键信息，例子或论据与中心一致。',
  }));
}

export function suggestSetup({
  kind,
  maxScore,
  title = '',
  prompt = '',
  localRegion = null,
}: {
  kind: Kind;
  maxScore: number;
  title?: string;
  prompt?: string;
  localRegion?: Region | null;
}): SetupInput {
  const demoTask = kind === 'demo' && !trimmed(title) && !trimmed(prompt);
  const task = demoTask
    ? snap(DEMO_TASK)
    : {
        title: trimmed(title) || '本次英语作文',
        prompt: trimmed(prompt) || '请录入本次考试的完整英文题干、字数要求与需要覆盖的要点。',
      };
  return {
    task,
    rubric: demoTask
      ? suggestedRubric(maxScore, 'story')
      : suggestedRubric(maxScore, task.title, task.prompt),
    region: snap(regionOk(localRegion) ? localRegion : kind === 'demo' ? DEMO_REGION : DEFAULT_REGION),
  };
}

export function withAssist(batch: SourceBatch | Batch): Batch {
  if ('setup' in batch && batch.setup) return batch;
  // v0 browser data remains teacher-owned and keeps its existing approvals.
  return {
    ...batch,
    setup: {
      ...suggestSetup({ kind: batch.kind, maxScore: batch.maxScore }),
      ...(batch.kind === 'demo' ? {} : { task: { title: '', prompt: '' } }),
      revision: 0,
      confirmed: false,
      legacy: true,
    },
    pages: batch.pages.map((p) => ({ ...p, aid: blankPageAid() })),
  };
}
export function assistedNew(batch: SourceBatch): Batch {
  const b = withAssist(batch);
  return { ...b, setup: { ...b.setup, legacy: false } };
}
export function checkSetup<T extends SetupInput>(value: T, maxScore: number, { draft = false } = {}) {
  need(
    value && value.task && validText(value.task.title, 120) && validText(value.task.prompt, 4000),
    '题名或题干过长。',
  );
  if (!draft)
    need(
      trimmed(value.task.title) &&
        trimmed(value.task.prompt) &&
        !value.task.prompt.startsWith('请录入本次考试的完整英文题干'),
      '请提供真实题名和完整题干，不能把占位提示当题目确认。',
    );
  need(value.scoringEnabled === undefined || typeof value.scoringEnabled === 'boolean', '批次评分设置无效。');
  need(regionOk(value.region), '答题框须在纸面内，宽和高至少各占 20%。');
  if (value.scoringEnabled === false && Array.isArray(value.rubric) && !value.rubric.length) return value;
  need(
    Array.isArray(value.rubric) &&
      value.rubric.length >= 1 &&
      value.rubric.length <= 10 &&
      new Set(value.rubric.map((r) => r?.id)).size === value.rubric.length,
    '评分维度重复或数量不合适。',
  );
  for (const c of value.rubric)
    need(
      c &&
        validText(c.id, 65) &&
        !!c.id &&
        validText(c.label, 40) &&
        !!trimmed(c.label) &&
        Number.isInteger(c.weight) &&
        c.weight >= 0 &&
        c.weight <= maxScore &&
        validText(c.guidance, 350),
      '评分维度的名称、分值或说明无效。',
    );
  need(value.rubric.reduce((a, c) => a + c.weight, 0) === maxScore, '分项满分之和必须等于批次满分。');
  return value;
}
export function reviseSetup(b: Batch, value: SetupInput, maxScore = b.maxScore): Batch {
  need(Number.isInteger(maxScore) && maxScore >= 1 && maxScore <= 150, '满分须为 1–150 的整数。');
  const scoringEnabled = value.scoringEnabled ?? b.setup.scoringEnabled ?? true;
  checkSetup({ ...value, scoringEnabled }, maxScore);
  const previous = { task: b.setup.task, rubric: b.setup.rubric, region: b.setup.region };
  const next = { task: value.task, rubric: value.rubric, region: value.region };
  const sameSetup = maxScore === b.maxScore && JSON.stringify(previous) === JSON.stringify(next);
  const sameMode = (b.setup.scoringEnabled !== false) === scoringEnabled;
  if (b.setup.confirmed && sameMode && sameSetup) return b;
  return {
    ...b,
    revision: b.revision + 1,
    maxScore,
    setup: {
      scoringEnabled,
      task: snap(value.task),
      rubric: snap(value.rubric),
      region: snap(value.region),
      confirmed: true,
      legacy: false,
      revision: b.setup.revision + 1,
    },
    runs: b.runs?.map((run) =>
      run.status === 'running' || run.status === 'queued' ? { ...run, status: 'cancelled' } : run,
    ),
    pages: b.pages.map((p) => ({
      ...p,
      revision: p.revision + 1,
      approvedRevision: null,
      checked: false,
      score: p.score !== null && p.score > maxScore ? null : p.score,
      aid: {
        ...p.aid,
        criterionScores: sameSetup ? p.aid.criterionScores : null,
        decision: null,
        job: p.aid?.job
          ? { ...p.aid.job, status: 'stale', result: null, error: '考试任务或模板已更新，请重新生成。' }
          : null,
      },
    })),
  };
}
export function changeMeta(b: Batch, index: number, patch: Partial<Page['aid']>): Batch {
  const p = b.pages[index];
  need(p?.aid, '找不到该页助手记录。');
  const pages = b.pages.slice();
  pages[index] = { ...p, aid: { ...p.aid, ...patch } };
  return { ...b, pages, revision: b.revision + 1 };
}
export function markedChange(b: Batch, index: number, patch: Partial<Page>): Batch {
  const p = b.pages[index];
  if (b.setup.scoringEnabled === false && ('score' in patch || 'scoreSpot' in patch))
    throw new Error('本批次已关闭评分。');
  const manualScore = Object.hasOwn(patch, 'score') && patch.score !== p.score;
  if (!manualScore) return changePage(b, index, patch);
  return changePage(b, index, {
    ...patch,
    aid: { ...p.aid, criterionScores: null, scoreOrigin: 'teacher' },
  });
}
export function basisFor(b: Batch, index: number, attemptId: string): Basis {
  const p = b.pages[index];
  need(p && b.setup?.confirmed, '请先确认任务、评分细则及模板。');
  return {
    batchId: b.id,
    pageId: p.id,
    sourceIndex: index,
    contextRevision: b.setup.revision,
    pageRevision: p.revision,
    angle: displayAngle(p),
    geometry: snap(p.meta),
    attemptId,
  };
}
export function basisEqual(a: Basis | null, b: Basis | null) {
  return (
    !!a &&
    !!b &&
    (
      [
        'batchId',
        'pageId',
        'sourceIndex',
        'contextRevision',
        'pageRevision',
        'angle',
        'attemptId',
      ] as const
    ).every((k) => a[k] === b[k]) &&
    sameGeo(a.geometry, b.geometry)
  );
}
export function basisCurrent(batch: Batch | null, basis: Basis) {
  return (
    !!batch?.setup?.confirmed &&
    basisEqual(
      basis,
      batch.pages[basis?.sourceIndex] ? basisFor(batch, basis.sourceIndex, basis.attemptId) : null,
    )
  );
}
export function setJob(
  b: Batch,
  index: number,
  basis: Basis,
  status: JobStatus,
  { result = null, error = '' }: { result?: AssistanceResult | null; error?: string } = {},
): Batch {
  need(JOB_STATES.includes(status), '无效任务状态。');
  const old = b.pages[index]?.aid?.job;
  if (status === 'queued') {
    need(basisCurrent(b, basis), '当前页已变更，不能排队。');
  } else if (!old || !basisEqual(old.basis, basis)) return b;
  if (['ready', 'running'].includes(status) && !basisCurrent(b, basis)) {
    status = 'stale';
    result = null;
    error = '该页在等待时被编辑，未覆盖新的教师版本。';
  }
  return changeMeta(b, index, {
    job: {
      basis: snap(basis),
      status,
      error: trimmed(error).slice(0, 240),
      result: result ? snap(result) : null,
    },
  });
}
export function jobDisplay(batch: Batch, index: number): Job | null {
  const p = batch.pages[index],
    j = p?.aid?.job;
  if (!j) return null;
  if (!basisCurrent(batch, j.basis) && !(p.aid.decision?.attemptId === j.basis.attemptId))
    return { ...j, status: 'stale', error: '配置、几何或教师记录已更新，生成新建议后再采用。' };
  return j;
}
function contextDecision(b: Batch, p: Page) {
  return p.aid?.decision?.contextRevision === b.setup.revision ? p.aid.decision : null;
}
export function gateMessage(b: Batch, p: Page, queueActive = false) {
  if (b.setup?.legacy && !b.setup.confirmed) return '';
  if (!b.setup?.confirmed) return '先在「任务与模板」确认任务与答题框。';
  const j = jobDisplay(b, p.sourceIndex);
  if (!contextDecision(b, p))
    return queueActive && ['queued', 'running'].includes(j?.status ?? '')
      ? '本页建议仍在生成中。可以等候，也可选择保留人工批阅。'
      : '先在「AI 助手」采用、退回，或明确选择人工批阅。';
  return '';
}
export function onlyUnreviewed(b: Batch) {
  return b.pages
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => !approved(p, b))
    .map(({ i }) => i);
}
const labelDecision = (
  status: Disposition,
  result: AssistanceResult | null,
  reason: string,
  setup: Batch['setup'],
): Decision => ({
  status,
  attemptId: result?.basis.attemptId ?? null,
  contextRevision: setup.revision,
  reason: trimmed(reason).slice(0, 300),
});

export function decide(
  b: Batch,
  index: number,
  status: Disposition,
  options: ReviewOptions = {},
): Batch {
  const next = applyDecision(b, index, status, options);
  const decision = next.pages[index].aid.decision;
  if (!decision?.attemptId || !next.runs?.length) return next;
  return {
    ...next,
    runs: next.runs.map((r) => (r.basis.attemptId === decision.attemptId ? { ...r, decision } : r)),
  };
}
function applyDecision(
  b: Batch,
  index: number,
  status: Disposition,
  { reason = '', selections }: ReviewOptions = {},
): Batch {
  const p = b.pages[index];
  need(b.setup?.confirmed, '请先确认任务、评分细则及模板。');
  need(p?.aid && DISPOSITIONS.includes(status), '无法登记本页复核决定。');
  need(!approved(p, b), '本页已确认；先修改教师记录使确认失效，再处理新建议。');
  if (status === 'manual') {
    need(validText(reason, 300) && !!trimmed(reason), '请填写人工处理原因。');
    return changePage(b, index, {
      aid: {
        ...p.aid,
        decision: labelDecision(
          status,
          p.aid.job?.status === 'ready' && basisCurrent(b, p.aid.job.basis) ? p.aid.job.result : null,
          reason,
          b.setup,
        ),
      },
    });
  }
  const job = p.aid.job;
  need(job?.status === 'ready' && basisCurrent(b, job.basis), '建议已过时；请重新生成。');
  const result = job.result;
  need(result, '建议未完成。');
  validateResult(result, { basis: job.basis, kind: b.kind, maxScore: b.maxScore, setup: b.setup });
  if (status === 'rejected') {
    need(validText(reason, 300) && !!trimmed(reason), '请给出退回依据。');
    return changePage(b, index, {
      aid: { ...p.aid, decision: labelDecision(status, result, reason, b.setup) },
    });
  }
  const s: Partial<Selections> = selections ?? {};
  const selectedInk = Array.isArray(s.ink) ? s.ink : [];
  const placements = s.placements ?? [];
  const sidebar = s.feedbackIds ?? [];
  const pending = new Map(result.pendingInk?.map((item) => [item.id, item]));
  const used = new Set([...p.marks.map((m) => m.id), ...(p.aid.feedback ?? []).map((n) => n.id)]);
  need(Array.isArray(placements) && Array.isArray(sidebar), '旁批选择格式无效。');
  for (const id of [...placements.map((v) => v?.id), ...sidebar]) {
    need(pending.has(id) && !used.has(id), '旁批不存在、已采用或重复选择。');
    used.add(id);
  }
  const fields = [];
  const patch: Partial<Page> & Pick<Page, 'aid'> = { aid: { ...p.aid, decision: null } };
  if (s.transcript) {
    need(
      result.transcript &&
        !p.aid.transcript &&
        validText(s.transcriptText, 8000) &&
        trimmed(s.transcriptText),
      '没有可采用的新转写，或本页已有教师转写。',
    );
    patch.aid.transcript = s.transcriptText;
    fields.push('转写');
  }
  if (s.score && b.setup.scoringEnabled !== false) {
    need(
      result.grade && p.score === null && scoreOk(s.scoreValue, b.maxScore),
      '没有可采用的新分数，或本页已有教师评分。',
    );
    need(!result.readingChecks?.length || (s.score === true && s.scoreReadingChecked === true),
      '请先对照原稿核对待核词及本次评分。');
    patch.score = s.scoreValue;
    patch.aid.scoreOrigin =
      s.scoreValue !== result.grade.score
        ? 'teacher'
        : result.provider === 'offline-assistant-v1'
          ? 'preset'
          : 'model';
    patch.aid.criterionScores =
      s.scoreValue === result.grade.score ? snap(result.grade.breakdown) : null;
    if (result.scoreSpot && !p.scoreSpot && s.scoreSpot) patch.scoreSpot = snap(result.scoreSpot);
    fields.push('分数');
  }
  if (selectedInk.length || placements.length) {
    need(
      new Set(selectedInk).size === selectedInk.length &&
        selectedInk.every((id) => typeof id === 'string' && result.ink.some((e) => e.mark.id === id)),
      '选择了无效批注。',
    );
    // Appended suggestions cannot replace or stack on the same existing ink id.
    const taken = result.ink.filter((e) => selectedInk.includes(e.mark.id) && !used.has(e.mark.id));
    for (const { id, target } of placements) {
      const item = pending.get(id)!;
      need(item.edit !== 'note' && wordTargetOk(target, b.setup.region), '请在答题裁片内框选原词。');
      taken.push(placeCorrection(item, target));
    }
    need(
      taken.length === selectedInk.length + placements.length && p.marks.length + taken.length <= 100,
      '纸面已有对应批注，或超过 100 条。',
    );
    patch.marks = [...p.marks, ...taken.map((e) => snap(e.mark))];
    fields.push(`${taken.length} 条批注`);
  }
  if (sidebar.length) {
    const saved = p.aid.feedback ?? [];
    need(saved.length + sidebar.length <= 100, '本页旁批已达上限。');
    patch.aid.feedback = [...saved, ...sidebar.map((id) => snap(pending.get(id)!))];
    fields.push(`${sidebar.length} 条旁批`);
  }
  const intakeOnly = s.intake === true;
  if (intakeOnly) fields.push('验页提醒');
  need(fields.length > 0, '至少选择一项建议。');
  patch.aid.decision = labelDecision(
    status,
    result,
    `${fields.join('、')}${trimmed(reason) ? '：' + trimmed(reason) : ''}`,
    b.setup,
  );
  if (selectedInk.length || placements.length || sidebar.length) {
    patch.aid.decision.proofReview = snap({ paper: selectedInk, placements, sidebar });
  }
  if (result.readingChecks?.length && typeof patch.score === 'number') {
    patch.aid.decision.scoreReadingReview = { checked: true, score: patch.score };
  }
  // Never set page identity/orientation confirmation, rotate, or approve while adopting.
  return changePage(b, index, patch);
}

const rubricById = (s: SetupInput): Record<string, Criterion> =>
  Object.fromEntries(s.rubric.map((x) => [x.id, x]));
export function validateResult(result: AssistanceResult, request: ValidationRequest) {
  const remote = ['openai-sol-v1', 'openai-responses-v2'].includes(result?.provider);
  need(
    result?.version === 1 &&
      (remote || result.provider === 'offline-assistant-v1') &&
      basisEqual(result.basis, request?.basis),
    '助手结果与任务、来源页或修订版本不符。',
  );
  if (request.setup.scoringEnabled === false && (result.grade !== null || result.scoreSpot !== null))
    result = { ...result, grade: null, scoreSpot: null };
  const sc = result.scan;
  need(
    sc &&
      finite(sc.width) &&
      finite(sc.height) &&
      [sc.inkCoverage, sc.borderInk].every(inside) &&
      finite(sc.contrast) &&
      sc.contrast >= 0 &&
      sc.contrast <= 255 &&
      sc.width >= 1 &&
      sc.width <= 2000 &&
      sc.height >= 1 &&
      sc.height <= 2000 &&
      ['none', 'check-quarter-turn', 'unknown'].includes(sc.rotationHint) &&
      ['ok', 'check', 'poor'].includes(sc.quality) &&
      (!sc.proposedRegion || regionOk(sc.proposedRegion)) &&
      Array.isArray(sc.evidence) &&
      sc.evidence.length <= 12 &&
      sc.evidence.every(
        (e) => e?.origin === 'local-geometry' && validText(e.title, 100) && validText(e.detail, 350),
      ),
    '扫描检测结果无效。',
  );
  need(
    Array.isArray(result.notes) &&
      result.notes.length <= 10 &&
      result.notes.every((n) => validText(n, 350)) &&
      PRIORITIES.includes(result.priority),
    '建议说明无效。',
  );
  need(
    result.readingChecks === undefined || (Array.isArray(result.readingChecks) &&
      result.readingChecks.length <= 40 && new Set(result.readingChecks).size === result.readingChecks.length &&
      result.readingChecks.every((word) => validText(word, 140) && !!word.trim())),
    '待核原词记录无效。',
  );
  need(
    result.transcript === null ||
      (((remote && result.transcript?.origin === 'model-crop') ||
        (!remote && request.kind === 'demo' && result.transcript?.origin === 'synthetic-fixture')) &&
        validText(result.transcript.text, 8000) &&
        validText(result.transcript.review, 350)),
    '非合成页返回了不支持的转写。',
  );
  need(
    Array.isArray(result.ink) &&
      result.ink.length <= 40 &&
      new Set(result.ink.map((e) => e?.mark?.id)).size === result.ink.length &&
      result.ink.every((e) => markOk(e.mark) && validText(e.reason, 350)) &&
      (remote || request.kind === 'demo' || !result.ink.length),
    '批注格式无效。',
  );
  need(
    result.pendingInk === undefined || (Array.isArray(result.pendingInk) &&
      result.pendingInk.length <= 40 && (remote || !result.pendingInk.length) &&
      result.pendingInk.every(feedbackOk) &&
      new Set([...result.pendingInk.map((v) => v.id), ...result.ink.map((v) => v.mark.id)]).size ===
        result.ink.length + result.pendingInk.length),
    '待核对旁批格式无效。',
  );
  need(
    result.scoreSpot === null || (request.kind === 'demo' && spotOk(result.scoreSpot)),
    '建议落分位置无效。',
  );
  if (result.grade !== null) {
    const ids = rubricById(request.setup);
    const v = result.grade;
    need(
      (remote || request.kind === 'demo') &&
        scoreOk(v?.score, request.maxScore) &&
        validText(v.review, 350) &&
        Array.isArray(v.breakdown) &&
        v.breakdown.length === request.setup.rubric.length &&
        new Set(v.breakdown.map((c) => c.id)).size === v.breakdown.length &&
        v.breakdown.every(
          (c) =>
            Object.hasOwn(ids, c.id) && scoreOk(c.points, ids[c.id].weight) && validText(c.reason, 350),
        ) &&
        v.breakdown.reduce((a, c) => a + c.points, 0) === v.score,
      '分项建议与评分细则不匹配。',
    );
  }
  return result;
}

export function checkStoredAssist(b: Batch) {
  const v = b?.setup;
  need(
    v &&
      Number.isInteger(v.revision) &&
      v.revision >= 0 &&
      typeof v.confirmed === 'boolean' &&
      typeof v.legacy === 'boolean',
    '找不到有效的批次模板数据。',
  );
  checkSetup(v, b.maxScore, { draft: !v.confirmed });
  for (const p of b.pages) {
    const aid = p.aid;
    need(aid && validText(aid.transcript, 8000), '教师转写记录格式无效。');
    need(aid.feedback === undefined || (Array.isArray(aid.feedback) && aid.feedback.length <= 100 &&
      aid.feedback.every(feedbackOk) && new Set(aid.feedback.map((item) => item.id)).size === aid.feedback.length),
      '教师旁批记录格式无效。');
    if (aid.decision)
      need(
        DISPOSITIONS.includes(aid.decision.status) &&
          Number.isInteger(aid.decision.contextRevision) &&
          aid.decision.contextRevision >= 0 &&
          aid.decision.contextRevision <= v.revision &&
          validText(aid.decision.reason, 300),
        '助手采纳记录格式无效。',
      );
    if (aid.job)
      need(
        aid.job.basis?.pageId === p.id &&
          aid.job.basis.sourceIndex === p.sourceIndex &&
          JOB_STATES.includes(aid.job.status) &&
          sameGeo(aid.job.basis.geometry, p.meta) &&
          validText(aid.job.error, 240),
        '助手队列记录格式无效。',
      );
  }
  return b;
}
export function batchReviewSummary(b: Batch) {
  const scores = (b.setup.scoringEnabled === false ? [] : b.pages)
    .map((p) => p.score)
    .filter((n): n is number => scoreOk(n, b.maxScore))
    .sort((a, c) => a - c);
  const middle = scores.length
    ? (scores[Math.floor((scores.length - 1) / 2)] + scores[Math.floor(scores.length / 2)]) / 2
    : null;
  const extremes =
    scores.length < 4
      ? []
      : b.pages
          .filter(
            (p) =>
              scoreOk(p.score, b.maxScore) &&
              Math.abs(middle! - p.score) >= Math.max(3, b.maxScore * 0.25),
          )
          .map((p) => p.sourceIndex);
  const base = displaySize(b.pages[0]);
  const mixed = b.pages
    .filter((p) => {
      const s = displaySize(p);
      return Math.abs(s.width - base.width) > 1.5 || Math.abs(s.height - base.height) > 1.5;
    })
    .map((p) => p.sourceIndex);
  return { median: middle, extremes, mixed };
}
