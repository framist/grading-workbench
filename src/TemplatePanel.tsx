import { displaySystemMessage, t } from './i18n';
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
import { RequestSettingsPreview } from './ApiPanels';
import type { ReasoningEffort, ServiceSpeed } from './responses';
import './template.css';

const editorMessages = {
  sourceScan: () => t('纸面检查失败，可换页或使用教师资料。', 'Page inspection failed. Choose another page or use teacher materials.'),
  pageScan: () => t('此页检查失败，可换页或使用教师资料。', 'This page could not be checked. Choose another page or use teacher materials.'),
  restored: () => t('上次 AI 草案已撤回，已恢复此前的审阅内容。', 'The last AI draft was withdrawn. Your previous draft has been restored.'),
  adopted: () => t('草案已放入审阅区，可直接调整。', 'The draft is ready to edit.'),
  kept: () => t('已保留原任务。', 'Original task kept.'),
  cancelled: () => t('已取消起草。', 'Drafting cancelled.'),
  missingTask: () => t('题名或题干待补，请在任务草案中填写。', 'Enter a title and the full prompt in the task draft.'),
  invalidMaximum: () => t('满分待核，请填写 1 至 150 的整数。', 'Enter a whole number between 1 and 150 for the maximum score.'),
  missingCriteria: () => t('请补充分项细则，或选择练习用细则。', 'Add rubric criteria or choose the practice rubric.'),
};
function editorMessage(key: string) {
  if (Object.hasOwn(editorMessages, key)) return editorMessages[key as keyof typeof editorMessages]();
  return displaySystemMessage(key);
}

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
  serviceSpeed: ServiceSpeed;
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
  serviceSpeed,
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
        if (!ctl.signal.aborted) setScanError('sourceScan');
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
        if (!ctl.signal.aborted) setScanError('pageScan');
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
    setStatus('restored');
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
  const sourceHint = !includePage ? (materials.trim() ? '' : t('请填入教师资料，或附上参考页整图。', 'Enter teacher materials or attach a full reference page.'))
    : editingMask ? t('请先应用或取消参考页的遮挡。', 'Apply or cancel the reference-page redaction first.')
    : plan.blank ? t('请换一张有内容的参考页，或只用教师资料起草。', 'Choose a reference page with content or draft from teacher materials only.')
    : scanError && !scans[sourceIndex] ? t('参考页检查未完成，请更换来源页，或只用教师资料起草。', 'The reference page could not be checked. Choose another page or use teacher materials only.')
    : !input || choosingPage || !scans[sourceIndex] ? t('请待参考页检查和整页预览完成。', 'Wait for the page check and full-page preview to finish.') : '';
  const canSend = connected && !sourceHint;
  const confirmHint = pending ? t('起草完成后可审阅并确认任务。', 'You can review and confirm the task once drafting finishes.')
    : proposal ? t('请先将 AI 草案放入审阅区，或选择「保留原任务」。', 'Move the AI draft to the editor or choose “Keep original task.”')
    : editingMask ? t('请先应用或取消参考页的遮挡。', 'Apply or cancel the reference-page redaction first.') : '';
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
    setStatus('adopted');
    setError('');
    review.current?.focus();
  }
  function confirm(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    try {
      if (!draft.title.trim() || !draft.prompt.trim())
        return setError('missingTask');
      const maximum = scoring ? draft.maximum : batch.maxScore;
      if (maximum === null || !Number.isInteger(maximum) || maximum < 1 || maximum > 150)
        return setError('invalidMaximum');
      if (scoring && !draft.criteria.length) return setError('missingCriteria');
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
    teacher: t('已保存任务', 'Saved task'),
    fixed: t('固定草案', 'Preset draft'),
    manual: t('待起草', 'No draft yet'),
    model: t('AI 草案 · 待确认', 'AI draft · Awaiting confirmation'),
  }[origin];
  return (
    <form className="template-panel" noValidate onSubmit={confirm}>
      <div className="tpl-intro">
        <div>
          <span className="tpl-tag">{statusTag}</span>
          <h3>
            {origin === 'manual' && !draft.title ? t('为这批卷子准备任务', 'Set up this batch task') : draft.title || t('审阅本批任务', 'Review batch task')}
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
            <Sparkles size={16} /> {t('查看起草材料', 'View source materials')}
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
        {t('启用评分', 'Enable scoring')}
      </label>
      <p className="tpl-caption">
        {scoring ? t('本批次按细则给分。', 'This batch uses the rubric for scoring.') : t('本批次仅转写和批注，已有分数留存本机，导出时隐藏。', 'This batch includes transcription and annotations only. Existing scores stay on this device and are hidden in exports.')}
        {batch.setup.confirmed && scoring !== (batch.setup.scoringEnabled !== false) &&
          t(' 确认切换后，已有批注保留，各页需重新复核。', ' After you confirm this change, annotations are kept and each page needs a new review.')}
      </p>
      {proposal && (
        <section className="tpl-proposal" ref={resultBox} tabIndex={-1} aria-label={t('生成的任务草案', 'Generated task draft')}>
          <span className="tpl-tag">{t('AI 助手草案 · 待审阅', 'AI draft · Ready for review')}</span>
          <h3>{proposal.draft.title || t('题名待补', 'Title needed')}</h3>
          <p className="tpl-prompt">{proposal.draft.prompt || t('题干待补', 'Prompt needed')}</p>
          {proposal.draft.reviewGuidance && <p>{t('批阅重点与例外 ·', 'Review priorities and exceptions ·')} {proposal.draft.reviewGuidance}</p>}
          {scoring && (
            <p>
              {proposal.draft.maximum === null ? t('满分待核', 'Maximum score needs confirmation') : t(`满分 ${proposal.draft.maximum} 分`, `Maximum ${proposal.draft.maximum} points`)} ·{' '}
              {t(`${proposal.draft.criteria.length} 个分项`, `${proposal.draft.criteria.length} criteria`)}
            </p>
          )}
          {scoring && proposal.draft.maximumEvidence && (
            <p className="tpl-caption">{t('满分依据 ·', 'Maximum score evidence ·')} {proposal.draft.maximumEvidence}</p>
          )}
          {scoring && proposal.draft.criteria.length > 0 && (
            <details>
              <summary>{t('查看建议细则', 'View suggested rubric')}</summary>
              <ul>
                {proposal.draft.criteria.map((c) => (
                  <li key={c.id}>
                    <strong>
                      {c.label} · {c.weight} {t('分', 'pts')}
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
              {t('将草案放入审阅区', 'Move draft to editor')}
            </button>
            <button
              type="button"
              className="outline"
              onClick={() => {
                setProposal(null);
                setStatus('kept');
              }}
            >
              {t('保留原任务', 'Keep original task')}
            </button>
          </div>
        </section>
      )}

      <div className="tpl-layout">
        <section className="tpl-source" aria-label={t('模板来源', 'Template source')}>
          <div className="tpl-section-head">
            <h3>
              <ScanLine size={16} /> {t('参考页', 'Reference page')}
            </h3>
            <label>
              {t('来源页', 'Source page')}{' '}
              <select
                aria-label={t('来源页', 'Source page')}
                disabled={editingMask || !includePage}
                value={sourceIndex}
                onChange={(e) => changeSource(Number(e.target.value))}
              >
                {batch.pages.map((p, i) => (
                  <option key={p.id} value={i}>
                    {t(`第 ${i + 1} 页`, `Page ${i + 1}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {includePage ? (
            <>
              <p className="tpl-caption">{t(`发送整页 · 第 ${sourceIndex + 1} 页`, `Sending full page ${sourceIndex + 1}`)}</p>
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
          ) : <p className="tpl-caption">{t('此次起草仅使用教师资料。', 'This draft uses teacher materials only.')}</p>}
          {plan.blank ? (
            <p className="tpl-warning" role="status">
              {t(`第 ${sourceIndex + 1} 页疑似空白，请换页或仅用教师资料。`, `Page ${sourceIndex + 1} appears blank. Choose another page or use only your materials.`)}
            </p>
          ) : (
            (plan.warnings[0] || scanError) && (
              <p className="tpl-warning" role="status">
                {scanError ? editorMessage(scanError) : plan.warnings[0]}
              </p>
            )
          )}
        </section>

        <div className="tpl-work">
          {aiOpen && (
            <section className="tpl-send" aria-label={t('起草材料预览', 'Draft input preview')}>
              <h3>
                <FileText size={16} /> {t('起草材料', 'Draft materials')}
              </h3>
              {connected && <RequestSettingsPreview model={model} reasoningEffort={reasoningEffort} serviceSpeed={serviceSpeed} />}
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
                {t('附上参考页整图', 'Attach the full reference page')}
              </label>
              <label>
                {t('教师资料', 'Teacher materials')}{' '}
                <textarea
                  aria-label={t('教师资料', 'Teacher materials')}
                  maxLength={4000}
                  rows={3}
                  value={materials}
                  placeholder={t('可粘贴教学要求、原题或评分依据', 'Paste teaching requirements, the original prompt, or scoring criteria')}
                  onChange={(e) => {
                    invalidate();
                    setMaterials(e.target.value);
                  }}
                />
              </label>
              <p className="tpl-send-summary">
                {t('发送范围 ·', 'Send ·')} {includePage ? t('1 张整页 JPEG', '1 full-page JPEG') : t('仅教师资料', 'Teacher materials only')}
                {includePage && materials.trim() && t('、教师资料', ' and teacher materials')}
                {connected && t(' · OpenAI 按用量计费', ' · OpenAI charges for usage')}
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
                  {t('配置 AI 助手', 'Configure AI assistant')}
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
                    <Sparkles size={15} /> {pending ? t('正在起草…', 'Drafting…') : t('起草任务模板', 'Draft task template')}
                  </button>
                  <button
                    className="tpl-link"
                    type="button"
                    onClick={() => {
                      invalidate();
                      onConnect();
                    }}
                  >
                    {t('配置 AI 助手', 'Configure AI assistant')}
                  </button>
                </>
              )}
              <button
                className="tpl-link"
                type="button"
                onClick={() => {
                  invalidate();
                  setAiOpen(false);
                  setStatus(pending ? 'cancelled' : '');
                }}
              >
                {pending ? t('取消起草', 'Cancel draft') : t('收起起草材料', 'Hide draft materials')}
              </button>
              {error && (
                <p className="tpl-error" role="alert">
                  {editorMessage(error)}
                </p>
              )}
            </section>
          )}

          <section className="tpl-review" ref={review} tabIndex={-1} aria-label={t('任务审阅区', 'Task editor')}>
            <h3>
              <FileText size={16} /> {t('任务草案', 'Task draft')}
            </h3>
            {draft.uncertainties.length > 0 && (
              <ul className="tpl-warnings">
                {draft.uncertainties.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            )}
            {draft.uncertainties.length > 0 && (
              <p className="tpl-caption">{t('请对照原题核对待补事项，补齐批阅所需的题干后确认。', 'Check the open questions against the original task. Complete the prompt needed for review before confirming.')}</p>
            )}
            <div className="tpl-title-grid">
              <label>
                {t('题名', 'Task title')}
                <input
                  aria-label={t('题名', 'Task title')}
                  value={draft.title}
                  maxLength={120}
                  placeholder={t('待补题名', 'Enter a title')}
                  onChange={(e) => changeDraft({ title: e.target.value })}
                />
              </label>
              {scoring && (
                <label>
                  {t('批次满分', 'Maximum score for this batch')}
                  <input
                    type="number"
                    min="1"
                    max="150"
                    step="1"
                    value={draft.maximum ?? ''}
                    placeholder={t('待核', 'To verify')}
                    onChange={(e) =>
                      changeDraft({ maximum: e.target.value === '' ? null : e.target.valueAsNumber })
                    }
                  />
                </label>
              )}
            </div>
            {scoring && draft.maximumEvidence && origin === 'model' && (
              <p className="tpl-caption">{t('草案满分依据 ·', 'Draft maximum score evidence ·')} {draft.maximumEvidence}</p>
            )}
            <label>
              {t('完整题干', 'Full prompt')}
              <textarea
                aria-label={t('完整题干', 'Full prompt')}
                rows={4}
                maxLength={4000}
                value={draft.prompt}
                placeholder={t('题干待补', 'Prompt needed')}
                onChange={(e) => changeDraft({ prompt: e.target.value })}
              />
            </label>
            <label>
              {t('批阅重点与例外', 'Review priorities and exceptions')}
              <textarea aria-label={t('批阅重点与例外', 'Review priorities and exceptions')} rows={2} maxLength={1500}
                value={draft.reviewGuidance ?? ''}
                placeholder={t('例如保留印刷原句，侧重论证与例证', 'For example, preserve printed starters and focus on arguments and supporting evidence')}
                onChange={e => changeDraft({ reviewGuidance: e.target.value })} />
            </label>
            {scoring && (
              <>
                <div className="tpl-section-head">
                  <h4>{t('分项细则', 'Rubric criteria')}</h4>
                  <span>{draft.criteria.length ? t(`合计 ${total} 分`, `Total: ${total} points`) : t('待补', 'Missing')}</span>
                </div>
                {draft.criteria.map((c, i) => (
                  <div className="tpl-criterion" key={c.id}>
                    <div className="tpl-criterion-head">
                      <input
                        aria-label={t(`维度 ${i + 1} 名称`, `Criterion ${i + 1} name`)}
                        value={c.label}
                        maxLength={40}
                        placeholder={t('分项名称', 'Criterion name')}
                        onChange={(e) => changeCriterion(i, { label: e.target.value })}
                      />
                      <label>
                        <input
                          type="number"
                          aria-label={t(`维度 ${i + 1} 分值`, `Criterion ${i + 1} points`)}
                          min="0"
                          max={draft.maximum ?? 150}
                          step="1"
                          value={c.weight}
                          onChange={(e) => changeCriterion(i, { weight: Number(e.target.value) })}
                        />
                        {t('分', 'pts')}
                      </label>
                      <button
                        type="button"
                        className="tpl-icon"
                        aria-label={t(`删除分项 ${i + 1}`, `Remove criterion ${i + 1}`)}
                        onClick={() => changeDraft({ criteria: draft.criteria.filter((_, j) => j !== i) })}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      aria-label={t(`维度 ${i + 1} 说明`, `Criterion ${i + 1} guidance`)}
                      value={c.guidance}
                      maxLength={350}
                      placeholder={t('得分依据', 'Scoring guidance')}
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
                    {t('添加分项', 'Add criterion')}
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
                      {draft.maximum === null ? t('使用练习用 25 分细则', 'Use the 25-point practice rubric') : t('按此满分起草通用细则', 'Draft a general rubric for this maximum')}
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
          {editorMessage(error)}
        </p>
      )}
      <p className="tpl-live" role="status" aria-live="polite">
        {status ? editorMessage(status) : (pending ? t('AI 助手正在起草任务。', 'The AI assistant is drafting the task.') : '')}
      </p>
      {confirmHint && <p id="template-confirm-hint" className="assist-hint action-hint">{confirmHint}</p>}
      <footer className="tpl-footer">
        <button type="button" className="outline" onClick={onClose}>
          {t('关闭草案', 'Close draft')}
        </button>
        <button type="submit" className="primary" disabled={!!confirmHint} aria-describedby={confirmHint ? 'template-confirm-hint' : undefined}>
          <Check size={16} />
          {scoring ? t('确认任务、细则与模板', 'Confirm task, rubric and template') : t('确认任务与模板', 'Confirm task and template')}
        </button>
      </footer>
    </form>
  );
}
