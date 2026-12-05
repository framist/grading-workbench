import { Check, ChevronDown, Clock3, FileStack, ListOrdered, Send, Square, Waves, X } from 'lucide-react';
import { amountLabel } from './billing';
import { ParallelismSelect } from './ParallelismSelect';
import type { ReviewQueue, ReviewQueuePage } from './types';

const labels = {
  queued: '排队中',
  sending: '请求已发起',
  waiting: '等待模型',
  receiving: '接收输出',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
} satisfies Record<ReviewQueuePage['phase'], string>;
const phaseIcons = { queued: ListOrdered, sending: Send, waiting: Clock3, receiving: Waves, completed: Check, failed: X, cancelled: Square };
const count = (n: number) => n.toLocaleString('zh-CN');
const completedPages = (queue: ReviewQueue) => queue.pages.filter(p => p.phase === 'completed').length;
const activePages = (queue: ReviewQueue) => queue.pages.filter(p =>
  p.phase === 'sending' || p.phase === 'waiting' || p.phase === 'receiving');

export function queueCaption(queue: ReviewQueue) {
  const active = activePages(queue);
  const page = active[0] ?? queue.pages[queue.currentIndex];
  const phase = active.length > 1 ? `${active.length} 页处理中` : `第 ${page.sourceIndex + 1} 页 · ${labels[page.phase]}`;
  return `${phase}，完成 ${completedPages(queue)} / ${queue.pages.length} 页`;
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
  const pendingInput = phase === 'sending' ? '发送中' : sent ? '已发送' : '待发送';
  const missingInput = sent ? '无回执' : '未发送';
  const input = usage ? count(usage.input) : terminal ? missingInput : pendingInput;
  const pendingOutput = terminal ? '—' : '待接收';
  const output = usage ? count(usage.output) : visibleTokens !== null ? `≈${count(visibleTokens)}` : pendingOutput;
  const rate = tokensPerSecond?.toLocaleString('zh-CN', {maximumSignificantDigits:3});
  const outputLabel = usage ? 'API 回执的输出 token，含推理' : '根据已接收的可见输出估算的 token';
  const rateLabel = terminal ? '末次可见输出采样速率' : '可见输出采样速率';
  return (
    <dl className="queue-meter" aria-label="本页模型 Token 用量">
      <div title={usage ? 'API 回执的输入 token' : '输入随请求一次提交，数量以用量回执为准'}>
        <dt><span aria-hidden="true">↑</span><span className="visually-hidden">输入 token</span></dt>
        <dd data-metric="input">{input}</dd>
      </div>
      <div title={outputLabel}>
        <dt><span aria-hidden="true">↓</span><span className="visually-hidden">{outputLabel}</span></dt>
        <dd data-metric="output">{output}</dd>
      </div>
      {(!terminal || rate !== undefined) && <div title={`${rateLabel}，单位为 token/s`}>
        <dt><span aria-hidden="true">·</span><span className="visually-hidden">{rateLabel}</span></dt>
        <dd data-metric="rate">{rate === undefined ? '待采样' : `≈${rate} tok/s`}</dd>
      </div>}
    </dl>
  );
}

function PageReceipt({page}: {page: ReviewQueuePage}) {
  if (page.phase !== 'completed' && page.phase !== 'failed' && page.phase !== 'cancelled') return null;
  const usage = page.usage;
  if (!usage) return page.sent ? <p className="queue-note" data-metric="cost">未获用量回执，费用未知。</p> : null;
  const cached = usage.cachedInput ?? usage.estimate?.cached;
  const estimate = usage.estimate;
  return (
    <p className="queue-note queue-receipt">
      <span>缓存读取 <span data-metric="cached">{cached === undefined ? '未获计量' : count(cached)}</span>{cached !== undefined && ' token'}</span>
      {estimate && (estimate.write30m > 0 || estimate.write12h > 0) &&
        <span>缓存写入（30 分钟 / 12 小时）{count(estimate.write30m)} / {count(estimate.write12h)}</span>}
      <span>预估费用（USD）<span data-metric="cost">{amountLabel(usage)}</span></span>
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
    <section className="review-queue" aria-label="AI 批阅队列" data-phase={current.phase} data-active={queue.active}>
      <div className="queue-heading">
        <h3><FileStack size={17} aria-hidden="true"/>批阅队列</h3>
        <span>完成 <strong>{done}</strong> / {total} 页</span>
        <button className="queue-control" type="button" onClick={queue.active ? onStop : onDismiss}>
          {queue.active ? '停止队列' : '收起队列'}
        </button>
      </div>
      <div className="queue-rule" role="progressbar" aria-label="本轮已完成页数" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <i style={{transform: `scaleX(${done / total})`}} />
      </div>
      {queue.active && total > 1 && <div className="queue-parallelism">
        <ParallelismSelect pages={total} value={parallelism} onChange={onParallelismChange} />
        {active.length > parallelism && <span>在途 {active.length} 页将继续完成</span>}
      </div>}
      {shown.map(page => {
        const Icon = phaseIcons[page.phase];
        return <div className="queue-page-row" key={page.attemptId} data-source-index={page.sourceIndex} data-phase={page.phase}>
          <span className="queue-current" key={page.phase}><Icon size={15} aria-hidden="true"/>
            第 {page.sourceIndex + 1} 页 <b>{labels[page.phase]}</b>
          </span>
          <PageMeter page={page}/>
        </div>;
      })}
      <PageReceipt page={current}/>
      {!queue.active && total > 1 && (failed > 0 || cancelled > 0) && (
        <p className="queue-note">{[
          failed > 0 && `失败 ${failed} 页`,
          cancelled > 0 && `取消 ${cancelled} 页`,
        ].filter(Boolean).join(' · ')}</p>
      )}
      {total > 1 && (
        <details className="queue-log">
          <summary><ChevronDown size={14} aria-hidden="true"/>逐页记录</summary>
          <ol>
            {queue.pages.map(p => (
              <li key={p.sourceIndex} data-source-index={p.sourceIndex} data-phase={p.phase}>
                <span>第 {p.sourceIndex + 1} 页</span>
                <span>{labels[p.phase]}{p.phase === 'cancelled' && !p.sent && ' · 未发送'}</span>
                {p.usage ? <span className="queue-log-usage">
                  输入 {count(p.usage.input)} · 输出 {count(p.usage.output)} token
                  {p.usage.cachedInput !== undefined && ` · 缓存读取 ${count(p.usage.cachedInput)}`}
                  {' · '}{amountLabel(p.usage)}
                </span> : p.sent && (p.phase === 'failed' || p.phase === 'cancelled' || p.phase === 'completed') &&
                  <span className="queue-log-usage">未获用量回执，费用未知。</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
