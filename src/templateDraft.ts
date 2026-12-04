import { CRITERIA, DEMO_REGION, DEMO_TASK, regionOk } from './assistance.ts';
import { displaySize } from './model.ts';
import type { Criterion, Region, ScanReport } from './provider-contract';
import type { Batch, Kind } from './types';

/** One purpose only: prepare the task, never grade the answer in this call. */
export interface TemplateSource {
  scoringEnabled?: boolean;
  crop: { image: string; region: Region } | null;
  materials: string;
  answerRegion: Region | null;
}

export interface TemplateDraft {
  title: string;
  prompt: string;
  maximum: number | null;
  maximumEvidence?: string;
  criteria: Criterion[];
  answerRegion: Region | null;
  uncertainties: string[];
}

type Sample = { index: number; scan: ScanReport };
const earlyAnswer = { x: 0.096, y: 0.45, x2: 0.945, y2: 0.945 };
const typicalAnswer = { x: 0.08, y: 0.45, x2: 0.92, y2: 0.93 };

export function fixedTemplateDraft(kind: Kind): TemplateDraft | null {
  if (kind === 'demo')
    return {
      ...DEMO_TASK,
      maximum: 25,
      maximumEvidence: '合成演示固定评分模板',
      criteria: structuredClone(CRITERIA),
      answerRegion: { ...DEMO_REGION },
      uncertainties: [],
    };
  if (kind === 'photo')
    return {
      title: '父亲与女儿 · 读后续写',
      prompt:
        '阅读原稿中父亲准备英语试题、女儿 Meghan 请他一起看窗外小鸟的故事，依照卷面印刷的两处段首续写。',
      maximum: null,
      criteria: [],
      answerRegion: { ...earlyAnswer },
      uncertainties: ['原稿未提供可核实的满分和评分细则，请补充评分依据。'],
    };
  return null;
}

function shape(batch: Batch, index: number) {
  const { width, height } = displaySize(batch.pages[index]);
  return Math.log(width / height);
}

// A minority of rotated or differently sized inserts should not define the typical page.
function paperShape(batch: Batch) {
  const ratios = batch.pages.map((_, i) => shape(batch, i)).sort((a, b) => a - b);
  return ratios[Math.floor((ratios.length - 1) / 2)];
}
const validIndex = (batch: Batch, index: number) =>
  Number.isInteger(index) && index >= 0 && index < batch.pages.length;

export function representativePageIndices(batch: Batch, current: number): number[] {
  if (!batch.pages.length) return [];
  const median = paperShape(batch);
  const typical = batch.pages.map((_, i) => i).filter((i) => Math.abs(shape(batch, i) - median) < 0.08);
  return [
    ...new Set([
      current,
      typical[0],
      typical[Math.floor(typical.length / 2)],
      typical[typical.length - 1],
    ]),
  ]
    .filter((i) => validIndex(batch, i))
    .slice(0, 3);
}

export function chooseTemplatePage(batch: Batch, samples: Sample[]): number {
  if (!batch.pages.length) throw new Error('批次没有页面。');
  const median = paperShape(batch);
  const score = ({ index, scan }: Sample) =>
    (scan.inkCoverage < 0.002 ? 100 : 0) +
    (scan.quality === 'poor' ? 20 : scan.quality === 'check' ? 2 : 0) +
    (scan.rotationHint === 'check-quarter-turn' ? 5 : 0) +
    (Math.abs(shape(batch, index) - median) >= 0.08 ? 8 : 0);
  return (
    samples.filter((s) => validIndex(batch, s.index)).sort((a, b) => score(a) - score(b))[0]?.index ??
    representativePageIndices(batch, 0)[0]
  );
}

export function localTemplatePlan(batch: Batch, index: number, scan?: ScanReport) {
  if (!validIndex(batch, index)) throw new Error('找不到这张卷面，请重新选页。');
  const warnings: string[] = [];
  const blank = !!scan && scan.inkCoverage < 0.002;
  const label = '第 ' + (index + 1) + ' 页';
  if (blank) warnings.push(label + '像是空白页，可换页或使用教师资料。');
  else if (scan?.quality === 'poor') warnings.push(label + '难以辨认，请核对题干或换页。');
  if (
    scan?.rotationHint === 'check-quarter-turn' ||
    Math.abs(shape(batch, index) - paperShape(batch)) >= 0.08
  )
    warnings.push(label + '与典型页方向或比例不一致，请核对页向。');
  const upright = batch.pages[index].angle === 0;
  const fixed = upright && fixedTemplateDraft(batch.kind);
  const found = scan?.proposedRegion;
  // A group of printed and handwritten lines can span the entire text body. Keep its
  // upper part for prompt selection and use the lower portion as an editable answer hint.
  const lower = found && { ...found, y: Math.max(found.y, 0.42) };
  const answerRegion =
    (fixed && fixed.answerRegion) || (lower && regionOk(lower) && !blank ? lower : { ...typicalAnswer });
  const promptRegion = {
    x: 0.075,
    y: 0.12,
    x2: 0.925,
    y2: Math.min(0.495, Math.max(0.19, answerRegion.y - 0.018)),
  };
  return { answerRegion, promptRegion, blank, warnings };
}

export function isPromptCrop(region: Region | null | undefined): region is Region {
  if (!region) return false;
  const { x, y, x2, y2 } = region,
    w = x2 - x,
    h = y2 - y;
  return (
    [x, y, x2, y2].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) &&
    w >= 0.08 &&
    h >= 0.03 &&
    w * h <= 0.45
  );
}

export function validateTemplateSource(source: TemplateSource): void {
  if (!source || typeof source.materials !== 'string' || source.materials.length > 12000)
    throw new Error('教师资料需为不超过 12000 字的文字。');
  if (!source.crop && !source.materials.trim()) throw new Error('请选取题干裁片或填入教师资料。');
  if (
    source.crop &&
    (!isPromptCrop(source.crop.region) ||
      typeof source.crop.image !== 'string' ||
      !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(source.crop.image))
  )
    throw new Error('请缩小题干框并重新预览裁片。');
  if (
    source.answerRegion &&
    (!regionOk(source.answerRegion) ||
      (source.answerRegion.x === 0 &&
        source.answerRegion.y === 0 &&
        source.answerRegion.x2 === 1 &&
        source.answerRegion.y2 === 1))
  )
    throw new Error('请核对答题框，避免包含整页。');
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('模型草案格式无效，可重试或手工填写。');
  return value as Record<string, unknown>;
}
function textField(value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit)
    throw new Error('模型草案文字格式或长度不合适，请重试。');
  return value.trim();
}
const comparable = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

function integerPoints(value: unknown) {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : NaN;
  if (typeof value !== 'string') return NaN;
  const normalized = value.normalize('NFKC').trim();
  const match = normalized.match(/^(\d{1,3})(?:\.0+)?\s*(?:分|points?|marks?)?$/i);
  return match ? Number(match[1]) : NaN;
}

function evidenceForMaximum(quote: string, maximum: number, source: TemplateSource) {
  if (!quote || (!source.crop && !comparable(source.materials).includes(comparable(quote))))
    return false;
  const normalized = quote.normalize('NFKC');
  const blankScoreField = /^得分[ \t]*\/[ \t]*(\d+)(?:[ \t]*分)?$/;
  const blankDenominator = blankScoreField.exec(normalized)?.[1];
  const scoreUnits = /(?:满分|总分)\s*[:为是]?\s*\d|\d+(?:\.0+)?\s*(?:分(?!钟)|points?\b|marks?\b)/i;
  if (/\/\s*[+\-−]?\s*\d/.test(normalized)) {
    if (blankDenominator !== String(maximum)) return false;
  } else if (!scoreUnits.test(normalized)) return false;
  if (/[-−]\s*\d|\d\s*%/.test(normalized)) return false;
  const numbers = normalized.match(/\d+(?:\.\d+)?/g) ?? [];
  if (!numbers.length || numbers.some((n) => Number(n) !== maximum)) return false;
  // If approved materials name competing maxima, a short model quotation cannot resolve them.
  const materials = source.materials.normalize('NFKC');
  const scoreFields = materials.split(/[\r\n;。]+/).map((line) => line.trim())
    .filter((line) => /^得分[ \t]*\//.test(line));
  if (scoreFields.some((line) => blankScoreField.exec(line)?.[1] !== String(maximum))) return false;
  // In text-only mode a substring of a larger field (e.g. a subscore) is not evidence.
  if (blankDenominator && !source.crop && !scoreFields.length) return false;
  const explicit = [
    ...materials.matchAll(
      /(?:满分|总分|maximum(?:\s+(?:score|marks?|points?))?|total\s+(?:score|marks?|points?))\s*(?:is|of|[:为是=])?\s*(\d+(?:\.\d+)?)(?![\d.]|\s*(?:words?|characters?|minutes?|字|词|分钟))/gi,
    ),
  ];
  return (
    explicit.every((match) => Number(match[1]) === maximum) &&
    !/\d+(?:\.\d+)?\s*(?:分|marks?|points?)?\s*(?:或(?:者)?|or|~|–|至|到)\s*\d+(?:\.\d+)?\s*(?:分|marks?|points?)/i.test(
      materials,
    )
  );
}

export function parseTemplateDraft(value: unknown, source: TemplateSource): TemplateDraft {
  const raw = record(value);
  const data = source.scoringEnabled === false
    ? { ...raw, maximum: null, maximumEvidence: '', criteria: [] }
    : raw;
  const title = textField(data.title, 120);
  let prompt = textField(data.prompt, 4000);
  const evidence = textField(data.maximumEvidence, 250);
  if (
    !Array.isArray(data.uncertainties) ||
    data.uncertainties.length > 12 ||
    !Array.isArray(data.criteria) ||
    data.criteria.length > 10
  )
    throw new Error('草案的分项或待核清单格式无效，请重试。');
  const warnings = data.uncertainties.map((s) => textField(s, 350)).filter(Boolean);
  if (!source.crop && prompt && !comparable(source.materials).includes(comparable(prompt))) {
    prompt = '';
    warnings.push('题干与教师资料无法对应，请补充原题。');
  }
  if (!prompt) warnings.push('题干待补，请提供可辨认的题干或教师资料。');

  if (data.maximum === undefined) throw new Error('模型草案缺少满分字段，请重试。');
  const points = integerPoints(data.maximum);
  const maximum =
    points >= 1 && points <= 150 && evidenceForMaximum(evidence, points, source) ? points : null;
  if (source.scoringEnabled !== false && maximum === null) warnings.push('满分待补，请核对原题中的评分依据。');

  const criteria: Criterion[] = [];
  if (prompt && maximum !== null) {
    const labels = new Set<string>();
    for (const raw of data.criteria) {
      const c = record(raw),
        label = textField(c.label, 40),
        guidance = textField(c.guidance, 350);
      const weight = integerPoints(c.weight);
      if (!label || !guidance || labels.has(comparable(label)) || !(weight > 0 && weight <= maximum))
        throw new Error('评分分项名称、权重或说明无效，请重试或手工调整。');
      labels.add(comparable(label));
      criteria.push({ id: 'axis-' + (criteria.length + 1), label, weight, guidance });
    }
    if (criteria.length && criteria.reduce((sum, c) => sum + c.weight, 0) !== maximum)
      throw new Error('分项权重合计与满分不一致，请重试或手工调整。');
    if (!criteria.length) warnings.push('评分细则待补。');
  }
  if (
    data.answerRegionCandidate !== null &&
    (data.answerRegionCandidate !== 'local' || !source.answerRegion || !regionOk(source.answerRegion))
  )
    throw new Error('答题区域候选无法对应预览中的纸面坐标，请重新选择。');
  const answerRegion =
    data.answerRegionCandidate === 'local' && source.answerRegion ? { ...source.answerRegion } : null;
  if (!answerRegion) warnings.push('答题区域请在原卷上核对。');
  return {
    title,
    prompt,
    maximum,
    maximumEvidence: maximum === null ? '' : evidence,
    criteria,
    answerRegion,
    uncertainties: [...new Set(warnings)],
  };
}
