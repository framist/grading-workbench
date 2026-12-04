import { useEffect, useRef, useState } from 'react';
import { ChevronRight, KeyRound, ScanLine } from 'lucide-react';
import { approved } from './model.ts';
import { anchorsFromCrop, type LineAnchors } from './lineAnchors.ts';
import { renderCrop } from './pdf.ts';
import {
  DEFAULT_MODEL, effortLabel, isCrop, requestEffort, testConnection, validEffort, validModel,
  type ReasoningEffort,
} from './responses.ts';
import { messageOf, type Batch, type DocumentView } from './types';

export interface ApiConfig {
  key: string;
  model: string;
  reasoningEffort: ReasoningEffort;
}

export function ConnectionPanel({
  config,
  onSave,
  onClear,
}: {
  config: ApiConfig;
  onSave: (c: ApiConfig) => void;
  onClear: () => void;
}) {
  const [key, setKey] = useState(config.key);
  const [model, setModel] = useState(config.model);
  const [effort, setEffort] = useState(config.reasoningEffort);
  const selectableEffort = model.trim() === DEFAULT_MODEL;
  const [status, setStatus] = useState('');
  const [testing, setTesting] = useState(false);
  const current = useRef<AbortController | null>(null);
  const editedSettings = useRef(false);
  useEffect(() => () => current.current?.abort(), []);

  function invalidate() {
    current.current?.abort();
    current.current = null;
    setStatus('');
    setTesting(false);
  }

  // An IndexedDB read at startup may finish after this form opens.
  // Restore saved preferences without replacing an in-progress edit or typed key.
  useEffect(() => {
    if (editedSettings.current) return;
    invalidate();
    setModel(config.model);
    setEffort(config.reasoningEffort);
  }, [config.model, config.reasoningEffort]);

  const keyInvalid = /\s/.test(key.trim());
  const modelInvalid = !!model.trim() && (!validModel(model.trim()) || model.trim() === key.trim());
  const valid = !!key.trim() && !!model.trim() && !keyInvalid && !modelInvalid;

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
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSave({ key: key.trim(), model: model.trim(), reasoningEffort: effort });
      }}
    >
      <label className="reason-label">
        个人项目 Key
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
          Key 中含有空格，请重新粘贴。
        </p>
      )}
      <p className="assist-hint" id="key-memory">
        Key 仅存在本标签页内存中，刷新即清除。
      </p>
      <label className="reason-label">
        OpenAI 模型 ID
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
            editedSettings.current = true;
            setModel(e.target.value);
          }}
        />
      </label>
      {modelInvalid && (
        <p id="model-validation" role="alert">
          请填写 OpenAI 模型 ID。此处只接受模型名称。
        </p>
      )}
      <label className="reason-label">
        推理强度
        <select aria-label="推理强度" value={selectableEffort ? effort : 'auto'} disabled={!selectableEffort}
          onChange={e => {
            const next = e.target.value;
            if (validEffort(next)) {
              invalidate();
              editedSettings.current = true;
              setEffort(next);
            }
          }}>
          {selectableEffort ? <>
            <option value="medium">中（medium）</option>
            <option value="high">高（high）</option>
          </> : <option value="auto">由模型决定</option>}
        </select>
      </label>
      <p className="assist-hint">
        {selectableEffort
          ? '适用于模板起草和逐页批阅。高强度可能增加用量，每次最多等待 475 秒。'
          : '目前仅 gpt-6.2-sol 可选推理强度。其他模型沿用服务端默认设置。'}
      </p>
      <div className="connection-test">
        <button type="button" className="outline" disabled={!valid || testing} onClick={test}>
          <KeyRound size={15} aria-hidden="true" />
          {testing ? '正在测试…' : '测试连接'}
        </button>
        <span className="assist-hint">仅向 OpenAI 查询模型信息，无需发送卷面。</span>
      </div>
      <p className="assist-hint connection-status" role="status">
        {testing ? '正在查询模型…' : status}
      </p>
      <details className="run-history">
        <summary>如何选择模型与 Key</summary>
        <p>
          使用可信设备和可撤销的项目 Key。起草和批阅需要支持图像输入与结构化输出的模型。限权 Key
          可跳过模型信息检查，直接启用。
        </p>
      </details>
      <footer className="assist-actions">
        {config.key && (
          <button className="outline" type="button" onClick={onClear}>
            断开并清除 Key
          </button>
        )}
        <button className="primary" disabled={!valid}>
          在本标签页启用
        </button>
      </footer>
    </form>
  );
}

export interface AuthorizedCrop {
  index: number;
  image: string;
  anchors: LineAnchors;
  pageRevision: number;
  setupRevision: number;
}

interface ConsentProps {
  batch: Batch;
  doc: DocumentView;
  index: number;
  model: string;
  reasoningEffort: ReasoningEffort;
  onStart: (c: AuthorizedCrop[]) => void;
  onSetup: () => void;
}

export function ConsentPanel(props: ConsentProps) {
  const { batch, doc, index, onSetup } = props;
  if (!batch.setup.confirmed || !isCrop(batch.setup.region)) {
    return (
      <>
        <p>先确认本批次的任务与答题框，再选择批阅页。</p>
        <button className="primary" onClick={onSetup}>
          打开任务与模板
        </button>
      </>
    );
  }
  const revision = [doc.id, batch.id, batch.instance, batch.revision, batch.setup.revision, index];
  return <AnswerSelection key={JSON.stringify(revision)} {...props} />;
}

type Scope = 'one' | 'all' | 'custom';

function AnswerSelection({ batch, doc, index, model, reasoningEffort, onSetup, onStart }: ConsentProps) {
  const [scope, setScope] = useState<Scope>('one');
  const [custom, setCustom] = useState<number[]>([index]);
  const pending = batch.pages
    .filter((page) => !approved(page, batch) && !page.aid.decision)
    .map((page) => page.sourceIndex);
  const indices = scope === 'one' ? [index] : scope === 'all' ? pending : custom;

  function togglePage(pageIndex: number, include: boolean) {
    setCustom((selected) =>
      include
        ? [...selected, pageIndex].sort((left, right) => left - right)
        : selected.filter((i) => i !== pageIndex),
    );
  }

  return (
    <div className="api-send">
      {batch.kind !== 'photo' && (
        <label className="reason-label">
          批阅范围
          <select value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
            <option value="one">当前页</option>
            <option value="all">全部待处理页（{pending.length}）</option>
            <option value="custom">手动选择页</option>
          </select>
        </label>
      )}
      {scope === 'custom' && (
        <fieldset className="answer-page-picker">
          <legend>选择批阅页</legend>
          <div className="answer-page-grid">
            {batch.pages.map((page) => (
              <label key={page.sourceIndex}>
                <input
                  type="checkbox"
                  aria-label={`选择第 ${page.sourceIndex + 1} 页`}
                  checked={custom.includes(page.sourceIndex)}
                  onChange={(e) => togglePage(page.sourceIndex, e.target.checked)}
                />
                第 {page.sourceIndex + 1} 页
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {indices.length ? (
        <CropReview
          key={`${scope}:${indices.join(',')}`}
          batch={batch}
          doc={doc}
          indices={indices}
          model={model}
          reasoningEffort={reasoningEffort}
          onSetup={onSetup}
          onStart={onStart}
        />
      ) : (
        <p role="status">
          {scope === 'custom' ? '请选择至少一页。' : '待处理页已全部完成，可手动选页再批阅。'}
        </p>
      )}
    </div>
  );
}

function CropReview({
  batch,
  doc,
  indices,
  model,
  reasoningEffort,
  onSetup,
  onStart,
}: Omit<ConsentProps, 'index'> & { indices: number[] }) {
  const [index, setIndex] = useState(indices[0]);
  const [attempt, setAttempt] = useState(0);
  const [crop, setCrop] = useState<AuthorizedCrop | null>(null);
  const [error, setError] = useState('');
  const [viewed, setViewed] = useState<number[]>([]);
  const [consent, setConsent] = useState(false);
  const cache = useRef(new Map<number, AuthorizedCrop>());
  const page = batch.pages[index];
  const { region, revision: setupRevision } = batch.setup;
  useEffect(() => {
    const ctl = new AbortController();
    setError('');
    const cached = cache.current.get(index);
    setCrop(cached ?? null);
    if (!cached) {
      renderCrop(doc.pdf, page, region, ctl.signal)
        .then(async (image) => {
          const anchors = await anchorsFromCrop(image, ctl.signal);
          if (ctl.signal.aborted) return;
          const next = { index, image, anchors, pageRevision: page.revision, setupRevision };
          cache.current.set(index, next);
          setCrop(next);
        })
        .catch((cause: unknown) => {
          if (!ctl.signal.aborted) setError(messageOf(cause));
        });
    }
    return () => ctl.abort();
  }, [attempt, doc.pdf, index, page, region, setupRevision]);

  function preview(next: number) {
    setConsent(false);
    setCrop(null);
    setError('');
    setIndex(next);
  }

  function recordPreview() {
    setViewed((seen) => (seen.includes(index) ? seen : [...seen, index]));
  }

  function handleImageError() {
    cache.current.delete(index);
    setViewed((seen) => seen.filter((i) => i !== index));
    setConsent(false);
    setCrop(null);
    setError('裁片无法显示。');
  }

  const nextUnseen = indices.find((i) => i !== index && !viewed.includes(i));
  const ready = viewed.length === indices.length && !error;
  const current = crop?.index === index ? crop : null;
  function send() {
    if (!consent || !ready) return;
    const authorized = indices.flatMap((i) => cache.current.get(i) ?? []);
    if (authorized.length === indices.length) onStart(authorized);
  }

  return (
    <>
      <div className="crop-page-nav">
        <label className="reason-label">
          预览待发送页
          <select value={index} onChange={(e) => preview(Number(e.target.value))}>
            {indices.map((i) => (
              <option key={i} value={i}>
                第 {i + 1} 页
              </option>
            ))}
          </select>
        </label>
        {nextUnseen !== undefined && (
          <button
            className="outline"
            disabled={!viewed.includes(index)}
            onClick={() => preview(nextUnseen)}
          >
            下一张裁片 <ChevronRight size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      {current && (
        <img
          className="api-crop"
          src={current.image}
          alt="将发送的答题框裁片"
          onLoad={recordPreview}
          onError={handleImageError}
        />
      )}
      {error ? (
        <p role="alert">
          第 {index + 1} 页 · {error}{' '}
          <button className="outline" onClick={() => setAttempt((n) => n + 1)}>
            重试裁片
          </button>
        </p>
      ) : (
        !current && <p role="status">正在提取第 {index + 1} 页裁片…</p>
      )}
      <p className="crop-count" role="status">
        已预览 {viewed.length} / {indices.length} 页
      </p>
      <details className="run-history">
        <summary>{batch.setup.scoringEnabled === false ? '查看将发送的题干' : '查看将发送的题干与细则'}</summary>
        <strong>
          {batch.setup.task.title}{batch.setup.scoringEnabled !== false && ' · 满分 ' + batch.maxScore}
        </strong>
        <pre>{batch.setup.task.prompt}</pre>
        <ul>
          {batch.setup.scoringEnabled !== false && batch.setup.rubric.map((criterion) => (
            <li key={criterion.id}>
              {criterion.label} · {criterion.weight} 分 · {criterion.guidance}
            </li>
          ))}
        </ul>
        <p>
          请求使用 <code>store: false</code>。
        </p>
      </details>
      <p>模型 {model} · 推理强度 {effortLabel(requestEffort(model, reasoningEffort))}</p>
      <p>向 OpenAI 发送题干{batch.setup.scoringEnabled !== false && '、评分细则'}、所选作答裁片及从中提取的行词框坐标，每页一次，按用量计费。取消会停止后续页。已发送的请求在取消或超时后仍可能计费，请先核对 OpenAI 用量再重试。</p>
      <label className="assist-check">
        <input
          type="checkbox"
          checked={consent}
          disabled={!ready}
          onChange={(e) => setConsent(e.target.checked)}
        />
        {batch.kind === 'photo'
          ? '我已核对这张实卷裁片及题干无身份信息，有权授权发送给 OpenAI，并同意本次费用。'
          : '我已核对题干与裁片无身份信息，授权发送给 OpenAI，并同意本次费用。'}
      </label>
      <footer className="assist-actions">
        <button className="outline" onClick={onSetup}>
          调整题干或裁剪框
        </button>
        <button className="primary" disabled={!consent || !ready} onClick={send}>
          <ScanLine size={16} aria-hidden="true" />
          发送 {indices.length} 页并生成建议
        </button>
      </footer>
    </>
  );
}
