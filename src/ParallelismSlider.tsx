import { t } from './i18n';
import { MAX_REVIEW_PARALLELISM } from './reviewQueue';
import { NumberSlider } from './NumberSlider';

export function ParallelismSlider({ pages, value, onChange }: {
  pages: number;
  value: number;
  onChange: (value: number) => void;
}) {
  const limit = Math.min(pages, MAX_REVIEW_PARALLELISM);
  if (limit < 2) return null;
  return <div className="parallelism-field"><NumberSlider label={t('同时批阅的页数', 'Pages graded at once')}
    min={1} max={limit} value={Math.min(value, limit)} onChange={onChange} /></div>;
}
