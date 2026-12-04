import type { InkSuggestion, PendingInkSuggestion, ProofEdit, Region } from './provider-contract';

export function paperLabel(edit: ProofEdit, value: string): string {
  if (edit === 'delete') return '';
  const label = value.trim();
  // A long explanation belongs in review. Never print a truncated English correction.
  return !/[\r\n]/.test(label) && [...label].length <= 18 && label.split(/\s+/).length <= 3 ? label : '';
}

export function describeCorrection(p: PendingInkSuggestion) {
  const action = p.edit === 'note' ? '旁批 ' + p.substitution : p.edit === 'delete' ? '删除' :
    p.edit === 'insert-before' ? '前补 ' + p.substitution :
    p.edit === 'insert-after' ? '后补 ' + p.substitution :
    p.substitution;
  return ('转写第 ' + p.line + ' 行 · ' + p.quote + ' → ' + action + '。' + p.reason).slice(0, 300);
}

export function placeCorrection(suggestion: PendingInkSuggestion, target: Region): InkSuggestion {
  const { x, y, x2, y2 } = target;
  if (![x, y, x2, y2].every(n => Number.isFinite(n) && n >= 0 && n <= 1) || x >= x2 || y >= y2)
    throw new Error('请选择原词所在的字框。');
  const { edit, id, quote, substitution } = suggestion;
  const baseline = edit === 'delete' ? (y + y2) / 2 : y2;
  if (edit === 'note') throw new Error('旁批建议不生成纸面笔迹。');
  const reason = describeCorrection(suggestion);
  return {
    mark: {
      id, edit, kind: edit === 'delete' ? 'strike' : 'underline',
      x, x2, y: baseline, y2: baseline, target: { x, y, x2, y2 },
      label: paperLabel(edit, substitution), excerpt: quote, note: reason,
    },
    reason,
  };
}
