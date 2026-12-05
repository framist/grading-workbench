import type { InkPlacement } from './inkLayout';
import type { AssistanceResult, Mark } from './provider-contract';
import type { Decision } from './types';
import { displaySystemMessage, getLocale, t } from './i18n.ts';

const reviewLabels = {
  normal: ['正常顺序', 'Normal priority'], review: ['建议优先复核', 'Prioritize review'],
  urgent: ['优先核对原页', 'Check original first'], ok: ['未见明显扫描异常', 'No obvious scan issues'],
  check: ['建议人工检查', 'Manual check recommended'], poor: ['疑似异常', 'Possible issue'],
  queued: ['排队中', 'Queued'], running: ['生成中', 'Generating'], ready: ['建议已生成', 'Suggestions ready'],
  failed: ['生成失败', 'Failed'], stale: ['建议已过时', 'Suggestions out of date'], cancelled: ['已取消', 'Cancelled'],
  adopted: ['已采用', 'Applied'], rejected: ['已退回', 'Rejected'], manual: ['人工处理', 'Reviewed manually'],
} as const;

export function reviewLabel(key: keyof typeof reviewLabels) {
  const [chinese, english] = reviewLabels[key];
  return t(chinese, english);
}

export function priorityReason(result: AssistanceResult) {
  const reasons: string[] = [];
  if (result.scan.quality !== 'ok') {
    const warnings = result.scan.evidence.filter(e => ['疑似空白或过暗','检查对比度与页边','实体套印前建议核对','可能需要旋转','混合纸面尺寸'].includes(e.title));
    reasons.push(...(warnings.length ? warnings.map(e => localEvidenceText(e.detail)) : [t('扫描质量待核对','Check scan quality')]));
  }
  const offline = result.provider === 'offline-assistant-v1';
  if (!offline && result.ink.length)
    reasons.push(t(`本轮有 ${result.ink.length} 条纸面批注建议。`,`This review proposed ${result.ink.length} annotations.`));
  if (offline && result.scan.quality === 'ok' && result.grade && result.grade.score <= 18)
    reasons.push(t(`样卷参考分为 ${result.grade.score}/25，需优先复核。`,`The sample score of ${result.grade.score}/25 calls for priority review.`));
  for (const note of result.notes) {
    if (note !== '内容来自合成预置证据。' && note !== 'The content comes from preset synthetic sample evidence.')
      reasons.push(localEvidenceText(note));
  }
  return reasons.length ? reasons.join('\n') : t('本轮标记为优先，未记录具体原因。','Flagged for priority review without a recorded reason.');
}

// Adoption stores the selected fields before any free-form teacher note.
export function decisionReason(decision: Decision) {
  const { reason, status } = decision;
  if (status === 'manual' && reason === '教师选择人工批阅')
    return t(reason, 'Teacher chose manual review');
  if (status !== 'adopted') return reason;
  const labels: Record<string, string> = { '转写': 'Transcript', '分数': 'Score', '落分位置': 'Score position', '验页提醒': 'Page-check reminder' };
  const colon = reason.indexOf('：');
  const fields = (colon === -1 ? reason : reason.slice(0, colon)).split('、');
  const translated = fields.map(field => {
    const count = /^(\d+) 条批注$/.exec(field)?.[1];
    return count ? count + (count === '1' ? ' annotation' : ' annotations') : labels[field];
  });
  if (translated.some(field => !field)) return reason;
  return t(reason, translated.join(', ') + (colon === -1 ? '' : ': ' + reason.slice(colon + 1)));
}

// Only local provider and layout messages belong here. Model and teacher text stays verbatim.
const localMessages = [
  ['本地验页已完成，请核对原页并定位批注。', 'Local page checks are complete. Verify the source page and place the annotations.'],
  ['合成样页方向已改变，暂不返回可能错位的内容建议。', 'The sample page has been rotated. Content suggestions were withheld to avoid misplaced marks.'],
  ['内容来自合成预置证据。', 'The content comes from preset synthetic sample evidence.'],
  ['当前批次任务与合成样页不匹配，请人工复核。', 'The batch task does not match the synthetic sample. Review the page manually.'],
  ['本批批阅要求已改变，请按当前要求复核原稿。', 'The review requirements have changed. Check the source against the current requirements.'],
  ['评分细则已变，请按当前批次规则人工评分。', 'The rubric has changed. Score this page manually using the current batch criteria.'],
  ['答题框内信号稀少', 'Little writing detected in the answer box'],
  ['扫描质量待核对', 'Check scan quality'],
] as const;

export function localEvidenceText(text: string) {
  const label = localMessages.find(([chinese, english]) => text === chinese || text === english);
  if (label) return t(label[0], label[1]);
  const dimensions = /^([\d.]+ × [\d.]+)( mm，包含 PDF 显示方向。尺寸不能识别原纸身份。)$/.exec(text);
  if (dimensions) return dimensions[1] + displaySystemMessage(dimensions[2]);
  const pixels = /^深墨覆盖 ([\d.]+)%，采样明暗差 (\d+)\/255，外沿深墨 ([\d.]+)%。不是 OCR、倾斜角或清晰度认证。$/.exec(text);
  if (pixels) return displaySystemMessage('深墨覆盖 ') + pixels[1] +
    displaySystemMessage('%，采样明暗差 ') + pixels[2] +
    displaySystemMessage('/255，外沿深墨 ') + pixels[3] +
    displaySystemMessage('%。不是 OCR、倾斜角或清晰度认证。');
  return displaySystemMessage(text);
}

export function correctionCaption(mark: Mark, fallback: string) {
  if (!mark.excerpt || !mark.label) return mark.excerpt || mark.label || fallback;
  if (mark.kind === 'caret') return t(`${mark.excerpt} · 补「${mark.label}」`, `${mark.excerpt} · insert “${mark.label}”`);
  if (mark.kind === 'refine' || mark.kind === 'underline') return mark.excerpt + ' → ' + mark.label;
  return mark.excerpt;
}

export function correctionPlacementHint(
  mark: Mark,
  placed: InkPlacement | undefined,
  status: 'pending' | 'unselected',
) {
  if (!mark.label || !(mark.kind === 'underline' || mark.kind === 'caret' || mark.kind === 'refine')) return '';
  const sides = {
    inline: t('原词所在行，就近落字', 'on the same line, at or beside the original word'),
    above: t('原词上方', 'above the original word'),
    below: t('原词下方', 'below the original word'),
    'left-margin': t('同一行左页边', 'in the left margin on the same line'),
    'right-margin': t('同一行右页边', 'in the right margin on the same line'),
    beside: t('原词旁', 'beside the original word'),
    'page-note': t('页内空白处', 'in open space on the page'),
  };
  const size = mark.labelLocation?.fontSize;
  if (placed?.privacyBlocked) return t('改词与隐私遮挡相交，仅在复核中显示。', 'This correction intersects a redaction and appears only in review.');
  if (placed?.teacherPlaced && placed.label && mark.teacherLabel) {
    const locale = getLocale();
    const percent = new Intl.NumberFormat(locale,{style:'percent',maximumFractionDigits:1});
    const x = percent.format(mark.teacherLabel.x), y = percent.format(mark.teacherLabel.y);
    const font = (placed.label.scale * 10).toLocaleString(locale,{maximumFractionDigits:3});
    return t(`教师已移动改词，中心距页左 ${x}、距页顶 ${y}，字号 ${font} 磅。`,
      `Teacher-placed label, centered ${x} from the left and ${y} from the top, at ${font} pt.`);
  }
  const missingPosition = mark.labelLocationIssue === 'not-proposed' ? t('AI 未提供改词位置。', 'The AI did not propose a label position. ')
    : mark.labelLocationIssue === 'invalid' ? t('AI 的位置无效。', 'The proposed position was invalid. ')
    : t('没有可用的 AI 改词位置。', 'No usable AI label position was recorded. ');
  if (placed?.label && placed.labelSide) {
    const side = sides[placed.labelSide];
    if (placed.labelSide === 'page-note') {
      const n = placed.paperNumber;
      return t(`纸面以页内引注 [${n}] 列出原词和改法。`,
        `Paper note [${n}] quotes the original wording and the correction.`);
    }
    return size ? t(`已按 AI 坐标落字，模型标为「${side}」，参考字号 ${size} 磅。`, `Drawn at the AI coordinates, marked “${side}” by the model (reference size ${size} pt).`)
      : t(`纸面改词在${side}。`, `On paper, the correction is ${side}.`);
  }
  if (placed?.reference) {
    const {number, side} = placed.reference;
    return t(`改词放不下。在${sides[side]}查找 [${number}]，对应此条复核。`,
      `There was no room for the correction. Find [${number}] ${sides[side]} to match this review item.`);
  }
  if (placed) {
    const symbolOnly = placed.stroke.length > 0;
    if (mark.labelLocation === null) return missingPosition+t('此建议仅在复核中显示。', 'The suggestion appears only in review.');
    if (mark.labelLocation) return t('原词位置或 AI 坐标未能核实，此建议仅在复核中显示。', 'The source word or AI coordinates could not be verified. This suggestion appears only in review.');
    return symbolOnly
      ? t('改词放不下，纸面仅画记号。', 'The correction did not fit safely. Only the proofreading mark appears on paper.')
      : t('原词旁放不下记号，此建议仅在复核中显示。', 'The mark could not fit safely near the word. The suggestion appears only in review.');
  }
  if (mark.labelLocation === undefined) return '';
  if (status === 'pending') return t('待核对卷面位置。', 'Paper placement has not been verified yet.');
  if (status === 'unselected' && mark.labelLocation) {
    const side = sides[mark.labelLocation.side];
    return size ? t(`模型建议放在${side}，参考字号 ${size} 磅，未在当前预览中核对。`, `The model proposed a label ${side} (reference size ${size} pt). It has not been checked in this preview.`)
      : t(`模型建议放在${side}，未在当前预览中核对。`, `The model proposed a label ${side}. It has not been checked in this preview.`);
  }
  return mark.labelLocation === null ? t('没有可用的改词位置。', 'No usable label position.') : '';
}
