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
  DEFAULT_MODEL, DEFAULT_SPEED, EFFORTS, SPEEDS, requestEffort, requestSpeed,
  speedLabel, testConnection, validEffort, validModel, validSpeed, type ReasoningEffort, type ServiceSpeed,
} from './responses.ts';
import { messageOf, type Batch, type DocumentView } from './types';
import { formatUSD } from './billing.ts';
import { SiteCreditError, type CreditBalance } from './siteCredits.ts';
import type { CreditActions } from './useSiteCredits.ts';

export interface ApiConfig {
  source: 'personal' | 'managed';
  key: string;
  rememberKey: boolean;
  model: string;
  reasoningEffort: ReasoningEffort;
  serviceSpeed: ServiceSpeed;
}

const effortOptions: Record<ReasoningEffort, [string, string]> = {
  low: ['低', 'Low'],
  medium: ['中', 'Medium'],
  high: ['高', 'High'],
  xhigh: ['很高', 'Extra high'],
  max: ['最高', 'Maximum'],
};

function PricingLink() {
  return <a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noopener noreferrer">
    {t('OpenAI 官方费率', 'OpenAI pricing')}
  </a>;
}

type RequestPreferences = Pick<ApiConfig, 'model' | 'reasoningEffort' | 'serviceSpeed'>;

export function RequestSettingsPreview({ model, reasoningEffort, serviceSpeed }: RequestPreferences) {
  const speed = requestSpeed(model, serviceSpeed);
  const effort = requestEffort(model, reasoningEffort);
  return <p>
    {t('模型', 'Model')} {model} · {t('推理强度', 'Reasoning effort')} {effort ? t(...effortOptions[effort]) : t('模型默认', 'Model default')}
    {' · '}{t('服务速度', 'Service speed')} {speedLabel(speed)}
    {speed === 'fast' && t('（标准费率的 2 倍）', ' (2× the Standard rate)')}
    {speed === 'ultrafast' && <> · {t('按超快费率计费。', 'Ultrafast rates apply.')} <PricingLink /></>}
  </p>;
}

export function CreditBalanceLabel({ balance }: { balance: CreditBalance }) {
  return <p className="assist-hint" aria-live="polite">
    {t('可用余额', 'Available balance')} <strong>{formatUSD(balance.availableNanoUsd)}</strong>
    {' · '}{t('处理中预留', 'Reserved for active requests')} {formatUSD(balance.reservedNanoUsd)}
  </p>;
}

interface ConnectionActions {
  credit: CreditActions;
  onSave(config: ApiConfig): Promise<void>;
  onClear(config: ApiConfig): Promise<void>;
  allowPreferencesOnly?: boolean;
}

export function ConnectionPanel({config, ...actions}: ConnectionActions & {config?: ApiConfig}) {
  if (!config) return <p role="status">{t('正在读取模型设置…','Loading model settings…')}</p>;
  return <ConnectionForm config={config} {...actions} />;
}

function ConnectionForm({config, credit, onSave, onClear, allowPreferencesOnly = false}: ConnectionActions & {config: ApiConfig}) {
  const [source, setSource] = useState(config.source);
  const [code, setCode] = useState('');
  const [key, setKey] = useState(config.key);
  const [rememberKey, setRememberKey] = useState(config.rememberKey);
  const [model, setModel] = useState(config.model);
  const [effort, setEffort] = useState(config.reasoningEffort);
  const [speed, setSpeed] = useState(config.serviceSpeed);
  const managed = source === 'managed' && credit.status === 'available';
  const usingSol = managed || model.trim() === DEFAULT_MODEL;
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
  const canSave = managed ? !!credit.balance || !!code.trim()
    : valid || (saveWithoutKey && !!model.trim() && !modelInvalid);
  const missingConfig = managed ? '' : allowPreferencesOnly && config.key && !key.trim()
    ? t('要移除现有 Key，请点「断开并清除 Key」。', 'Use “Disconnect and clear key” to remove the saved key.')
    : !key.trim() && !saveWithoutKey ? t('请填写个人项目 Key 后启用。', 'Enter your project API key to enable the connection.')
    : !model.trim() ? t('请填写 OpenAI 模型 ID 后启用。', 'Enter an OpenAI model ID to continue.') : '';

  async function submit() {
    if (managed) {
      if (!credit.balance && code.trim()) {
        await credit.signIn(code.trim());
        setCode('');
      }
      await onSave({ ...config, source: 'managed', reasoningEffort: effort, serviceSpeed: speed });
    } else {
      await onSave({
        source: credit.status === 'available' || key.trim() ? 'personal' : config.source,
        key: key.trim(), rememberKey, model: model.trim(), reasoningEffort: effort, serviceSpeed: speed,
      });
    }
  }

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
        if (canSave) void save(submit);
      }}
    >
      {credit.status === 'available' && <label className="reason-label">
        {t('费用来源', 'Billing source')}
        <select aria-label={t('费用来源', 'Billing source')} value={source} onChange={event => {
          invalidate();
          setCode('');
          setSource(event.currentTarget.value === 'personal' ? 'personal' : 'managed');
        }}>
          <option value="managed">{t('站点额度', 'Site credits')}</option>
          <option value="personal">{t('个人 Key', 'Personal API key')}</option>
        </select>
      </label>}
      {credit.status === 'error' && <div className="connection-test">
        <p className="assist-hint">{new SiteCreditError('server_error').message}</p>
        <button type="button" className="outline" onClick={() => void save(credit.refresh)}>
          {t('重试站点连接', 'Retry site connection')}
        </button>
      </div>}
      {managed ? <>
        {credit.balance ? <CreditBalanceLabel balance={credit.balance} /> : <label className="reason-label">
          {t('卡密', 'Access code')}
          <input type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={128}
            value={code} onChange={event => { invalidate(); setCode(event.currentTarget.value); }} />
        </label>}
        <p className="assist-hint">{t(`使用站点额度时由网站转发请求，模型固定为 ${DEFAULT_MODEL}。`,
          `Site credits use ${DEFAULT_MODEL} through the website's server.`)}</p>
      </> : <>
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
      <label className="assist-check" id="key-memory">
        <input type="checkbox" checked={rememberKey} onChange={e => setRememberKey(e.currentTarget.checked)} />
        {t('在此浏览器记住 Key', 'Remember key in this browser')}
      </label>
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
          {t('请填写有效的模型 ID。', 'Enter a valid model ID.')}
        </p>
      )}
      </>}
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
          {speed === 'fast' && t('快速按标准费率的 2 倍计费。', 'Fast costs twice the standard rate.')}
          {speed === 'ultrafast' && t('超快费率较高，需项目支持，仅支持美国数据驻留。', 'Ultrafast costs more and requires project access. US data residency only.')}
          {' '}<PricingLink />
        </> : t('此模型使用默认强度和标准速度。', 'This model uses its default effort and standard speed.')}
      </p>
      {!managed && <div className="connection-test">
        <button type="button" className="outline" disabled={!valid || testing} onClick={test}>
          <KeyRound size={15} aria-hidden="true" />
          {testing ? t('正在测试…', 'Testing…') : t('测试连接', 'Test connection')}
        </button>
      </div>}
      <p className="assist-hint connection-status" role="status">
        {displaySystemMessage(status)}
      </p>
      {!managed && <details className="run-history">
        <summary>{t('如何选择模型与 Key', 'Choosing a model and API key')}</summary>
        <p>
          {t('选择支持图像输入和结构化输出的模型。若 Key 无权查询模型，可直接启用。', 'Choose a model that supports image input and structured output. You can enable a key without permission to list models.')}
        </p>
      </details>}
      {missingConfig && <p id="connection-hint" className="assist-hint action-hint"><span className="marker-text">{missingConfig}</span></p>}
      <footer className="assist-actions">
        {managed && !credit.balance && allowPreferencesOnly && !code.trim() &&
          <button type="button" className="outline" onClick={() => void save(submit)}>
            {t('保存模型设置', 'Save model settings')}
          </button>}
        {managed && credit.balance && <button type="button" className="outline" disabled={saving}
          onClick={() => void save(credit.signOut)}>
          {t('退出卡密', 'Sign out of site credits')}
        </button>}
        {!managed && config.key && (
          <button className="outline" type="button" disabled={saving} onClick={() => void save(() => onClear({...config, rememberKey, key:''}))}>
            {t('断开并清除 Key', 'Disconnect and clear key')}
          </button>
        )}
        <button className="primary" disabled={saving || !canSave} aria-describedby={missingConfig ? 'connection-hint' : undefined}>
          {saving ? t('保存中…', 'Saving…') : managed
            ? !credit.balance ? t('登录', 'Sign in')
              : credit.balance && config.source !== 'managed' ? t('使用站点额度', 'Use site credits')
              : t('保存模型设置', 'Save model settings')
            : saveWithoutKey ? t('保存模型设置', 'Save model settings') : t('启用连接', 'Enable connection')}
        </button>
      </footer>
    </form>
  );
}

interface ReviewRequestProps {
  creditBalance?: CreditBalance;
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

function AnswerSelection({ batch, doc, index: current, model, reasoningEffort, serviceSpeed, parallelism, reviewRounds, creditBalance,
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
    : !indices.length ? t('请选择至少一页。', 'Select at least one page.')
    : creditBalance?.availableNanoUsd === 0 ? new SiteCreditError('insufficient_balance').message : '';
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
          </details>
          <RequestSettingsPreview model={model} reasoningEffort={reasoningEffort} serviceSpeed={serviceSpeed} />
          {creditBalance && <CreditBalanceLabel balance={creditBalance} />}
          <ParallelismSlider pages={indices.length} value={parallelism} onChange={onParallelismChange} />
          {viewed.length < indices.length && <p>{t('预览可核对页序和隐私遮挡，可跳过。', 'Preview to check page order and redactions, or skip it.')}</p>}
          <p>{creditBalance
            ? t(`站点会将任务和所选 ${indices.length} 页的发送副本提交给 OpenAI，分别用于输入计数和生成结果，按实际用量从卡密扣费。`,
              `The site sends the task and ${indices.length} selected page ${indices.length === 1 ? 'copy' : 'copies'} to OpenAI for input counting and generation. Actual usage is charged to your site credits.`)
            : t(`将任务和所选 ${indices.length} 页卷面发送至 OpenAI，按个人项目用量计费。`, `The task and ${indices.length} full ${indices.length === 1 ? 'page' : 'pages'} will be sent to OpenAI. Your OpenAI project is charged for usage.`)}</p>
          {reviewRounds > 0 && <p>{t(`每页最多复核 ${reviewRounds} 轮，每轮另发带批注的整页图，保留遮挡并单独计费。`,
            `Up to ${reviewRounds} extra ${reviewRounds === 1 ? 'review' : 'reviews'} per page. Each sends the annotated page with its redactions and is billed separately.`)}</p>}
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
