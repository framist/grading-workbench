import { t } from './i18n';
import { MAX_REVIEW_PARALLELISM } from './reviewQueue';

export function ParallelismSelect({ pages, value, onChange }: {
  pages: number;
  value: number;
  onChange: (value: number) => void;
}) {
  const limit = Math.min(pages, MAX_REVIEW_PARALLELISM);
  if (limit < 2) return null;
  return (
    <label className="parallelism-field">
      {t('并行页数', 'Pages in parallel')}
      <select value={Math.min(value, limit)} onChange={e => onChange(Number(e.currentTarget.value))}>
        {Array.from({length: limit}, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
      </select>
    </label>
  );
}
