import { displaySystemMessage, t } from './i18n';
import { correctionCaption, correctionPlacementHint, decisionReason, localEvidenceText, reviewLabel } from './reviewLabels';
import type { RenderTask } from 'pdfjs-dist';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, ScanLine } from 'lucide-react';
import type { InkSuggestion, Region, ScanReport } from './provider-contract';
import type {
  Batch,
  DocumentView,
  Disposition,
  Job,
  Page,
  Progress,
  ReviewOptions,
  Tool,
} from './types';
import { batchReviewSummary, jobDisplay } from './assistance.ts';
import { approved, displayAngle, displaySize, MARK_KINDS, scoreOk, toolLabel } from './model.ts';
import { makeRender } from './pdf.ts';
import { drawInk } from './ink.ts';
import { ensureInkFont, hasChineseInk } from './inkFontLoader.ts';
import { needsInkLayout, PAPER_WIDTH, type InkPlacement } from './inkLayout.ts';
import { getInkSurface } from './inkSurface.ts';

type Placement = Region & { kind: Exclude<Tool, 'select'>; label: string };

const edges = ['x', 'y', 'x2', 'y2'] as const;

function evidenceTitle(e: ScanReport['evidence'][number]) {
  return e.title === '套印禁止' ? '实体套印前建议核对' : e.title;
}

function EvidenceList({ report }: { report: ScanReport }) {
  return (
    <ul className="evidence-list">
      {report.evidence.map((e) => (
        <li key={e.title}>
          <strong>{localEvidenceText(evidenceTitle(e))}</strong>
          <span>{localEvidenceText(e.detail)}</span>
        </li>
      ))}
    </ul>
  );
}
function scanIssue(report?: ScanReport) {
  if (!report || report.quality === 'ok') return '';
  if (report.quality === 'poor') return localEvidenceText('疑似空白或过暗');
  if (report.rotationHint === 'check-quarter-turn') return t("方向待核对", "Check orientation");
  return localEvidenceText(
    report.evidence.map(evidenceTitle).find((title) =>
      ['检查对比度与页边', '混合纸面尺寸', '答题框内信号稀少', '实体套印前建议核对'].includes(title),
    ) ?? "扫描质量待核对"
  );
}

export function IntakePanel({
  onlineQueueActive,
  batch,
  index,
  queue,
  onRun,
  onRunOne,
  onStop,
  onSelect,
  onViewPage,
  onReview,
  onSetup,
}: {
  onlineQueueActive: boolean;
  batch: Batch;
  index: number;
  queue: Progress | null;
  onRun: () => void;
  onRunOne: () => void;
  onStop: () => void;
  onSelect: (i: number) => void;
  onViewPage: (i: number) => void;
  onReview: () => void;
  onSetup: () => void;
}) {
  const stats = batchReviewSummary(batch);
  const pages = batch.pages.map((p, i) => {
    const job = jobDisplay(batch, i);
    const scan = job?.status === 'ready' ? job.result?.scan : undefined;
    const issue =
      scanIssue(scan) ||
      (stats.mixed.includes(i) ? t("与首页尺寸不同", "Different size from page 1") : '') ||
      (stats.extremes.includes(i) ? t("分数偏离批次中位数", "Score differs from the batch median") : '');
    return { p, job, scan, issue };
  });
  const { job, scan, issue } = pages[index];
  const ready = pages.filter(({ job }) => job?.status === 'ready').length;
  const failed = pages.filter(({ job }) => job?.status === 'failed').length;
  const pending = pages.some(({ job, p }) => job?.status !== 'ready' && !approved(p, batch));

  return (
    <div className="intake-pane">
      <div className="assist-actions left">
        <button
          type="button"
          className="primary"
          onClick={batch.setup.confirmed ? onRun : onSetup}
          disabled={!!queue || (batch.setup.confirmed && !pending)}
        >
          <ScanLine size={16} />
          {batch.setup.confirmed ? t("检查未完成的页", "Check remaining pages") : t("先确认任务与模板", "Confirm the task and template first")}
        </button>
        <button
          type="button"
          className="outline"
          onClick={onRunOne}
          disabled={!!queue || !batch.setup.confirmed || approved(batch.pages[index], batch)}
        >
          {t("重查当前页", "Recheck current page")}
        </button>
        {queue && !onlineQueueActive && (
          <button type="button" className="outline" onClick={onStop}>
            {t("停止队列", "Stop queue")}
          </button>
        )}
        <span role="status">
          {queue && !onlineQueueActive
            ? t(`正在检查 ${queue.done} / ${queue.total} 页`, `Checking ${queue.done} / ${queue.total} pages`)
            : t(`已检查 ${ready} / ${pages.length} 页${failed ? '，失败 ' + failed + ' 页' : ''}`,
                `Checked ${ready} / ${pages.length} pages${failed ? ', failed: ' + failed : ''}`)}
        </span>
      </div>
      <div className="intake-grid">
        <div>
          <h3>{t("逐页筛查", "Page checks")}</h3>
          <ol className="intake-list">
            {pages.map(({ p, job, scan, issue }, i) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={i === index ? 'selected' : ''}
                  onClick={() => onSelect(i)}
                  aria-current={i === index ? 'page' : undefined}
                >
                  <strong>{t(`第 ${i + 1} 页`, `Page ${i + 1}`)}</strong>
                  <small>
                    {displayAngle(p)}° · {approved(p, batch) ? t("已确认", "Confirmed") : t("待复核", "Awaiting review")}
                  </small>
                  <span className={'assist-priority ' + (issue ? 'review' : 'normal')}>
                    {issue || (scan ? t("已检查", "Checked") : job ? reviewLabel(job.status) : t("未检查", "Not checked"))}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        <div className="assist-section">
          <h3>
            {t(`第 ${index + 1} 页`, `Page ${index + 1}`)} · {issue || (scan ? t("未见明显异常", "No issues detected") : t("待检查", "Not checked yet"))}
          </h3>
          {job?.error && (
            <p className="modal-warn" role="status">
              {displaySystemMessage(job.error)}
            </p>
          )}
          <div className="assist-actions left">
            <button type="button" className="outline compact" onClick={() => onViewPage(index)}>
              {t(`查看第 ${index + 1} 页`, `View page ${index + 1}`)} <ArrowRight size={14} />
            </button>
            {scan && (
              <button type="button" className="outline compact" onClick={onReview}>
                {t("查看本页建议", "View page suggestions")}
              </button>
            )}
          </div>
          {scan && (
            <details>
              <summary>{t("本地检查详情", "Local check details")}</summary>
              <EvidenceList report={scan} />
            </details>
          )}
          {pages.some((page, i) => i !== index && page.issue) && (
            <div className="aside-topic">
              <h3>{t("其他待核对的页", "Other pages to check")}</h3>
              <ul className="evidence-list">
                {pages.map(
                  ({ p, issue }, i) =>
                    i !== index &&
                    issue && (
                      <li key={p.id}>
                        {issue} ·{' '}
                        <button type="button" className="outline compact" onClick={() => onViewPage(i)}>
                          {t(`查看第 ${i + 1} 页`, `View page ${i + 1}`)}
                        </button>
                      </li>
                    ),
                )}
              </ul>
            </div>
          )}
          {stats.median !== null && <p className="assist-hint">{t('批次分数中位数', 'Batch median score')} {stats.median}</p>}
        </div>
      </div>
    </div>
  );
}

type SuggestionDraft = {
  score?: boolean;
  scoreSpot?: boolean;
  transcript?: boolean;
  intake?: boolean;
  ink?: string[];
  humanScore?: string;
  edited?: string;
  reason?: string;
};
export type SuggestionDrafts = Map<string, { attempt: string; draft: SuggestionDraft }>;

type SuggestionProps = {
  drafts: SuggestionDrafts;
  hasOnlineQueue: boolean;
  batch: Batch;
  p: Page;
  doc: DocumentView;
  job: Job | null;
  queue: Progress | null;
  onRun: () => void;
  onStop: () => void;
  onDecide: (s: Disposition, o: ReviewOptions) => boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onSetup: () => void;
};

export function SuggestionPanel(props: SuggestionProps) {
  const { p, job } = props;
  const round = [p.id, job?.basis.attemptId, job?.status].join('/');
  return (
    <>
      <span className="visually-hidden" role="status">
        {!props.hasOnlineQueue && job?.status === 'ready' ? t(`第 ${p.sourceIndex + 1} 页的建议已就绪。`, `Suggestions for page ${p.sourceIndex + 1} are ready.`) : ''}
      </span>
      <PageSuggestions key={round} {...props} />
    </>
  );
}

function PageSuggestions({
  drafts,
  hasOnlineQueue,
  batch,
  p,
  doc,
  job,
  queue,
  onRun,
  onStop,
  onDecide,
  onPrev,
  onNext,
  onClose,
  onSetup,
}: SuggestionProps) {
  const result =
    job?.status === 'ready' && batch.setup.revision === job.basis.contextRevision ? job.result : null;
  const online = !!result && result.provider !== 'offline-assistant-v1';
  const source = online ? t("本轮 AI 建议", "AI suggestions for this run") : batch.kind === 'demo' ? t("合成固定建议", "Preset demo suggestions") : t("本地验页", "Local page check");
  const decision = p.aid.decision?.contextRevision === batch.setup.revision ? p.aid.decision : null;
  const decidedThisRound = !!decision && (!job || decision.attemptId === job.basis.attemptId);
  const frozen = approved(p, batch);
  const usable = !!result && batch.setup.confirmed && !decidedThisRound && !frozen;
  const attempt = job?.basis.attemptId;
  // A page keeps its unsubmitted choices while the teacher visits another page or closes the panel.
  const pageKey = JSON.stringify([batch.instance ?? batch.id, p.id]);
  const [draft, setDraft] = useState<SuggestionDraft>(() => {
    const prior = drafts.get(pageKey);
    return prior && prior.attempt === attempt ? prior.draft : {};
  });
  const [verifiedPreview, setVerifiedPreview] = useState<PreviewDrawing | null>(null);
  const scoreAvailable = batch.setup.scoringEnabled !== false && !!result?.grade && p.score === null;
  const transcriptAvailable = !!result?.transcript?.text.trim() && !p.aid.transcript;
  const existing = useMemo(() => new Set(p.marks.map(mark => mark.id)), [p.marks]);
  const capacity = Math.max(0, 100 - p.marks.length);
  const marksToAdd = useMemo(() => result?.ink.filter(({mark}) => !existing.has(mark.id)) ?? [],
    [result, existing]);
  const selectedInk = draft.ink;
  const previewInk = useMemo(() =>
    usable ? marksToAdd.filter(({mark}) => !selectedInk || selectedInk.includes(mark.id)).slice(0, capacity)
      : result?.ink.filter(({mark}) => existing.has(mark.id)) ?? [],
    [usable, marksToAdd, selectedInk, capacity, result, existing]);
  const score = usable && scoreAvailable && (draft.score ?? true);
  const canPlaceScore = usable && batch.setup.scoringEnabled !== false && !!result?.scoreSpot &&
    !p.scoreSpot && (score || p.score !== null);
  const include = {
    score,
    scoreSpot: canPlaceScore && (draft.scoreSpot ?? true),
    transcript: usable && transcriptAvailable && (draft.transcript ?? true),
    intake: usable && (draft.intake ?? false),
    ink: usable ? previewInk.map(({mark}) => mark.id) : [],
  };
  const humanScore = draft.humanScore ?? String(result?.grade?.score ?? '');
  const paperScore = batch.setup.scoringEnabled === false ? null :
    include.score && humanScore.trim() && scoreOk(Number(humanScore), batch.maxScore) ? Number(humanScore) : p.score;
  const paperSpot = batch.setup.scoringEnabled === false ? null : include.scoreSpot ? result?.scoreSpot ?? null : p.scoreSpot;
  const previewRequest = useMemo(() => ({ doc, p, ink: previewInk, score: paperScore, scoreSpot: paperSpot, max: batch.maxScore }),
    [doc, p, previewInk, paperScore, paperSpot, batch.maxScore]);
  const verified = verifiedPreview?.request === previewRequest ? verifiedPreview : null;
  const previewReady = !!verified;
  const reason = draft.reason ?? '';
  const edited = draft.edited ?? result?.transcript?.text ?? '';
  function editDraft(patch: SuggestionDraft) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (attempt) drafts.set(pageKey, { attempt, draft: next });
  }
  const selected = include.intake || include.score || include.scoreSpot || include.transcript || include.ink.length > 0;
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const [needsReason, setNeedsReason] = useState(false);
  const adoptionHint = !selected ? t("请勾选要采用的建议，或选择保留人工批阅。", "Select suggestions to apply, or keep your own review.")
    : include.score && (!humanScore.trim() || !scoreOk(Number(humanScore), batch.maxScore))
      ? t(`请填写 0–${batch.maxScore} 分的采用分数，步长 0.5。`, `Enter a score from 0 to ${batch.maxScore} in steps of 0.5.`)
    : include.transcript && !edited.trim() ? t("请补全所选转写，或取消采用转写。", "Complete the selected transcript or deselect it.")
    : (include.ink.length > 0 || include.scoreSpot) && !previewReady ? t("请在纸面预览中核对所选批注；载入失败时可重试或取消该项。", "Check the selected changes in the page preview. If it fails to load, retry or deselect them.")
    : '';
  const showDecision = !!decision && (decidedThisRound || !result);
  const busy = job?.status === 'queued' || job?.status === 'running';
  function decide(status: Disposition, options: ReviewOptions) {
    if (onDecide(status, options) && attempt) drafts.delete(pageKey);
  }
  function adopt() {
    if (!usable || adoptionHint) return;
    decide('adopted', {
      reason,
      selections: { ...include, transcriptText: edited, scoreValue: Number(humanScore) },
    });
  }
  function toggle(field: 'intake' | 'score' | 'scoreSpot' | 'transcript') {
    editDraft({ [field]: !include[field] });
  }
  function toggleMark(id: string) {
    const ink = include.ink.includes(id)
      ? include.ink.filter(markId => markId !== id)
      : [...include.ink, id];
    editDraft({ ink });
  }
  const hasContent = !!(result?.grade || result?.transcript || result?.ink.length);
  const notes = online ? result?.notes : result?.notes.filter((_, i) => !hasContent || i > 0);
  return (
    <div className="suggestion-pane">
      <div className="assist-heading suggestions-page">
        <h3>{t(`第 ${p.sourceIndex + 1} 页`, `Page ${p.sourceIndex + 1}`)}</h3>
        {result && <span className="assist-tag">{source}</span>}
        <button
          type="button"
          className="outline compact"
          onClick={onPrev}
          disabled={p.sourceIndex === 0}
        >
          {t("上页", "Previous page")}
        </button>
        <button
          type="button"
          className="outline compact"
          onClick={onNext}
          disabled={p.sourceIndex === batch.pages.length - 1}
        >
          {t("下页", "Next page")}
        </button>
      </div>
      {job?.error && (
        <p role="status" className="modal-warn">
          {displaySystemMessage(job.error)}
        </p>
      )}
      {busy && !hasOnlineQueue && <p role="status">{queue && job ? reviewLabel(job.status) : t("上次处理已中断，请重试。", "The previous run was interrupted. Retry when ready.")}</p>}
      {showDecision && (
        <p className="modal-good" role="status">
          <Check size={15} /> {reviewLabel(decision.status)}
          {decision.reason !== '教师选择人工批阅' && ` · ${decisionReason(decision)}`}
        </p>
      )}
      {frozen && <p className="assist-hint">{t("本页已确认，回到教师复核可重新打开。", "This page is confirmed. Reopen it in Teacher review.")}</p>}
      {!result && !frozen && !busy && (
        <p>
          {!batch.setup.confirmed
            ? t("先确认本批次任务。", "Confirm the batch task first.")
            : batch.kind === 'demo'
              ? t("查看这页的固定建议，或用自己的 Key 重新批阅。", "View the preset suggestions, or use your API key to review this page again.")
              : t("使用 AI 助手批阅所选整页，也可以保留人工批阅。", "Review the selected pages with the AI assistant, or keep your own review.")}
        </p>
      )}
      {!frozen && !(hasOnlineQueue && queue) && (
        <div className="assist-actions left">
          <button
            type="button"
            className="outline"
            onClick={batch.setup.confirmed ? onRun : onSetup}
            disabled={!!queue}
          >
            <ScanLine size={16} />
            {!batch.setup.confirmed
              ? t("打开任务与模板", "Open task and template")
              : batch.kind === 'demo'
                ? t("生成本页离线建议", "Generate offline suggestions for this page")
                : t("本地检查这页", "Check this page locally")}
          </button>
          {queue && !hasOnlineQueue && (
            <button type="button" className="outline" onClick={onStop}>
              {t("停止队列", "Stop queue")}
            </button>
          )}
        </div>
      )}
      {notes && notes.length > 0 && (
        <ul className="proposal-notes">
          {notes.map((n, i) => (
            <li key={i}>{online ? n : localEvidenceText(n)}</li>
          ))}
        </ul>
      )}
      {batch.setup.scoringEnabled !== false && result?.grade && (
        <section className="assist-section" aria-label={t("分数与分项依据", "Score and supporting evidence")}>
          <div className="assist-heading">
            <h3>{t("分数与分项依据", "Score and supporting evidence")}</h3>
            <strong>
              {t('建议', 'Suggested')} {result.grade.score} / {batch.maxScore}
            </strong>
          </div>
          {online && <p>{result.grade.review}</p>}
          <ul className="evidence-list rubric-evidence">
            {result.grade.breakdown.map((c) => {
              const item = batch.setup.rubric.find((r) => r.id === c.id);
              return (
                <li key={c.id}>
                  <strong>
                    {item?.label} · {c.points} / {item?.weight}
                  </strong>
                  <span>{c.reason}</span>
                </li>
              );
            })}
          </ul>
          <div className="assist-heading">
            <label className="assist-check">
              <input
                type="checkbox"
                disabled={!usable || !scoreAvailable}
                checked={include.score}
                onChange={() => toggle('score')}
              />
              {t("采用分数", "Use suggested score")}{p.score !== null ? t(`（已有教师分数 ${p.score}）`, ` (teacher score: ${p.score})`) : ''}
            </label>
            {scoreAvailable && (
              <input
                className="suggested-score"
                type="number"
                aria-label={t("采用分数值", "Score to apply")}
                value={humanScore}
                min="0"
                max={batch.maxScore}
                step=".5"
                disabled={!usable || !include.score}
                onChange={(e) => editDraft({ humanScore: e.target.value })}
              />
            )}
          </div>
          {result.scoreSpot && !p.scoreSpot && (
            <label className="assist-check">
              <input
                type="checkbox"
                disabled={!canPlaceScore}
                checked={include.scoreSpot}
                onChange={() => toggle('scoreSpot')}
              />
              {online ? t('采用建议的纸面落分位置', 'Use suggested score position')
                : t('在样张的分数格落下该分数', 'Place the score in the sample score box')}
            </label>
          )}
        </section>
      )}
      {result && (result.ink.length > 0 || (batch.setup.scoringEnabled !== false && result.grade && result.scoreSpot)) && (
        <section className="assist-section" aria-label={t("原位批注", "On-page suggestions")}>
          <div className="assist-heading">
            <h3>{result.ink.length ? t("原位批注", "On-page suggestions") : t("纸面落分预览", "Score placement preview")}</h3>
            <span>{result.ink.length > 0 && t(`${result.ink.length} 条建议`, `${result.ink.length} suggestion${result.ink.length === 1 ? '' : 's'}`)}</span>
          </div>
          <InkPreview request={previewRequest} onReady={setVerifiedPreview} />
          {result.ink.map(({ mark, reason }) => {
            const applied = p.marks.find(item => item.id === mark.id);
            const actual = applied ?? mark;
            const inPreview = !!applied || previewInk.some(item => item.mark.id === mark.id);
            const hint = correctionPlacementHint(actual, verified?.placements?.get(mark.id), inPreview ? 'pending' : 'unselected');
            return (
              <label key={mark.id} className="assist-check annotation-option">
                <input
                  type="checkbox"
                  disabled={
                    !usable ||
                    !!applied ||
                    (!include.ink.includes(mark.id) && (!previewReady || include.ink.length >= capacity))
                  }
                  checked={include.ink.includes(mark.id)}
                  onChange={() => toggleMark(mark.id)}
                />
                <span>
                  <strong>
                    {toolLabel(mark.kind)} · {correctionCaption(mark, t('笔迹', 'Mark'))}
                  </strong>
                  <small>{reason}{applied && t('（复核中已有此处批注）', ' (this passage already has an annotation)')}</small>
                  {applied && applied.label !== mark.label && <small>{applied.label
                    ? t(`当前批注文字为「${applied.label}」。`, `Current annotation text: “${applied.label}”.`)
                    : t('当前批注没有改词文字。', 'The current annotation has no correction text.')}</small>}
                  {hint && <small className="placement-hint">{hint}</small>}
                </span>
              </label>
            );
          })}
          {marksToAdd.length > capacity && (
            <p className="modal-warn">{t(`本页还可添加 ${capacity} 条批注，可取消已选项后改选。`, `Room for ${capacity} more annotations. Deselect an item to choose another.`)}</p>
          )}
        </section>
      )}
      {result?.transcript && (
        <section className="assist-section">
          <div className="assist-heading">
            <h3>{t("作答转写", "Response transcript")}</h3>
          </div>
          <label className="assist-check">
            <input
              type="checkbox"
              disabled={!usable || !transcriptAvailable}
              checked={include.transcript}
              onChange={() => toggle('transcript')}
            />
            {t("采用并核对转写", "Use and verify transcript")}{p.aid.transcript ? t("（已有教师转写）", " (teacher transcript already recorded)") : ''}
          </label>
          <textarea
            className="transcript-box"
            readOnly={!usable || !include.transcript}
            aria-label={t("建议转写", "Suggested transcript")}
            rows={3}
            maxLength={8000}
            value={edited}
            onChange={(e) => editDraft({ edited: e.target.value })}
          />
        </section>
      )}
      {result && (
        <details className="assist-section" open={!hasContent || undefined}>
          <summary>{t('纸面检查', 'Page check')} · {reviewLabel(result.scan.quality)}</summary>
          <EvidenceList report={result.scan} />
          <label className="assist-check">
            <input
              type="checkbox"
              disabled={!usable}
              checked={include.intake}
              onChange={() => toggle('intake')}
            />
            {t("采用验页提醒，继续人工核对", "Keep the page-check reminder for manual review")}
          </label>
        </details>
      )}
      {batch.setup.confirmed && !frozen && !showDecision && (
        <>
          <label className="reason-label">
            {t("备注或处理理由", "Note or reason")}
            <textarea
              maxLength={300}
              rows={1}
              value={reason}
              onChange={(e) => editDraft({ reason: e.target.value })}
              ref={reasonField}
              aria-invalid={needsReason && !reason.trim()}
              aria-describedby={needsReason && !reason.trim() ? 'reject-hint' : undefined}
              placeholder={t("退回时请填写理由", "Give a reason when rejecting suggestions")}
            />
          </label>
          {needsReason && !reason.trim() && <p id="reject-hint" className="assist-hint action-hint" role="alert">{t("请填写退回理由。", "Enter a reason for rejecting the suggestions.")}</p>}
          {usable && adoptionHint && <p id="adoption-hint" className="assist-hint action-hint" role="status">{adoptionHint}</p>}
          <footer className="assist-actions assistant-apply">
            <button
              type="button"
              className="outline"
              onClick={() => decide('manual', { reason: reason.trim() || '教师选择人工批阅' })}
            >
              {t("保留人工批阅", "Keep teacher review")}
            </button>
            {result && (
              <button
                type="button"
                className="outline"
                disabled={!usable}
                onClick={() => {
                  if (reason.trim()) return decide('rejected', { reason });
                  setNeedsReason(true);
                  reasonField.current?.focus();
                }}
              >
                {t("退回本页建议", "Reject page suggestions")}
              </button>
            )}
            {result && (
              <button
                type="button"
                className="primary"
                disabled={!usable || !!adoptionHint}
                aria-describedby={adoptionHint ? 'adoption-hint' : undefined}
                onClick={adopt}
              >
                <Check size={16} />
                {t("采用所选项", "Apply selected items")}
              </button>
            )}
          </footer>
        </>
      )}
      {(showDecision || frozen) && (
        <footer className="assist-actions">
          <button type="button" className="primary" onClick={onClose}>
            {t("回到教师复核", "Back to teacher review")} <ArrowRight size={16} />
          </button>
        </footer>
      )}
    </div>
  );
}

export function CoordinatesPanel({ kind, scoringEnabled, onPlace }: { kind: Tool; scoringEnabled: boolean; onPlace: (p: Placement) => void }) {
  const [mark, setMark] = useState<Placement>({
    kind: kind === 'select' ? 'underline' : kind,
    x: 20,
    y: 30,
    x2: 50,
    y2: 31,
    label: '',
  });
  const number = (label: string, k: keyof Region) => (
    <label key={k}>
      {label}
      <input
        aria-label={label}
        type="number"
        min="0"
        max="100"
        step=".5"
        value={mark[k]}
        onChange={(e) => setMark({ ...mark, [k]: Number(e.target.value) })}
        required
      />
    </label>
  );
  return (
    <form
      className="coordinates-form"
      onSubmit={(e) => {
        e.preventDefault();
        const s = { ...mark };
        for (const k of edges) s[k] = Number(s[k]) / 100;
        onPlace(s);
      }}
    >
      <p>{t("从纸面左上角起，输入批注的横向和纵向百分比。", "Enter coordinates as percentages from the top-left corner of the page.")}</p>
      <label>
        {t("工具", "Tool")}
        <select
          aria-label={t("坐标批注工具", "Annotation tool")}
          value={mark.kind}
          onChange={(e) => setMark({ ...mark, kind: e.target.value as Placement['kind'] })}
        >
          {Object.keys(scoringEnabled ? { ...MARK_KINDS, score: true } : MARK_KINDS).map((k) => (
            <option key={k} value={k}>
              {toolLabel(k as Placement['kind'])}
            </option>
          ))}
        </select>
      </label>
      <div className="region-inputs">
        {number(t("起点横向 %", "Start X (%)"), 'x')}
        {number(t("起点纵向 %", "Start Y (%)"), 'y')}
        {mark.kind !== 'score' && mark.kind !== 'caret' && (
          <>
            {number(t("终点横向 %", "End X (%)"), 'x2')}
            {number(t("终点纵向 %", "End Y (%)"), 'y2')}
          </>
        )}
      </div>
      {['note', 'caret', 'refine', 'underline'].includes(mark.kind) && (
        <label>
          {mark.kind === 'caret' ? t("插入的文字", "Text to insert") : t("纸面文字", "Text on paper")}
          <input
            aria-label={t("坐标批注文字", "Annotation text")}
            maxLength={120}
            value={mark.label}
            onChange={(e) => setMark({ ...mark, label: e.target.value })}
            required={mark.kind === 'note'}
          />
        </label>
      )}
      <footer className="assist-actions">
        <button className="primary" type="submit">
          <Check size={16} /> {t("添加到当前页", "Add to current page")}
        </button>
      </footer>
    </form>
  );
}

interface PreviewRequest {
  doc: DocumentView;
  p: Page;
  ink: InkSuggestion[];
  score: Page['score'];
  scoreSpot: Page['scoreSpot'];
  max: number;
}
interface PreviewDrawing {
  request: PreviewRequest;
  paper: HTMLCanvasElement;
  placements: Map<string, InkPlacement> | null;
  layoutHeight: number;
}

function InkPreview({ request, onReady }: {
  request: PreviewRequest;
  onReady: (drawing: PreviewDrawing | null) => void;
}) {
  const { doc, p, ink, score, scoreSpot, max } = request;
  const preview = useRef<HTMLCanvasElement>(null);
  const [drawing, setDrawing] = useState<PreviewDrawing | null>(null);
  const [focus, setFocus] = useState('');
  const [failed, setFailed] = useState<PreviewRequest | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = drawing?.request === request ? drawing : null;
  const error = failed === request;
  const focused = ink.find(item => item.mark.id === focus)?.mark;
  const mark = focused && (p.marks.find(item => item.id === focus) ?? focused);

  useEffect(() => {
    let active = true;
    let task: RenderTask | undefined;
    setFailed(null);
    setDrawing(null);
    onReady(null);
    (async () => {
      const src = await doc.pdf.getPage(p.sourceIndex + 1);
      if (!active) return;
      const paper = document.createElement('canvas');
      const size = displaySize(p);
      task = makeRender(src, paper, p, 1700 / Math.max(size.width, size.height));
      const existing = new Set(p.marks.map(mark => mark.id));
      const marks = [...p.marks, ...ink.map(item => item.mark).filter(mark => !existing.has(mark.id))];
      await Promise.all([task.promise, ensureInkFont(hasChineseInk(marks))]);
      if (!active) return;
      const surface = marks.some(needsInkLayout) ? await getInkSurface(doc.pdf, p) : null;
      if (!active) return;
      const placements = drawInk(
        paper.getContext('2d')!, paper.width, paper.height,
        { marks, score, scoreSpot, privacyMasks: p.privacyMasks }, max, { surface },
      );
      setDrawing({ request, paper, placements,
        layoutHeight: PAPER_WIDTH * (surface ? surface.height / surface.width : paper.height / paper.width) });
    })().catch(() => {
      if (active) setFailed(request);
    });
    return () => {
      active = false;
      task?.cancel();
    };
  }, [request, doc, p, ink, score, scoreSpot, max, onReady, attempt]);

  useLayoutEffect(() => {
    const canvas = preview.current;
    if (!canvas || !current) return;
    const { paper, placements, layoutHeight } = current;
    let left = 0, top = 0, right = 1, bottom = 1;
    if (mark) {
      const anchor = mark.sourceBox ?? mark;
      const placed = placements?.get(mark.id);
      const bounds = [anchor, mark];
      for (const text of [placed?.label, placed?.tag]) {
        if (!text) continue;
        const box = text.bounds;
        bounds.push({x: box.x / PAPER_WIDTH, x2: box.x2 / PAPER_WIDTH, y: box.y / layoutHeight, y2: box.y2 / layoutHeight});
      }
      left = Math.max(0, Math.min(...bounds.map(b => Math.min(b.x, b.x2))) - 0.04);
      top = Math.max(0, Math.min(...bounds.map(b => Math.min(b.y, b.y2))) - 0.035);
      right = Math.min(1, Math.max(...bounds.map(b => Math.max(b.x, b.x2)), left + 0.20) + 0.04);
      bottom = Math.min(1, Math.max(...bounds.map(b => Math.max(b.y, b.y2))) + 0.05);
    }
    const x = Math.floor(left * paper.width), y = Math.floor(top * paper.height);
    canvas.width = Math.ceil(right * paper.width) - x;
    canvas.height = Math.ceil(bottom * paper.height) - y;
    const context = canvas.getContext('2d');
    if (context) {
      context.drawImage(paper, x, y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
      onReady(current);
    } else {
      setFailed(request);
      onReady(null);
    }
  }, [current, mark, onReady, request]);

  return (
    <figure className="assist-proposal-preview">
      <label>
        {t("预览批注位置", "Preview annotation location")}
        <select value={mark?.id ?? ''} onChange={(event) => setFocus(event.target.value)}>
          <option value="">{t("整页", "Full page")}</option>
          {ink.map(({ mark }, i) => (
            <option key={mark.id} value={mark.id}>
              {t(`第 ${i + 1} 条`, `Suggestion ${i + 1}`)} · {toolLabel(mark.kind)}{mark.excerpt && ` · ${mark.excerpt}`}
            </option>
          ))}
        </select>
      </label>
      {current && !error && <canvas ref={preview} aria-label={t("原位批注预览", "On-page annotation preview")} />}
      {error ? (
        <div role="status">
          {t("原稿预览加载失败。", "The original page preview could not be loaded.")}{' '}
          <button type="button" className="outline compact" onClick={() => setAttempt((v) => v + 1)}>
            {t("重新加载预览", "Reload preview")}
          </button>
        </div>
      ) : (
        !current && <span role="status">{t("正在加载原稿…", "Loading original page…")}</span>
      )}
    </figure>
  );
}
