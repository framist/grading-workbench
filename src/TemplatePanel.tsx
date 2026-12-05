import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, FileText, Plus, ScanLine, Sparkles, Trash2 } from 'lucide-react';
import { checkSetup, suggestedRubric } from './assistance';
import { displaySize } from './model';
import { sampleScan } from './pdf';
import { analyzeScan } from './scan';
import { FULL_PAGE, pageInputKey, type PageInputPreview } from './pageInput';
import { PageMaskPreview } from './PageMaskPreview';
import type { Criterion, Region, ScanReport } from './provider-contract';
import {
  chooseTemplatePage,
  fixedTemplateDraft,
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
  onChangeMasks(index: number, masks: Region[]): boolean;
  onConnect(): void;
  onClose(): void;
  onGenerate(source: TemplateSource, index: number, signal: AbortSignal): Promise<GeneratedTemplate>;
  onConfirm(setup: SetupInput, max: number, requestId?: string): void;
}

type DraftOrigin = 'teacher' | 'fixed' | 'manual' | 'model';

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
    reviewGuidance: setup.task.reviewGuidance,
    maximum: setup.rubric.length ? batch.maxScore : null,
    criteria: structuredClone(setup.rubric),
    answerRegion: { ...FULL_PAGE },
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
  onChangeMasks,
  onConnect,
  onClose,
  onConfirm,
  onGenerate,
}: TemplatePanelProps) {
  const [scoring, setScoring] = useState(batch.setup.scoringEnabled !== false);
  const [existing] = useState(() => storedDraft(batch));
  const [fixed] = useState(() => fixedTemplateDraft(batch.kind));
  const [draft, setDraft] = useState<TemplateDraft>(
    () =>
      existing ??
      fixed ?? {
        title: '',
        prompt: '',
        maximum: null,
        criteria: [],
        answerRegion: { ...FULL_PAGE },
        uncertainties: [],
      },
  );
  const [origin, setOrigin] = useState<DraftOrigin>(existing ? 'teacher' : fixed ? 'fixed' : 'manual');
  const [adoptedRequest, setAdoptedRequest] = useState<string>();
  const beforeProposal = useRef<{ draft: TemplateDraft; origin: DraftOrigin } | null>(
    null,
  );
  const [sourceIndex, setSourceIndex] = useState(index);
  const [scans, setScans] = useState<Record<number, ScanReport>>({});
  const [choosingPage, setChoosingPage] = useState(true);
  const [scanError, setScanError] = useState('');
  const [aiOpen, setAiOpen] = useState(true);
  const [materials, setMaterials] = useState('');
  const [includePage, setIncludePage] = useState(true);
  const [preview, setPreview] = useState<PageInputPreview | null>(null);
  const [editingMask, setEditingMask] = useState(false);
  const [pending, setPending] = useState(false);
  const [proposal, setProposal] = useState<GeneratedTemplate | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const requested = useRef<AbortController | null>(null);
  const sourceTouched = useRef(false);
  const review = useRef<HTMLElement>(null);
  const resultBox = useRef<HTMLElement>(null);
  const page = batch.pages[sourceIndex];
  const plan = localTemplatePlan(batch, sourceIndex, scans[sourceIndex]);
  const inputKey = pageInputKey(batch, sourceIndex);
  const input = preview?.inputKey === inputKey ? preview : null;

  useEffect(() => {
    const ctl = new AbortController();
    // Find a representative reference page unless the teacher already chose one.
    void (async () => {
      const sampled: { index: number; scan: ScanReport }[] = [];
      for (const i of representativePageIndices(batch, index)) {
        sampled.push({ index: i, scan: await scan(i, ctl.signal) });
      }
      if (ctl.signal.aborted) return;
      setScans((prev) => ({ ...prev, ...Object.fromEntries(sampled.map((s) => [s.index, s.scan])) }));
      if (sourceTouched.current) return;
      const best = chooseTemplatePage(batch, sampled);
      setSourceIndex(best);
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
      })
      .catch(() => {
        if (!ctl.signal.aborted) setScanError('此页检查失败，可换页或使用教师资料。');
      });
    return () => ctl.abort();
  }, [sourceIndex, page.angle, doc]);

  useEffect(() => {
    invalidate();
    restorePriorDraft();
    return () => requested.current?.abort();
  }, [model, connected, connectionVersion, inputKey]);
  useEffect(() => {
    if (proposal) resultBox.current?.focus();
  }, [proposal]);

  function restorePriorDraft() {
    const prior = beforeProposal.current;
    if (!prior) return;
    beforeProposal.current = null;
    setDraft(prior.draft);
    setOrigin(prior.origin);
    setAdoptedRequest(undefined);
    setStatus('上次 AI 草案已撤回，已恢复此前的审阅内容。');
  }
  function invalidate() {
    requested.current?.abort();
    requested.current = null;
    setPending(false);
    setProposal(null);
    setStatus('');
    setError('');
  }
  function changeSource(i: number) {
    invalidate();
    sourceTouched.current = true;
    setSourceIndex(i);
    setEditingMask(false);
    setPreview(null);
    setScanError('');
  }
  function changeDraft(patch: Partial<TemplateDraft>) {
    if (pending || proposal) invalidate();
    else setError('');
    setDraft((prev) => ({ ...prev, ...patch }));
  }
  function changeCriterion(i: number, patch: Partial<Criterion>) {
    changeDraft({ criteria: draft.criteria.map((c, j) => (i === j ? { ...c, ...patch } : c)) });
  }
  const sourceHint = !includePage ? (materials.trim() ? '' : '请填入教师资料，或附上参考页整图。')
    : editingMask ? '请先应用或取消参考页的遮挡。'
    : plan.blank ? '请换一张有内容的参考页，或只用教师资料起草。'
    : scanError && !scans[sourceIndex] ? '参考页检查未完成，请更换来源页，或只用教师资料起草。'
    : !input || choosingPage || !scans[sourceIndex] ? '请待参考页检查和整页预览完成。' : '';
  const canSend = connected && !sourceHint;
  const confirmHint = pending ? '起草完成后可审阅并确认任务。'
    : proposal ? '请先将 AI 草案放入审阅区，或选择「保留原任务」。'
    : editingMask ? '请先应用或取消参考页的遮挡。' : '';
  async function generate() {
    if (!canSend || requested.current) return;
    sourceTouched.current = true;
    const source: TemplateSource = {
      scoringEnabled: scoring,
      crop: includePage && input ? { image: input.image, region: { ...FULL_PAGE }, inputKey: input.inputKey } : null,
      materials: materials.trim(),
      answerRegion: null,
    };
    restorePriorDraft();
    const ctl = new AbortController();
    requested.current = ctl;
    setPending(true);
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
    beforeProposal.current = { draft, origin };
    setDraft(structuredClone(candidate));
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
        task: { title: draft.title.trim(), prompt: draft.prompt.trim(), reviewGuidance: draft.reviewGuidance?.trim() || undefined },
        scoringEnabled: scoring,
        rubric: scoring ? draft.criteria : batch.setup.confirmed ? batch.setup.rubric : [],
        region: { ...FULL_PAGE },
      };
      checkSetup(setup, maximum);
      onConfirm(setup, maximum, adoptedRequest);
    } catch (err) {
      setError(messageOf(err));
    }
  }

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
            <Sparkles size={16} /> 查看起草材料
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
          {proposal.draft.reviewGuidance && <p>批阅重点与例外 · {proposal.draft.reviewGuidance}</p>}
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
              <ScanLine size={16} /> 参考页
            </h3>
            <label>
              来源页{' '}
              <select
                aria-label="来源页"
                disabled={editingMask || !includePage}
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
          {includePage ? (
            <>
              <p className="tpl-caption">发送整页 · 第 {sourceIndex + 1} 页</p>
              <PageMaskPreview key={sourceIndex} doc={doc} batch={batch} index={sourceIndex} cached={input}
                onReady={setPreview} onUnavailable={() => setPreview(null)} onEditing={editing => {
                  if (editing) sourceTouched.current = true;
                  setEditingMask(editing);
                }}
                onChangeMasks={(i, masks) => {
                  invalidate();
                  sourceTouched.current = true;
                  return onChangeMasks(i, masks);
                }} />
            </>
          ) : <p className="tpl-caption">此次起草仅使用教师资料。</p>}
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
            <section className="tpl-send" aria-label="起草材料预览">
              <h3>
                <FileText size={16} /> 起草材料
              </h3>
              {connected && (
                <p>模型 {model} · 推理强度 {effortLabel(requestEffort(model, reasoningEffort))} · OpenAI 按用量计费
                </p>
              )}
              <label className="tpl-check">
                <input
                  type="checkbox"
                  checked={includePage}
                  onChange={(e) => {
                    invalidate();
                    setIncludePage(e.target.checked);
                    setEditingMask(false);
                    setPreview(null);
                  }}
                />
                附上参考页整图
              </label>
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
                发送范围 · {includePage ? '1 张整页 JPEG' : '仅教师资料'}
                {includePage && materials.trim() && '、教师资料'}
              </p>
              {connected && sourceHint && <p id="template-source-hint" className="assist-hint action-hint" role="status">{sourceHint}</p>}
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
                  <button
                    className="primary"
                    type="button"
                    disabled={!canSend || pending}
                    aria-describedby={sourceHint ? 'template-source-hint' : undefined}
                    onClick={() => void generate()}
                  >
                    <Sparkles size={15} /> {pending ? '正在起草…' : '起草任务模板'}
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
                  setStatus(pending ? '已取消起草。' : '');
                }}
              >
                {pending ? '取消起草' : '收起起草材料'}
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
              <p className="tpl-caption">请对照原题核对待补事项，补齐批阅所需的题干后确认。</p>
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
            <label>
              批阅重点与例外
              <textarea aria-label="批阅重点与例外" rows={2} maxLength={1500}
                value={draft.reviewGuidance ?? ''}
                placeholder="例如保留印刷原句，侧重论证与例证"
                onChange={e => changeDraft({ reviewGuidance: e.target.value })} />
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
      {confirmHint && <p id="template-confirm-hint" className="assist-hint action-hint">{confirmHint}</p>}
      <footer className="tpl-footer">
        <button type="button" className="outline" onClick={onClose}>
          关闭草案
        </button>
        <button type="submit" className="primary" disabled={!!confirmHint} aria-describedby={confirmHint ? 'template-confirm-hint' : undefined}>
          <Check size={16} />
          {scoring ? '确认任务、细则与模板' : '确认任务与模板'}
        </button>
      </footer>
    </form>
  );
}
