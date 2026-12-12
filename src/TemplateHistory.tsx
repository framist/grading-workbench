import { displaySystemMessage, getLocale, t } from './i18n';
import { reportedTierLabel, amountLabel } from './billing';
import { RequestCost } from './RequestCost';
import { effortLabel, speedLabel } from './responses';
import type { Batch } from './types';

export function TemplateHistory({ batch }: { batch: Batch }) {
  const scoring = batch.setup.scoringEnabled !== false;
  const runs = batch.templateRuns ?? [];
  if (!runs.length) return null;
  return (
    <details className="run-history">
      <summary>{t(`模板起草记录 · ${runs.length} 轮`, `Template history · ${runs.length} run${runs.length === 1 ? '' : 's'}`)}</summary>
      {runs.map((run, i) => (
        <details key={run.id}>
          <summary>
            {t(`第 ${i + 1} 轮`, `Run ${i + 1}`)} · {run.requestedModel} ·{' '}
            {run.adoptedRevision !== undefined
              ? t('教师已采纳', 'Accepted by teacher')
              : { running: t('尚未收到结果', 'Awaiting result'), ready: t('草案', 'Draft'), failed: t('失败', 'Failed'), cancelled: t('已取消', 'Cancelled') }[run.status]}
            {' · '}{amountLabel(run.usage)}
          </summary>
          <dl>
            <dt>{t('模型', 'Model')}</dt>
            <dd>
              {run.requestedModel}
              {run.model && run.model !== run.requestedModel ? ' → ' + run.model : ''}
            </dd>
            <dt>{t('请求速度档', 'Requested speed')}</dt><dd>{speedLabel(run.serviceSpeed)}</dd>
            <dt>{t('回包服务档', 'Reported service tier')}</dt><dd>{reportedTierLabel(run.usage)}</dd>
            <dt>{t('请求推理强度', 'Requested reasoning effort')}</dt><dd>{effortLabel(run.reasoningEffort)}</dd>
            <dt>{t('时间', 'Time')}</dt>
            <dd>{new Date(run.startedAt).toLocaleString(getLocale() === 'en' ? 'en-US' : 'zh-CN')}</dd>
            <dt>{t('输入', 'Input')}</dt>
            <dd>
              {run.inputScope === 'whole-page'
                ? t(`第 ${run.pageIndex + 1} 页整页${run.maskCount ? ' · 遮挡 ' + run.maskCount + ' 处' : ''}`,
                  `Full page ${run.pageIndex + 1}${run.maskCount ? ' · Redactions: ' + run.maskCount : ''}`)
                : run.cropHash ? t(`第 ${run.pageIndex + 1} 页题干裁片`, `Prompt crop from page ${run.pageIndex + 1}`) : t('仅教师资料', 'Teacher materials only')} {t('· 模板 v', '· Template v')}
              {run.setupRevision} · {run.promptVersion}
            </dd>
            <dt>{t('用量', 'Usage')}</dt>
            <dd>
              {run.usage
                ? t(`输入 ${run.usage.input} / 输出 ${run.usage.output} tokens`, `Input ${run.usage.input} / output ${run.usage.output} tokens`)
                : t('未获得用量', 'Usage unavailable')}
            </dd>
            <RequestCost usage={run.usage} />
            {run.adoptedRevision !== undefined && (
              <>
                <dt>{t('采用版本', 'Accepted version')}</dt>
                <dd>{t('模板 v', 'Template v')}{run.adoptedRevision}</dd>
              </>
            )}
          </dl>
          {run.adoptedSetup && (
            <details>
              <summary>{t('教师确认的模板', 'Teacher-confirmed template')}</summary>
              <strong>
                {run.adoptedSetup.value.task.title}{scoring && run.adoptedSetup.value.scoringEnabled !== false && t(` · ${run.adoptedSetup.maximum} 分`, ` · ${run.adoptedSetup.maximum} pts`)}
              </strong>
              <pre>{run.adoptedSetup.value.task.prompt}</pre>
              {run.adoptedSetup.value.task.reviewGuidance && <p>{t('批阅要求 ·', 'Review guidance ·')} {run.adoptedSetup.value.task.reviewGuidance}</p>}
              <ul>
                {scoring && run.adoptedSetup.value.scoringEnabled !== false && run.adoptedSetup.value.rubric.map((c) => (
                  <li key={c.id}>
                    {c.label}{t(`（${c.weight}）`, ` (${c.weight})`)} {c.guidance}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {run.error && <p>{displaySystemMessage(run.error)}</p>}
          {run.draft && (
            <details>
              <summary>{t('模型当次草案', 'Original model draft')}</summary>
              <strong>{run.draft.title || t('待填写作业标题', 'Title needed')}</strong>
              <pre>{run.draft.prompt || t('题干待补', 'Prompt needed')}</pre>
              {run.draft.reviewGuidance && <p>{t('批阅要求 ·', 'Review guidance ·')} {run.draft.reviewGuidance}</p>}
              <ul>
                {scoring && run.draft.criteria.map((c) => (
                  <li key={c.id}>
                    {c.label}{t(`（${c.weight}）`, ` (${c.weight})`)} {c.guidance}
                  </li>
                ))}
              </ul>
              {run.draft.uncertainties.map((v, i) => (
                <p key={i}>{v}</p>
              ))}
            </details>
          )}
          <details>
            <summary>{t('输入与来源记录', 'Input and source details')}</summary>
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
