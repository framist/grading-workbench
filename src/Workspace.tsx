import { t } from './i18n';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type PointerEvent,
} from 'react';
import type { RenderTask } from 'pdfjs-dist';
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  LoaderCircle,
  MousePointer2,
  PenLine,
  Sparkles,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  createLucideIcon,
  X,
} from 'lucide-react';
import { approved, correctionBounds, displaySize, scoreOk, toolLabel } from './model.ts';
import { jobDisplay, gateMessage } from './assistance.ts';
import { makeRender } from './pdf.ts';
import { drawInk } from './ink.ts';
import { hitInkText, needsInkLayout, type InkPlacement } from './inkLayout.ts';
import { getInkSurface, type InkSurface } from './inkSurface.ts';
import { correctionCaption, correctionPlacementHint, reviewLabel } from './reviewLabels';
import type { Mark, Region } from './provider-contract';
import {
  messageOf,
  type Batch,
  type DocumentView,
  type Job,
  type Page,
  type Point,
  type Tool,
} from './types';
type Preview = Region & Pick<Mark, 'kind' | 'id' | 'label'>;
export interface PaperProof {
  page: Page;
  doc: DocumentView;
  scoringEnabled: boolean;
  placements: ReadonlyMap<string, InkPlacement>;
}
interface PaperProps {
  doc: DocumentView;
  p: Page;
  batch: Batch;
  tool: Tool;
  zoom: number;
  selected: string | null;
  onSelect: (s: string | null) => void;
  onMark: (m: Mark) => void;
  onScore: (p: Point) => void;
  onReady: (v: boolean) => void;
  onProof: (proof: PaperProof | null) => void;
  onError: (s: string) => void;
  disabled: boolean;
}
interface ReviewProps {
  placements: PaperProof['placements'] | null;
  p: Page;
  batch: Batch;
  selected: string | null;
  onSelect: (id: string | null) => void;
  change: (patch: Partial<Page>) => void;
  onApprove: () => void;
  onSetup: () => void;
  unavailable: string;
  onReopen: () => void;
  onAssistant: () => void;
  onRerun: () => void;
  job: Job | null;
  queueActive: boolean;
  next: () => void;
  interact: boolean;
  ready: boolean;
  panelHidden: boolean;
}
export const ICONS = {
  select: MousePointer2,
  underline: Underline,
  refine: createLucideIcon('DashedUnderline', [
    ['path', { d: 'M6 4v5a6 6 0 0 0 12 0V4M3 20h4m3 0h4m3 0h4', key: 'line' }],
  ]),
  caret: ChevronUp,
  circle: Circle,
  strike: Strikethrough,
  note: Type,
  score: PenLine,
};
function scoreOriginLabel(origin: Page['aid']['scoreOrigin']) {
  if (origin === 'preset') return t('教师采用 · 合成预设', 'Teacher accepted · demo preset');
  if (origin === 'model') return t('教师采用 · 模型建议', 'Teacher accepted · model suggestion');
  if (origin === 'teacher') return t('教师填写', 'Entered by teacher');
  return t('已保存的教师评分', 'Saved teacher score');
}

const bounded = (n: number) => Math.max(0, Math.min(1, n));

export function BoardLogo() {
  return (
    <div className="logo">
      <span className="logomark">
        <BookOpen size={19} />
        <span />
      </span>
      <span>{t("批阅台", "Grading workbench")}</span>
      <b>／</b>
      <span className="logoline">{t("英语作文", "English essays")}</span>
    </div>
  );
}
function RailThumb({ doc, p }: Pick<PaperProps, 'doc' | 'p'>) {
  const c = useRef<HTMLCanvasElement>(null),
    host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let active = true,
      task: RenderTask | undefined,
      observer: IntersectionObserver | undefined;
    const start = async () => {
      try {
        const page = await doc.pdf.getPage(p.sourceIndex + 1);
        if (active && c.current) {
          task = makeRender(page, c.current, p, 99 / displaySize(p).width);
          await task.promise;
        }
      } catch {}
    };
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            observer?.disconnect();
            start();
          }
        },
        { rootMargin: '100px' },
      );
      if (host.current) observer.observe(host.current);
    } else start();
    return () => {
      active = false;
      observer?.disconnect();
      task?.cancel();
    };
  }, [doc, p.sourceIndex, p.angle]);
  return (
    <span ref={host} className="thumb">
      <canvas ref={c} aria-hidden="true" />
    </span>
  );
}
export function PageRail({
  doc,
  batch,
  index,
  onSelect,
  onNext,
  panelHidden,
}: {
  doc: DocumentView;
  batch: Batch;
  index: number;
  onSelect: (n: number) => void;
  onNext: () => void;
  panelHidden: boolean;
}) {
  const n = batch.pages.filter((p) => approved(p, batch)).length;
  return (
    <aside className={'rail panel' + (panelHidden ? ' mobile-hide' : '')} aria-label={t("批次页序", "Batch pages")}>
      <div className="rail-head">
        <h2>
          {t("批次页序", "Batch pages")}
        </h2>
      </div>
      <div className="progress-row">
        <span>{t("已确认", "Confirmed")}</span>
        <strong>
          {n}
          <small> / {batch.pages.length} {t("页", "pages")}</small>
        </strong>
      </div>
      <progress value={n} max={batch.pages.length} aria-label={t("复核进度", "Review progress")} />
      <ol className="page-list">
        {batch.pages.map((p, i) => {
          const status = approved(p, batch) ? 'approved' : 'pending';
          const statusLabel = status === 'approved' ? t('已确认', 'Confirmed') : t('待复核', 'Awaiting review');
          const pageNo = String(i + 1).padStart(2, '0');
          const priority = jobDisplay(batch, i)?.result?.priority;
          return (
            <li key={p.id}>
              <button
                type="button"
                className={i === index ? 'page-card current' : 'page-card'}
                aria-current={i === index ? 'page' : undefined}
                onClick={() => onSelect(i)}
                aria-label={t(`第 ${i + 1} 页，${statusLabel}`, `Page ${i + 1}, ${statusLabel}`)}
              >
                <RailThumb doc={doc} p={p} />
                <span className="page-line">
                  <strong>{t(`第 ${pageNo} 页`, `Page ${pageNo}`)}</strong>
                  {p.reference && <small>{batch.kind === 'demo' && doc.fixture?.[i]?.reference === p.reference
                    ? p.reference.replace(/^样卷 (\d+)$/, (_, n: string) => t('样卷 ' + n, 'Sample ' + n))
                    : p.reference}</small>}
                  <span className={'state ' + status}>
                    <i />
                    {statusLabel}
                    {priority && priority !== 'normal' && (
                      <b className="rail-priority" title={reviewLabel(priority)}>
                        {' '}
                        {t("· 优先", "· Priority")}
                      </b>
                    )}
                  </span>
                </span>
                {i === index && <ChevronRight size={16} className="current-arrow" />}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="rail-foot">
        <button
          className="subtle wide"
          type="button"
          onClick={onNext}
          disabled={n === batch.pages.length}
        >
          <ArrowRight size={16} /> {t("跳到待复核", "Next page to review")}
        </button>
      </div>
    </aside>
  );
}

export function Paper({
  doc,
  p,
  batch,
  tool,
  zoom,
  selected,
  onSelect,
  onMark,
  onScore,
  onReady,
  onProof,
  onError,
  disabled,
}: PaperProps) {
  const original = useRef<HTMLCanvasElement>(null),
    ink = useRef<HTMLCanvasElement>(null),
    shell = useRef<HTMLDivElement>(null),
    pointer = useRef<{ id: number; start: Point } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null),
    [hover, setHover] = useState<Point | null>(null),
    [ready, setReady] = useState(false);
  const { width, height } = displaySize(p);
  const placements = useRef<Map<string, InkPlacement> | null>(null);
  const [surfacePage, setSurfacePage] = useState<{
    doc: DocumentView; index: number; angle: number; surface: InkSurface;
  } | null>(null);
  const surface = surfacePage?.doc === doc && surfacePage.index === p.sourceIndex && surfacePage.angle === p.angle
    ? surfacePage.surface : null;
  const needsSurface = p.marks.some(needsInkLayout) || tool === 'caret' || tool === 'refine';
  useEffect(() => {
    let active = true,
      task: RenderTask | undefined;
    setReady(false);
    onReady(false);
    (async () => {
      try {
        const page = await doc.pdf.getPage(p.sourceIndex + 1);
        if (!active || !original.current) return;
        const scale = Math.min(2.25, 1550 / width) * Math.max(1, Math.min(1.25, zoom));
        task = makeRender(page, original.current, p, scale);
        await task.promise;
        if (!active) return;
        const next = needsSurface ? await getInkSurface(doc.pdf, p) : null;
        if (active) {
          setSurfacePage(next ? { doc, index: p.sourceIndex, angle: p.angle, surface: next } : null);
          setReady(true);
          onReady(true);
        }
      } catch (e) {
        if (active) {
          onError(t('本页渲染失败：', 'Page rendering failed: ') + messageOf(e));
          onReady(false);
        }
      }
    })();
    return () => {
      active = false;
      task?.cancel();
    };
  }, [doc, p.sourceIndex, p.angle, zoom, width, needsSurface]);
  useEffect(() => {
    pointer.current = null;
    setPreview(null);
    setHover(null);
  }, [p.id, tool, p.angle]);
  useLayoutEffect(() => {
    if (!ink.current) return;
    const c = ink.current,
      w = Math.ceil(width * 2),
      h = Math.ceil(height * 2);
    c.width = w;
    c.height = h;
    const paperInk = batch.setup.scoringEnabled === false ? { ...p, score: null, scoreSpot: null } : p;
    placements.current = drawInk(c.getContext('2d')!, w, h, paperInk, batch.maxScore, {
      preview, selected, hover, surface,
    });
  }, [p, batch.maxScore, batch.setup.scoringEnabled, width, height, preview, selected, hover, surface]);

  // Announce committed ink after it is painted. Hover, selection and a drag in progress
  // do not change the committed annotations the teacher is reviewing.
  useLayoutEffect(() => {
    if (preview) return;
    onProof(ready && placements.current?.size
      ? { doc, page: p, scoringEnabled: batch.setup.scoringEnabled !== false, placements: placements.current }
      : null);
  }, [p, doc, batch.setup.scoringEnabled, ready, surface, preview, onProof]);

  function at(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    return {
      x: bounded((e.clientX - box.left) / box.width),
      y: bounded((e.clientY - box.top) / box.height),
    };
  }
  function nearest(atPoint: Point) {
    const label = hitInkText(placements.current, surface, atPoint);
    if (label && p.marks.some(mark => mark.id === label)) return label;
    return (
      p.marks
        .slice()
        .reverse()
        .find((m) => {
          const pad = 0.022,
            mx1 = Math.min(m.x, m.x2) - pad,
            mx2 = Math.max(m.x, m.x2) + pad;
          return (
            atPoint.x >= mx1 &&
            atPoint.x <= mx2 &&
            atPoint.y >= Math.min(m.y, m.y2) - pad &&
            atPoint.y <= Math.max(m.y, m.y2) + pad
          );
        })?.id ?? null
    );
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    if (disabled || !ready || e.button !== 0) return;
    const a = at(e);
    if (tool === 'select') {
      onSelect(nearest(a));
      return;
    }
    e.preventDefault();
    if (tool === 'score') {
      onScore(correctionBounds('score', a, a));
      return;
    }
    pointer.current = { id: e.pointerId, start: a };
    e.currentTarget.setPointerCapture(e.pointerId);
    const bounds = correctionBounds(tool, a, a);
    setPreview(bounds ? { kind: tool, id: 'preview', ...bounds, label: '' } : null);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (disabled || !ready) return;
    const a = at(e);
    if (!pointer.current) {
      if (tool !== 'select') setHover(a);
      return;
    }
    if (pointer.current.id !== e.pointerId || tool === 'score' || tool === 'select') return;
    const bounds = correctionBounds(tool, pointer.current.start, a);
    const value = bounds ? { ...bounds, kind: tool, id: 'preview', label: '' } : null;
    setPreview(value);
    setHover(null);
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    if (!pointer.current || pointer.current.id !== e.pointerId || tool === 'score' || tool === 'select')
      return;
    const bounds = correctionBounds(tool, pointer.current.start, at(e));
    pointer.current = null;
    setPreview(null);
    if (bounds)
      onMark({ id: crypto.randomUUID(), kind: tool, ...bounds, label: '', note: '', excerpt: '' });
  }
  return (
    <div className="paper-scroll" ref={shell} tabIndex={0} aria-label={t("扫描页预览区域", "Scanned page preview")}>
      <div
        className="paper-inner"
        style={{ width: `${zoom * 100}%`, '--max-paper': `${zoom * 680}px` } as CSSProperties}
      >
        <div
          className={'paper ' + (tool === 'select' ? 'paper-select' : 'paper-draw')}
          data-ready={ready}
          style={{ aspectRatio: `${width} / ${height}` }}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerLeave={() => setHover(null)}
          onPointerCancel={() => {
            pointer.current = null;
            setPreview(null);
            setHover(null);
          }}
          aria-label={t(`第 ${p.sourceIndex + 1} 页扫描件，纸面批注预览`, `Scanned page ${p.sourceIndex + 1}, annotation preview`)}
        >
          <canvas ref={original} className="paper-image" aria-hidden="true" />
          <canvas
            ref={ink}
            className="paper-ink"
            aria-hidden="true"
            style={{ visibility: ready ? 'visible' : 'hidden' }}
          />
          {!ready && (
            <div className="paper-loading" role="status">
              <LoaderCircle className="spin" size={22} /> {t("正在渲染纸面", "Rendering page…")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MarkCard({
  m,
  placement,
  selected,
  onSelect,
  onUpdate,
  onDelete,
  disabled,
}: {
  m: Mark;
  placement?: InkPlacement;
  selected: boolean;
  onSelect: () => void;
  onUpdate: (p: Partial<Mark>) => void;
  onDelete: () => void;
  disabled: boolean;
}) {
  const Icon = ICONS[m.kind];
  const modelCorrection = m.labelLocation !== undefined || !!m.sourceBox;
  const hint = modelCorrection ? correctionPlacementHint(m, placement, 'pending') : '';
  const labelTitle = modelCorrection ? t('改词文字', 'Correction text') : t('落在纸上的文字', 'Text on paper');
  return (
    <div className={'mark-card' + (selected ? ' mark-active' : '')}>
      <button
        className="mark-title"
        onClick={onSelect}
        aria-expanded={selected}
        type="button"
        aria-label={t(`编辑${toolLabel(m.kind)}批注`, `Edit ${toolLabel(m.kind)} annotation`)}
      >
        <span className="mark-icon">
          <Icon size={15} />
        </span>
        <span>
          <strong>{modelCorrection ? correctionCaption(m, toolLabel(m.kind)) : m.excerpt || toolLabel(m.kind)}</strong>
          {m.excerpt && <small>{toolLabel(m.kind)}</small>}
        </span>
        <ChevronDown aria-hidden="true" size={15} />
      </button>
      {hint && <p className="placement-hint">{hint}</p>}
      {!selected && m.note && <p>{m.note}</p>}
      {selected && (
        <div className="mark-edit">
          {(m.kind === 'note' || m.kind === 'underline' || m.kind === 'refine' || m.kind === 'caret') && (
            <label>
              {labelTitle}
              <textarea
                aria-label={labelTitle}
                maxLength={120}
                rows={2}
                value={m.label}
                onChange={(e) => onUpdate({ label: e.target.value })}
                disabled={disabled}
              />
            </label>
          )}
          <label>
            {t("教师备注（仅在工作台显示）", "Teacher note (workbench only)")}
            <textarea
              maxLength={300}
              rows={2}
              value={m.note}
              onChange={(e) => onUpdate({ note: e.target.value })}
              disabled={disabled}
            />
          </label>
          <button className="del-button" type="button" onClick={onDelete} disabled={disabled}>
            <Trash2 size={14} /> {t("删除标记", "Delete annotation")}
          </button>
        </div>
      )}
    </div>
  );
}
export function Review({
  placements,
  p,
  batch,
  selected,
  onSelect,
  change,
  onApprove,
  onSetup,
  unavailable,
  onReopen,
  onAssistant,
  onRerun,
  job,
  queueActive,
  next,
  interact,
  ready,
  panelHidden,
}: ReviewProps) {
  const isApproved = approved(p, batch);
  const [scoreText, setScoreText] = useState(p.score === null ? '' : String(p.score));
  useEffect(() => {
    setScoreText(p.score === null ? '' : String(p.score));
  }, [p.id, p.score]);
  const scoreField = useRef<HTMLInputElement>(null);
  const [scoreRequested, setScoreRequested] = useState(false);
  const scoring = batch.setup.scoringEnabled !== false;
  const scoreInvalid = scoring && scoreText.trim() !== '' && !scoreOk(Number(scoreText), batch.maxScore);
  const markCount = p.marks.length;
  const corrections = placements && p.marks.filter(mark => mark.label.trim() && placements.has(mark.id));
  const paperCorrections = corrections?.filter(mark => placements?.get(mark.id)?.label).length;
  const fixedSuggestion = job?.result?.provider === 'offline-assistant-v1' && batch.kind === 'demo';
  const gate = gateMessage(batch, p, queueActive);
  const scoreHint = scoreInvalid ? t(`请输入 0–${batch.maxScore} 分，步长 0.5。`, `Enter a score from 0 to ${batch.maxScore} in steps of 0.5.`)
    : scoring && p.score === null ? t("请填写本页得分。", "Enter a score for this page.") : '';
  const setupNeeded = !!gate && !batch.setup.confirmed;
  const reviewSuggestion = !!gate && !scoreInvalid && !!job && ['queued','running','ready'].includes(job.status);
  const showScoreHint = scoreInvalid || (scoreRequested && !!scoreHint);
  const approvalHint = unavailable || (!ready ? t("正在准备卷面，请待原页显示后确认。", "Wait for the original page to load before confirming.") : '')
    || (setupNeeded || reviewSuggestion ? gate : scoreHint || gate);
  const hintAtField = showScoreHint && approvalHint === scoreHint;
  function confirmPage() {
    if (!interact || !ready) return;
    if (setupNeeded) return onSetup();
    if (reviewSuggestion) return onAssistant();
    if (scoreHint) {
      setScoreRequested(true);
      scoreField.current?.focus();
      return;
    }
    if (gate) return onAssistant();
    onApprove();
  }
  function updateScore(v: string) {
    setScoreText(v);
    setScoreRequested(false);
    const now = v.trim() === '' ? null : Number(v);
    if (now !== null && !scoreOk(now, batch.maxScore)) {
      if (isApproved) change({ checked: false });
    } else if (now !== p.score) change({ score: now });
  }
  return (
    <aside
      className={'review panel' + (panelHidden ? ' mobile-hide' : '')}
      aria-label={t("复核表单", "Review form")}
      id="review-panel"
      tabIndex={-1}
    >
      <div className="review-head">
        <div className="title-line">
          <h2>{t("教师复核", "Teacher review")}</h2>
          <span className={`status-pill ${isApproved ? 'confirmed' : ''}`}>
            {isApproved ? <Check size={13} /> : <span className="status-dot" />}
            {isApproved ? t("已确认", "Confirmed") : t("待复核", "Awaiting review")}
          </span>
        </div>
      </div>
      <div className="review-body">
        {scoring && (
          <div className="score-card">
            <div>
              <label htmlFor="teacher-score">{t("本页得分", "Page score")}</label>
              {p.score !== null && (
                <small>{scoreOriginLabel(p.aid.scoreOrigin)}</small>
              )}
            </div>
            <div className="score-field">
              <input
                type="number"
                min="0"
                max={batch.maxScore}
                step=".5"
                inputMode="decimal"
                id="teacher-score"
                ref={scoreField}
                value={scoreText}
                placeholder="—"
                aria-invalid={scoreInvalid || (scoreRequested && p.score === null)}
                aria-describedby={showScoreHint ? 'teacher-score-hint' : undefined}
                onChange={(e) => updateScore(e.target.value)}
                disabled={!interact}
              />
              <span>/ {batch.maxScore}</span>
            </div>
          </div>
        )}
        {showScoreHint && <p id="teacher-score-hint" className="field-error action-hint" role="alert">{scoreHint}</p>}
        <div className="assistant-inline" aria-live="polite">
          <div>
            <strong>{fixedSuggestion ? t("固定演示建议", "Preset suggestions") : t("本页建议", "Page suggestions")}</strong>
            <small>
              {p.aid.decision && (!job || job.basis.attemptId === p.aid.decision.attemptId)
                ? reviewLabel(p.aid.decision.status)
                : job
                  ? reviewLabel(job.status)
                  : t("未生成", "No suggestions yet")}
            </small>
          </div>
          <button className="outline compact" type="button" onClick={onAssistant} disabled={!interact}>
            <Sparkles size={14} /> {t("AI 助手", "AI assistant")}
          </button>
        </div>
        <button className="rerun" onClick={onRerun} disabled={!interact || queueActive}>
          <Sparkles size={15} />
          {t("查看待发送整页", "Preview pages to send")}
        </button>
        {scoring && p.aid.criterionScores && (
          <details className="score-breakdown">
            <summary>{t("已采用分项", "Accepted criterion scores")}</summary>
            <ul>
              {p.aid.criterionScores.map((c) => (
                <li key={c.id}>
                  {batch.setup.rubric.find((r) => r.id === c.id)?.label}{t(`：${c.points} 分`, `: ${c.points} points`)}
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="marks-head">
          <h3>
            {t("纸面批注", "Paper annotations")} <small>{String(markCount).padStart(2, '0')}</small>
          </h3>
          {scoring && p.scoreSpot && (
            <button
              className="tiny"
              type="button"
              disabled={!interact}
              onClick={() => change({ scoreSpot: null })}
              aria-label={t("取消纸面落分", "Remove score from paper")}
            >
              {t("移除落分", "Remove score placement")}
            </button>
          )}
        </div>
        {corrections && corrections.length > 0 && <p className="paper-correction-count">
          {t(`改词已落纸 ${paperCorrections} / ${corrections.length}`, `Corrections on paper: ${paperCorrections} / ${corrections.length}`)}
        </p>}
        <div className="mark-stack">
          {p.marks.map((m) => (
            <MarkCard
              key={m.id}
              m={m}
              placement={placements?.get(m.id)}
              selected={m.id === selected}
              onSelect={() => onSelect(m.id === selected ? null : m.id)}
              disabled={!interact}
              onUpdate={(patch) =>
                change({ marks: p.marks.map((v) => (v.id === m.id ? { ...v, ...patch } : v)) })
              }
              onDelete={() => {
                change({ marks: p.marks.filter((v) => v.id !== m.id) });
                onSelect(null);
              }}
            />
          ))}
        </div>
        <details className="teacher-transcript">
          <summary>
            {t("教师转写", "Teacher transcript")}{p.aid.transcript && <small> {t("· 已录入", "· Recorded")}</small>}
          </summary>
          <textarea
            aria-label={t("教师转写", "Teacher transcript")}
            rows={5}
            maxLength={8000}
            value={p.aid.transcript}
            disabled={!interact}
            onChange={(e) => change({ aid: { ...p.aid, transcript: e.target.value } })}
            placeholder={t("录入转写内容（仅工作台）", "Enter a transcript for the workbench.")}
          />
        </details>
        <label className="overall">
          {t('工作台备注', 'Workbench notes')}
          <textarea
            aria-label={t('工作台备注', 'Workbench notes')}
            rows={2}
            value={p.comment}
            maxLength={300}
            placeholder={t("填写工作台备注", "Add a workbench note")}
            disabled={!interact}
            onChange={(e) => change({ comment: e.target.value })}
          />
        </label>
      </div>
      <div className="review-foot">
        {!isApproved && approvalHint && !hintAtField && <p id="approval-hint" className="approval-hint action-hint">{approvalHint}</p>}
        {isApproved ? (
          <div className="approval-actions">
            <button className="outline compact" type="button" disabled={!interact} onClick={onReopen}>
              {t("重新打开", "Reopen")}
            </button>
            <button
              className="primary"
              type="button"
              onClick={next}
              disabled={batch.pages.every((v) => approved(v, batch))}
            >
              <CheckCheck size={16} /> {t("下一待复核页", "Next page to review")}
            </button>
          </div>
        ) : (
          <button
            className="primary wide"
            type="button"
            id="confirm-teacher-page"
            onClick={confirmPage}
            aria-describedby={hintAtField ? 'teacher-score-hint' : approvalHint ? 'approval-hint' : undefined}
            disabled={!interact || !ready}
          >
            <Check size={19} /> {t("确认本页", "Confirm page")}
          </button>
        )}
      </div>
    </aside>
  );
}

export function Modal({
  name,
  onClose,
  children,
  wide = false,
}: {
  name: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    return () => {
      const box = el.getBoundingClientRect();
      el.close();
      if (box.width && window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
        // Animate only the paper edge. Closing releases the form, its focus and the backdrop immediately.
        const edge = document.createElement('div');
        edge.className = 'desk-dialog-edge';
        edge.inert = true;
        edge.setAttribute('aria-hidden', 'true');
        Object.assign(edge.style, {
          left: box.x + 'px',
          top: box.y + 'px',
          width: box.width + 'px',
          height: box.height + 'px',
        });
        document.body.append(edge);
        const motion = edge.getAnimations?.()[0];
        const remove = () => edge.remove();
        if (motion) void motion.finished.then(remove, remove);
        else remove();
      }
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'modal modal-wide' : 'modal'}
      aria-label={name}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-inner">
        <header>
          <h2>{name}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t("关闭", "Close")}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
