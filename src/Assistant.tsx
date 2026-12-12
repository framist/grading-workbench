import { displaySystemMessage, t } from './i18n';
import { correctionCaption, correctionPlacementHint, decisionReason, localEvidenceText, reviewLabel } from './reviewLabels';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, LocateFixed, ScanLine } from 'lucide-react';
import { ToolIcon } from './ToolIcon';
import type { InkSuggestion, ScanReport } from './provider-contract';
import type {
  Batch,
  DocumentView,
  Disposition,
  Job,
  Page,
  Progress,
  ReviewOptions,
} from './types';
import { countAdoptablePages, suggestionChoices, suggestionDraftKey, suggestionInkChoices, type SuggestionDraft, type SuggestionDrafts } from './batchAdoption.ts';
import { approved, displaySize, scoreOk, toolLabel } from './model.ts';
import { drawInk } from './ink.ts';
import { ensureInkFont, hasChineseInk } from './inkFontLoader.ts';
import { needsInkLayout, type InkPlacement } from './inkLayout.ts';
import { getInkSurface } from './inkSurface.ts';

function EvidenceList({ evidence }: { evidence: ScanReport['evidence'] }) {
  return (
    <ul className="evidence-list">
      {evidence.map((e) => (
        <li key={e.title}>
          <strong>{localEvidenceText(e.title === '套印禁止' ? '实体套印前建议核对' : e.title)}</strong>
          <span>{localEvidenceText(e.detail)}</span>
        </li>
      ))}
    </ul>
  );
}
type SuggestionProps = {
  footer: HTMLDivElement | null;
  previewHost: HTMLDivElement | null;
  onLocate: () => void;
  drafts: SuggestionDrafts;
  hasOnlineQueue: boolean;
  batch: Batch;
  p: Page;
  doc: DocumentView;
  job: Job | null;
  queue: Progress | null;
  onRun: () => void;
  onStop: () => void;
  onDecide: (s: Disposition, o: ReviewOptions, selectedMark: string | null) => boolean;
  onAdoptAll: () => void;
  onPrev: () => void;
  onNext: () => void;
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
  footer,
  previewHost,
  onLocate,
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
  onAdoptAll,
  onPrev,
  onNext,
}: SuggestionProps) {
  const result =
    job?.status === 'ready' && batch.setup.revision === job.basis.contextRevision ? job.result : null;
  const online = !!result && result.provider !== 'offline-assistant-v1';
  const realSample = batch.kind === 'photo' && !!doc.fixture;
  const source = online ? t("本轮 AI 建议", "AI suggestions for this run")
    : realSample ? t('预设 AI 建议', 'Preset AI suggestions')
    : doc.fixture ? t("样卷建议", "Preset demo suggestions") : t("扫描质量", "Scan quality");
  const decision = p.aid.decision?.contextRevision === batch.setup.revision ? p.aid.decision : null;
  const decidedThisRound = !!decision && (!job || decision.attemptId === job.basis.attemptId);
  const frozen = approved(p, batch);
  const usable = !!result && batch.setup.confirmed && !decidedThisRound && !frozen;
  const attempt = job?.basis.attemptId;
  // A page keeps its unsubmitted choices while the teacher visits another page or closes the panel.
  const pageKey = suggestionDraftKey(batch, p.id);
  const [draft, setDraft] = useState<SuggestionDraft>(() => {
    const prior = drafts.get(pageKey);
    return prior && prior.attempt === attempt ? prior.draft : {};
  });
  const [focus, setFocus] = useState<string | null>(null);
  const [verifiedPreview, setVerifiedPreview] = useState<PreviewDrawing | null>(null);
  const inkChoices = useMemo(() => suggestionInkChoices(p, result, draft.ink, usable), [p, result, draft.ink, usable]);
  const {scoreAvailable, transcriptAvailable, capacity, marksToAdd, previewInk, canPlaceScore,
    include, humanScore, edited, reason, invalid} = suggestionChoices(batch, p, result, draft, usable, inkChoices);
  const adoptable = useMemo(() => countAdoptablePages(batch, drafts), [batch, drafts, draft]);
  const paperScore = batch.setup.scoringEnabled === false ? null :
    include.score && humanScore.trim() && scoreOk(Number(humanScore), batch.maxScore) ? Number(humanScore) : p.score;
  const paperSpot = batch.setup.scoringEnabled === false ? null : include.scoreSpot ? result?.scoreSpot ?? null : p.scoreSpot;
  const previewRequest = useMemo(() => ({ doc, p, ink: previewInk, score: paperScore, scoreSpot: paperSpot, max: batch.maxScore }),
    [doc, p, previewInk, paperScore, paperSpot, batch.maxScore]);
  const verified = verifiedPreview?.request === previewRequest ? verifiedPreview : null;
  const previewReady = !!verified && !!previewHost;
  function editDraft(patch: SuggestionDraft) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (attempt) drafts.set(pageKey, { attempt, draft: next });
  }
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const [needsReason, setNeedsReason] = useState(false);
  const adoptionHint = invalid === 'empty' ? t("请勾选要采用的建议，或选择保留我的批阅。", "Select suggestions to apply, or keep your own review.")
    : invalid === 'score'
      ? t(`请填写 0–${batch.maxScore} 之间的分数，可打半分。`, `Enter a score from 0 to ${batch.maxScore} in steps of 0.5.`)
    : invalid === 'transcript' ? t("请补全作答文字，或取消勾选「采用这段作答文字」。", "Complete the selected transcript or deselect it.")
    : (include.ink.length > 0 || include.scoreSpot) && !previewReady ? t("请等待所选批注的预览。", "Wait for the selected annotations to appear in the preview.")
    : '';
  const showDecision = !!decision && (decidedThisRound || !result);
  const busy = job?.status === 'queued' || job?.status === 'running';
  function decide(status: Disposition, options: ReviewOptions) {
    const selected = status === 'adopted' && focus && include.ink.includes(focus) ? focus : null;
    if (onDecide(status, options, selected) && attempt) drafts.delete(pageKey);
  }
  function adopt() {
    if (!usable || adoptionHint) return;
    decide('adopted', {
      reason,
      selections: { ...include, transcriptText: edited, scoreValue: Number(humanScore) },
    });
  }
  function toggle(field: 'score' | 'scoreSpot' | 'transcript') {
    editDraft({ [field]: !include[field] });
  }
  function toggleMark(id: string) {
    const ink = include.ink.includes(id)
      ? include.ink.filter(markId => markId !== id)
      : [...include.ink, id];
    editDraft({ ink });
  }
  const hasContent = !!(result?.grade || result?.transcript || result?.ink.length);
  const scanIssues = result?.scan.evidence.filter(e => !['纸面规格', '照片比例', '像素采样', '未触发质量警报', '方向仍由教师核对'].includes(e.title)) ?? [];
  const notes = online || realSample ? result?.notes : result?.notes.filter((_, i) => !hasContent || i > 0);
  return (
    <div className="suggestion-pane">
      <div className="assist-heading suggestions-page">

        {result && <span className="assist-tag">{source}</span>}
        {adoptable > 1 && (
          <button type="button" className="outline compact" onClick={onAdoptAll}
            title={t('只采用各页已勾选的建议，跳过已处理的页面。', 'Apply each page’s selections. Pages already handled are skipped.')}>
            {t(`批量采用所选建议（${adoptable} 页）`, `Apply selected suggestions across pages (${adoptable} ${adoptable === 1 ? 'page' : 'pages'})`)}
          </button>
        )}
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
      {realSample && !online && hasContent && <p className="assist-hint">
        {t('AI 已提前批阅这篇作文。本次载入免费，不会发送卷面。','AI reviewed this paper in advance. Loading these suggestions is free and does not send the page.')}
      </p>}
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
      {frozen && <p className="assist-hint">{t("本页已确认。返回我的批阅后可重新打开。", "This page is confirmed. Return to your review to reopen it.")}</p>}
      {!result && !frozen && !busy && !showDecision && !doc.fixture && (
        <p>
          {t("本页暂无 AI 建议。", "No AI suggestions for this page.")}
        </p>
      )}
      {!frozen && !result && !showDecision && doc.fixture && !(hasOnlineQueue && queue) && (
        <div className="assist-actions left">
          <button
            type="button"
            className="outline"
            onClick={onRun}
            disabled={!!queue}
          >
            <ScanLine size={16} />
            {t("载入样例建议", "Load sample suggestions")}
          </button>
          {queue && !hasOnlineQueue && (
            <button type="button" className="outline" onClick={onStop}>
              {t("停止批阅", "Stop grading")}
            </button>
          )}
        </div>
      )}
      {result?.taskMatch && result.taskMatch !== "match" && <p className="modal-warn" role="status">
        {t("请核对这页是否答了同一道题，再决定如何批阅。", "Check that this page answers the same prompt before grading.")}
      </p>}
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
            <h3>{t("建议得分", "Suggested score")}</h3>
            <strong>
              {result.grade.score} / {batch.maxScore}
            </strong>
          </div>
          <details className="score-breakdown">
            <summary>{t('查看评分依据', 'See scoring rationale')}</summary>
            {(online || realSample) && <p>{result.grade.review}</p>}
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
          </details>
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
                aria-label={t("要采用的分数", "Score to apply")}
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
              {online || realSample ? t('把分数标在建议位置', 'Use suggested score position')
                : t('在样卷的分数格里标分', 'Place the score in the sample score box')}
            </label>
          )}
        </section>
      )}
      {result && (result.ink.length > 0 || (batch.setup.scoringEnabled !== false && result.grade && result.scoreSpot)) && (
        <section className="assist-section" aria-label={t("卷面批注", "On-page suggestions")}>
          <div className="assist-heading">
            <h3>{result.ink.length ? t("卷面批注", "On-page suggestions") : t("卷面分数预览", "Score placement preview")}</h3>
            <span>{result.ink.length > 0 && t(`${result.ink.length} 条建议`, `${result.ink.length} suggestion${result.ink.length === 1 ? '' : 's'}`)}</span>
          </div>
          {previewHost && <InkPreview request={previewRequest} host={previewHost}
            focused={result.ink.find(item => item.mark.id === focus)?.mark} onReady={setVerifiedPreview} />}
          {result.ink.map(({ mark, reason }) => {
            const applied = p.marks.find(item => item.id === mark.id);
            const actual = applied ?? mark;
            const kindLabel = toolLabel(mark.kind);
            const caption = correctionCaption(mark, '');
            const hint = correctionPlacementHint(actual, verified?.placements?.get(mark.id), focus === mark.id);
            return (
              <div key={mark.id} className="assist-check annotation-option" data-focused={focus === mark.id}>
                <label>
                  <input
                    type="checkbox"
                    disabled={
                      !usable ||
                      !!applied ||
                      (!include.ink.includes(mark.id) && (!previewReady || include.ink.length >= capacity))
                    }
                    aria-label={t('采用 ', 'Apply ') + (caption || kindLabel)}
                    checked={include.ink.includes(mark.id)}
                    onChange={() => toggleMark(mark.id)}
                  />
                </label>
                <button type="button" className="locate-mark" aria-pressed={focus === mark.id}
                  title={t(`在卷面上定位${kindLabel}批注`, `Locate on page · ${kindLabel}`)}
                  onClick={event => {
                    const button = event.currentTarget;
                    setFocus(focus === mark.id ? null : mark.id);
                    onLocate();
                    // Keep the selected suggestion in view as the phone sheet collapses.
                    requestAnimationFrame(() => button.scrollIntoView({block: 'nearest'}));
                  }}>
                  <ToolIcon tool={mark.kind} />
                  {caption && <span className="visually-hidden">{kindLabel} · </span>}
                  <strong>{caption || kindLabel}</strong>
                  <LocateFixed size={15} aria-hidden="true" />
                  {(reason || applied) && <small>{reason}{applied && t('（这里已有批注）', ' (this passage already has an annotation)')}</small>}
                  {applied && applied.label !== mark.label && <small>{applied.label
                    ? t(`当前批注文字为「${applied.label}」。`, `Current annotation text: “${applied.label}”.`)
                    : t('当前批注没有改词文字。', 'The current annotation has no correction text.')}</small>}
                  {hint && <small className="placement-hint">{hint}</small>}
                </button>
              </div>
            );
          })}
          {marksToAdd.length > capacity && (
            <p className="modal-warn">{t(`本页还可添加 ${capacity} 条批注，可取消已选项后改选。`, `Room for ${capacity} more annotations. Deselect an item to choose another.`)}</p>
          )}
        </section>
      )}
      {result?.transcript && (
        <details className="assist-section">
          <summary>{t("学生作答文字", "Student response")} · {include.transcript ? t('已勾选','Selected') : t('未勾选','Not selected')}</summary>
          {realSample && !online && <p className="assist-hint">{result.transcript.review}</p>}
          <label className="assist-check">
            <input
              type="checkbox"
              disabled={!usable || !transcriptAvailable}
              checked={include.transcript}
              onChange={() => toggle('transcript')}
            />
            {t("采用这段作答文字", "Use this student response")}{p.aid.transcript ? t("（已有学生作答文字）", " (teacher transcript already recorded)") : ''}
          </label>
          <textarea
            className="transcript-box"
            readOnly={!usable || !include.transcript}
            aria-label={t("识别出的作答文字", "Suggested transcript")}
            rows={3}
            maxLength={8000}
            value={edited}
            onChange={(e) => editDraft({ edited: e.target.value })}
          />
        </details>
      )}
      {result && scanIssues.length > 0 && (
        <details className="assist-section" open={!hasContent || undefined}>
          <summary>{t('扫描质量', 'Scan quality')} · {reviewLabel(result.scan.quality)}</summary>
          <EvidenceList evidence={scanIssues} />
        </details>
      )}
      {batch.setup.confirmed && !frozen && !showDecision && (
        <>
          <details className="decision-note" open={needsReason || undefined}>
          <summary>{t("备注或退回理由", "Note or reason for rejection")}</summary>
          <label className="reason-label">
            <textarea aria-label={t("备注或退回理由", "Note or reason for rejection")}
              maxLength={300}
              rows={1}
              value={reason}
              onChange={(e) => editDraft({ reason: e.target.value })}
              ref={reasonField}
              aria-invalid={needsReason && !reason.trim()}
              aria-describedby={needsReason && !reason.trim() ? 'reject-hint' : undefined}
              placeholder={t("退回建议时必填", "Give a reason when rejecting suggestions")}
            />
          </label>
          {needsReason && !reason.trim() && <p id="reject-hint" className="assist-hint action-hint" role="alert"><span className="marker-text">{t("请填写退回理由。", "Enter a reason for rejecting the suggestions.")}</span></p>}
          </details>
          {usable && adoptionHint && <p id="adoption-hint" className="assist-hint action-hint" role="status"><span className="marker-text">{adoptionHint}</span></p>}
          {footer && createPortal(<footer className="assist-actions assistant-apply">
            <button
              type="button"
              className="outline"
              onClick={() => decide('manual', { reason: reason.trim() || '教师选择人工批阅' })}
            >
              {t("保留我的批阅", "Keep my grading")}
            </button>
            {result && (
              <button
                type="button"
                className="outline"
                disabled={!usable}
                onClick={() => {
                  if (reason.trim()) return decide('rejected', { reason });
                  setNeedsReason(true);
                  requestAnimationFrame(() => reasonField.current?.focus());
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
                {t("采用所选建议", "Apply selected suggestions")}
              </button>
            )}
          </footer>, footer)}
        </>
      )}
    </div>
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
  placements: Map<string, InkPlacement> | null;
}

// This transparent proof replaces the committed ink visually only. It cannot be saved or exported.
function InkPreview({request, host, focused, onReady}: {
  request: PreviewRequest;
  host: HTMLDivElement;
  focused?: InkSuggestion['mark'];
  onReady: (drawing: PreviewDrawing | null) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useLayoutEffect(() => {
    let current = true;
    const layer = canvas.current!;
    layer.hidden = true;
    setFailed(false);
    onReady(null);
    async function paint() {
      const {doc, p, ink, score, scoreSpot, max} = request;
      const existing = new Set(p.marks.map(mark => mark.id));
      const marks = [...p.marks, ...ink.map(item => item.mark).filter(mark => !existing.has(mark.id))];
      await ensureInkFont(hasChineseInk(marks));
      const surface = marks.some(needsInkLayout) ? await getInkSurface(doc.pdf, p) : null;
      if (!current) return;
      const size = displaySize(p);
      layer.width = Math.ceil(size.width * 2);
      layer.height = Math.ceil(size.height * 2);
      const placements = drawInk(layer.getContext('2d')!, layer.width, layer.height,
        {marks, score, scoreSpot, privacyMasks: p.privacyMasks}, max, {surface});
      layer.hidden = false;
      onReady({request, placements});
    }
    void paint().catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [request, host, attempt, onReady]);

  const box = focused?.sourceBox ?? focused;
  useLayoutEffect(() => {
    if (!box) return;
    const frame = requestAnimationFrame(() => target.current?.scrollIntoView({block:'center', inline:'center'}));
    return () => cancelAnimationFrame(frame);
  }, [box, host]);

  return <>
    {createPortal(<>
      <canvas className="proposal-ink" ref={canvas} aria-label={t('卷面批注预览', 'Preview suggestions')} />
      {box && <div ref={target} className="proposal-location" style={{
        left: Math.min(box.x, box.x2) * 100 + '%', top: Math.min(box.y, box.y2) * 100 + '%',
        width: Math.abs(box.x2 - box.x) * 100 + '%', height: Math.abs(box.y2 - box.y) * 100 + '%',
      }}/>}
    </>, host)}
    {failed && <p role="alert">{t('暂时无法预览批注。','Could not preview marks.')}
      <button className="outline compact" type="button" onClick={() => setAttempt(a => a+1)}>
        {t('重新加载预览', 'Reload preview')}
      </button>
    </p>}
  </>;
}
