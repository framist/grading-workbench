import { amountLabel } from './billing';
import { RequestCost } from './RequestCost';
import { effortLabel } from './responses';
import type { Batch } from './types';

export function TemplateHistory({ batch }: { batch: Batch }) {
  const scoring = batch.setup.scoringEnabled !== false;
  const runs = batch.templateRuns ?? [];
  if (!runs.length) return null;
  return (
    <details className="run-history">
      <summary>模板起草记录 · {runs.length} 轮</summary>
      {runs.map((run, i) => (
        <details key={run.id}>
          <summary>
            第 {i + 1} 轮 · {run.requestedModel} ·{' '}
            {run.adoptedRevision !== undefined
              ? '教师已采纳'
              : { running: '尚未收到结果', ready: '草案', failed: '失败', cancelled: '已取消' }[run.status]}
            {' · '}{amountLabel(run.usage)}
          </summary>
          <dl>
            <dt>模型</dt>
            <dd>
              {run.requestedModel}
              {run.model && run.model !== run.requestedModel ? ' → ' + run.model : ''}
            </dd>
            <dt>请求推理强度</dt><dd>{effortLabel(run.reasoningEffort)}</dd>
            <dt>时间</dt>
            <dd>{new Date(run.startedAt).toLocaleString('zh-CN')}</dd>
            <dt>输入</dt>
            <dd>
              {run.inputScope === 'whole-page'
                ? `第 ${run.pageIndex + 1} 页整页${run.maskCount ? ' · 遮挡 ' + run.maskCount + ' 处' : ''}`
                : run.cropHash ? `第 ${run.pageIndex + 1} 页题干裁片` : '仅教师资料'} · 模板 v
              {run.setupRevision} · {run.promptVersion}
            </dd>
            <dt>用量</dt>
            <dd>
              {run.usage
                ? '输入 ' + run.usage.input + ' / 输出 ' + run.usage.output + ' tokens'
                : '未获得用量'}
            </dd>
            <RequestCost usage={run.usage} />
            {run.adoptedRevision !== undefined && (
              <>
                <dt>采用版本</dt>
                <dd>模板 v{run.adoptedRevision}</dd>
              </>
            )}
          </dl>
          {run.adoptedSetup && (
            <details>
              <summary>教师确认的模板</summary>
              <strong>
                {run.adoptedSetup.value.task.title}{scoring && run.adoptedSetup.value.scoringEnabled !== false && ' · ' + run.adoptedSetup.maximum + ' 分'}
              </strong>
              <pre>{run.adoptedSetup.value.task.prompt}</pre>
              {run.adoptedSetup.value.task.reviewGuidance && <p>批阅要求 · {run.adoptedSetup.value.task.reviewGuidance}</p>}
              <ul>
                {scoring && run.adoptedSetup.value.scoringEnabled !== false && run.adoptedSetup.value.rubric.map((c) => (
                  <li key={c.id}>
                    {c.label}（{c.weight}） {c.guidance}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {run.error && <p>{run.error}</p>}
          {run.draft && (
            <details>
              <summary>模型当次草案</summary>
              <strong>{run.draft.title || '题名待补'}</strong>
              <pre>{run.draft.prompt || '题干待补'}</pre>
              {run.draft.reviewGuidance && <p>批阅要求 · {run.draft.reviewGuidance}</p>}
              <ul>
                {scoring && run.draft.criteria.map((c) => (
                  <li key={c.id}>
                    {c.label}（{c.weight}） {c.guidance}
                  </li>
                ))}
              </ul>
              {run.draft.uncertainties.map((v, i) => (
                <p key={i}>{v}</p>
              ))}
            </details>
          )}
          <details>
            <summary>输入与来源记录</summary>
            <pre>
              {JSON.stringify(
                {
                  requestId: run.id,
                  document: run.sourceHash,
                  instance: run.instance,
                  batchRevision: run.batchRevision,
                  pageRevision: run.pageRevision,
                  angle: run.angle,
                  ...(run.inputScope ? { inputScope: run.inputScope, maskCount: run.maskCount } : {
                    promptRegion: run.questionRegion,
                    answerRegion: run.answerRegion,
                  }),
                  inputHash: run.inputHash,
                  ...(run.inputScope === 'whole-page' ? { pageImageHash: run.cropHash } : { cropHash: run.cropHash }),
                  materials: run.materials,
                },
                null,
                2,
              )}
            </pre>
            <pre>{run.instructions}</pre>
          </details>
        </details>
      ))}
    </details>
  );
}
