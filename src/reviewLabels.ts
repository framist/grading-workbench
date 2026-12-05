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

export function correctionPlacementHint(mark: Mark, placed?: InkPlacement, showDetails = false) {
  if (!mark.label || !placed || !['underline', 'caret', 'refine'].includes(mark.kind)) return '';
  if (placed.privacyBlocked) return t('遮挡区内的改词仅在复核中显示。', 'Redacted correction · review only');
  if (placed.reference) {
    const {number, side} = placed.reference;
    return side === 'left-margin' ? t(`见左页边 [${number}]`, `See [${number}] in the left margin`)
      : t(`见右页边 [${number}]`, `See [${number}] in the right margin`);
  }
  if (!placed.label) {
    if (placed.stroke.length) return t('纸面仅有校对符号，改词未落纸。', 'Only the proofreading mark fits on the page.');
    return t('改词未落纸，仅在复核中显示。', 'Correction appears only in review.');
  }
  if (placed.labelSide === 'page-note') return t(`见卷面引注 [${placed.paperNumber}]`, `See note [${placed.paperNumber}] on the page`);
  if (!showDetails) return '';
  const size = (placed.label.scale * 10).toLocaleString(getLocale(), {maximumFractionDigits: 1});
  if (placed.teacherPlaced) return t(`手动定位 · ${size} 磅`, `Manually positioned · ${size} pt`);
  const sides = {
    inline: t('原词所在行', 'Same line'),
    above: t('原词上方', 'Above the word'),
    below: t('原词下方', 'Below the word'),
    'left-margin': t('左页边', 'Left margin'),
    'right-margin': t('右页边', 'Right margin'),
    beside: t('原词旁', 'Beside the word'),
  };
  const side = placed.labelSide && sides[placed.labelSide];
  return [side, t(`${size} 磅`, `${size} pt`)].filter(Boolean).join(' · ');
}
