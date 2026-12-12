import { getLocale, t } from './i18n';
import { Check, ChevronDown, Clock3, FileStack, ListOrdered, Send, Square, Waves, X } from 'lucide-react';
import { amountLabel } from './billing';
import { ParallelismSlider } from './ParallelismSlider';
import type { ReviewQueue, ReviewQueuePage } from './types';
import { reviewTotals, visualReviewStatus } from './reviewReceipts';

const labels = {
  queued: ['排队中', 'Queued'],
  sending: ['已发送', 'Sent'],
  waiting: ['等待 AI 批阅', 'Waiting for AI'],
  receiving: ['正在批阅', 'Grading'],
  completed: ['已完成', 'Completed'],
  failed: ['失败', 'Failed'],
  cancelled: ['已取消', 'Canceled'],
} as const;
function phaseLabel(phase: ReviewQueuePage['phase']) {
  const [zh, en] = labels[phase];
  return t(zh, en);
}
const pageLabel = (index: number) => t(`第 ${index + 1} 页`, `Page ${index + 1}`);
const pageCount = (n: number) => n === 1 ? 'page' : 'pages';
const phaseIcons = { queued: ListOrdered, sending: Send, waiting: Clock3, receiving: Waves, completed: Check, failed: X, cancelled: Square };
const count = (n: number) => n.toLocaleString(getLocale());
const completedPages = (queue: ReviewQueue) => queue.pages.filter(p => p.phase === 'completed').length;
const activePages = (queue: ReviewQueue) => queue.pages.filter(p =>
  p.phase === 'sending' || p.phase === 'waiting' || p.phase === 'receiving');

export function queueCaption(queue: ReviewQueue) {
  const active = activePages(queue);
  const page = active[0] ?? queue.pages[queue.currentIndex];
  const phase = active.length > 1 ? t(`${active.length} 页处理中`, `${active.length} pages in progress`) : `${pageLabel(page.sourceIndex)} · ${phaseLabel(page.phase)}`;
  return t(`${phase}，完成 ${completedPages(queue)} / ${queue.pages.length} 页`, `${phase} · ${completedPages(queue)} of ${queue.pages.length} ${pageCount(queue.pages.length)} completed`);
}

// Keep this live region separate from the metrics. Deltas only change the meter.
export function QueueAnnouncement({queue}: {queue: ReviewQueue | null}) {
  return <span className="visually-hidden" role="status" aria-atomic="true" data-queue-announcement>
    {queue ? queueCaption(queue) : ''}
  </span>;
}

function PageMeter({page}: {page: ReviewQueuePage}) {
  const {usage, phase, sent, visibleTokens, tokensPerSecond} = page;
  const terminal = phase === 'completed' || phase === 'failed' || phase === 'cancelled';
  const pendingInput = phase === 'sending' ? t('发送中', 'Sending') : sent ? t('等待计量', 'Awaiting count') : t('待发送', 'Not yet sent');
  const missingInput = sent ? t('无回执', 'No receipt') : t('未发送', 'Not sent');
  const reportedInput = usage?.input ?? page.reportedInput;
  const input = reportedInput !== null ? count(reportedInput) : terminal ? missingInput : pendingInput;
  const inputLabel = reportedInput !== null ? t('API 已报告的输入 token', 'Input tokens reported by the API')
    : sent ? t('请求已发送，API 尚未报告输入 token 数量', 'Request sent. The API has not reported the input token count.')
    : t('请求尚未发送', 'Request not yet sent');
  const pendingOutput = terminal ? '—' : t('待接收', 'Awaiting output');
  const output = usage ? count(usage.output) : visibleTokens !== null ? `≈${count(visibleTokens)}` : pendingOutput;
  const rate = tokensPerSecond?.toLocaleString(getLocale(), {maximumSignificantDigits:3});
  const outputLabel = usage ? t('API 回执的输出 token，含推理', 'Output tokens reported by the API, including reasoning') : t('根据已接收的可见输出估算的 token', 'Estimated tokens from visible output received');
  const rateLabel = terminal ? t('末次可见输出采样速率', 'Last sampled visible output rate') : t('可见输出采样速率', 'Sampled visible output rate');
  const estimate = usage?.estimate;
  const cached = usage?.cachedInput ?? estimate?.cached;
  const compact = (value: number) => value < 10000 ? count(value) :
    value.toLocaleString(getLocale(), {notation:'compact',maximumSignificantDigits:3});
  const cost = estimate ? amountLabel(usage) : '$—';
  const costDetail = estimate ? t('预估费用（USD）','Estimated cost (USD)') + ' ' + cost :
    terminal && sent ? t('未获可计价的完整回执，费用未知。','No priced receipt. Cost is unknown.') :
      t('收到用量回执后估算费用。','Cost is estimated when a usage receipt arrives.');
  const totals = page.visualReviews?.length ? reviewTotals(usage,page.visualReviews) : null;
  const details = [
    ...(totals ? [t(`初评及复核合计 · 已收 ${totals.receipts}/${totals.calls} 份用量回执 · 已知费用 ${totals.cost}`,
      `Grading and visual review · ${totals.receipts}/${totals.calls} receipts · known cost ${totals.cost}`),t('初次批阅','Initial grading')] : []),
    t('输入','Input') + ' ↑ ' + input + ' · ' + inputLabel,
    t('输出','Output') + ' ↓ ' + output + ' · ' + outputLabel,
    rateLabel + ' · ' + (rate === undefined ? t('未采样','No sample') : '≈' + rate + ' tok/s'),
    ...(usage ? [t('缓存读取','Cached input') + ' ' + (cached === undefined ? t('未获计量','Not reported') : count(cached) + ' token')] : []),
    ...(estimate && (estimate.write30m || estimate.write12h) ? [
      t('缓存写入（30 分钟 / 12 小时）','Cache writes (30 min / 12 hr)') + ' ' + count(estimate.write30m) + ' / ' + count(estimate.write12h),
    ] : []),
    costDetail,
    ...(page.visualReviews ?? []).map(pass => t(`复核 ${pass.round}`,`Visual review ${pass.round}`) + ' · ' + visualReviewStatus(pass) +
      (pass.usage ? ` · ↑ ${count(pass.usage.input)} ↓ ${count(pass.usage.output)} · ${amountLabel(pass.usage)}` : '')),
  ];
  const detailText = details.join('\n');
  return <details className="queue-usage">
    <summary className="queue-meter" title={detailText} aria-description={detailText} aria-label={t('本页模型 Token 用量','Model token usage for this page')}>
      <span>{t('用量明细', 'Usage details')}</span>
      <span data-metric="cost">{totals?.cost ?? cost}</span>
    </summary>
    <div className="queue-meter">
      <span>↑ <b data-metric="input">{totals?.receipts ? compact(totals.input) : reportedInput === null ? '—' : compact(reportedInput)}</b></span>
      <span>↓ <b data-metric="output">{totals?.receipts ? compact(totals.output) : usage ? compact(usage.output) : visibleTokens === null ? '—' : '≈' + compact(visibleTokens)}</b></span>
      <span data-metric="rate">{rate === undefined ? '—' : '≈' + rate} tok/s</span>
    </div>
    <div className="queue-note">{details.map((detail,i) => <div key={i}>{detail}</div>)}</div>
  </details>;
}

export function ReviewQueuePanel({queue, parallelism, onParallelismChange, onStop, onDismiss}: {
  queue: ReviewQueue;
  parallelism: number;
  onParallelismChange: (value: number) => void;
  onStop: () => void;
  onDismiss: () => void;
}) {
  const active = activePages(queue);
  const current = active[0] ?? queue.pages[queue.currentIndex];
  const shown = active.length ? active : [current];
  const done = completedPages(queue);
  const total = queue.pages.length;
  const failed = queue.pages.filter(p => p.phase === 'failed').length;
  const cancelled = queue.pages.filter(p => p.phase === 'cancelled').length;
  return (
    <section className="review-queue" aria-label={t('AI 批阅进度', 'AI grading progress')} data-phase={current.phase} data-active={queue.active}>
      <div className="queue-heading">
        <h3><FileStack size={17} aria-hidden="true"/>{t('批阅进度', 'Grading progress')}</h3>
        <span>{t('完成 ', 'Completed ')}<strong>{done}</strong> / {total}{t(' 页', ' '+pageCount(total))}</span>
        <button className="queue-control" type="button" onClick={queue.active ? onStop : onDismiss}>
          {queue.active ? t('停止批阅', 'Stop grading') : t('收起进度', 'Dismiss progress')}
        </button>
      </div>
      <div className="queue-rule" role="progressbar" aria-label={t('本轮已完成页数', 'Pages completed in this run')} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <i style={{transform: `scaleX(${done / total})`}} />
      </div>
      {queue.active && total > 1 && <div className="queue-parallelism">
        <ParallelismSlider pages={total} value={parallelism} onChange={onParallelismChange} />
        {active.length > parallelism && <span>{t(`已发送的 ${active.length} 页会继续批阅`, `${active.length} pages already sent will finish grading`)}</span>}
      </div>}
      {shown.map(page => {
        const Icon = phaseIcons[page.phase];
        const pass = page.visualReviews?.at(-1);
        return <div className="queue-page-row" key={page.attemptId} data-source-index={page.sourceIndex} data-phase={page.phase}>
          <span className="queue-current" key={page.phase}><Icon size={15} aria-hidden="true"/>
            {pageLabel(page.sourceIndex)} <b>{pass && queue.active ? t(`复核 ${pass.round}/${page.reviewRounds}`,`Review ${pass.round}/${page.reviewRounds}`) : phaseLabel(page.phase)}</b>
          </span>
          <PageMeter page={page}/>
          {pass?.status === 'failed' && page.phase === 'completed' &&
            <span className="queue-note">{t('复核未完成，已保留上次有效建议。','Visual review incomplete. Last valid suggestions retained.')}</span>}
        </div>;
      })}
      {!queue.active && total > 1 && (failed > 0 || cancelled > 0) && (
        <p className="queue-note">{[
          failed > 0 && t(`失败 ${failed} 页`, `${failed} ${pageCount(failed)} failed`),
          cancelled > 0 && t(`取消 ${cancelled} 页`, `${cancelled} ${pageCount(cancelled)} canceled`),
        ].filter(Boolean).join(' · ')}</p>
      )}
      {total > 1 && (
        <details className="queue-log">
          <summary><ChevronDown size={14} aria-hidden="true"/>{t('逐页记录', 'Page history')}</summary>
          <ol>
            {queue.pages.map(p => (
              <li key={p.sourceIndex} data-source-index={p.sourceIndex} data-phase={p.phase}>
                <span>{pageLabel(p.sourceIndex)}</span>
                <span>{phaseLabel(p.phase)}{p.phase === 'cancelled' && !p.sent && t(' · 未发送', ' · Not sent')}</span>
                {p.visualReviews?.length ? <span className="queue-log-usage">{t('初评及复核已知费用','Known grading and review cost')} · {reviewTotals(p.usage,p.visualReviews).cost} · {visualReviewStatus(p.visualReviews.at(-1)!)}</span>
                : p.usage ? <span className="queue-log-usage">
                  {t(`输入 ${count(p.usage.input)} · 输出 ${count(p.usage.output)} token`, `Input ${count(p.usage.input)} · output ${count(p.usage.output)} tokens`)}
                  {p.usage.cachedInput !== undefined && t(` · 缓存读取 ${count(p.usage.cachedInput)}`, ` · cached input ${count(p.usage.cachedInput)}`)}
                  {' · '}{amountLabel(p.usage)}
                </span> : p.sent && (p.phase === 'failed' || p.phase === 'cancelled' || p.phase === 'completed') &&
                  <span className="queue-log-usage">{p.reportedInput !== null && t(`输入 ${count(p.reportedInput)} token · `, `Input ${count(p.reportedInput)} tokens · `)}
                    {t('未获完整用量回执，费用未知。', 'No complete usage receipt. Cost is unknown.')}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
