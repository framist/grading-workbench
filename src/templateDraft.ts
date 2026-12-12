import { t } from './i18n.ts';
import { CRITERIA, practiceTemplate, rubricMaximum } from './assistance.ts';
import { REAL_TASK } from './realSample.ts';
import { displaySize, FULL_PAGE } from './model.ts';
import type { Criterion, Region, ScanReport } from './provider-contract';
import type { Batch, Kind } from './types';

/** One purpose only: prepare the task, never grade the answer in this call. */
export interface TemplateSource {
  scoringEnabled?: boolean;
  crop: { image: string; region: Region; inputKey?: string } | null;
  materials: string;
  answerRegion: Region | null;
}

export interface TemplateDraft {
  title: string;
  prompt: string;
  reviewGuidance?: string;
  maximum: number | null;
  maximumEvidence?: string;
  criteria: Criterion[];
  answerRegion: Region | null;
  uncertainties: string[];
}

type Sample = { index: number; scan: ScanReport };

export function fixedTemplateDraft(kind: Kind, hasFixture = false, batchId?: string): TemplateDraft | null {
  if (kind === 'demo' || (kind === 'photo' && hasFixture)) {
    const { task, rubric } = kind === 'photo' ? { task: REAL_TASK, rubric: CRITERIA } : practiceTemplate(batchId);
    return {
      ...task,
      maximum: rubricMaximum(rubric),
      maximumEvidence: kind === 'photo' ? '实卷体验用练习细则' : '合成演示固定评分模板',
      criteria: structuredClone(rubric),
      answerRegion: { ...FULL_PAGE },
      uncertainties: [],
    };
  }
  if (kind === 'photo')
    return {
      title: '父亲与女儿 · 读后续写',
      prompt:
        '阅读原稿中父亲准备英语试题、女儿 Meghan 请他一起看窗外小鸟的故事，依照卷面印刷的两处段首续写。',
      maximum: null,
      criteria: [],
      reviewGuidance: '区分给定段首和学生续写。核对与原故事的衔接，保留有文本依据的不同续写。',
      answerRegion: { ...FULL_PAGE },
      uncertainties: [t('原稿未提供可核实的满分和评分细则，请补充评分依据。', 'The source provides no verifiable maximum score or rubric. Add the scoring basis.')],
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
  if (!batch.pages.length) throw new Error(t('这份作业没有页面，请重新导入。', 'There are no pages in this assignment. Import it again.'));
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
  if (!validIndex(batch, index)) throw new Error(t('找不到这张卷面，请重新选页。', 'Page not found. Select the page again.'));
  const warnings: string[] = [];
  const blank = !!scan && scan.inkCoverage < 0.002;
  const pageNumber = index + 1;
  if (blank) warnings.push(t(`第 ${pageNumber} 页像是空白页，可换页或使用教师资料。`, `Page ${pageNumber} appears blank. Choose a different page or use teacher materials.`));
  else if (scan?.quality === 'poor') warnings.push(t(`第 ${pageNumber} 页难以辨认，请核对题干或换页。`, `Page ${pageNumber} is difficult to read. Check the prompt or choose another page.`));
  if (
    scan?.rotationHint === 'check-quarter-turn' ||
    Math.abs(shape(batch, index) - paperShape(batch)) >= 0.08
  )
    warnings.push(t(`第 ${pageNumber} 页与典型页方向或比例不一致，请核对页向。`, `Page ${pageNumber} differs in orientation or proportions from the other pages. Check its orientation.`));
  return { blank, warnings };
}

export function wholePage(region: Region | null | undefined): boolean {
  return region?.x === 0 && region.y === 0 && region.x2 === 1 && region.y2 === 1;
}
export function validPageImage(image: unknown): image is string {
  return typeof image === 'string' && image.length <= 24 * 1024 * 1024 &&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(image);
}
export function validateTemplateSource(source: TemplateSource): void {
  if (!source || typeof source.materials !== 'string' || source.materials.length > 12000)
    throw new Error(t('教师资料需为不超过 12000 字的文字。', 'Teacher materials must be text of up to 12,000 characters.'));
  if (!source.crop && !source.materials.trim()) throw new Error(t('请预览一张完整卷页或填入教师资料。', 'Preview a full page or enter teacher materials.'));
  if (source.crop && (!wholePage(source.crop.region) || !validPageImage(source.crop.image)))
    throw new Error(t('请重新预览准备发送的整页图像。', 'Preview the full-page image again before sending.'));
  if (source.answerRegion && !wholePage(source.answerRegion))
    throw new Error(t('整页起草无需局部答题坐标，请重新预览。', 'Whole-page drafting does not use answer-area coordinates. Prepare a new page preview.'));
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(t('模型草案格式无效，可重试或手工填写。', 'The model draft has an invalid format. Retry or enter the task manually.'));
  return value as Record<string, unknown>;
}
function textField(value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit)
    throw new Error(t('模型草案文字格式或长度不合适，请重试。', 'The model draft contains invalid text or exceeds the length limit. Try again.'));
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
  const reviewGuidance = textField(data.reviewGuidance, 1500);
  let prompt = textField(data.prompt, 4000);
  const evidence = textField(data.maximumEvidence, 250);
  if (
    !Array.isArray(data.uncertainties) ||
    data.uncertainties.length > 12 ||
    !Array.isArray(data.criteria) ||
    data.criteria.length > 10
  )
    throw new Error(t('草案的分项或待核清单格式无效，请重试。', 'The draft contains invalid rubric criteria or uncertainties. Try again.'));
  const warnings = data.uncertainties.map((s) => textField(s, 350)).filter(Boolean);
  if (!source.crop && prompt && !comparable(source.materials).includes(comparable(prompt))) {
    prompt = '';
    warnings.push(t('题干与教师资料无法对应，请补充原题。', 'The prompt could not be matched to the teacher materials. Add the original task.'));
  }
  if (!prompt) warnings.push(t('题干待补，请提供可辨认的题干或教师资料。', 'The prompt is missing. Provide a legible prompt or teacher materials.'));

  if (data.maximum === undefined) throw new Error(t('模型草案缺少满分字段，请重试。', 'The model draft omitted the maximum score field. Try again.'));
  const points = integerPoints(data.maximum);
  const maximum =
    points >= 1 && points <= 150 && evidenceForMaximum(evidence, points, source) ? points : null;
  if (source.scoringEnabled !== false && maximum === null) warnings.push(t('满分待补，请核对原题中的评分依据。', 'The maximum score is missing. Check the scoring information on the original task.'));

  const criteria: Criterion[] = [];
  if (prompt && maximum !== null) {
    const labels = new Set<string>();
    for (const raw of data.criteria) {
      const c = record(raw),
        label = textField(c.label, 40),
        guidance = textField(c.guidance, 350);
      const weight = integerPoints(c.weight);
      if (!label || !guidance || labels.has(comparable(label)) || !(weight > 0 && weight <= maximum))
        throw new Error(t('评分分项名称、权重或说明无效，请重试或手工调整。', 'A rubric criterion has an invalid name, weight, or explanation. Retry or edit it manually.'));
      labels.add(comparable(label));
      criteria.push({ id: 'axis-' + (criteria.length + 1), label, weight, guidance });
    }
    if (criteria.length && criteria.reduce((sum, c) => sum + c.weight, 0) !== maximum)
      throw new Error(t('分项权重合计与满分不一致，请重试或手工调整。', 'The criterion weights do not add up to the maximum score. Retry or edit them manually.'));
    if (!criteria.length) warnings.push(t('评分细则待补。', 'Rubric criteria are missing.'));
  }
  return {
    title,
    prompt,
    reviewGuidance: prompt ? reviewGuidance : '',
    maximum,
    maximumEvidence: maximum === null ? '' : evidence,
    criteria,
    answerRegion: { ...FULL_PAGE },
    uncertainties: [...new Set(warnings)],
  };
}
