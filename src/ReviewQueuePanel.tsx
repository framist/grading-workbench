import { Check, ChevronDown, Clock3, FileStack, ListOrdered, Send, Square, Waves, X } from 'lucide-react';
import { amountLabel } from './billing';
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

export function queueCaption(queue: ReviewQueue) {
  const page = queue.pages[queue.currentIndex];
  return `第 ${page.sourceIndex + 1} 页 · ${labels[page.phase]}，完成 ${completedPages(queue)} / ${queue.pages.length} 页`;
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
  const cached = usage?.cachedInput ?? usage?.estimate?.cached;
  if (terminal) return (
    <dl className="queue-meter queue-receipt">
      <div><dt>输入 token</dt><dd data-metric="input">{usage ? count(usage.input) : sent ? '未获回执' : '未发送'}</dd></div>
      <div><dt>输出 token（含推理）</dt><dd data-metric="output">{usage ? count(usage.output) : '未获回执'}</dd></div>
      <div><dt>缓存读取 token</dt><dd data-metric="cached">{cached === undefined ? '未获计量' : count(cached)}</dd></div>
      <div><dt>预估费用（USD）</dt><dd data-metric="cost">{amountLabel(usage)}</dd></div>
    </dl>
  );
  return (
    <dl className="queue-meter">
      <div><dt>输入</dt><dd data-metric="input">{sent ? '已发送' : '待发送'}</dd></div>
      <div><dt>可见输出估算</dt><dd data-metric="output">{visibleTokens === null ? '待接收' : `≈${count(visibleTokens)}`}</dd></div>
      <div><dt>采样速率</dt><dd data-metric="rate">{tokensPerSecond === null ? '待采样' : `≈${tokensPerSecond.toLocaleString('zh-CN',{maximumSignificantDigits:3})}`}</dd></div>
    </dl>
  );
}

export function ReviewQueuePanel({queue, onStop, onDismiss}: {
  queue: ReviewQueue;
  onStop: () => void;
  onDismiss: () => void;
}) {
  const current = queue.pages[queue.currentIndex];
  const done = completedPages(queue);
  const total = queue.pages.length;
  const Icon = phaseIcons[current.phase];
  const concluded = current.phase === 'completed' || current.phase === 'failed' || current.phase === 'cancelled';
  return (
    <section className="review-queue" aria-label="AI 批阅队列" data-phase={current.phase} data-active={queue.active}>
      <div className="queue-heading">
        <h3><FileStack size={17} aria-hidden="true"/>批阅队列</h3>
        <span>完成 <strong>{done}</strong> / {total} 页</span>
      </div>
      <div className="queue-rule" role="progressbar" aria-label="本轮已完成页数" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <i style={{transform: `scaleX(${done / total})`}} />
      </div>
      <div className="queue-page-row">
        <span className="queue-current" key={current.sourceIndex + ':' + current.phase}><Icon size={15} aria-hidden="true"/>
          第 {current.sourceIndex + 1} 页 <b>{labels[current.phase]}</b>
        </span>
        <button className="queue-control" type="button" onClick={queue.active ? onStop : onDismiss}>
          {queue.active ? '停止队列' : '收起队列'}
        </button>
      </div>
      <PageMeter page={current}/>
      {!concluded && <p className="queue-note">可见输出按 token 估算，速率为 token/s。总用量以回执为准。</p>}
      {concluded && current.usage?.estimate && (current.usage.estimate.write30m > 0 || current.usage.estimate.write12h > 0) && (
        <p className="queue-note">缓存写入 · 30 分钟 {count(current.usage.estimate.write30m)} / 12 小时 {count(current.usage.estimate.write12h)} token</p>
      )}
      {concluded && !current.usage && current.sent && <p className="queue-note">已发送的请求可能计费。</p>}
      {total > 1 && (
        <details className="queue-log">
          <summary><ChevronDown size={14} aria-hidden="true"/>逐页记录</summary>
          <ol>
            {queue.pages.map(p => (
              <li key={p.sourceIndex} data-source-index={p.sourceIndex} data-phase={p.phase}>
                <span>第 {p.sourceIndex + 1} 页</span>
                <span>{labels[p.phase]}{p.phase === 'cancelled' && !p.sent && ' · 未发送'}</span>
                {p.usage && <span className="queue-log-usage">
                  输入 {count(p.usage.input)} · 输出 {count(p.usage.output)} token · {amountLabel(p.usage)}
                </span>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
