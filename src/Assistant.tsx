import type { RenderTask } from 'pdfjs-dist';
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { approved, displayAngle, displaySize, MARK_KINDS, scoreOk } from './model.ts';
import { makeRender } from './pdf.ts';
import { drawInk } from './ink.ts';
import { needsInkLayout } from './inkLayout.ts';
import { getInkSurface } from './inkSurface.ts';

type Placement = Region & { kind: Exclude<Tool, 'select'>; label: string };

export const PRIORITY_LABEL = { normal: '正常顺序', review: '建议优先复核', urgent: '优先核对原页' };
export const QUALITY_LABEL = { ok: '未见明显扫描异常', check: '建议人工检查', poor: '疑似异常' };
export const JOB_LABEL = {
  queued: '排队中',
  running: '生成中',
  ready: '建议已生成',
  failed: '生成失败',
  stale: '建议已过时',
  cancelled: '已取消',
};
export const ACTION_LABEL = { adopted: '已采用', rejected: '已退回', manual: '人工处理' };
const edges = ['x', 'y', 'x2', 'y2'] as const;

function evidenceTitle(e: ScanReport['evidence'][number]) {
  return e.title === '套印禁止' ? '实体套印前建议核对' : e.title;
}

function EvidenceList({ report }: { report: ScanReport }) {
  return (
    <ul className="evidence-list">
      {report.evidence.map((e) => (
        <li key={e.title}>
          <strong>{evidenceTitle(e)}</strong>
          <span>{e.detail}</span>
        </li>
      ))}
    </ul>
  );
}
function scanIssue(report?: ScanReport) {
  if (!report || report.quality === 'ok') return '';
  if (report.quality === 'poor') return '疑似空白或过暗';
  if (report.rotationHint === 'check-quarter-turn') return '方向待核对';
  return (
    report.evidence.map(evidenceTitle).find((title) =>
      ['检查对比度与页边', '混合纸面尺寸', '答题框内信号稀少', '实体套印前建议核对'].includes(title),
    ) ?? '扫描质量待核对'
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
      (stats.mixed.includes(i) ? '与首页尺寸不同' : '') ||
      (stats.extremes.includes(i) ? '分数偏离批次中位数' : '');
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
          {batch.setup.confirmed ? '检查未完成的页' : '先确认任务与模板'}
        </button>
        <button
          type="button"
          className="outline"
          onClick={onRunOne}
          disabled={!!queue || !batch.setup.confirmed || approved(batch.pages[index], batch)}
        >
          重查当前页
        </button>
        {queue && !onlineQueueActive && (
          <button type="button" className="outline" onClick={onStop}>
            停止队列
          </button>
        )}
        <span role="status">
          {queue && !onlineQueueActive
            ? `正在检查 ${queue.done} / ${queue.total} 页`
            : `已检查 ${ready} / ${pages.length} 页${failed ? '，失败 ' + failed + ' 页' : ''}`}
        </span>
      </div>
      <div className="intake-grid">
        <div>
          <h3>逐页筛查</h3>
          <ol className="intake-list">
            {pages.map(({ p, job, scan, issue }, i) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={i === index ? 'selected' : ''}
                  onClick={() => onSelect(i)}
                  aria-current={i === index ? 'page' : undefined}
                >
                  <strong>第 {i + 1} 页</strong>
                  <small>
                    {displayAngle(p)}° · {approved(p, batch) ? '已确认' : '待复核'}
                  </small>
                  <span className={'assist-priority ' + (issue ? 'review' : 'normal')}>
                    {issue || (scan ? '已检查' : job ? JOB_LABEL[job.status] : '未检查')}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        <div className="assist-section">
          <h3>
            第 {index + 1} 页 · {issue || (scan ? '未见明显异常' : '待检查')}
          </h3>
          {job?.error && (
            <p className="modal-warn" role="status">
              {job.error}
            </p>
          )}
          <div className="assist-actions left">
            <button type="button" className="outline compact" onClick={() => onViewPage(index)}>
              查看第 {index + 1} 页 <ArrowRight size={14} />
            </button>
            {scan && (
              <button type="button" className="outline compact" onClick={onReview}>
                查看本页建议
              </button>
            )}
          </div>
          {scan && (
            <details>
              <summary>本地检查详情</summary>
              <EvidenceList report={scan} />
            </details>
          )}
          {pages.some((page, i) => i !== index && page.issue) && (
            <div className="aside-topic">
              <h3>其他待核对的页</h3>
              <ul className="evidence-list">
                {pages.map(
                  ({ p, issue }, i) =>
                    i !== index &&
                    issue && (
                      <li key={p.id}>
                        {issue} ·{' '}
                        <button type="button" className="outline compact" onClick={() => onViewPage(i)}>
                          查看第 {i + 1} 页
                        </button>
                      </li>
                    ),
                )}
              </ul>
            </div>
          )}
          {stats.median !== null && <p className="assist-hint">批次分数中位数 {stats.median}</p>}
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
        {!props.hasOnlineQueue && job?.status === 'ready' ? `第 ${p.sourceIndex + 1} 页的建议已就绪。` : ''}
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
  const source = online ? '本轮 AI 建议' : batch.kind === 'demo' ? '合成固定建议' : '本地验页';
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
  const [previewReady, setPreviewReady] = useState(false);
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
  const include = {
    score,
    scoreSpot: score && !!result?.scoreSpot && !p.scoreSpot && (draft.scoreSpot ?? true),
    transcript: usable && transcriptAvailable && (draft.transcript ?? true),
    intake: usable && (draft.intake ?? false),
    ink: usable ? previewInk.map(({mark}) => mark.id) : [],
  };
  const reason = draft.reason ?? '';
  const edited = draft.edited ?? result?.transcript?.text ?? '';
  const humanScore = draft.humanScore ?? String(result?.grade?.score ?? '');
  function editDraft(patch: SuggestionDraft) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (attempt) drafts.set(pageKey, { attempt, draft: next });
  }
  const selected = include.intake || include.score || include.transcript || include.ink.length > 0;
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const [needsReason, setNeedsReason] = useState(false);
  const adoptionHint = !selected ? '请勾选要采用的建议，或选择保留人工批阅。'
    : include.score && (!humanScore.trim() || !scoreOk(Number(humanScore), batch.maxScore))
      ? `请填写 0–${batch.maxScore} 分的采用分数，步长 0.5。`
    : include.transcript && !edited.trim() ? '请补全所选转写，或取消采用转写。'
    : include.ink.length && !previewReady ? '请在纸面预览中核对所选批注；载入失败时可重试或取消该项。'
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
        <h3>第 {p.sourceIndex + 1} 页</h3>
        {result && <span className="assist-tag">{source}</span>}
        <button
          type="button"
          className="outline compact"
          onClick={onPrev}
          disabled={p.sourceIndex === 0}
        >
          上页
        </button>
        <button
          type="button"
          className="outline compact"
          onClick={onNext}
          disabled={p.sourceIndex === batch.pages.length - 1}
        >
          下页
        </button>
      </div>
      {job?.error && (
        <p role="status" className="modal-warn">
          {job.error}
        </p>
      )}
      {busy && !hasOnlineQueue && <p role="status">{queue && job ? JOB_LABEL[job.status] : '上次处理已中断，请重试。'}</p>}
      {showDecision && (
        <p className="modal-good" role="status">
          <Check size={15} /> {ACTION_LABEL[decision.status]}
          {decision.reason !== '教师选择人工批阅' && ` · ${decision.reason}`}
        </p>
      )}
      {frozen && <p className="assist-hint">本页已确认，回到教师复核可重新打开。</p>}
      {!result && !frozen && !busy && (
        <p>
          {!batch.setup.confirmed
            ? '先确认本批次任务。'
            : batch.kind === 'demo'
              ? '查看这页的固定建议，或用自己的 Key 重新批阅。'
              : '使用 AI 助手批阅所选整页，也可以保留人工批阅。'}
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
              ? '打开任务与模板'
              : batch.kind === 'demo'
                ? '生成本页离线建议'
                : '本地检查这页'}
          </button>
          {queue && !hasOnlineQueue && (
            <button type="button" className="outline" onClick={onStop}>
              停止队列
            </button>
          )}
        </div>
      )}
      {notes && notes.length > 0 && (
        <ul className="proposal-notes">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {batch.setup.scoringEnabled !== false && result?.grade && (
        <section className="assist-section" aria-label="分数与分项依据">
          <div className="assist-heading">
            <h3>分数与分项依据</h3>
            <strong>
              建议 {result.grade.score} / {batch.maxScore}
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
              采用分数{p.score !== null ? `（已有教师分数 ${p.score}）` : ''}
            </label>
            {scoreAvailable && (
              <input
                className="suggested-score"
                type="number"
                aria-label="采用分数值"
                value={humanScore}
                min="0"
                max={batch.maxScore}
                step=".5"
                disabled={!usable || !include.score}
                onChange={(e) => editDraft({ humanScore: e.target.value })}
              />
            )}
          </div>
          {scoreAvailable && result.scoreSpot && !p.scoreSpot && (
            <label className="assist-check">
              <input
                type="checkbox"
                disabled={!usable || !include.score}
                checked={include.score && include.scoreSpot}
                onChange={() => toggle('scoreSpot')}
              />
              在样张的分数格落下该分数
            </label>
          )}
        </section>
      )}
      {!!result?.ink.length && (
        <section className="assist-section" aria-label="原位批注">
          <div className="assist-heading">
            <h3>原位批注</h3>
            <span>{result.ink.length} 条建议</span>
          </div>
          <InkPreview doc={doc} p={p} ink={previewInk} max={batch.maxScore}
            score={batch.setup.scoringEnabled === false ? null :
              (include.score && scoreOk(Number(humanScore), batch.maxScore) ? Number(humanScore) : p.score)}
            scoreSpot={batch.setup.scoringEnabled === false ? null : include.scoreSpot ? result.scoreSpot : p.scoreSpot}
            onReady={setPreviewReady} />
          {result.ink.map(({ mark, reason }) => (
            <label key={mark.id} className="assist-check annotation-option">
              <input
                type="checkbox"
                disabled={
                  !usable ||
                  existing.has(mark.id) ||
                  (!include.ink.includes(mark.id) && (!previewReady || include.ink.length >= capacity))
                }
                checked={include.ink.includes(mark.id)}
                onChange={() => toggleMark(mark.id)}
              />
              <span>
                <strong>
                  {MARK_KINDS[mark.kind]} · {mark.excerpt || mark.label || '笔迹'}
                </strong>
                <small>
                  {reason}
                  {existing.has(mark.id) ? '（已在纸面）' : ''}
                </small>
              </span>
            </label>
          ))}
          {marksToAdd.length > capacity && (
            <p className="modal-warn">本页还可添加 {capacity} 条批注，可取消已选项后改选。</p>
          )}
        </section>
      )}
      {result?.transcript && (
        <section className="assist-section">
          <div className="assist-heading">
            <h3>作答转写</h3>
          </div>
          <label className="assist-check">
            <input
              type="checkbox"
              disabled={!usable || !transcriptAvailable}
              checked={include.transcript}
              onChange={() => toggle('transcript')}
            />
            采用并核对转写{p.aid.transcript ? '（已有教师转写）' : ''}
          </label>
          <textarea
            className="transcript-box"
            readOnly={!usable || !include.transcript}
            aria-label="建议转写"
            rows={3}
            maxLength={8000}
            value={edited}
            onChange={(e) => editDraft({ edited: e.target.value })}
          />
        </section>
      )}
      {result && (
        <details className="assist-section" open={!hasContent || undefined}>
          <summary>纸面检查 · {QUALITY_LABEL[result.scan.quality]}</summary>
          <EvidenceList report={result.scan} />
          <label className="assist-check">
            <input
              type="checkbox"
              disabled={!usable}
              checked={include.intake}
              onChange={() => toggle('intake')}
            />
            采用验页提醒，继续人工核对
          </label>
        </details>
      )}
      {batch.setup.confirmed && !frozen && !showDecision && (
        <>
          <label className="reason-label">
            备注或处理理由
            <textarea
              maxLength={300}
              rows={1}
              value={reason}
              onChange={(e) => editDraft({ reason: e.target.value })}
              ref={reasonField}
              aria-invalid={needsReason && !reason.trim()}
              aria-describedby={needsReason && !reason.trim() ? 'reject-hint' : undefined}
              placeholder="退回时请填写理由"
            />
          </label>
          {needsReason && !reason.trim() && <p id="reject-hint" className="assist-hint action-hint" role="alert">请填写退回理由。</p>}
          {usable && adoptionHint && <p id="adoption-hint" className="assist-hint action-hint" role="status">{adoptionHint}</p>}
          <footer className="assist-actions assistant-apply">
            <button
              type="button"
              className="outline"
              onClick={() => decide('manual', { reason: reason.trim() || '教师选择人工批阅' })}
            >
              保留人工批阅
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
                退回本页建议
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
                采用所选项
              </button>
            )}
          </footer>
        </>
      )}
      {(showDecision || frozen) && (
        <footer className="assist-actions">
          <button type="button" className="primary" onClick={onClose}>
            回到教师复核 <ArrowRight size={16} />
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
      <p>从纸面左上角起，输入批注的横向和纵向百分比。</p>
      <label>
        工具
        <select
          aria-label="坐标批注工具"
          value={mark.kind}
          onChange={(e) => setMark({ ...mark, kind: e.target.value as Placement['kind'] })}
        >
          {Object.entries(scoringEnabled ? { ...MARK_KINDS, score: '落分' } : MARK_KINDS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <div className="region-inputs">
        {number('起点横向 %', 'x')}
        {number('起点纵向 %', 'y')}
        {mark.kind !== 'score' && mark.kind !== 'caret' && (
          <>
            {number('终点横向 %', 'x2')}
            {number('终点纵向 %', 'y2')}
          </>
        )}
      </div>
      {['note', 'caret', 'refine', 'underline'].includes(mark.kind) && (
        <label>
          {mark.kind === 'caret' ? '插入的文字' : '纸面文字'}
          <input
            aria-label="坐标批注文字"
            maxLength={120}
            value={mark.label}
            onChange={(e) => setMark({ ...mark, label: e.target.value })}
            required={mark.kind === 'note'}
          />
        </label>
      )}
      <footer className="assist-actions">
        <button className="primary" type="submit">
          <Check size={16} /> 添加到当前页
        </button>
      </footer>
    </form>
  );
}

function InkPreview({
  doc,
  p,
  ink,
  score,
  scoreSpot,
  max,
  onReady,
}: {
  doc: DocumentView;
  p: Page;
  ink: InkSuggestion[];
  score: Page['score'];
  scoreSpot: Page['scoreSpot'];
  max: number;
  onReady: (ready: boolean) => void;
}) {
  const preview = useRef<HTMLCanvasElement>(null);
  const [paper, setPaper] = useState<HTMLCanvasElement | null>(null);
  const [paperHints, setPaperHints] = useState(new Map<string, string>());
  const [focus, setFocus] = useState('');
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    let task: RenderTask | undefined;
    setError(false);
    setPaper(null);
    onReady(false);
    (async () => {
      const src = await doc.pdf.getPage(p.sourceIndex + 1);
      if (!current) return;
      const canvas = document.createElement('canvas');
      const size = displaySize(p);
      task = makeRender(src, canvas, p, 1700 / Math.max(size.width, size.height));
      await task.promise;
      if (!current) return;
      const existing = new Set(p.marks.map(mark => mark.id));
      const marks = [...p.marks, ...ink.map(item => item.mark).filter(mark => !existing.has(mark.id))];
      const surface = marks.some(needsInkLayout) ? await getInkSurface(doc.pdf, p) : null;
      if (!current) return;
      const placements = drawInk(
        canvas.getContext('2d')!,
        canvas.width,
        canvas.height,
        {
          marks,
          score,
          scoreSpot,
        },
        max,
        { surface },
      );
      const hints = new Map<string, string>();
      for (const { mark } of ink) {
        const placed = placements?.get(mark.id);
        if (!placed) continue;
        if (!placed.stroke.length) hints.set(mark.id, '无安全空位，仅在复核中显示');
        else if (!placed.label && mark.label) hints.set(mark.id, '纸面仅画记号，改词见复核');
        else if (placed.inMargin) hints.set(mark.id, '改词在同一行页边');
      }
      setPaperHints(hints);
      setPaper(canvas);
    })().catch(() => {
      if (current) setError(true);
    });
    return () => {
      current = false;
      task?.cancel();
    };
  }, [doc, p.id, p.angle, p.marks, ink, score, scoreSpot, max, onReady, attempt]);

  useEffect(() => {
    const canvas = preview.current;
    if (!canvas || !paper) return;
    const mark = ink.find((item) => item.mark.id === focus)?.mark;
    let left = 0,
      top = 0,
      right = 1,
      bottom = 1;
    if (mark) {
      left = Math.max(0, Math.min(mark.x, mark.x2) - 0.06);
      top = Math.max(0, Math.min(mark.y, mark.y2) - 0.05);
      right = Math.min(1, Math.max(mark.x, mark.x2, left + 0.35) + 0.06);
      bottom = Math.min(1, Math.max(mark.y, mark.y2) + 0.1);
    }
    const x = Math.floor(left * paper.width);
    const y = Math.floor(top * paper.height);
    canvas.width = Math.ceil(right * paper.width) - x;
    canvas.height = Math.ceil(bottom * paper.height) - y;
    const context = canvas.getContext('2d');
    if (context) {
      context.drawImage(paper, x, y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
      onReady(true);
    } else {
      setError(true);
      onReady(false);
    }
  }, [paper, focus, ink, onReady]);

  return (
    <figure className="assist-proposal-preview">
      <label>
        预览批注位置
        <select value={focus} onChange={(event) => setFocus(event.target.value)}>
          <option value="">整页</option>
          {ink.map(({ mark }, i) => (
            <option key={mark.id} value={mark.id}>
              第 {i + 1} 条 · {MARK_KINDS[mark.kind]}{paperHints.has(mark.id) && ` · ${paperHints.get(mark.id)}`}
            </option>
          ))}
        </select>
      </label>
      {paper && !error && <canvas ref={preview} aria-label="原位批注预览" />}
      {paper && paperHints.size > 0 && <figcaption>词旁留白不足时，先将改词排在同一行页边。完整建议见下方逐条说明。</figcaption>}
      {error ? (
        <div role="status">
          原稿预览加载失败。{' '}
          <button type="button" className="outline compact" onClick={() => setAttempt((v) => v + 1)}>
            重新加载预览
          </button>
        </div>
      ) : (
        !paper && <span role="status">正在加载原稿…</span>
      )}
    </figure>
  );
}
