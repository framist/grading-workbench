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
import { batchReviewSummary, jobDisplay, regionOk } from './assistance.ts';
import { approved, displayAngle, displaySize, MARK_KINDS, markName, scoreOk } from './model.ts';
import { makeRender } from './pdf.ts';
import { drawInk } from './ink.ts';
import { describeCorrection, placeCorrection } from './proofEdits';
import { WordPicker } from './WordPicker';
import { needsInkLayout } from './inkLayout.ts';
import { getInkSurface } from './inkSurface.ts';

type Placement = Region & { kind: Exclude<Tool, 'select'>; label: string };

export const PRIORITY_LABEL = { normal: '正常顺序', review: '建议优先复核', urgent: '优先检查扫描' };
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
const pct = (n: number) => Math.round(n * 1000) / 10;
const edges = ['x', 'y', 'x2', 'y2'] as const;

export function RegionOutline({ region, label = '答题框' }: { region: Region; label?: string }) {
  if (!regionOk(region)) return null;
  return (
    <div
      className="region-outline"
      aria-label={label}
      style={{
        left: `${pct(region.x)}%`,
        top: `${pct(region.y)}%`,
        width: `${pct(region.x2 - region.x)}%`,
        height: `${pct(region.y2 - region.y)}%`,
      }}
    >
      <span>{label}</span>
    </div>
  );
}

export function RegionPreview({
  doc,
  p,
  region,
  label,
}: {
  doc: DocumentView;
  p: Page;
  region: Region;
  label?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    [status, setStatus] = useState('加载纸面…');
  const { width, height } = displaySize(p);
  useEffect(() => {
    let running = true,
      task: RenderTask | undefined;
    (async () => {
      try {
        const source = await doc.pdf.getPage(p.sourceIndex + 1);
        if (!running || !canvas.current) return;
        task = makeRender(source, canvas.current, p, 370 / width);
        await task.promise;
        if (running) setStatus('');
      } catch {
        if (running) setStatus('纸面预览暂不可用。');
      }
    })();
    return () => {
      running = false;
      task?.cancel();
    };
  }, [p.id, p.angle, doc, width]);
  return (
    <figure className="region-preview">
      <div className="region-paper" style={{ aspectRatio: `${width} / ${height}` }}>
        <canvas ref={canvas} aria-label={`原稿第 ${p.sourceIndex + 1} 页`} />
        <RegionOutline region={region} label={label} />
        {status && <div className="region-placeholder">{status}</div>}
      </div>
      <figcaption>原稿第 {p.sourceIndex + 1} 页</figcaption>
    </figure>
  );
}

function EvidenceList({ report }: { report: ScanReport }) {
  return (
    <ul className="evidence-list">
      {report.evidence.map((e) => (
        <li key={e.title}>
          <strong>{e.title}</strong>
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
    report.evidence.find((e) =>
      ['检查对比度与页边', '混合纸面尺寸', '答题框内信号稀少', '套印禁止'].includes(e.title),
    )?.title ?? '扫描质量待核对'
  );
}

export function IntakePanel({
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
        {queue && (
          <button type="button" className="outline" onClick={onStop}>
            停止队列
          </button>
        )}
        <span role="status">
          {queue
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
                    {displayAngle(p)}° · {p.checked ? '已核页' : '待核页'}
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

type SuggestionProps = {
  batch: Batch;
  p: Page;
  doc: DocumentView;
  job: Job | null;
  queue: Progress | null;
  onRun: () => void;
  onStop: () => void;
  onDecide: (s: Disposition, o: ReviewOptions) => void;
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
        {job?.status === 'ready' ? `第 ${p.sourceIndex + 1} 页的建议已就绪。` : ''}
      </span>
      <PageSuggestions key={round} {...props} />
    </>
  );
}

function PageSuggestions({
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
  const [include, setInclude] = useState({
    score: false,
    scoreReadingChecked: false,
    scoreSpot: false,
    transcript: false,
    intake: false,
    ink: [] as string[],
    placements: [] as { id: string; target: Region }[],
    feedbackIds: [] as string[],
  });
  const [picking, setPicking] = useState('');
  const [reason, setReason] = useState('');
  const [edited, setEdited] = useState(result?.transcript?.text ?? '');
  const [humanScore, setHumanScore] = useState(String(result?.grade?.score ?? ''));
  const [previewReady, setPreviewReady] = useState(false);
  const previewInk = useMemo(() => {
    if (!result || !include.placements.length) return result?.ink ?? [];
    return [...result.ink, ...include.placements.flatMap(({ id, target }) => {
      const item = result.pendingInk?.find((v) => v.id === id);
      return item ? [placeCorrection(item, target)] : [];
    })];
  }, [result, include.placements]);
  const scoreAvailable = batch.setup.scoringEnabled !== false && !!result?.grade && p.score === null;
  const readingChecks = result?.readingChecks ?? [];
  const bulkScore = scoreAvailable && !readingChecks.length;
  const transcriptAvailable = !!result?.transcript?.text.trim() && !p.aid.transcript;
  const needsTranscriptCheck = readingChecks.some((word) => result?.transcript?.text.includes(word));
  const bulkTranscript = transcriptAvailable && !needsTranscriptCheck;
  const existing = new Set(p.marks.map((m) => m.id));
  const savedNotes = new Set(p.aid.feedback?.map((n) => n.id));
  const capacity = Math.max(0, 100 - existing.size);
  const availableMarkIds = result?.ink.filter(({ mark }) => !existing.has(mark.id) && !savedNotes.has(mark.id))
    .map(({ mark }) => mark.id) ?? [];
  const marksToAdd = previewReady ? availableMarkIds : [];
  const includeAllInk = availableMarkIds.length <= capacity;
  const available = [
    bulkScore && (result?.scoreSpot && !p.scoreSpot ? '分数及落分位置' : '分数'),
    bulkTranscript && '转写',
    includeAllInk && marksToAdd.length > 0 && `${marksToAdd.length} 条新批注`,
  ]
    .filter(Boolean)
    .join('、');
  const canAdoptAll = !!available;
  const selected = include.intake || include.score || include.transcript ||
    include.ink.length + include.feedbackIds.length + include.placements.length > 0;
  // Before a selection, the confirmation offers the complete proposal. Once a teacher
  // chooses fields, preview exactly the marks and score position that will be adopted.
  const visibleInk = useMemo(() => {
    if (!usable) return [];
    const saved = new Set(p.aid.feedback?.map(item => item.id));
    const wanted = new Set([...include.ink, ...include.placements.map(item => item.id)]);
    return previewInk.filter(({ mark }) => !saved.has(mark.id) && (selected ? wanted.has(mark.id) : includeAllInk));
  }, [usable, p.aid.feedback, include.ink, include.placements, previewInk, selected, includeAllInk]);
  const newScore = selected ? Number(humanScore) : result?.grade?.score;
  const readingConfirmed = !readingChecks.length || include.scoreReadingChecked;
  const useNewScore = usable && scoreAvailable && readingConfirmed && (!selected || (include.score && humanScore.trim() !== '')) &&
    typeof newScore === 'number' && scoreOk(newScore, batch.maxScore);
  const previewScore = batch.setup.scoringEnabled === false ? null : p.score ?? (useNewScore ? newScore : null);
  const previewSpot = p.scoreSpot ?? (useNewScore && (!selected || include.scoreSpot) ? result?.scoreSpot ?? null : null);
  const invalid =
    (include.score && (!readingConfirmed || !humanScore.trim() || !scoreOk(Number(humanScore), batch.maxScore))) ||
    (include.transcript && !edited.trim()) ||
    (!!(include.ink.length + include.placements.length) && !previewReady) || !!picking;
  const showDecision = !!decision && (decidedThisRound || !result);
  const busy = job?.status === 'queued' || job?.status === 'running';
  function adopt() {
    if (!usable || (!selected && !canAdoptAll) || invalid) return;
    const selections = selected
      ? { ...include, transcriptText: edited, scoreValue: Number(humanScore) }
      : {
          score: bulkScore,
          scoreSpot: !!result?.scoreSpot && bulkScore && !p.scoreSpot,
          transcript: bulkTranscript,
          intake: false,
          transcriptText: result?.transcript?.text ?? '',
          scoreValue: result?.grade?.score ?? 0,
          ink: includeAllInk ? marksToAdd : [],
        };
    onDecide('adopted', { reason, selections });
  }
  function toggle(field: 'intake' | 'score' | 'scoreSpot' | 'transcript') {
    if (field === 'score' && include.score) setHumanScore(String(result?.grade?.score ?? ''));
    if (field === 'transcript' && include.transcript) setEdited(result?.transcript?.text ?? '');
    setInclude((s) => ({ ...s, [field]: !s[field], ...(field === 'score' ? { scoreReadingChecked: false } : {}) }));
  }
  function toggleMark(id: string) {
    setInclude((s) => ({
      ...s,
      ink: s.ink.includes(id) ? s.ink.filter((k) => k !== id) : [...s.ink, id],
    }));
  }
  function chooseTarget(id: string, target: Region) {
    setPreviewReady(false);
    setInclude((s) => ({
      ...s,
      feedbackIds: s.feedbackIds.filter((v) => v !== id),
      placements: [...s.placements.filter((v) => v.id !== id), { id, target }],
    }));
    setPicking('');
  }
  const hasContent = !!(result?.grade || result?.transcript || result?.ink.length || result?.pendingInk?.length);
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
      {busy && <p role="status">{queue && job ? JOB_LABEL[job.status] : '上次处理已中断，请重试。'}</p>}
      {showDecision && (
        <p className="modal-good" role="status">
          <Check size={15} /> {ACTION_LABEL[decision.status]}
          {decision.reason !== '教师选择人工批阅' && ` · ${decision.reason}`}
        </p>
      )}
      {frozen && <p className="assist-hint">本页已确认，回到教师复核可重新打开。</p>}
      {!result && !frozen && (
        <p>
          {!batch.setup.confirmed
            ? '先确认本批次任务。'
            : batch.kind === 'demo'
              ? '查看这页的固定建议，或用自己的 Key 重新批阅。'
              : '使用 AI 助手批阅所选答题裁片，也可以保留人工批阅。'}
        </p>
      )}
      {!frozen && (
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
          {queue && (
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
      {readingChecks.length > 0 && (
        <p className="modal-warn">请对照原稿核对读法：{readingChecks.join('、')}。
          {needsTranscriptCheck && '勾选转写后可逐词修订。'}
          {batch.setup.scoringEnabled !== false && result?.grade && '这些原词可能影响分项和总分。'}</p>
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
                onChange={(e) => {
                  setHumanScore(e.target.value);
                  setInclude((s) => ({ ...s, scoreReadingChecked: false }));
                }}
              />
            )}
          </div>
          {scoreAvailable && readingChecks.length > 0 && (
            <label className="assist-check">
              <input type="checkbox" checked={include.scoreReadingChecked} disabled={!usable || !include.score}
                onChange={(e) => { const checked = e.target.checked; setInclude((s) => ({ ...s, scoreReadingChecked: checked })); }} />
              已对照原稿核对上述原词、分项和本次采用分数
            </label>
          )}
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
      {!!result?.pendingInk?.length && (
        <section className="assist-section" aria-label="待核对旁批">
          <h3>待核对旁批</h3>
          {result.pendingInk.map((item) => {
            const placed = include.placements.some((v) => v.id === item.id);
            const checked = include.feedbackIds.includes(item.id);
            const saved = existing.has(item.id) || savedNotes.has(item.id);
            return <div key={item.id}>
              <label className="assist-check">
                <input type="checkbox" checked={checked} disabled={!usable || saved || placed ||
                  (!checked && include.feedbackIds.length + savedNotes.size >= 100)}
                  onChange={() => setInclude((s) => ({ ...s, feedbackIds: checked
                    ? s.feedbackIds.filter((v) => v !== item.id) : [...s.feedbackIds, item.id] }))} />
                <span>
                  <strong>仅留旁批 · {item.quote}</strong>
                  <small>{describeCorrection(item)}</small>
                  <small>{saved ? '本页已采用' : item.locationReason}</small>
                </span>
              </label>
              {item.edit !== 'note' && usable && !saved && (
                picking === item.id
                  ? <WordPicker doc={doc} page={p} crop={batch.setup.region} quote={item.quote}
                      onPick={(target) => chooseTarget(item.id, target)} onCancel={() => setPicking('')} />
                  : <div className="assist-actions left">
                      <button type="button" className="outline compact"
                        disabled={!placed && include.ink.length + include.placements.length >= capacity}
                        aria-label={`手动框选原词 ${item.quote}`}
                        onClick={() => setPicking(item.id)}>{placed ? '重新框选原词' : '手动框选原词'}</button>
                      {placed && <button type="button" className="outline compact" onClick={() => {
                        setPreviewReady(false);
                        setInclude((s) => ({ ...s, placements: s.placements.filter((v) => v.id !== item.id) }));
                      }}>撤销框选</button>}
                    </div>
              )}
            </div>;
          })}
        </section>
      )}
      {!!previewInk.length && result && (
        <section className="assist-section" aria-label="原位批注">
          <div className="assist-heading">
            <h3>原位批注</h3>
            <span>{previewInk.length} 条建议</span>
          </div>
          <InkPreview doc={doc} p={p} score={previewScore} scoreSpot={previewSpot} ink={visibleInk} max={batch.maxScore} onReady={setPreviewReady} />
          {include.placements.map(({ id }) => (
            <p key={id} className="assist-hint">已人工框选「{result.pendingInk?.find((v) => v.id === id)?.quote}」，采用所选项后落纸。</p>
          ))}
          {result.ink.map(({ mark, reason }) => (
            <label key={mark.id} className="assist-check annotation-option">
              <input
                type="checkbox"
                disabled={
                  !usable ||
                  !previewReady ||
                  existing.has(mark.id) ||
                  savedNotes.has(mark.id) ||
                  (!include.ink.includes(mark.id) && include.ink.length + include.placements.length >= capacity)
                }
                checked={include.ink.includes(mark.id)}
                onChange={() => toggleMark(mark.id)}
              />
              <span>
                <strong>
                  {markName(mark)} · {mark.excerpt || mark.label || '笔迹'}
                </strong>
                <small>
                  {reason}
                  {existing.has(mark.id) ? '（已在纸面）' : ''}
                </small>
              </span>
            </label>
          ))}
          {marksToAdd.length > capacity && (
            <p className="modal-warn">本页还可添加 {capacity} 条批注，请逐项勾选。</p>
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
            onChange={(e) => setEdited(e.target.value)}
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
              onChange={(e) => setReason(e.target.value)}
              placeholder="退回时请填写理由"
            />
          </label>
          {!selected && usable && canAdoptAll && (!result.ink.length || previewReady) && (
            <p className="assist-hint">可采用{available}</p>
          )}
          <footer className="assist-actions assistant-apply">
            <button
              type="button"
              className="outline"
              onClick={() => onDecide('manual', { reason: reason.trim() || '教师选择人工批阅' })}
            >
              保留人工批阅
            </button>
            {result && (
              <button
                type="button"
                className="outline"
                disabled={!usable || !reason.trim()}
                onClick={() => onDecide('rejected', { reason })}
              >
                退回本页建议
              </button>
            )}
            {result && (
              <button
                type="button"
                className="primary"
                disabled={
                  !usable ||
                  (!selected && !canAdoptAll) ||
                  invalid ||
                  (!selected && !!result.ink.length && !previewReady)
                }
                onClick={adopt}
              >
                <Check size={16} />
                {selected ? '采用所选项' : '采用可用建议'}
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
        {mark.kind !== 'score' && (
          <>
            {number('终点横向 %', 'x2')}
            {number('终点纵向 %', 'y2')}
          </>
        )}
      </div>
      {mark.kind === 'note' && (
        <label>
          纸面文字
          <input
            aria-label="坐标批注文字"
            maxLength={120}
            value={mark.label}
            onChange={(e) => setMark({ ...mark, label: e.target.value })}
            required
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
  const [paperHints, setPaperHints] = useState<Map<string, string>>(new Map());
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
      const marks = [...p.marks, ...ink.map(entry => entry.mark).filter(mark => !existing.has(mark.id))];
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
        if (!placed.stroke.length) hints.set(mark.id, '仅侧栏说明');
        else if (!placed.label && (mark.label || mark.edit === 'replace' || mark.edit?.startsWith('insert-'))) {
          hints.set(mark.id, '纸面仅保留记号');
        }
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
  }, [doc, p.id, p.angle, p.marks, score, scoreSpot, ink, max, onReady, attempt]);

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
              第 {i + 1} 条 · {markName(mark)}{paperHints.has(mark.id) && ` · ${paperHints.get(mark.id)}`}
            </option>
          ))}
        </select>
      </label>
      {paper && !error && <canvas ref={preview} aria-label="原位批注预览" />}
      {paper && paperHints.size > 0 && (
        <figcaption>附近留白不足或改写较长时，完整修改见下方逐条说明。</figcaption>
      )}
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
