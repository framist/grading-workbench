import type { Decision } from './types';
import { displaySystemMessage, t } from './i18n';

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
  ['无安全空位，仅在复核中显示', 'No clear space. Shown in review only'],
  ['纸面仅画记号，改词见复核', 'Mark only. See the correction in review'],
  ['改词在同一行页边', 'Correction in the margin on the same line'],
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
