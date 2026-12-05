import { proofLayoutLabel } from './proofLayout';
import { displaySystemMessage, t } from './i18n';
import { reportedTierLabel, amountLabel, formatUSD } from './billing';
import { RequestCost } from './RequestCost';
import { effortLabel, speedLabel } from './responses';
import type { Batch, Run } from './types';
import { reviewTotals, visualReviewStatus } from './reviewReceipts';
import { decisionReason, reviewLabel } from './reviewLabels';
function regionText(run: Run) {
  if (run.inputScope === 'whole-page') return run.maskCount ? t(`整页 · 遮挡 ${run.maskCount} 处`, `Full page · ${run.maskCount} masked area(s)`) : t("整页", "Full page");
  if (!run.setup?.region) return t("旧版未记录", "Not recorded in this version");
  const { x, y, x2, y2 } = run.setup.region;
  const percent = (n: number) => Math.round(n * 1000) / 10 + '%';
  return t(`左 ${percent(x)} · 上 ${percent(y)} · 右 ${percent(x2)} · 下 ${percent(y2)}`,
    `Left ${percent(x)} · Top ${percent(y)} · Right ${percent(x2)} · Bottom ${percent(y2)}`);
}
function describeUsage(run: Run) {
  const usage = run.usage ?? run.result?.usage;
  if (usage) return t(`输入 ${usage.input} / 输出 ${usage.output} tokens`, `Input ${usage.input} / output ${usage.output} tokens`);
  if (run.reportedInput !== undefined) return t(`输入 ${run.reportedInput} token · 未获完整用量回执，费用未知。`,
    `Input ${run.reportedInput} tokens · No complete usage receipt. Cost unknown.`);
  if (run.sent === true) return t("已发送，未获得用量回执，费用未知。", "Sent. No usage receipt was returned. Cost unknown.");
  if (run.sent === false) return t("未发送。", "Not sent.");
  return t("未获得用量", "No usage receipt");
}
export function RunHistory({ batch, index, active }: { batch: Batch; index: number; active: boolean }) {
  const scoring = batch.setup.scoringEnabled !== false;
  const runs = (batch.runs ?? []).filter((r) => r.basis.sourceIndex === index);
  const amounts = runs.flatMap(r => {
    const totals = reviewTotals(r.usage ?? r.result?.usage,r.visualReviews ?? []);
    return totals.priced ? [totals.nanoUSD] : [];
  });
  const status = {
    queued: t("排队中", "Queued"),
    running: t("请求中", "Requesting"),
    cancelled: t("已取消", "Cancelled"),
    stale: t("已过时", "Out of date"),
    failed: t("失败", "Failed"),
    ready: t("已返回", "Returned"),
  };
  return (
    <details className="run-history">
      <summary>{t(`模型批阅记录 · ${runs.length} 轮`, `Model review history · ${runs.length} run${runs.length === 1 ? '' : 's'}`)}</summary>
      {!runs.length && <p>{t("本页尚无模型调用记录。", "No model requests for this page.")}</p>}
      {runs.length > 1 && <p>{t('本页已知费用小计（USD）', 'Known page subtotal (USD)')} {amounts.length
        ? formatUSD(amounts.reduce((sum, n) => sum + n, 0)) : t("未能估算", "Estimate unavailable")} · {t(`已估算 ${amounts.length} / ${runs.length} 轮`, `Estimates for ${amounts.length} / ${runs.length} runs`)}</p>}
      {runs.map((r, i) => (
        <details key={r.basis.attemptId}>
          <summary>
            {t(`第 ${i + 1} 轮`, `Run ${i + 1}`)} · {r.model} ·{' '}
            {!active && ['queued', 'running'].includes(r.status) ? t("此会话未收到结果", "No result received in this session") : status[r.status]}
            {' · '}{r.visualReviews?.length ? reviewTotals(r.usage,r.visualReviews).cost : amountLabel(r.usage ?? r.result?.usage)}
          </summary>
          <dl>
            <dt>{t("模型", "Model")}</dt>
            <dd>
              {r.model}
              {r.result?.model && r.result.model !== r.model ? ' → ' + r.result.model : ''}
            </dd>
            <dt>{t('请求速度档', 'Requested speed')}</dt><dd>{speedLabel(r.serviceSpeed)}</dd>
            <dt>{t('回包服务档', 'Reported service tier')}</dt><dd>{reportedTierLabel(r.usage ?? r.result?.usage)}</dd>
            <dt>{t('改词排版', 'Correction layout')}</dt>
            <dd>{r.proofLayout ? proofLayoutLabel(r.proofLayout) : t('本轮未记录', 'Not recorded for this run')}{r.correctionFontRange && ` · ${r.correctionFontRange.min}–${r.correctionFontRange.max} pt`}</dd>
            <dt>{t("开始时间", "Start time")}</dt>
            <dd>
              {r.startedAt
                ? new Date(r.startedAt).toLocaleString(t('zh-CN', 'en-US'), { hour12: false })
                : t("旧版未记录", "Not recorded in this version")}
            </dd>
            <dt>{t("教师决定", "Teacher decision")}</dt>
            <dd>
              {r.decision ? reviewLabel(r.decision.status) + ' · ' + decisionReason(r.decision) : t("尚未采用", "Not applied")}
            </dd>
            <dt>{r.visualReviews?.length ? t("初次批阅用量", "Initial grading usage") : t("用量", "Usage")}</dt>
            <dd>{describeUsage(r)}</dd>
            <RequestCost usage={r.usage ?? r.result?.usage} />
          </dl>
          {r.reviewRounds !== undefined && <details>
            <summary>{t('整页批注复核','Annotated-page review')} · {r.visualReviews?.length ?? 0} / {r.reviewRounds}</summary>
            {r.visualReviews?.map(pass => <div key={pass.round}>
              <strong>{t(`第 ${pass.round} 轮`,`Pass ${pass.round}`)} · {!active && (pass.status === 'sent' || pass.status === 'preparing')
                ? t('此会话未收到结果','No result received in this session') : visualReviewStatus(pass)}</strong>
              <dl>
                <dt>{t('发送','Sent')}</dt><dd>{pass.sent ? t('已发送带批注整页','Annotated page sent') : t('未发送','Not sent')}</dd>
                {pass.imageHash && <><dt>SHA-256</dt><dd>{pass.imageHash}</dd></>}
                {pass.model && <><dt>{t('模型','Model')}</dt><dd>{pass.model}</dd></>}
                {pass.usage && <><dt>Tokens ↑ / ↓</dt><dd>{pass.usage.input} / {pass.usage.output}</dd></>}
                {pass.sent && <RequestCost usage={pass.usage}/>}
              </dl>
              {pass.error && <p>{pass.error}</p>}
            </div>)}
          </details>}
          <details>
            <summary>{t("任务版本与发送记录", "Task version and request details")}</summary>
            <dl>
              <dt>{t("任务", "Task")}</dt>
              <dd>
                {r.questionType === '英语作文' ? t('英语作文', 'English essay') : r.questionType} · {t('模板', 'Template')} v{r.basis.contextRevision} · {t('纸面', 'Page')} v{r.basis.pageRevision} ·{' '}
                {r.promptVersion}
              </dd>
              <dt>{r.inputScope === 'whole-page' ? t("发送范围", "Pages sent") : t("原答题裁片", "Original answer crop")}</dt>
              <dd>
                {regionText(r)} · {r.basis.angle}°
              </dd>
              <dt>{t("图像 SHA-256", "Image SHA-256")}</dt>
              <dd>{r.cropHash ?? (r.sent === false ? t("未发送", "Not sent") : t("旧版未记录", "Not recorded in this version"))}</dd>
              <dt>{t("请求推理强度", "Requested reasoning effort")}</dt><dd>{effortLabel(r.reasoningEffort)}</dd>
              <dt>{t("轮次 ID", "Run ID")}</dt>
              <dd>{r.basis.attemptId}</dd>
            </dl>
          </details>
          {r.instructions && (
            <details>
              <summary>{t("当次系统提示词", "System instructions for this run")}</summary>
              <pre>{r.instructions}</pre>
            </details>
          )}
          {r.setup && (
            <details>
              <summary>{t("当次题干与评分标准", "Task and rubric for this run")}</summary>
              <p>{r.setup.task.title}</p>
              <pre>{r.setup.task.prompt}</pre>
              {r.setup.task.reviewGuidance && <p>{t('批阅要求', 'Review guidance')} · {r.setup.task.reviewGuidance}</p>}
              <ul>
                {scoring && r.setup.scoringEnabled !== false && r.setup.rubric.map((c) => (
                  <li key={c.id}>
                    {c.label}{t(`（${c.weight}）`, ` (${c.weight})`)} {c.guidance}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {r.result && (
            <details>
              <summary>{t("当次模型建议", "Model suggestions for this run")}</summary>
              {scoring && r.setup?.scoringEnabled !== false && <p>
                {t('建议分数', 'Suggested score')} {r.result.grade?.score ?? t("未给分", "No score")} / {r.maximum ?? '—'}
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
          {r.error && <p>{displaySystemMessage(r.error)}</p>}
        </details>
      ))}
    </details>
  );
}
