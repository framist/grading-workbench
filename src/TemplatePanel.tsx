import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent,
} from 'react';
import type { RenderTask } from 'pdfjs-dist';
import { Check, Crop, FileText, Plus, ScanLine, Sparkles, Trash2 } from 'lucide-react';
import { checkSetup, regionOk, suggestedRubric } from './assistance';
import { displaySize } from './model';
import { makeRender, renderCrop, sampleScan } from './pdf';
import { analyzeScan } from './scan';
import { isCrop } from './responses';
import type { Criterion, Region, ScanReport } from './provider-contract';
import {
  chooseTemplatePage,
  fixedTemplateDraft,
  isPromptCrop,
  localTemplatePlan,
  representativePageIndices,
  validateTemplateSource,
  type TemplateDraft,
  type TemplateSource,
} from './templateDraft';
import {
  messageOf,
  type Batch,
  type DocumentView,
  type Page,
  type SetupInput,
  type Usage,
} from './types';
import { effortLabel, requestEffort, type ReasoningEffort } from './responses';
import './template.css';

interface GeneratedTemplate {
  draft: TemplateDraft;
  model: string;
  usage: Usage | null;
  requestId: string;
}
export interface TemplatePanelProps {
  batch: Batch;
  doc: DocumentView;
  index: number;
  model: string;
  reasoningEffort: ReasoningEffort;
  connected: boolean;
  connectionVersion: number;
  onConnect(): void;
  onClose(): void;
  onGenerate(source: TemplateSource, index: number, signal: AbortSignal): Promise<GeneratedTemplate>;
  onConfirm(setup: SetupInput, max: number, requestId?: string): void;
}

const edgeLabels = { x: '左', y: '上', x2: '右', y2: '下' };
const edges = Object.keys(edgeLabels) as (keyof Region)[];
type Area = 'prompt' | 'answer';
type DraftOrigin = 'teacher' | 'fixed' | 'manual' | 'model';
type Anchor = { x: number; y: number };
const round = (n: number) => Math.round(n * 10000) / 10000;
const areaName = (area: Area) => (area === 'prompt' ? '题干区' : '答题区');

function rectangle(a: Anchor, b: Anchor): Region {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    x2: Math.max(a.x, b.x),
    y2: Math.max(a.y, b.y),
  };
}
function boxStyle(r: Region): CSSProperties {
  return {
    left: r.x * 100 + '%',
    top: r.y * 100 + '%',
    width: (r.x2 - r.x) * 100 + '%',
    height: (r.y2 - r.y) * 100 + '%',
  };
}
function PaperSelector({
  doc,
  page,
  prompt,
  answer,
  active,
  onChange,
}: {
  doc: DocumentView;
  page: Page;
  prompt: Region;
  answer: Region;
  active: Area;
  onChange(r: Region): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const anchor = useRef<Anchor | null>(null);
  const [drag, setDrag] = useState<Region | null>(null);
  const [status, setStatus] = useState('加载原稿…');
  const { width, height } = displaySize(page);
  useEffect(() => {
    let live = true;
    let task: RenderTask | undefined;
    setStatus('加载原稿…');
    anchor.current = null;
    setDrag(null);
    void (async () => {
      const pdfPage = await doc.pdf.getPage(page.sourceIndex + 1);
      if (!live || !canvas.current) return;
      task = makeRender(pdfPage, canvas.current, page, Math.min(1.6, 800 / width));
      await task.promise;
      if (live) setStatus('');
    })().catch(() => {
      if (live) setStatus('原稿显示失败，请重新选择来源页。');
    });
    return () => {
      live = false;
      task?.cancel();
    };
  }, [doc, page.sourceIndex, page.angle, width]);
  const position = (e: PointerEvent<HTMLDivElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    const percent = (n: number) => round(Math.min(1, Math.max(0, n)));
    return {
      x: percent((e.clientX - bounds.left) / bounds.width),
      y: percent((e.clientY - bounds.top) / bounds.height),
    };
  };
  return (
    <div
      className="tpl-paper"
      style={{ aspectRatio: width + ' / ' + height }}
      onPointerDown={(e) => {
        if (status || !e.isPrimary || e.button !== 0) return;
        anchor.current = position(e);
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (e.isPrimary && anchor.current) setDrag(rectangle(anchor.current, position(e)));
      }}
      onPointerUp={(e) => {
        if (!e.isPrimary || !anchor.current) return;
        const r = rectangle(anchor.current, position(e));
        anchor.current = null;
        setDrag(null);
        if (r.x2 - r.x > 0.006 && r.y2 - r.y > 0.006) onChange(r);
      }}
      onLostPointerCapture={() => {
        anchor.current = null;
        setDrag(null);
      }}
      onPointerCancel={() => {
        anchor.current = null;
        setDrag(null);
      }}
    >
      <canvas ref={canvas} aria-label={'来源原稿第 ' + (page.sourceIndex + 1) + ' 页'} />
      {(['answer', 'prompt'] as const).map((area) => {
        const r = active === area && drag ? drag : area === 'prompt' ? prompt : answer;
        return (
          r.x < r.x2 &&
          r.y < r.y2 && (
            <div
              key={area}
              aria-hidden="true"
              className={'tpl-box tpl-box-' + area + (area === active ? ' tpl-active' : '')}
              style={boxStyle(r)}
            >
              <span>{areaName(area)}</span>
            </div>
          )
        );
      })}
      {status && (
        <span role="status" className="tpl-paper-status">
          {status}
        </span>
      )}
    </div>
  );
}

function storedDraft(batch: Batch): TemplateDraft | null {
  const { setup } = batch;
  const initialPhoto =
    batch.kind === 'photo' && setup.task.title === '早期英语作文' && !setup.task.prompt;
  const hasContent =
    setup.confirmed ||
    setup.revision > 0 ||
    (batch.kind !== 'demo' && !initialPhoto && Boolean(setup.task.prompt || setup.task.title));
  if (!hasContent) return null;
  return {
    title: setup.task.title,
    prompt: setup.task.prompt,
    maximum: setup.rubric.length ? batch.maxScore : null,
    criteria: structuredClone(setup.rubric),
    answerRegion: { ...setup.region },
    uncertainties: [],
  };
}

export function TemplatePanel(props: TemplatePanelProps) {
  const { batch } = props;
  const identity = JSON.stringify([batch.id, batch.instance, batch.setup.revision]);
  return <TemplateEditor key={identity} {...props} />;
}

function TemplateEditor({
  batch,
  doc,
  index,
  model,
  reasoningEffort,
  connected,
  connectionVersion,
  onConnect,
  onClose,
  onConfirm,
  onGenerate,
}: TemplatePanelProps) {
  const [scoring, setScoring] = useState(batch.setup.scoringEnabled !== false);
  const [existing] = useState(() => storedDraft(batch));
  const [fixed] = useState(() => fixedTemplateDraft(batch.kind));
  const [initialPlan] = useState(() => localTemplatePlan(batch, index));
  const [draft, setDraft] = useState<TemplateDraft>(
    () =>
      existing ??
      fixed ?? {
        title: '',
        prompt: '',
        maximum: null,
        criteria: [],
        answerRegion: initialPlan.answerRegion,
        uncertainties: [],
      },
  );
  const [origin, setOrigin] = useState<DraftOrigin>(existing ? 'teacher' : fixed ? 'fixed' : 'manual');
  const [adoptedRequest, setAdoptedRequest] = useState<string>();
  const beforeProposal = useRef<{ draft: TemplateDraft; answer: Region; origin: DraftOrigin } | null>(
    null,
  );
  const [sourceIndex, setSourceIndex] = useState(index);
  const [area, setArea] = useState<Area>('prompt');
  const [promptRegion, setPromptRegion] = useState(initialPlan.promptRegion);
  const [answerRegion, setAnswerRegion] = useState(draft.answerRegion ?? initialPlan.answerRegion);
  const [scans, setScans] = useState<Record<number, ScanReport>>({});
  const [choosingPage, setChoosingPage] = useState(true);
  const [scanError, setScanError] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const [materials, setMaterials] = useState('');
  const [includeCrop, setIncludeCrop] = useState(true);
  const [crop, setCrop] = useState<{ key: string; image: string } | null>(null);
  const [cropError, setCropError] = useState('');
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [proposal, setProposal] = useState<GeneratedTemplate | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const requested = useRef<AbortController | null>(null);
  const sourceTouched = useRef(false);
  const promptTouched = useRef(false);
  const answerTouched = useRef(Boolean(draft.answerRegion && (existing || fixed)));
  const review = useRef<HTMLElement>(null);
  const consentBox = useRef<HTMLElement>(null);
  const resultBox = useRef<HTMLElement>(null);
  const page = batch.pages[sourceIndex];
  const plan = localTemplatePlan(batch, sourceIndex, scans[sourceIndex]);
  const cropKey = JSON.stringify([doc.id, sourceIndex, page.revision, page.angle, promptRegion]);
  const preview = crop?.key === cropKey ? crop.image : '';
  const validPrompt = isPromptCrop(promptRegion);

  useEffect(() => {
    const ctl = new AbortController();
    // Probe a bounded sample locally. An explicit source/region choice always wins.
    void (async () => {
      const sampled: { index: number; scan: ScanReport }[] = [];
      for (const i of representativePageIndices(batch, index)) {
        sampled.push({ index: i, scan: await scan(i, ctl.signal) });
      }
      if (ctl.signal.aborted) return;
      setScans((prev) => ({ ...prev, ...Object.fromEntries(sampled.map((s) => [s.index, s.scan])) }));
      if (sourceTouched.current) return;
      const best = chooseTemplatePage(batch, sampled);
      const chosen = localTemplatePlan(batch, best, sampled.find((s) => s.index === best)?.scan);
      setSourceIndex(best);
      if (!promptTouched.current) setPromptRegion(chosen.promptRegion);
      if (!answerTouched.current) setAnswerRegion(chosen.answerRegion);
    })()
      .catch(() => {
        if (!ctl.signal.aborted) setScanError('纸面检查失败，可换页或使用教师资料。');
      })
      .finally(() => {
        if (!ctl.signal.aborted) setChoosingPage(false);
      });
    return () => ctl.abort();
  }, [doc]); // Identity changes remount the editor; locally edited fields own their values.

  async function scan(i: number, signal: AbortSignal) {
    const p = batch.pages[i];
    return analyzeScan(
      await sampleScan(doc.pdf, p, signal),
      { ...displaySize(p), printSafe: p.meta.printSafe, photo: batch.kind === 'photo' },
      { baselineSize: displaySize(batch.pages[0]) },
    );
  }
  // A manually chosen source can lie outside the initial sample.
  useEffect(() => {
    if (!sourceTouched.current || scans[sourceIndex]) return;
    const ctl = new AbortController();
    void scan(sourceIndex, ctl.signal)
      .then((report) => {
        if (ctl.signal.aborted) return;
        setScans((prev) => ({ ...prev, [sourceIndex]: report }));
        const proposed = localTemplatePlan(batch, sourceIndex, report);
        if (!promptTouched.current) setPromptRegion(proposed.promptRegion);
        if (!answerTouched.current) setAnswerRegion(proposed.answerRegion);
      })
      .catch(() => {
        if (!ctl.signal.aborted) setScanError('此页检查失败，可换页或使用教师资料。');
      });
    return () => ctl.abort();
  }, [sourceIndex, page.angle, doc]);

  useEffect(() => {
    setConsent(false);
    setCropError('');
    setCrop(null);
    if (!aiOpen || !includeCrop || !validPrompt || plan.blank) return;
    const ctl = new AbortController();
    void renderCrop(doc.pdf, page, promptRegion, ctl.signal)
      .then((image) => {
        if (!ctl.signal.aborted) setCrop({ key: cropKey, image });
      })
      .catch(() => {
        if (!ctl.signal.aborted) setCropError('裁片未生成，请调整题干区或换页。');
      });
    return () => ctl.abort();
  }, [aiOpen, includeCrop, cropKey, validPrompt, plan.blank, doc]);
  useEffect(() => {
    invalidate();
    restorePriorDraft();
    return () => requested.current?.abort();
  }, [model, connected, connectionVersion, sourceIndex, page.revision, page.angle]);
  useEffect(() => {
    if (aiOpen) consentBox.current?.focus();
  }, [aiOpen]);
  useEffect(() => {
    if (proposal) resultBox.current?.focus();
  }, [proposal]);

  function restorePriorDraft() {
    const prior = beforeProposal.current;
    if (!prior) return;
    beforeProposal.current = null;
    setDraft(prior.draft);
    setAnswerRegion(prior.answer);
    setOrigin(prior.origin);
    setAdoptedRequest(undefined);
    setStatus('上次 AI 草案已撤回，已恢复此前的审阅内容。');
  }
  function invalidate() {
    requested.current?.abort();
    requested.current = null;
    setPending(false);
    setConsent(false);
    setProposal(null);
    setStatus('');
    setError('');
  }
  function changeSource(i: number) {
    invalidate();
    sourceTouched.current = true;
    promptTouched.current = false;
    setSourceIndex(i);
    setScanError('');
    const local = localTemplatePlan(batch, i, scans[i]);
    setPromptRegion(local.promptRegion);
    if (!answerTouched.current) setAnswerRegion(local.answerRegion);
  }
  function editRegion(r: Region) {
    invalidate();
    sourceTouched.current = true;
    if (area === 'prompt') {
      promptTouched.current = true;
      setPromptRegion(r);
    } else {
      answerTouched.current = true;
      setAnswerRegion(r);
    }
  }
  function changeDraft(patch: Partial<TemplateDraft>) {
    if (pending || proposal) invalidate();
    else setError('');
    setDraft((prev) => ({ ...prev, ...patch }));
  }
  function changeCriterion(i: number, patch: Partial<Criterion>) {
    changeDraft({ criteria: draft.criteria.map((c, j) => (i === j ? { ...c, ...patch } : c)) });
  }
  const canSend =
    connected &&
    !choosingPage &&
    (!includeCrop || (Boolean(preview) && Boolean(scans[sourceIndex]) && !plan.blank)) &&
    (includeCrop || Boolean(materials.trim())) &&
    isCrop(answerRegion);
  async function generate() {
    if (!consent || !canSend || requested.current) return;
    const source: TemplateSource = {
      scoringEnabled: scoring,
      crop: includeCrop ? { image: preview, region: { ...promptRegion } } : null,
      materials: materials.trim(),
      answerRegion: { ...answerRegion },
    };
    restorePriorDraft();
    const ctl = new AbortController();
    requested.current = ctl;
    setPending(true);
    setConsent(false);
    setError('');
    setStatus('');
    try {
      validateTemplateSource(source);
      const result = await onGenerate(source, sourceIndex, ctl.signal);
      if (!ctl.signal.aborted && requested.current === ctl) {
        setProposal(result);
        setAiOpen(false);
      }
    } catch (err) {
      if (!ctl.signal.aborted) setError(messageOf(err));
    } finally {
      if (requested.current === ctl) {
        requested.current = null;
        setPending(false);
      }
    }
  }
  function acceptProposal() {
    if (!proposal) return;
    const candidate = proposal.draft;
    beforeProposal.current = { draft, answer: answerRegion, origin };
    setDraft(structuredClone(candidate));
    if (candidate.answerRegion) {
      setAnswerRegion({ ...candidate.answerRegion });
      answerTouched.current = true;
    }
    setOrigin('model');
    setAdoptedRequest(proposal.requestId);
    setProposal(null);
    setStatus('草案已放入审阅区，可直接调整。');
    setError('');
    review.current?.focus();
  }
  function confirm(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    try {
      if (!draft.title.trim() || !draft.prompt.trim())
        throw new Error('题名或题干待补，请在任务草案中填写。');
      const maximum = scoring ? draft.maximum : batch.maxScore;
      if (maximum === null || !Number.isInteger(maximum) || maximum < 1 || maximum > 150)
        throw new Error('满分待核，请填写 1 至 150 的整数。');
      if (scoring && !draft.criteria.length) throw new Error('请补充分项细则，或选择练习用细则。');
      const setup: SetupInput = {
        task: { title: draft.title.trim(), prompt: draft.prompt.trim() },
        scoringEnabled: scoring,
        rubric: scoring ? draft.criteria : batch.setup.confirmed ? batch.setup.rubric : [],
        region: answerRegion,
      };
      checkSetup(setup, maximum);
      if (!isCrop(answerRegion)) throw new Error('请只框作答区，不能使用整页。');
      onConfirm(setup, maximum, adoptedRequest);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const currentRegion = area === 'prompt' ? promptRegion : answerRegion;
  const total = draft.criteria.reduce((sum, c) => sum + c.weight, 0);
  const statusTag = {
    teacher: '已保存任务',
    fixed: '固定草案',
    manual: '待起草',
    model: 'AI 草案 · 待确认',
  }[origin];
  return (
    <form className="template-panel" noValidate onSubmit={confirm}>
      <div className="tpl-intro">
        <div>
          <span className="tpl-tag">{statusTag}</span>
          <h3>
            {origin === 'manual' && !draft.title ? '为这批卷子准备任务' : draft.title || '审阅本批任务'}
          </h3>
        </div>
        {!aiOpen && !proposal && (
          <button
            className={origin === 'manual' ? 'primary' : 'outline'}
            type="button"
            onClick={() => {
              invalidate();
              setAiOpen(true);
            }}
          >
            <Sparkles size={16} /> 请 AI 助手起草
          </button>
        )}
      </div>

      <label className="tpl-check">
        <input type="checkbox" checked={scoring} onChange={(e) => {
          invalidate();
          beforeProposal.current = null;
          setAdoptedRequest(undefined);
          setScoring(e.target.checked);
        }} />
        启用评分
      </label>
      <p className="tpl-caption">
        {scoring ? '本批次按细则给分。' : '本批次仅转写和批注，已有分数留存本机，导出时隐藏。'}
        {batch.setup.confirmed && scoring !== (batch.setup.scoringEnabled !== false) &&
          ' 确认切换后，已有批注保留，各页需重新复核。'}
      </p>
      {proposal && (
        <section className="tpl-proposal" ref={resultBox} tabIndex={-1} aria-label="生成的任务草案">
          <span className="tpl-tag">AI 助手草案 · 待审阅</span>
          <h3>{proposal.draft.title || '题名待补'}</h3>
          <p className="tpl-prompt">{proposal.draft.prompt || '题干待补'}</p>
          {scoring && (
            <p>
              {proposal.draft.maximum === null ? '满分待核' : '满分 ' + proposal.draft.maximum + ' 分'} ·{' '}
              {proposal.draft.criteria.length} 个分项
            </p>
          )}
          {scoring && proposal.draft.maximumEvidence && (
            <p className="tpl-caption">满分依据 · {proposal.draft.maximumEvidence}</p>
          )}
          {scoring && proposal.draft.criteria.length > 0 && (
            <details>
              <summary>查看建议细则</summary>
              <ul>
                {proposal.draft.criteria.map((c) => (
                  <li key={c.id}>
                    <strong>
                      {c.label} · {c.weight} 分
                    </strong>{' '}
                    {c.guidance}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {proposal.draft.uncertainties.map((s, i) => (
            <p className="tpl-warning" key={i}>
              {s}
            </p>
          ))}
          <div className="tpl-actions">
            <button type="button" className="primary" onClick={acceptProposal}>
              将草案放入审阅区
            </button>
            <button
              type="button"
              className="outline"
              onClick={() => {
                setProposal(null);
                setStatus('已保留原任务。');
              }}
            >
              保留原任务
            </button>
          </div>
        </section>
      )}

      <div className="tpl-layout">
        <section className="tpl-source" aria-label="模板来源">
          <div className="tpl-section-head">
            <h3>
              <ScanLine size={16} /> 原稿选区
            </h3>
            <label>
              来源页{' '}
              <select
                aria-label="来源页"
                value={sourceIndex}
                onChange={(e) => changeSource(Number(e.target.value))}
              >
                {batch.pages.map((p, i) => (
                  <option key={p.id} value={i}>
                    第 {i + 1} 页
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="tpl-switch" aria-label="调整区域">
            {(['prompt', 'answer'] as const).map((a) => (
              <button key={a} type="button" aria-pressed={area === a} onClick={() => setArea(a)}>
                调整{areaName(a)}
              </button>
            ))}
          </div>
          <PaperSelector
            doc={doc}
            page={page}
            prompt={promptRegion}
            answer={answerRegion}
            active={area}
            onChange={editRegion}
          />
          <p className="tpl-caption">
            {choosingPage ? '正在本机寻找典型页。' : sourceTouched.current ? '' : '本机建议选区。'}
            拖动重画{areaName(area)}。
            {area === 'prompt' ? '只框题目，避开姓名和作答。' : '确认后用于同批次待批页。'}
          </p>
          <details className="tpl-coordinates">
            <summary>精确坐标</summary>
            <div className="tpl-edge-grid">
              {edges.map((k) => (
                <label key={k}>
                  {edgeLabels[k]} (%)
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    aria-label={areaName(area) + edgeLabels[k] + '边界 (%)'}
                    value={Math.round(currentRegion[k] * 1000) / 10}
                    onChange={(e) => {
                      if (e.target.value !== '' && Number.isFinite(e.target.valueAsNumber))
                        editRegion({
                          ...currentRegion,
                          [k]: round(Math.min(100, Math.max(0, e.target.valueAsNumber)) / 100),
                        });
                    }}
                  />
                </label>
              ))}
            </div>
          </details>
          {!validPrompt && <p className="tpl-warning">请重画题干区，只框清晰可辨的题目文字。</p>}
          {!isCrop(answerRegion) && (
            <p className="tpl-warning">
              {regionOk(answerRegion)
                ? '请只框作答区，不能使用整页。'
                : '请重画答题区，宽和高需各占纸面至少 20%。'}
            </p>
          )}
          {plan.blank ? (
            <p className="tpl-warning" role="status">
              第 {sourceIndex + 1} 页疑似空白，请换页或仅用教师资料。
            </p>
          ) : (
            (plan.warnings[0] || scanError) && (
              <p className="tpl-warning" role="status">
                {scanError || plan.warnings[0]}
              </p>
            )
          )}
        </section>

        <div className="tpl-work">
          {aiOpen && (
            <section className="tpl-send" aria-label="起草材料预览" ref={consentBox} tabIndex={-1}>
              <h3>
                <Crop size={16} /> 起草材料
              </h3>
              {connected && (
                <p>模型 {model} · 推理强度 {effortLabel(requestEffort(model, reasoningEffort))}。
                  请求发出后，取消或超时仍可能计费，请先核对 OpenAI 用量再重试。
                </p>
              )}
              <label className="tpl-check">
                <input
                  type="checkbox"
                  checked={includeCrop}
                  onChange={(e) => {
                    invalidate();
                    setIncludeCrop(e.target.checked);
                  }}
                />
                附上题干裁片
              </label>
              {includeCrop &&
                (preview ? (
                  <figure>
                    <img src={preview} alt="将发送的题干裁片" />
                    <figcaption>第 {sourceIndex + 1} 页 · 题干区</figcaption>
                  </figure>
                ) : (
                  <p role="status">
                    {cropError ||
                      (plan.blank
                        ? '此页疑似空白，请换一页或取消勾选。'
                        : validPrompt
                          ? '正在准备裁片…'
                          : '请调整题干区。')}
                  </p>
                ))}
              <label>
                教师资料{' '}
                <textarea
                  aria-label="教师资料"
                  maxLength={4000}
                  rows={3}
                  value={materials}
                  placeholder="可粘贴教学要求、原题或评分依据"
                  onChange={(e) => {
                    invalidate();
                    setMaterials(e.target.value);
                  }}
                />
              </label>
              <p className="tpl-send-summary">
                仅用于起草 · {includeCrop ? '1 张题干裁片' : '无图像'}
                {materials.trim() ? '、教师资料' : ''}及答题区坐标
              </p>
              {!connected ? (
                <button
                  className="primary"
                  type="button"
                  onClick={() => {
                    invalidate();
                    onConnect();
                  }}
                >
                  配置 AI 助手
                </button>
              ) : (
                <>
                  <label className="tpl-check">
                    <input
                      type="checkbox"
                      checked={consent}
                      disabled={!canSend || pending}
                      onChange={(e) => {
                        sourceTouched.current = true;
                        promptTouched.current = true;
                        answerTouched.current = true;
                        setConsent(e.target.checked);
                      }}
                    />
                    已核对本次材料，同意发送给 OpenAI 并按用量计费
                  </label>
                  <button
                    className="primary"
                    type="button"
                    disabled={!consent || !canSend || pending}
                    onClick={() => void generate()}
                  >
                    <Sparkles size={15} /> {pending ? '正在起草…' : '发送并起草'}
                  </button>
                  <button
                    className="tpl-link"
                    type="button"
                    onClick={() => {
                      invalidate();
                      onConnect();
                    }}
                  >
                    配置 AI 助手
                  </button>
                </>
              )}
              <button
                className="tpl-link"
                type="button"
                onClick={() => {
                  invalidate();
                  setAiOpen(false);
                  setStatus('已取消起草。');
                }}
              >
                取消起草
              </button>
              {error && (
                <p className="tpl-error" role="alert">
                  {error}
                </p>
              )}
            </section>
          )}

          <section className="tpl-review" ref={review} tabIndex={-1} aria-label="任务审阅区">
            <h3>
              <FileText size={16} /> 任务草案
            </h3>
            {draft.uncertainties.length > 0 && (
              <ul className="tpl-warnings">
                {draft.uncertainties.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            )}
            {draft.uncertainties.length > 0 && (
              <p className="tpl-caption">请对照左侧原页核对待补事项，在下方补齐批阅所需的题干后确认。</p>
            )}
            <div className="tpl-title-grid">
              <label>
                题名
                <input
                  aria-label="题名"
                  value={draft.title}
                  maxLength={120}
                  placeholder="待补题名"
                  onChange={(e) => changeDraft({ title: e.target.value })}
                />
              </label>
              {scoring && (
                <label>
                  批次满分
                  <input
                    type="number"
                    min="1"
                    max="150"
                    step="1"
                    value={draft.maximum ?? ''}
                    placeholder="待核"
                    onChange={(e) =>
                      changeDraft({ maximum: e.target.value === '' ? null : e.target.valueAsNumber })
                    }
                  />
                </label>
              )}
            </div>
            {scoring && draft.maximumEvidence && origin === 'model' && (
              <p className="tpl-caption">草案满分依据 · {draft.maximumEvidence}</p>
            )}
            <label>
              完整题干
              <textarea
                aria-label="完整题干"
                rows={4}
                maxLength={4000}
                value={draft.prompt}
                placeholder="题干待补"
                onChange={(e) => changeDraft({ prompt: e.target.value })}
              />
            </label>
            {scoring && (
              <>
                <div className="tpl-section-head">
                  <h4>分项细则</h4>
                  <span>{draft.criteria.length ? '合计 ' + total + ' 分' : '待补'}</span>
                </div>
                {draft.criteria.map((c, i) => (
                  <div className="tpl-criterion" key={c.id}>
                    <div className="tpl-criterion-head">
                      <input
                        aria-label={'维度 ' + (i + 1) + ' 名称'}
                        value={c.label}
                        maxLength={40}
                        placeholder="分项名称"
                        onChange={(e) => changeCriterion(i, { label: e.target.value })}
                      />
                      <label>
                        <input
                          type="number"
                          aria-label={'维度 ' + (i + 1) + ' 分值'}
                          min="0"
                          max={draft.maximum ?? 150}
                          step="1"
                          value={c.weight}
                          onChange={(e) => changeCriterion(i, { weight: Number(e.target.value) })}
                        />
                        分
                      </label>
                      <button
                        type="button"
                        className="tpl-icon"
                        aria-label={'删除分项 ' + (i + 1)}
                        onClick={() => changeDraft({ criteria: draft.criteria.filter((_, j) => j !== i) })}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      aria-label={'维度 ' + (i + 1) + ' 说明'}
                      value={c.guidance}
                      maxLength={350}
                      placeholder="得分依据"
                      onChange={(e) => changeCriterion(i, { guidance: e.target.value })}
                    />
                  </div>
                ))}
                <div className="tpl-actions">
                  <button
                    className="tpl-link"
                    type="button"
                    disabled={draft.criteria.length >= 10}
                    onClick={() =>
                      changeDraft({
                        criteria: [
                          ...draft.criteria,
                          { id: crypto.randomUUID(), label: '', weight: 0, guidance: '' },
                        ],
                      })
                    }
                  >
                    <Plus size={14} />
                    添加分项
                  </button>
                  {!draft.criteria.length && (
                    <button
                      className="tpl-link"
                      type="button"
                      disabled={
                        draft.maximum !== null &&
                        (!Number.isInteger(draft.maximum) || draft.maximum < 1 || draft.maximum > 150)
                      }
                      onClick={() => {
                        const max = draft.maximum ?? 25;
                        changeDraft({
                          maximum: max,
                          criteria: suggestedRubric(max, draft.title, draft.prompt),
                        });
                      }}
                    >
                      {draft.maximum === null ? '使用练习用 25 分细则' : '按此满分起草通用细则'}
                    </button>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      </div>

      {!aiOpen && error && (
        <p role="alert" className="tpl-error">
          {error}
        </p>
      )}
      <p className="tpl-live" role="status" aria-live="polite">
        {status || (pending ? 'AI 助手正在起草任务。' : '')}
      </p>
      <footer className="tpl-footer">
        <button type="button" className="outline" onClick={onClose}>
          关闭草案
        </button>
        <button type="submit" className="primary" disabled={pending || Boolean(proposal)}>
          <Check size={16} />
          {scoring ? '确认任务、细则与模板' : '确认任务与模板'}
        </button>
      </footer>
    </form>
  );
}
