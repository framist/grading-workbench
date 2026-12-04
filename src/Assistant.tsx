import type { RenderTask } from 'pdfjs-dist';
import type { Criterion, Mark, Region, ScanReport, Task } from './provider-contract';
import {
  messageOf,
  type Batch,
  type DocumentView,
  type Disposition,
  type Job,
  type Page,
  type Progress,
  type ReviewOptions,
  type SetupInput,
  type Tool,
} from './types';
type DraftRubric = (
  task: Task,
  max: number,
  signal: AbortSignal,
) => Promise<{ setup: SetupInput; usage: { input: number; output: number } | null; model: string }>;
type Placement = Region & { kind: Exclude<Tool, 'select'>; label: string };
import { useEffect, useState, useRef, type FormEvent } from 'react';
import {
  ArrowRight,
  Check,
  Crosshair,
  LoaderCircle,
  ScanLine,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { batchReviewSummary, checkSetup, jobDisplay, regionOk, suggestSetup } from './assistance.ts';
import { approved, displayAngle, displaySize, MARK_KINDS } from './model.ts';
import { makeRender } from './pdf.ts';
import { drawInk } from './ink.ts';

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
const inPagePct = (n: number) => Math.round(n * 1000) / 10;
const labels = { x: '左', y: '上', x2: '右', y2: '下' };
const edges = Object.keys(labels) as (keyof Region)[];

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

export function RegionPreview({ doc, p, region }: { doc: DocumentView; p: Page; region: Region }) {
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
        <RegionOutline region={region} />
        {status && <div className="region-placeholder">{status}</div>}
      </div>
      <figcaption>原稿第 {p.sourceIndex + 1} 页 · 从左上角按百分比定位</figcaption>
    </figure>
  );
}

export function SetupPanel({
  batch,
  doc,
  p,
  onAnalyze,
  onCloudDraft,
  onConfirm,
  onClose,
}: {
  batch: Batch;
  doc: DocumentView;
  p: Page;
  onAnalyze: (s: AbortSignal) => Promise<ScanReport>;
  onCloudDraft: DraftRubric | null;
  onConfirm: (s: SetupInput, max: number) => void;
  onClose: () => void;
}) {
  const initial = batch.setup;
  const [allowText, setAllowText] = useState(false),
    [draftInfo, setDraftInfo] = useState('');
  const [draft, setDraft] = useState(() => structuredClone(initial));
  const [max, setMax] = useState(String(batch.maxScore));
  const [suggested, setSuggested] = useState(() =>
    suggestSetup({ kind: batch.kind, maxScore: batch.maxScore }),
  );
  const [local, setLocal] = useState<Region | null>(null),
    [scan, setScan] = useState<ScanReport | null>(null),
    [working, setWorking] = useState(false),
    [error, setError] = useState('');
  const [frame, setFrame] = useState(() =>
    Object.fromEntries(Object.entries(initial.region).map(([k, v]) => [k, String(inPagePct(v))])),
  );
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const edge = (k: keyof Region) =>
    frame[k].trim() === '' ? NaN : Math.round(Number(frame[k]) * 10) / 1000;
  const region: Region = { x: edge('x'), y: edge('y'), x2: edge('x2'), y2: edge('y2') };
  const total = draft.rubric.reduce(
    (v, c) => v + (Number.isInteger(Number(c.weight)) ? Number(c.weight) : 0),
    0,
  );
  function setRegion(r: Region) {
    setFrame(Object.fromEntries(Object.entries(r).map(([k, x]) => [k, String(inPagePct(x))])));
  }
  function regionPatch(k: string, n: string) {
    setFrame((f) => ({ ...f, [k]: n }));
  }
  function taskPatch(k: keyof Task, n: string) {
    setDraft((v) => ({ ...v, task: { ...v.task, [k]: n } }));
  }
  function patchRubric(i: number, k: keyof Criterion, n: string) {
    setDraft((v) => ({
      ...v,
      rubric: v.rubric.map((c, j) => (i === j ? { ...c, [k]: k === 'weight' ? Number(n) : n } : c)),
    }));
  }
  function suggest() {
    try {
      setSuggested(
        suggestSetup({
          kind: batch.kind,
          maxScore: Number(max),
          title: draft.task.title,
          prompt: draft.task.prompt,
          localRegion: local,
        }),
      );
      setError('');
    } catch (e) {
      setError(messageOf(e));
    }
  }
  async function scanNow() {
    if (working) return;
    controller.current = new AbortController();
    setWorking(true);
    setError('');
    try {
      const result = await onAnalyze(controller.current.signal);
      setScan(result);
      setLocal(result.proposedRegion);
      const proposed = result.proposedRegion;
      if (proposed) setSuggested((s) => ({ ...s, region: proposed }));
    } catch (e) {
      if (!controller.current.signal.aborted) setError(messageOf(e));
    } finally {
      if (!controller.current.signal.aborted) setWorking(false);
    }
  }
  async function modelDraft() {
    if (!onCloudDraft || !allowText || working) return;
    const ctl = new AbortController();
    controller.current = ctl;
    setWorking(true);
    setError('');
    setDraftInfo('');
    try {
      const { setup, usage, model } = await onCloudDraft({ ...draft.task }, Number(max), ctl.signal);
      if (ctl.signal.aborted) return;
      setSuggested((v) => ({ ...v, task: setup.task, rubric: setup.rubric }));
      setDraftInfo(
        '模型草案（未采用） · ' +
          model +
          (usage ? ' · 输入 ' + usage.input + ' / 输出 ' + usage.output + ' tokens' : ''),
      );
    } catch (e) {
      if (!ctl.signal.aborted) setError(messageOf(e));
    } finally {
      if (!ctl.signal.aborted) {
        setWorking(false);
        setAllowText(false);
      }
    }
  }
  function confirm(e: FormEvent) {
    e.preventDefault();
    const val = {
      task: draft.task,
      rubric: draft.rubric.map((c) => ({ ...c, weight: Number(c.weight) })),
      region,
    };
    try {
      if (!Number.isInteger(Number(max)) || Number(max) < 1 || Number(max) > 150)
        throw new Error('满分须为 1–150 的整数。');
      checkSetup(val, Number(max));
      onConfirm(val, Number(max));
    } catch (x) {
      setError(messageOf(x));
    }
  }
  return (
    <form className="setup-form" onSubmit={confirm}>
      <div className="assist-callout">
        <Sparkles size={18} />
        <p>先核对教师题目、分项满分和答题区域。下方可用规则草案，实际考试的评分标准由教师确认。</p>
      </div>
      <div className="setup-layout">
        <div className="setup-fields">
          <section className="assist-section">
            {onCloudDraft && (
              <details className="cloud-draft">
                <summary>让 AI 助手 根据题干起草评分细则</summary>
                <p>先在下方粘贴题干。仅发送当前题名、题干与满分，不传图。一次请求由个人项目计费。</p>
                <label className="assist-check">
                  <input
                    type="checkbox"
                    checked={allowText}
                    onChange={(e) => setAllowText(e.target.checked)}
                  />
                  允许发送当前题干并支付此次调用费用
                </label>
                <button
                  type="button"
                  className="outline compact"
                  disabled={working || !allowText || !draft.task.prompt.trim()}
                  onClick={modelDraft}
                >
                  由 AI 助手起草
                </button>
              </details>
            )}
            {draftInfo && (
              <p role="status" className="modal-good">
                {draftInfo}
              </p>
            )}
            <div className="assist-heading">
              <h3>考试任务</h3>
              <button
                type="button"
                className="outline compact"
                onClick={() => setDraft((v) => ({ ...v, task: structuredClone(suggested.task) }))}
              >
                采用题干草案
              </button>
            </div>
            <label>
              题名
              <input
                aria-label="题名"
                value={draft.task.title}
                maxLength={120}
                onChange={(e) => taskPatch('title', e.target.value)}
                required
              />
            </label>
            <label>
              完整题干
              <textarea
                aria-label="完整题干"
                rows={3}
                value={draft.task.prompt}
                maxLength={4000}
                onChange={(e) => taskPatch('prompt', e.target.value)}
                required
              />
            </label>
            <small className="assist-hint">
              {batch.kind === 'demo'
                ? '题干草案来自公开合成练习。'
                : '未知题干不会从扫描规则推断。请粘贴本次考试的完整内容。'}
            </small>
          </section>
          <section className="assist-section">
            <div className="assist-heading">
              <h3>评分细则</h3>
              <button type="button" className="outline compact" onClick={suggest}>
                重算评分建议
              </button>
              <button
                type="button"
                className="outline compact"
                onClick={() => setDraft((v) => ({ ...v, rubric: structuredClone(suggested.rubric) }))}
              >
                采用评分草案
              </button>
            </div>
            <div className="assist-heading rubric-total">
              <label>
                批次满分
                <input
                  aria-label="批次满分"
                  type="number"
                  min="1"
                  max="150"
                  value={max}
                  onChange={(e) => setMax(e.target.value)}
                  required
                />
              </label>
              <small>当前分项合计：{total}</small>
            </div>
            <p className="assist-hint">
              {draftInfo ? 'AI 助手 建议' : '规则草案'}：
              {suggested.rubric.map((c) => c.label + ' ' + c.weight).join(' / ')}
              。点「采用评分草案」填入下方，仍可逐项修改。
            </p>
            {draft.rubric.map((c, i) => (
              <fieldset className="rubric-row" key={c.id}>
                <legend>维度 {i + 1}</legend>
                <div className="rubric-axis">
                  <label>
                    名称
                    <input
                      aria-label={`维度 ${i + 1} 名称`}
                      value={c.label}
                      maxLength={40}
                      onChange={(e) => patchRubric(i, 'label', e.target.value)}
                      required
                    />
                  </label>
                  <label>
                    满分
                    <input
                      aria-label={`维度 ${i + 1} 满分`}
                      size={3}
                      type="number"
                      min="0"
                      max="150"
                      value={c.weight}
                      onChange={(e) => patchRubric(i, 'weight', e.target.value)}
                      required
                    />
                  </label>
                </div>
                <label>
                  给分依据
                  <input
                    aria-label={`维度 ${i + 1} 给分依据`}
                    value={c.guidance}
                    maxLength={350}
                    onChange={(e) => patchRubric(i, 'guidance', e.target.value)}
                  />
                </label>
                {draft.rubric.length > 1 && (
                  <button
                    className="tiny"
                    type="button"
                    onClick={() =>
                      setDraft((d) => ({ ...d, rubric: d.rubric.filter((_, j) => j !== i) }))
                    }
                  >
                    移除维度 {i + 1}
                  </button>
                )}
              </fieldset>
            ))}
            <button
              type="button"
              className="outline compact"
              disabled={draft.rubric.length >= 10}
              onClick={() =>
                setDraft((v) => ({
                  ...v,
                  rubric: [...v.rubric, { id: crypto.randomUUID(), label: '', weight: 0, guidance: '' }],
                }))
              }
            >
              添加评分维度
            </button>
          </section>
        </div>
        <div className="template-fields">
          <section className="assist-section">
            <div className="assist-heading">
              <h3>纸面答题框</h3>
              <button
                className="outline compact"
                type="button"
                onClick={() => setRegion(suggested.region)}
              >
                采用答题框草案
              </button>
            </div>
            <button className="subtle compact wide" type="button" onClick={scanNow} disabled={working}>
              {working ? <LoaderCircle className="spin" size={15} /> : <Crosshair size={15} />}{' '}
              从当前页找答题框
            </button>
            {scan && (
              <p className="assist-hint" role="status">
                {scan.proposedRegion
                  ? '找到中部墨迹框，可采用草案后微调'
                  : '未找到可靠墨迹框，保留人工设置'}
                。{QUALITY_LABEL[scan.quality]}。
              </p>
            )}
            <RegionPreview doc={doc} p={p} region={region} />
            <div className="region-inputs">
              {Object.entries(labels).map(([k, v]) => (
                <label key={k}>
                  {v} %
                  <input
                    aria-label={`答题框${v}边百分比`}
                    min="0"
                    max="100"
                    step=".1"
                    type="number"
                    value={frame[k]}
                    onChange={(e) => regionPatch(k, e.target.value)}
                    required
                  />
                </label>
              ))}
            </div>
            <p className="assist-hint">
              蓝框是发送给 OpenAI
              的唯一答题截图范围；原始扫描保留在本机。每页仍需核对题干、正向和是否漏写到框外。
            </p>
          </section>
          <div className="assist-callout">
            <TriangleAlert size={17} />
            <p>重新确认设置会保留已录入的文字与红笔，但使旧建议、分项分数和页确认失效。</p>
          </div>
        </div>
      </div>
      {error && (
        <p role="alert" className="modal-warn">
          {error}
        </p>
      )}
      <footer className="assist-actions">
        <button type="button" className="outline" onClick={onClose}>
          暂不修改
        </button>
        <button type="submit" className="primary">
          <Check size={17} /> 确认任务、细则与模板
        </button>
      </footer>
    </form>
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
export function IntakePanel({
  batch,
  index,
  queue,
  onRun,
  onRunOne,
  onStop,
  onSelect,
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
  onReview: () => void;
  onSetup: () => void;
}) {
  const report = jobDisplay(batch, index)?.result?.scan;
  const stats = batchReviewSummary(batch);
  const ready = batch.pages.filter((p) => jobDisplay(batch, p.sourceIndex)?.status === 'ready').length;
  const failed = batch.pages.filter((p) => jobDisplay(batch, p.sourceIndex)?.status === 'failed').length;
  return (
    <div className="intake-pane">
      <div className="assist-callout">
        <ScanLine size={18} />
        <p>
          助手从本地像素与 PDF 几何筛查异常。它不能判断纸堆身份、扫描漏页、正确顺序，也不能决定纸面朝向。
        </p>
      </div>
      <div className="assist-actions left">
        <button
          type="button"
          className="primary"
          onClick={batch.setup.confirmed ? onRun : onSetup}
          disabled={!!queue}
        >
          <Sparkles size={16} />
          {batch.setup.confirmed ? '检查未完成的页' : '先确认任务与模板'}
        </button>
        <button
          type="button"
          className="outline"
          onClick={onRunOne}
          disabled={!!queue || !batch.setup.confirmed || approved(batch.pages[index], batch.maxScore)}
        >
          重查当前页
        </button>
        {queue && (
          <button type="button" className="outline" onClick={onStop}>
            停止队列
          </button>
        )}
        <small role="status">
          {queue
            ? `正在处理 ${queue.done} / ${queue.total}`
            : `已检查 ${ready} / ${batch.pages.length} 页${failed ? '，失败 ' + failed + ' 页' : ''}`}
        </small>
      </div>
      <div className="intake-grid">
        <div>
          <h3>逐页筛查</h3>
          <ol className="intake-list">
            {batch.pages.map((p, i) => {
              const j = jobDisplay(batch, i),
                r = j?.result;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    className={i === index ? 'selected' : ''}
                    onClick={() => onSelect(i)}
                    aria-current={i === index ? 'page' : undefined}
                  >
                    <strong>第 {i + 1} 页</strong>
                    <small>
                      {displayAngle(p)}° · {p.checked ? '已人工核页' : '待核对'}
                    </small>
                    <span className={'assist-priority ' + (r?.priority ?? 'normal')}>
                      {r ? PRIORITY_LABEL[r.priority] : j ? JOB_LABEL[j.status] : '未分析'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        <div>
          <h3>第 {index + 1} 页 · 核对提示</h3>
          {report ? (
            <>
              <EvidenceList report={report} />
              <button type="button" className="outline compact" onClick={onReview}>
                查看本页内容建议 <ArrowRight size={14} />
              </button>
            </>
          ) : (
            <p className="assist-hint">
              {jobDisplay(batch, index)?.error ||
                '生成后这里会显示曝光、页边、尺寸、方向和位置提示。也可直接人工检查。'}
            </p>
          )}
          <h3 className="aside-topic">批次一致性</h3>
          <p className="assist-hint">
            {stats.mixed.length
              ? `与首张尺寸不同：第 ${stats.mixed.map((i) => i + 1).join('、')} 页。套印应按纸型分开。`
              : '未见纸面尺寸混用；不代表页序或扫描质量已核实。'}
          </p>
          <p className="assist-hint">
            {stats.median !== null
              ? `已录教师分中位数 ${stats.median}。分数偏离只用来安排复核，不会更改分数。`
              : '有教师分数后可比较分布。'}
          </p>
          {stats.extremes.length > 0 && (
            <p className="modal-warn">
              建议检查分数离群：第 {stats.extremes.map((i) => i + 1).join('、')} 页。
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function SuggestionPanel({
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
}: {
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
}) {
  const result = job?.result;
  const online = result && result.provider !== 'offline-assistant-v1';
  const decision = p.aid.decision;
  const [include, setInclude] = useState({
    score: false,
    scoreSpot: false,
    transcript: false,
    intake: false,
    ink: [] as string[],
  });
  const [reason, setReason] = useState(''),
    [edited, setEdited] = useState(''),
    [humanScore, setHumanScore] = useState('');
  useEffect(() => {
    setInclude({
      score: false,
      scoreSpot: false,
      transcript: false,
      intake: false,
      ink: [] as string[],
    });
    setReason('');
    setEdited(result?.transcript?.text ?? '');
    setHumanScore(String(result?.grade?.score ?? ''));
  }, [p.id, job?.basis?.attemptId, result?.transcript?.text, result?.grade?.score]);
  const active = job && ['queued', 'running'].includes(job.status) && !!queue;
  const frozen = approved(p, batch.maxScore);
  const decidedThisRound = !!decision && decision.attemptId === job?.basis.attemptId;
  const usable =
    batch.setup.confirmed && job?.status === 'ready' && result && !decidedThisRound && !frozen;
  const existing = new Set(p.marks.map((m) => m.id));
  const scoreAvailable = !!result?.grade && p.score === null;
  const transcriptAvailable = !!result?.transcript && !p.aid.transcript;
  function toggle(f: 'intake' | 'score' | 'scoreSpot' | 'transcript') {
    setInclude((v) => ({ ...v, [f]: !v[f] }));
  }
  function mark(id: string) {
    setInclude((v) => ({
      ...v,
      ink: v.ink.includes(id) ? v.ink.filter((k) => k !== id) : [...v.ink, id],
    }));
  }
  const selected = include.intake || include.score || include.transcript || include.ink.length > 0;
  const invalidScore =
    include.score &&
    (humanScore.trim() === '' ||
      Number(humanScore) < 0 ||
      Number(humanScore) > batch.maxScore ||
      !Number.isInteger(Number(humanScore) * 2));
  const showStatus =
    decision && (!job || decidedThisRound) && decision.contextRevision === batch.setup.revision
      ? ACTION_LABEL[decision.status]
      : null;
  return (
    <div className="suggestion-pane">
      <div className="assist-heading suggestions-page">
        <h3>
          第 {p.sourceIndex + 1} 页 <small>{p.reference || '导入原稿'}</small>
        </h3>
        {result && (
          <span className={'assist-priority ' + result.priority}>{PRIORITY_LABEL[result.priority]}</span>
        )}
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
      <div className="assist-callout">
        <Sparkles size={17} />
        <p>
          {online
            ? '本次模型已分析作答裁片。转写、分数和红笔都是待复核建议。'
            : batch.kind === 'demo'
              ? '离线建议来自公开合成样例；本地模式不调用模型。'
              : '本地模式只做验页。需要识别和评分时，请选择 AI 助手 模型批阅。'}
        </p>
      </div>
      {!batch.setup.confirmed && (
        <p className="modal-warn">请先确认教师题干、评分细则与答题框，助手结果才能绑定到本批次。</p>
      )}
      {job?.error && (
        <p role="status" className="modal-warn">
          {job.error}
        </p>
      )}
      {['queued', 'running'].includes(job?.status ?? '') && !queue && (
        <p className="modal-warn">上次队列已中断，可重新生成。本页没有被自动改动。</p>
      )}
      {result && !showStatus && <p className="assist-hint">本轮建议尚未采用。教师记录单独保存。</p>}
      {showStatus && (
        <p className="modal-good">
          <Check size={15} /> {showStatus} · {decision?.reason}
        </p>
      )}
      {frozen && <p className="assist-hint">本页已确认。需要更改时，请先返回批阅台手动重开。</p>}
      <div className="assist-actions left">
        <button
          type="button"
          className="outline"
          onClick={batch.setup.confirmed ? onRun : onSetup}
          disabled={!!active || !!queue || frozen}
        >
          <Sparkles size={16} />
          {batch.setup.confirmed ? '生成本页离线建议' : '打开任务与模板'}
        </button>
        {queue && (
          <button type="button" className="outline" onClick={onStop}>
            停止队列
          </button>
        )}
        {job && (
          <span className="attempt-label">
            {JOB_LABEL[job.status]} · 任务 v{job.basis.contextRevision} / 纸面 v{job.basis.pageRevision}{' '}
            · {job.basis.attemptId.slice(0, 8)}
          </span>
        )}
      </div>
      {result && (
        <>
          {online && result.usage && (
            <p className="assist-hint">
              OpenAI 返回用量：输入 {result.usage.input} / 输出 {result.usage.output} tokens。
            </p>
          )}
          <ul className="proposal-notes">
            {result.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <section className="assist-section">
            <div className="assist-heading">
              <h3>纸面检查</h3>
              <span className="assist-tag">本地规则</span>
            </div>
            <p className="assist-hint">
              {QUALITY_LABEL[result.scan.quality]}。采用验页提醒不会自动设置页码、朝向或物理纸面已核实。
            </p>
            <details>
              <summary>显示检查证据</summary>
              <EvidenceList report={result.scan} />
            </details>
            <label className="assist-check">
              <input
                type="checkbox"
                disabled={!usable}
                checked={include.intake}
                onChange={() => toggle('intake')}
              />
              采用验页提醒，继续人工核对
            </label>
          </section>
          {result.transcript && (
            <section className="assist-section">
              <div className="assist-heading">
                <h3>转写</h3>
                <span className="assist-tag">{online ? 'AI 助手 建议' : '合成预置'}</span>
              </div>
              <p className="assist-hint">{result.transcript.review}</p>
              <label className="assist-check">
                <input
                  type="checkbox"
                  disabled={!usable || !transcriptAvailable}
                  checked={include.transcript}
                  onChange={() => toggle('transcript')}
                />
                采用并核对转写{!transcriptAvailable ? '（已有教师转写）' : ''}
              </label>
              <textarea
                className="transcript-box"
                readOnly={!usable || !include.transcript}
                aria-label="建议转写"
                rows={5}
                maxLength={8000}
                value={edited}
                onChange={(e) => setEdited(e.target.value)}
              />
            </section>
          )}
          {result.grade && (
            <section className="assist-section">
              <div className="assist-heading">
                <h3>分数与分项依据</h3>
                <span className="assist-tag">{online ? 'AI 助手 建议' : '合成预置'}</span>
              </div>
              <p className="assist-hint">{result.grade.review}</p>
              <ul className="evidence-list rubric-evidence">
                {result.grade.breakdown.map((c) => {
                  const r = batch.setup.rubric.find((i) => i.id === c.id);
                  return (
                    <li key={c.id}>
                      <strong>
                        {r?.label} · {c.points} / {r?.weight}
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
                  采用分数{!scoreAvailable ? '（已有教师分数）' : ''}
                </label>
                <input
                  className="suggested-score"
                  type="number"
                  aria-label="采用分数值"
                  value={humanScore}
                  min="0"
                  max={batch.maxScore}
                  step=".5"
                  disabled={!usable || !include.score}
                  onChange={(e) => setHumanScore(e.target.value)}
                />
                <span className="assist-hint">/ {batch.maxScore}</span>
              </div>
              {result.scoreSpot && !p.scoreSpot && (
                <label className="assist-check">
                  <input
                    type="checkbox"
                    disabled={!usable || !include.score}
                    checked={include.scoreSpot}
                    onChange={() => toggle('scoreSpot')}
                  />
                  在样张的分数格落下该分数
                </label>
              )}
            </section>
          )}
          {result.ink.length > 0 && (
            <section className="assist-section">
              <div className="assist-heading">
                <h3>原位批注</h3>
                <span className="assist-tag">{online ? 'AI 助手 建议' : '合成预置'}</span>
              </div>
              {online && doc && (
                <InkPreview doc={doc} p={p} marks={result.ink.map((e) => e.mark)} max={batch.maxScore} />
              )}
              {result.ink.map((e) => (
                <label key={e.mark.id} className="assist-check annotation-option">
                  <input
                    type="checkbox"
                    disabled={!usable || existing.has(e.mark.id)}
                    checked={include.ink.includes(e.mark.id)}
                    onChange={() => mark(e.mark.id)}
                  />
                  <span>
                    <strong>
                      {MARK_KINDS[e.mark.kind]} · {e.mark.excerpt || e.mark.label || '笔迹'}
                    </strong>
                    <small>
                      {e.reason}
                      {existing.has(e.mark.id) ? '（已在纸面）' : ''}
                    </small>
                  </span>
                </label>
              ))}
            </section>
          )}
        </>
      )}
      {batch.setup.confirmed &&
        !frozen &&
        (!decision ||
          decision.contextRevision !== batch.setup.revision ||
          (!!result && !decidedThisRound)) && (
          <>
            <label className="reason-label">
              备注或处理理由
              <textarea
                maxLength={300}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="退回或人工处理时必填；例如区域不准、用语误判、已有批阅稿。"
              />
            </label>
            <footer className="assist-actions assistant-apply">
              <button
                type="button"
                className="outline"
                disabled={!reason.trim()}
                onClick={() => onDecide('manual', { reason })}
              >
                保留人工批阅
              </button>
              <button
                type="button"
                className="outline"
                disabled={!usable || !reason.trim()}
                onClick={() => onDecide('rejected', { reason })}
              >
                退回本页建议
              </button>
              <button
                type="button"
                className="primary"
                disabled={!usable || !selected || invalidScore}
                onClick={() =>
                  onDecide('adopted', {
                    reason,
                    selections: {
                      ...include,
                      transcriptText: edited,
                      scoreValue: Number(humanScore),
                    },
                  })
                }
              >
                <Check size={16} /> 采用所选项
              </button>
            </footer>
          </>
        )}
      {showStatus && (
        <footer className="assist-actions">
          <button type="button" className="primary" onClick={onClose}>
            回到教师复核 <ArrowRight size={16} />
          </button>
        </footer>
      )}
    </div>
  );
}

export function CoordinatesPanel({ kind, onPlace }: { kind: Tool; onPlace: (p: Placement) => void }) {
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
      <p>
        以已显示的纸面左上角为 (0%, 0%)，右下角为 (100%,
        100%)。保持同一正向可用键盘落笔；用于套印前仍需用纸面预览核对位置。
      </p>
      <label>
        工具
        <select
          aria-label="坐标批注工具"
          value={mark.kind}
          onChange={(e) => setMark({ ...mark, kind: e.target.value as Placement['kind'] })}
        >
          {Object.entries({ ...MARK_KINDS, score: '落分' }).map(([k, v]) => (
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

function InkPreview({ doc, p, marks, max }: { doc: DocumentView; p: Page; marks: Mark[]; max: number }) {
  const ref = useRef<HTMLCanvasElement>(null),
    [err, setErr] = useState('');
  useEffect(() => {
    let dead = false,
      task: RenderTask | undefined;
    const c = ref.current;
    if (!c) return;
    (async () => {
      try {
        const src = await doc.pdf.getPage(p.sourceIndex + 1);
        if (dead) return;
        task = makeRender(src, c, p, 650 / displaySize(p).width);
        await task.promise;
        if (dead) return;
        drawInk(c.getContext('2d')!, c.width, c.height, { marks, score: null, scoreSpot: null }, max);
        setErr('');
      } catch {
        if (!dead) setErr('建议位置预览生成失败，请勿盲目采用。');
      }
    })();
    return () => {
      dead = true;
      task?.cancel();
    };
  }, [doc, p.id, p.angle, JSON.stringify(marks), max]);
  return (
    <figure className="assist-proposal-preview">
      <canvas ref={ref} aria-label="AI 助手 建议位置预览" />
      <figcaption>{err || '红线为模型估计位置，尚未落笔。先逐条核对原词及位置，再勾选。'}</figcaption>
    </figure>
  );
}
