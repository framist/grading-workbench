import { amountLabel, formatUSD } from './billing';
import { RequestCost } from './RequestCost';
import { effortLabel } from './responses';
import type { Batch, Run } from './types';
const decisionLabels = { adopted: '已采用', rejected: '已退回', manual: '人工处理' };
function regionText(run: Run) {
  if (run.inputScope === 'whole-page') return run.maskCount ? `整页 · 遮挡 ${run.maskCount} 处` : '整页';
  if (!run.setup?.region) return '旧版未记录';
  const { x, y, x2, y2 } = run.setup.region;
  const percent = (n: number) => Math.round(n * 1000) / 10 + '%';
  return '左 ' + percent(x) + ' · 上 ' + percent(y) + ' · 右 ' + percent(x2) + ' · 下 ' + percent(y2);
}
function describeUsage(run: Run) {
  const usage = run.usage ?? run.result?.usage;
  if (usage) return '输入 ' + usage.input + ' / 输出 ' + usage.output + ' tokens';
  if (run.sent === true) return '已发送，未获得用量回执，费用未知。';
  if (run.sent === false) return '未发送。';
  return '未获得用量';
}
export function RunHistory({ batch, index, active }: { batch: Batch; index: number; active: boolean }) {
  const scoring = batch.setup.scoringEnabled !== false;
  const runs = (batch.runs ?? []).filter((r) => r.basis.sourceIndex === index);
  const amounts = runs.flatMap(r => {
    const estimate = (r.usage ?? r.result?.usage)?.estimate;
    return estimate ? [estimate.nanoUSD] : [];
  });
  const status = {
    queued: '排队中',
    running: '请求中',
    cancelled: '已取消',
    stale: '已过时',
    failed: '失败',
    ready: '已返回',
  };
  return (
    <details className="run-history">
      <summary>模型批阅记录 · {runs.length} 轮</summary>
      {!runs.length && <p>本页尚无模型调用记录。</p>}
      {runs.length > 1 && <p>本页已知费用小计（USD） {amounts.length
        ? formatUSD(amounts.reduce((sum, n) => sum + n, 0)) : '未能估算'} · 已估算 {amounts.length} / {runs.length} 轮</p>}
      {runs.map((r, i) => (
        <details key={r.basis.attemptId}>
          <summary>
            第 {i + 1} 轮 · {r.model} ·{' '}
            {!active && ['queued', 'running'].includes(r.status) ? '此会话未收到结果' : status[r.status]}
            {' · '}{amountLabel(r.usage ?? r.result?.usage)}
          </summary>
          <dl>
            <dt>模型</dt>
            <dd>
              {r.model}
              {r.result?.model && r.result.model !== r.model ? ' → ' + r.result.model : ''}
            </dd>
            <dt>开始时间</dt>
            <dd>
              {r.startedAt
                ? new Date(r.startedAt).toLocaleString('zh-CN', { hour12: false })
                : '旧版未记录'}
            </dd>
            <dt>教师决定</dt>
            <dd>
              {r.decision ? decisionLabels[r.decision.status] + ' · ' + r.decision.reason : '尚未采用'}
            </dd>
            <dt>用量</dt>
            <dd>{describeUsage(r)}</dd>
            <RequestCost usage={r.usage ?? r.result?.usage} />
          </dl>
          <details>
            <summary>任务版本与发送记录</summary>
            <dl>
              <dt>任务</dt>
              <dd>
                {r.questionType} · 模板 v{r.basis.contextRevision} · 纸面 v{r.basis.pageRevision} ·{' '}
                {r.promptVersion}
              </dd>
              <dt>{r.inputScope === 'whole-page' ? '发送范围' : '原答题裁片'}</dt>
              <dd>
                {regionText(r)} · {r.basis.angle}°
              </dd>
              <dt>图像 SHA-256</dt>
              <dd>{r.cropHash ?? '旧版未记录'}</dd>
              <dt>请求推理强度</dt><dd>{effortLabel(r.reasoningEffort)}</dd>
              <dt>轮次 ID</dt>
              <dd>{r.basis.attemptId}</dd>
            </dl>
          </details>
          {r.instructions && (
            <details>
              <summary>当次系统提示词</summary>
              <pre>{r.instructions}</pre>
            </details>
          )}
          {r.setup && (
            <details>
              <summary>当次题干与评分标准</summary>
              <p>{r.setup.task.title}</p>
              <pre>{r.setup.task.prompt}</pre>
              {r.setup.task.reviewGuidance && <p>批阅要求 · {r.setup.task.reviewGuidance}</p>}
              <ul>
                {scoring && r.setup.scoringEnabled !== false && r.setup.rubric.map((c) => (
                  <li key={c.id}>
                    {c.label}（{c.weight}） {c.guidance}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {r.result && (
            <details>
              <summary>当次模型建议</summary>
              {scoring && r.setup?.scoringEnabled !== false && <p>
                建议分数 {r.result.grade?.score ?? '未给分'} / {r.maximum ?? '—'}
              </p>}
              <pre>{r.result.transcript?.text}</pre>
              {scoring && r.result.grade?.breakdown.map((c) => (
                <p key={c.id}>
                  {c.id} · {c.points} · {c.reason}
                </p>
              ))}
              {r.result.ink.map((v) => (
                <p key={v.mark.id}>{v.reason}</p>
              ))}
            </details>
          )}
          {r.error && <p>{r.error}</p>}
        </details>
      ))}
    </details>
  );
}
