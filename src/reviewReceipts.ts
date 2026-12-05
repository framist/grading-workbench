import { formatUSD, type Usage } from './billing.ts';
import { t } from './i18n.ts';
import type { VisualReview } from './types';

// Each call has its own pricing tier and long-context threshold. Add receipt amounts
// after pricing the individual requests, and distinguish incomplete totals.
export function reviewTotals(initial: Usage | null | undefined, passes: VisualReview[]) {
  const calls = [initial,...passes.filter(pass => pass.sent).map(pass => pass.usage)];
  const known = calls.filter((usage): usage is Usage => !!usage);
  const priced = known.flatMap(u => u.estimate ? [u.estimate.nanoUSD] : []);
  const sum = priced.reduce((total,n) => total+n,0);
  return {
    input:known.reduce((n,u) => n+u.input,0), output:known.reduce((n,u) => n+u.output,0),
    receipts:known.length, calls:calls.length, priced:priced.length, nanoUSD:sum,
    cost:priced.length ? formatUSD(sum) + (priced.length < calls.length ? '+' : '') : '$—',
  };
}

export function visualReviewStatus(pass: VisualReview) {
  switch (pass.status) {
    case 'preparing': return t('正在绘制批注整页','Rendering annotated page');
    case 'sent': return t('等待复核结果','Awaiting visual review');
    case 'changed': return t('已修改批注','Annotations revised');
    case 'unchanged': return t('已复核，无需修改','Reviewed, no changes needed');
    case 'failed': return t('复核失败','Visual review failed');
    case 'cancelled': return t('复核已取消','Visual review canceled');
  }
}
