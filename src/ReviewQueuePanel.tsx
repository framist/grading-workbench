import { getLocale, t } from './i18n';
import { Check, ChevronDown, Clock3, FileStack, ListOrdered, Send, Square, Waves, X } from 'lucide-react';
import { amountLabel } from './billing';
import { ParallelismSelect } from './ParallelismSelect';
import type { ReviewQueue, ReviewQueuePage } from './types';

const labels = {
  queued: ['排队中', 'Queued'],
  sending: ['请求已发起', 'Request sent'],
  waiting: ['等待模型', 'Waiting for model'],
  receiving: ['接收输出', 'Receiving output'],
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
  return (
    <dl className="queue-meter" aria-label={t('本页模型 Token 用量', 'Model token usage for this page')}>
      <div title={inputLabel}>
        <dt><span aria-hidden="true">↑</span><span className="visually-hidden">{t('输入 token', 'Input tokens')}</span></dt>
        <dd data-metric="input">{input}</dd>
      </div>
      <div title={outputLabel}>
        <dt><span aria-hidden="true">↓</span><span className="visually-hidden">{outputLabel}</span></dt>
        <dd data-metric="output">{output}</dd>
      </div>
      {(!terminal || rate !== undefined) && <div title={t(`${rateLabel}，单位为 token/s`, `${rateLabel}, tokens/s`)}>
        <dt><span aria-hidden="true">·</span><span className="visually-hidden">{rateLabel}</span></dt>
        <dd data-metric="rate">{rate === undefined ? t('待采样', 'Awaiting sample') : `≈${rate} tok/s`}</dd>
      </div>}
    </dl>
  );
}

function PageReceipt({page}: {page: ReviewQueuePage}) {
  if (page.phase !== 'completed' && page.phase !== 'failed' && page.phase !== 'cancelled') return null;
  const usage = page.usage;
  if (!usage) return page.sent ? <p className="queue-note" data-metric="cost">{t('未获完整用量回执，费用未知。', 'No complete usage receipt. Cost is unknown.')}</p> : null;
  const cached = usage.cachedInput ?? usage.estimate?.cached;
  const estimate = usage.estimate;
  return (
    <p className="queue-note queue-receipt">
      <span>{t('缓存读取', 'Cached input')} <span data-metric="cached">{cached === undefined ? t('未获计量', 'Not reported') : count(cached)}</span>{cached !== undefined && t(' token', ' tokens')}</span>
      {estimate && (estimate.write30m > 0 || estimate.write12h > 0) &&
        <span>{t('缓存写入（30 分钟 / 12 小时）', 'Cache writes (30 min / 12 hr) ')}{count(estimate.write30m)} / {count(estimate.write12h)}</span>}
      <span>{t('预估费用（USD）', 'Estimated cost (USD) ')}<span data-metric="cost">{amountLabel(usage)}</span></span>
    </p>
  );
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
    <section className="review-queue" aria-label={t('AI 批阅队列', 'AI grading queue')} data-phase={current.phase} data-active={queue.active}>
      <div className="queue-heading">
        <h3><FileStack size={17} aria-hidden="true"/>{t('批阅队列', 'Grading queue')}</h3>
        <span>{t('完成 ', 'Completed ')}<strong>{done}</strong> / {total}{t(' 页', ' '+pageCount(total))}</span>
        <button className="queue-control" type="button" onClick={queue.active ? onStop : onDismiss}>
          {queue.active ? t('停止队列', 'Stop queue') : t('收起队列', 'Dismiss queue')}
        </button>
      </div>
      <div className="queue-rule" role="progressbar" aria-label={t('本轮已完成页数', 'Pages completed in this run')} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <i style={{transform: `scaleX(${done / total})`}} />
      </div>
      {queue.active && total > 1 && <div className="queue-parallelism">
        <ParallelismSelect pages={total} value={parallelism} onChange={onParallelismChange} />
        {active.length > parallelism && <span>{t(`在途 ${active.length} 页将继续完成`, `${active.length} in-flight requests will finish`)}</span>}
      </div>}
      {shown.map(page => {
        const Icon = phaseIcons[page.phase];
        return <div className="queue-page-row" key={page.attemptId} data-source-index={page.sourceIndex} data-phase={page.phase}>
          <span className="queue-current" key={page.phase}><Icon size={15} aria-hidden="true"/>
            {pageLabel(page.sourceIndex)} <b>{phaseLabel(page.phase)}</b>
          </span>
          <PageMeter page={page}/>
        </div>;
      })}
      <PageReceipt page={current}/>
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
                {p.usage ? <span className="queue-log-usage">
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
