import { effortLabel } from './responses';
import type { Batch, Run } from './types';
import { describeCorrection } from './proofEdits';
const decisionLabels = { adopted: '已采用', rejected: '已退回', manual: '人工处理' };
function regionText(run: Run) {
  if (!run.setup) return '旧版未记录';
  const { x, y, x2, y2 } = run.setup.region;
  const percent = (n: number) => Math.round(n * 1000) / 10 + '%';
  return '左 ' + percent(x) + ' · 上 ' + percent(y) + ' · 右 ' + percent(x2) + ' · 下 ' + percent(y2);
}
function describeUsage(run: Run) {
  const usage = run.usage ?? run.result?.usage;
  return usage ? '输入 ' + usage.input + ' / 输出 ' + usage.output + ' tokens' : '未获得用量';
}
export function RunHistory({ batch, index, active }: { batch: Batch; index: number; active: boolean }) {
  const scoring = batch.setup.scoringEnabled !== false;
  const runs = (batch.runs ?? []).filter((r) => r.basis.sourceIndex === index);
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
      {runs.map((r, i) => (
        <details key={r.basis.attemptId}>
          <summary>
            第 {i + 1} 轮 · {r.model} ·{' '}
            {!active && ['queued', 'running'].includes(r.status) ? '此会话未收到结果' : status[r.status]}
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
          </dl>
          <details>
            <summary>任务版本与裁片记录</summary>
            <dl>
              <dt>任务</dt>
              <dd>
                {r.questionType} · 模板 v{r.basis.contextRevision} · 纸面 v{r.basis.pageRevision} ·{' '}
                {r.promptVersion}
              </dd>
              <dt>裁片</dt>
              <dd>
                {regionText(r)} · {r.basis.angle}°
              </dd>
              <dt>裁片 SHA-256</dt>
              <dd>{r.cropHash ?? '旧版未记录'}</dd>
              <dt>请求推理强度</dt><dd>{effortLabel(r.reasoningEffort)}</dd>
              {r.grounding && <>
                <dt>裁片定位</dt>
                <dd>v{r.grounding.version} · {r.grounding.lineCount} 行 · SHA-256 {r.grounding.hash}</dd>
              </>}
              <dt>轮次 ID</dt>
              <dd>{r.basis.attemptId}</dd>
            </dl>
          </details>
          {r.grounding?.coordinates && (
            <details><summary>当次发送的行词框坐标</summary><pre>{r.grounding.coordinates}</pre></details>
          )}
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
              {!!r.result.readingChecks?.length && (
                <p>当次待核原词 · {r.result.readingChecks.join('、')}</p>
              )}
              {scoring && r.setup?.scoringEnabled !== false && r.decision?.scoreReadingReview?.checked && (
                <p>教师已对照原稿核对读法和分项，采用 {r.decision.scoreReadingReview.score} 分。</p>
              )}
              <pre>{r.result.transcript?.text}</pre>
              {scoring && r.result.grade?.breakdown.map((c) => (
                <p key={c.id}>
                  {c.id} · {c.points} · {c.reason}
                </p>
              ))}
              {r.result.ink.map((v) => (
                <p key={v.mark.id}>{v.reason}{r.decision?.proofReview?.paper.includes(v.mark.id) && ' · 已采用笔迹'}</p>
              ))}
              {r.result.pendingInk?.map((item) => {
                const review = r.decision?.proofReview;
                const placement = review?.placements.find((v) => v.id === item.id);
                return <p key={item.id}>
                  {describeCorrection(item)} · {item.locationReason}
                  {review?.sidebar.includes(item.id) && ' · 已采用旁批'}
                  {placement && ' · 教师框选（左、上、右、下） ' +
                    (['x','y','x2','y2'] as const).map((k) => (placement.target[k] * 100).toFixed(1) + '%').join(' / ')}
                </p>;
              })}
            </details>
          )}
          {r.error && <p>{r.error}</p>}
        </details>
      ))}
    </details>
  );
}
