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
  Circle,
  LoaderCircle,
  MousePointer2,
  PenLine,
  Sparkles,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  X,
} from 'lucide-react';
import { approved, correctionBounds, displaySize, markName, scoreOk } from './model.ts';
import { jobDisplay, gateMessage } from './assistance.ts';
import { makeRender } from './pdf.ts';
import { drawInk } from './ink.ts';
import { describeCorrection } from './proofEdits';
import { needsInkLayout } from './inkLayout.ts';
import { getInkSurface, type InkSurface } from './inkSurface.ts';
import { ACTION_LABEL, JOB_LABEL, PRIORITY_LABEL, RegionOutline } from './Assistant';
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
  onError: (s: string) => void;
  disabled: boolean;
  showRegion: boolean;
}
interface ReviewProps {
  p: Page;
  batch: Batch;
  selected: string | null;
  onSelect: (id: string | null) => void;
  change: (patch: Partial<Page>) => void;
  onApprove: () => void;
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
  circle: Circle,
  strike: Strikethrough,
  note: Type,
  score: PenLine,
};
const STATUS = { approved: '已确认', checked: '已核页', pending: '待复核' };
const SCORE_ORIGIN = {
  preset: '教师采用 · 合成预设',
  model: '教师采用 · 模型建议',
  teacher: '教师填写',
};

const bounded = (n: number) => Math.max(0, Math.min(1, n));

export function BoardLogo() {
  return (
    <div className="logo">
      <span className="logomark">
        <BookOpen size={19} />
        <span />
      </span>
      <span>批阅台</span>
      <b>／</b>
      <span className="logoline">英语作文</span>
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
    <aside className={'rail panel' + (panelHidden ? ' mobile-hide' : '')} aria-label="批次页序">
      <div className="rail-head">
        <h2>
          批次页序
        </h2>
      </div>
      <div className="progress-row">
        <span>已确认</span>
        <strong>
          {n}
          <small> / {batch.pages.length} 页</small>
        </strong>
      </div>
      <progress value={n} max={batch.pages.length} aria-label="复核进度" />
      <ol className="page-list">
        {batch.pages.map((p, i) => {
          const status = approved(p, batch) ? 'approved' : p.checked ? 'checked' : 'pending';
          const priority = jobDisplay(batch, i)?.result?.priority;
          return (
            <li key={p.id}>
              <button
                type="button"
                className={i === index ? 'page-card current' : 'page-card'}
                aria-current={i === index ? 'page' : undefined}
                onClick={() => onSelect(i)}
                aria-label={`第 ${i + 1} 页，${STATUS[status]}`}
              >
                <RailThumb doc={doc} p={p} />
                <span className="page-line">
                  <strong>第 {String(i + 1).padStart(2, '0')} 页</strong>
                  {p.reference && <small>{p.reference}</small>}
                  <span className={'state ' + status}>
                    <i />
                    {STATUS[status]}
                    {priority && priority !== 'normal' && (
                      <b className="rail-priority" title={PRIORITY_LABEL[priority]}>
                        {' '}
                        · 优先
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
          <ArrowRight size={16} /> 跳到待复核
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
  onError,
  disabled,
  showRegion,
}: PaperProps) {
  const original = useRef<HTMLCanvasElement>(null),
    ink = useRef<HTMLCanvasElement>(null),
    shell = useRef<HTMLDivElement>(null),
    pointer = useRef<{ id: number; start: Point } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null),
    [hover, setHover] = useState<Point | null>(null),
    [ready, setReady] = useState(false);
  const { width, height } = displaySize(p);
  const [surface, setSurface] = useState<InkSurface | null>(null);
  const needsSurface = p.marks.some(needsInkLayout);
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
          setSurface(next);
          setReady(true);
          onReady(true);
        }
      } catch (e) {
        if (active) {
          onError('本页渲染失败：' + messageOf(e));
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
    drawInk(c.getContext('2d')!, w, h, paperInk, batch.maxScore, { preview, selected, hover, surface });
  }, [p, batch.maxScore, batch.setup.scoringEnabled, width, height, preview, selected, hover, surface]);

  function at(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    return {
      x: bounded((e.clientX - box.left) / box.width),
      y: bounded((e.clientY - box.top) / box.height),
    };
  }
  function nearest(atPoint: Point) {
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
    <div className="paper-scroll" ref={shell} tabIndex={0} aria-label="扫描页预览区域">
      <div
        className="paper-inner"
        style={{ width: `${zoom * 100}%`, '--max-paper': `${zoom * 680}px` } as CSSProperties}
      >
        <div
          className={'paper ' + (tool === 'select' ? 'paper-select' : 'paper-draw')}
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
          aria-label={`第 ${p.sourceIndex + 1} 页扫描件，纸面批注预览`}
        >
          <canvas ref={original} className="paper-image" aria-hidden="true" />
          <canvas
            ref={ink}
            className="paper-ink"
            aria-hidden="true"
            style={{ visibility: ready ? 'visible' : 'hidden' }}
          />
          {showRegion && ready && <RegionOutline region={batch.setup.region} />}
          {!ready && (
            <div className="paper-loading" role="status">
              <LoaderCircle className="spin" size={22} /> 正在渲染纸面
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MarkCard({
  m,
  selected,
  onSelect,
  onUpdate,
  onDelete,
  disabled,
}: {
  m: Mark;
  selected: boolean;
  onSelect: () => void;
  onUpdate: (p: Partial<Mark>) => void;
  onDelete: () => void;
  disabled: boolean;
}) {
  const Icon = ICONS[m.kind];
  const label = markName(m);
  return (
    <div className={'mark-card' + (selected ? ' mark-active' : '')}>
      <button
        className="mark-title"
        onClick={onSelect}
        aria-expanded={selected}
        type="button"
        aria-label={`编辑${label}批注`}
      >
        <span className="mark-icon">
          <Icon size={15} />
        </span>
        <span>
          <strong>{m.excerpt || label}</strong>
          {m.excerpt && <small>{label}</small>}
        </span>
        <ChevronDown aria-hidden="true" size={15} />
      </button>
      {!selected && m.kind === 'underline' && m.label && !m.note.includes(m.label) && (
        <p>{m.edit?.startsWith('insert-') ? '补写' : '改为'} {m.label}</p>
      )}
      {!selected && m.note && <p>{m.note}</p>}
      {selected && (
        <div className="mark-edit">
          {(m.kind === 'note' || m.kind === 'underline') && (
            <label>
              {m.kind === 'underline' ? '改写文字（附近有空白时落纸）' : '落在纸上的文字'}
              <textarea
                maxLength={120}
                rows={2}
                value={m.label}
                onChange={(e) => onUpdate({ label: e.target.value })}
                disabled={disabled}
              />
            </label>
          )}
          <label>
            教师备注（仅在工作台显示）
            <textarea
              maxLength={300}
              rows={2}
              value={m.note}
              onChange={(e) => onUpdate({ note: e.target.value })}
              disabled={disabled}
            />
          </label>
          <button className="del-button" type="button" onClick={onDelete} disabled={disabled}>
            <Trash2 size={14} /> 删除标记
          </button>
        </div>
      )}
    </div>
  );
}
export function Review({
  p,
  batch,
  selected,
  onSelect,
  change,
  onApprove,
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
  const isApproved = approved(p, batch),
    scopedId = 'paper-checkbox';
  const [scoreText, setScoreText] = useState(p.score === null ? '' : String(p.score));
  useEffect(() => {
    setScoreText(p.score === null ? '' : String(p.score));
  }, [p.id, p.score]);
  const scoring = batch.setup.scoringEnabled !== false;
  const scoreInvalid = scoring && scoreText.trim() !== '' && !scoreOk(Number(scoreText), batch.maxScore);
  const markCount = p.marks.length;
  const fixedSuggestion = job?.result?.provider === 'offline-assistant-v1' && batch.kind === 'demo';
  const gate = gateMessage(batch, p, queueActive);
  function updateScore(v: string) {
    setScoreText(v);
    const now = v.trim() === '' ? null : Number(v);
    if ((now === null || scoreOk(now, batch.maxScore)) && now !== p.score) change({ score: now });
  }
  return (
    <aside
      className={'review panel' + (panelHidden ? ' mobile-hide' : '')}
      aria-label="复核表单"
      id="review-panel"
    >
      <div className="review-head">
        <div className="title-line">
          <h2>教师复核</h2>
          <span className={`status-pill ${isApproved ? 'confirmed' : ''}`}>
            {isApproved ? <Check size={13} /> : <span className="status-dot" />}
            {isApproved ? '已确认' : '待复核'}
          </span>
        </div>
      </div>
      <div className="review-body">
        {scoring && (
          <div className="score-card">
            <div>
              <label htmlFor="teacher-score">本页得分</label>
              {p.score !== null && (
                <small>{(p.aid.scoreOrigin && SCORE_ORIGIN[p.aid.scoreOrigin]) || '已保存的教师评分'}</small>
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
                value={scoreText}
                placeholder="—"
                aria-invalid={scoreInvalid}
                onChange={(e) => updateScore(e.target.value)}
                disabled={!interact}
              />
              <span>/ {batch.maxScore}</span>
            </div>
          </div>
        )}
        {scoreInvalid && <p className="field-error">请输入 0–{batch.maxScore} 分，步长 0.5。</p>}
        <div className="assistant-inline" aria-live="polite">
          <div>
            <strong>{fixedSuggestion ? '固定演示建议' : '本页建议'}</strong>
            <small>
              {p.aid.decision && (!job || job.basis.attemptId === p.aid.decision.attemptId)
                ? ACTION_LABEL[p.aid.decision.status]
                : job
                  ? JOB_LABEL[job.status]
                  : '未生成'}
            </small>
          </div>
          <button className="outline compact" type="button" onClick={onAssistant} disabled={!interact}>
            <Sparkles size={14} /> AI 助手
          </button>
        </div>
        <button className="rerun" onClick={onRerun} disabled={!interact || queueActive}>
          <Sparkles size={15} />
          用我的 Key 重新批阅
        </button>
        {scoring && p.aid.criterionScores && (
          <details className="score-breakdown">
            <summary>已采用分项</summary>
            <ul>
              {p.aid.criterionScores.map((c) => (
                <li key={c.id}>
                  {batch.setup.rubric.find((r) => r.id === c.id)?.label}：{c.points} 分
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="papercheck">
          <label htmlFor={scopedId} title={gate || undefined}>
            <input
              type="checkbox"
              checked={p.checked}
              id={scopedId}
              aria-description={gate || undefined}
              disabled={!interact || !ready || !!gate}
              onChange={(e) => change({ checked: e.target.checked })}
            />
            <span>
              <strong>已核对页码与正向</strong>
            </span>
          </label>
        </div>
        <div className="marks-head">
          <h3>
            纸面批注 <small>{String(markCount).padStart(2, '0')}</small>
          </h3>
          {scoring && p.scoreSpot && (
            <button
              className="tiny"
              type="button"
              disabled={!interact}
              onClick={() => change({ scoreSpot: null })}
              aria-label="取消纸面落分"
            >
              移除落分
            </button>
          )}
        </div>
        <div className="mark-stack">
          {p.marks.map((m) => (
            <MarkCard
              key={m.id}
              m={m}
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
        {!!p.aid.feedback?.length && (
          <section className="aside-topic" aria-label="已采用旁批">
            <h3>已采用旁批</h3>
            <ul className="evidence-list">
              {p.aid.feedback.map((item) => (
                <li key={item.id}>
                  <span>{describeCorrection(item)}</span>
                  <button type="button" className="del-button" disabled={!interact}
                    aria-label={`移除旁批 ${item.quote}`}
                    onClick={() => change({ aid: { ...p.aid, feedback: p.aid.feedback?.filter((n) => n.id !== item.id) } })}>
                    移除旁批
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <details className="teacher-transcript">
          <summary>
            教师转写{p.aid.transcript && <small> · 已录入</small>}
          </summary>
          <textarea
            aria-label="教师转写"
            rows={5}
            maxLength={8000}
            value={p.aid.transcript}
            disabled={!interact}
            onChange={(e) => change({ aid: { ...p.aid, transcript: e.target.value } })}
            placeholder="录入转写内容（仅工作台）"
          />
        </details>
        <label className="overall">
          整页评语 <small>仅工作台</small>
          <textarea
            rows={2}
            value={p.comment}
            maxLength={300}
            placeholder="填写评语"
            disabled={!interact}
            onChange={(e) => change({ comment: e.target.value })}
          />
        </label>
      </div>
      <div className="review-foot">
        {isApproved ? (
          <div className="approval-actions">
            <button className="outline compact" type="button" disabled={!interact} onClick={onReopen}>
              重新打开
            </button>
            <button
              className="primary"
              type="button"
              onClick={next}
              disabled={batch.pages.every((v) => approved(v, batch))}
            >
              <CheckCheck size={16} /> 下一待复核页
            </button>
          </div>
        ) : (
          <button
            className="primary wide"
            type="button"
            onClick={onApprove}
            disabled={!interact || !ready || !p.checked || (scoring && p.score === null) || scoreInvalid || !!gate}
          >
            <Check size={19} /> 确认本页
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
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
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
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭">
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
