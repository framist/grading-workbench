import { displaySystemMessage, t } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { ChevronRight, KeyRound, ScanLine } from 'lucide-react';
import { approved } from './model.ts';
import { PageMaskPreview } from './PageMaskPreview';
import { ParallelismSlider } from './ParallelismSlider';
import { PageRangePicker } from './PageRangePicker';
import { pageInputKey, pageInputSelection, type PageInputPreview, type PageInputSelection } from './pageInput';
import type { Region } from './provider-contract';
import {
  DEFAULT_MODEL, DEFAULT_SPEED, EFFORTS, SPEEDS, effortLabel, requestEffort, requestSpeed,
  speedLabel, testConnection, validEffort, validModel, validSpeed, type ReasoningEffort, type ServiceSpeed,
} from './responses.ts';
import { messageOf, type Batch, type DocumentView } from './types';

export interface ApiConfig {
  key: string;
  model: string;
  reasoningEffort: ReasoningEffort;
  serviceSpeed: ServiceSpeed;
}

const effortOptions: Record<ReasoningEffort, [string, string]> = {
  low: ['低（low）', 'Low'],
  medium: ['中（medium）', 'Medium'],
  high: ['高（high）', 'High'],
  xhigh: ['很高（xhigh）', 'Extra high'],
  max: ['最高（max）', 'Maximum'],
};

function PricingLink() {
  return <a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noopener noreferrer">
    {t('OpenAI 官方费率', 'OpenAI pricing')}
  </a>;
}

type RequestPreferences = Pick<ApiConfig, 'model' | 'reasoningEffort' | 'serviceSpeed'>;

export function RequestSettingsPreview({ model, reasoningEffort, serviceSpeed }: RequestPreferences) {
  const speed = requestSpeed(model, serviceSpeed);
  return <p>
    {t('模型', 'Model')} {model} · {t('推理强度', 'Reasoning effort')} {effortLabel(requestEffort(model, reasoningEffort))}
    {' · '}{t('服务速度', 'Service speed')} {speedLabel(speed)}
    {speed === 'fast' && t('（标准费率的 2 倍）', ' (2× the Standard rate)')}
    {speed === 'ultrafast' && <> · {t('按超快费率计费。', 'Ultrafast rates apply.')} <PricingLink /></>}
  </p>;
}

interface ConnectionActions {
  onSave(config: ApiConfig): Promise<void>;
  onClear(config: ApiConfig): Promise<void>;
  allowPreferencesOnly?: boolean;
}

export function ConnectionPanel({config, ...actions}: ConnectionActions & {config?: ApiConfig}) {
  if (!config) return <p role="status">{t('正在读取模型设置…','Loading model settings…')}</p>;
  return <ConnectionForm config={config} {...actions} />;
}

function ConnectionForm({config, onSave, onClear, allowPreferencesOnly = false}: ConnectionActions & {config: ApiConfig}) {
  const [key, setKey] = useState(config.key);
  const [model, setModel] = useState(config.model);
  const [effort, setEffort] = useState(config.reasoningEffort);
  const [speed, setSpeed] = useState(config.serviceSpeed);
  const usingSol = model.trim() === DEFAULT_MODEL;
  const [status, setStatus] = useState('');
  const [testing, setTesting] = useState(false);
  const current = useRef<AbortController | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => () => current.current?.abort(), []);

  function invalidate() {
    current.current?.abort();
    current.current = null;
    setStatus('');
    setTesting(false);
  }

  async function save(action: () => Promise<void>) {
    if (saving) return;
    setSaving(true);
    invalidate();
    try {
      await action();
    } catch (error) {
      setStatus(messageOf(error));
    } finally {
      setSaving(false);
    }
  }

  const keyInvalid = /\s/.test(key.trim());
  const modelInvalid = !!model.trim() && (!validModel(model.trim()) || model.trim() === key.trim());
  const valid = !!key.trim() && !!model.trim() && !keyInvalid && !modelInvalid;
  const saveWithoutKey = allowPreferencesOnly && !config.key && !key.trim();
  const canSave = valid || (saveWithoutKey && !!model.trim() && !modelInvalid);
  const missingConfig = allowPreferencesOnly && config.key && !key.trim()
    ? t('要移除现有 Key，请点「断开并清除 Key」。', 'Use “Disconnect and clear key” to remove the saved key.')
    : !key.trim() && !saveWithoutKey ? t('请填写个人项目 Key 后启用。', 'Enter your project API key to enable the connection.')
    : !model.trim() ? t('请填写 OpenAI 模型 ID 后启用。', 'Enter an OpenAI model ID to continue.') : '';

  async function test() {
    invalidate();
    const ctl = new AbortController();
    current.current = ctl;
    setTesting(true);
    try {
      const msg = await testConnection(key.trim(), { model: model.trim(), signal: ctl.signal });
      if (!ctl.signal.aborted) setStatus(msg);
    } catch (e) {
      if (!ctl.signal.aborted) setStatus(messageOf(e));
    } finally {
      if (current.current === ctl) setTesting(false);
    }
  }

  return (
    <form
      className="setup-form"
      inert={saving}
      aria-busy={saving}
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) void save(() => onSave({ key: key.trim(), model: model.trim(), reasoningEffort: effort, serviceSpeed: speed }));
      }}
    >
      <label className="reason-label">
        {t('个人项目 Key', 'Project API key')}
        <input
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={600}
          aria-invalid={keyInvalid || undefined}
          aria-describedby={keyInvalid ? 'key-validation key-memory' : 'key-memory'}
          value={key}
          onChange={(e) => {
            invalidate();
            setKey(e.target.value);
          }}
        />
      </label>
      {keyInvalid && (
        <p id="key-validation" role="alert">
          {t('Key 中含有空格，请重新粘贴。', 'The key contains spaces. Paste it again.')}
        </p>
      )}
      <p className="assist-hint" id="key-memory">
        {t('Key 仅存在本标签页内存中，刷新即清除。', 'The key stays in this tab’s memory and clears when you refresh.')}
      </p>
      <label className="reason-label">
        {t('OpenAI 模型 ID', 'OpenAI model ID')}
        <input
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={200}
          aria-invalid={modelInvalid || undefined}
          aria-describedby={modelInvalid ? 'model-validation' : undefined}
          value={model}
          placeholder={DEFAULT_MODEL}
          onChange={(e) => {
            invalidate();
            setModel(e.target.value);
          }}
        />
      </label>
      {modelInvalid && (
        <p id="model-validation" role="alert">
          {t('请填写 OpenAI 模型 ID。此处只接受模型名称。', 'Enter an OpenAI model ID. This field accepts only model names.')}
        </p>
      )}
      <div className="model-options">
        <label className="reason-label">
          {t('推理强度', 'Reasoning effort')}
          <select aria-label={t('推理强度', 'Reasoning effort')} aria-describedby="model-options-hint"
            value={usingSol ? effort : 'auto'} disabled={!usingSol}
            onChange={e => {
              const next = e.target.value;
              if (!validEffort(next)) return;
              invalidate();
                setEffort(next);
            }}>
            {usingSol ? EFFORTS.map(value => <option key={value} value={value}>{t(...effortOptions[value])}</option>)
              : <option value="auto">{t('由模型决定', 'Model default')}</option>}
          </select>
        </label>
        <label className="reason-label">
          {t('服务速度', 'Service speed')}
          <select aria-label={t('服务速度', 'Service speed')} aria-describedby="model-options-hint"
            value={usingSol ? speed : DEFAULT_SPEED} disabled={!usingSol}
            onChange={e => {
              const next = e.target.value;
              if (!validSpeed(next)) return;
              invalidate();
                setSpeed(next);
            }}>
            {(usingSol ? SPEEDS : [DEFAULT_SPEED]).map(value =>
              <option key={value} value={value}>{speedLabel(value)}</option>)}
          </select>
        </label>
      </div>
      <p className="assist-hint" id="model-options-hint">
        {usingSol ? <>
          {t('推理越深入，可能耗时更长、用量更多。快速按标准费率的 2 倍计费。超快费率更高，需项目支持，数据驻留仅支持美国。', 'Higher effort can take longer and use more tokens. Fast costs 2× the Standard rate. Ultrafast costs more, requires project access, and supports US data residency only.')}
          {' '}<PricingLink />
        </> : t('此模型使用默认推理强度和标准速度。切回 gpt-6.2-sol 时会恢复此前的选择。', 'This model uses its default reasoning effort and Standard speed. Switching back to gpt-6.2-sol restores your choices.')}
      </p>
      <div className="connection-test">
        <button type="button" className="outline" disabled={!valid || testing} onClick={test}>
          <KeyRound size={15} aria-hidden="true" />
          {testing ? t('正在测试…', 'Testing…') : t('测试连接', 'Test connection')}
        </button>
        <span className="assist-hint">{t('仅查询模型信息，无需发送卷面。强度与速度权限在实际请求时确认。', 'Checks model visibility without sending a page. Effort and speed access are checked when you send a request.')}</span>
      </div>
      <p className="assist-hint connection-status" role="status">
        {testing ? t('正在查询模型…', 'Checking model information…') : displaySystemMessage(status)}
      </p>
      <details className="run-history">
        <summary>{t('如何选择模型与 Key', 'Choosing a model and API key')}</summary>
        <p>
          {t('使用可信设备和可撤销的项目 Key。起草和批阅需要支持图像输入与结构化输出的模型。限权 Key 可跳过模型信息检查，直接启用。', 'Use a trusted device and a revocable project key. Drafting and review require image input and structured output. Restricted keys can be enabled without the model information check.')}
        </p>
      </details>
      {missingConfig && <p id="connection-hint" className="assist-hint action-hint"><span className="marker-text">{missingConfig}</span></p>}
      <footer className="assist-actions">
        {config.key && (
          <button className="outline" type="button" disabled={saving} onClick={() => void save(() => onClear({...config, key:''}))}>
            {t('断开并清除 Key', 'Disconnect and clear key')}
          </button>
        )}
        <button className="primary" disabled={saving || !canSave} aria-describedby={missingConfig ? 'connection-hint' : undefined}>
          {saving ? t('保存中…', 'Saving…') : saveWithoutKey ? t('保存模型设置', 'Save model settings') : t('在本标签页启用', 'Enable in this tab')}
        </button>
      </footer>
    </form>
  );
}

interface ReviewRequestProps {
  reviewRounds: number;
  parallelism: number;
  onParallelismChange(value: number): void;
  onChangeMasks(index: number, masks: Region[]): boolean;
  batch: Batch;
  doc: DocumentView;
  index: number;
  model: string;
  reasoningEffort: ReasoningEffort;
  serviceSpeed: ServiceSpeed;
  onStart: (pages: PageInputSelection[]) => void;
  onSetup: () => void;
}

export function ReviewRequestPanel(props: ReviewRequestProps) {
  const { batch, doc, index, onSetup } = props;
  if (!batch.setup.confirmed) {
    return (
      <>
        <p>{t('先确认本批次的任务与批阅规则，再选择批阅页。', 'Confirm the batch task and review rules, then select pages to review.')}</p>
        <button className="primary" onClick={onSetup}>
          {t('打开任务与模板', 'Open task and template')}
        </button>
      </>
    );
  }
  const revision = [doc.id, batch.id, batch.instance, batch.setup.revision, index];
  return <AnswerSelection key={JSON.stringify(revision)} {...props} />;
}

function AnswerSelection({ batch, doc, index: current, model, reasoningEffort, serviceSpeed, parallelism, reviewRounds,
  onParallelismChange, onSetup, onStart, onChangeMasks }: ReviewRequestProps) {
  const [indices, setIndices] = useState<number[]>([current]);
  const [index, setIndex] = useState(current);
  const [editingMask, setEditingMask] = useState(false);
  const pending = batch.pages
    .filter(page => !approved(page, batch) && !page.aid.decision)
    .map(page => page.sourceIndex);
  const [previews, setPreviews] = useState(() => new Map<number, PageInputPreview>());
  const sending = useRef(false);
  function currentPreview(i: number) {
    const item = previews.get(i);
    return item?.inputKey === pageInputKey(batch, i) ? item : undefined;
  }
  const viewed = indices.filter(i => currentPreview(i));
  const nextUnseen = indices.find(i => i !== index && !viewed.includes(i));
  const sendHint = editingMask ? t('请先应用或取消本页遮挡。', 'Apply or cancel this page’s redaction first.')
    : !indices.length ? t('请选择至少一页。', 'Select at least one page.') : '';
  const ready = !sendHint;
  function send() {
    if (!ready || sending.current) return;
    const authorized = indices.map(i => currentPreview(i) ?? pageInputSelection(batch, i));
    sending.current = true;
    onStart(authorized);
  }
  return (
    <div className="api-send">
      <PageRangePicker count={batch.pages.length} current={current} preview={index}
        selected={indices} pending={pending} disabled={editingMask} onSelect={setIndices} onPreview={setIndex}>
        {nextUnseen !== undefined && (
          <button type="button" className="outline" disabled={editingMask}
            onClick={() => setIndex(nextUnseen)}>
            {t('下一页预览', 'Preview next page')} <ChevronRight size={15} aria-hidden="true" />
          </button>
        )}
      </PageRangePicker>
      <div className="send-page-layout">
        <div>
          <PageMaskPreview key={index} doc={doc} batch={batch} index={index} cached={currentPreview(index)}
            onReady={input => setPreviews(old => old.get(index) === input ? old : new Map(old).set(index, input))}
            onUnavailable={() => setPreviews(old => {
              const next = new Map(old);
              next.delete(index);
              return next;
            })}
            onEditing={setEditingMask} onChangeMasks={onChangeMasks} />
          {indices.length > 1 && (
            <p className="send-page-count" role="status">{t(`已预览 ${viewed.length} / ${indices.length} 页`, `Previewed ${viewed.length} of ${indices.length} selected`)}</p>
          )}
        </div>
        <div className="send-page-options">
          <details className="run-history">
            <summary>{batch.setup.scoringEnabled === false ? t('查看将发送的题干', 'View the prompt to be sent') : t('查看将发送的题干与细则', 'View the prompt and rubric to be sent')}</summary>
            <strong>
              {batch.setup.task.title}{batch.setup.scoringEnabled !== false && t(` · 满分 ${batch.maxScore}`, ` · Maximum ${batch.maxScore}`)}
            </strong>
            <pre>{batch.setup.task.prompt}</pre>
            {batch.setup.task.reviewGuidance && <p>{t('批阅重点与例外 ·', 'Review priorities and exceptions ·')} {batch.setup.task.reviewGuidance}</p>}
            <ul>
              {batch.setup.scoringEnabled !== false && batch.setup.rubric.map((criterion) => (
                <li key={criterion.id}>
                  {criterion.label} · {criterion.weight} {t('分', 'pts')} · {criterion.guidance}
                </li>
              ))}
            </ul>
            <p>
              {t('请求使用 ', 'Requests use ')}<code>store: false</code>{t('。', '.')}
            </p>
          </details>
          <RequestSettingsPreview model={model} reasoningEffort={reasoningEffort} serviceSpeed={serviceSpeed} />
          <ParallelismSlider pages={indices.length} value={parallelism} onChange={onParallelismChange} />
          {viewed.length < indices.length && <p>{t('建议先预览，核对页序、方向和隐私遮挡。也可直接开始批阅。', 'We recommend checking page order, orientation and redactions in the preview. You can also start reviewing now.')}</p>}
          <p>{t(`将所选 ${indices.length} 张整页 JPEG 与已确认的批次任务发送至 OpenAI，按用量计费。`, `OpenAI will receive the confirmed task and ${indices.length} full-page JPEG${indices.length === 1 ? '' : 's'}. Usage charges apply.`)}</p>
          <p>{reviewRounds === 0 ? t('AI 批注复核已关闭。', 'AI annotation review is off.') :
            t(`每页最多复核 ${reviewRounds} 轮。每轮另发当前卷面整页图，含建议批注和已有纸面笔迹，沿用本页遮挡，按用量计费。`,
              `Up to ${reviewRounds} visual review ${reviewRounds === 1 ? 'round' : 'rounds'} per page. Each pass sends the full page with proposed annotations, existing ink and the same redactions, and is billed separately.`)}</p>
          {sendHint && <p className="assist-hint action-hint" id="send-page-hint" role="status"><span className="marker-text">{sendHint}</span></p>}
          <footer className="assist-actions">
            <button className="outline" onClick={onSetup}>
              {t('调整批次任务', 'Edit batch task')}
            </button>
            <button className="primary" disabled={!ready} aria-describedby={sendHint ? 'send-page-hint' : undefined} onClick={send}>
              <ScanLine size={16} aria-hidden="true" />
              {t(`批阅 ${indices.length} 页`, `Review ${indices.length} page${indices.length === 1 ? '' : 's'}`)}
            </button>
          </footer>
        </div>
      </div>
    </div>
  );
}
