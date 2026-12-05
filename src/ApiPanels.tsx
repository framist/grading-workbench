import { useEffect, useRef, useState } from 'react';
import { ChevronRight, KeyRound, ScanLine } from 'lucide-react';
import { approved } from './model.ts';
import { PageMaskPreview } from './PageMaskPreview';
import { ParallelismSelect } from './ParallelismSelect';
import { PageRangePicker } from './PageRangePicker';
import { pageInputKey, type PageInputPreview } from './pageInput';
import type { Region } from './provider-contract';
import {
  DEFAULT_MODEL, effortLabel, requestEffort, testConnection, validEffort, validModel,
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
  const missingConfig = !key.trim() ? '请填写个人项目 Key 后启用。'
    : !model.trim() ? '请填写 OpenAI 模型 ID 后启用。' : '';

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
      {missingConfig && <p id="connection-hint" className="assist-hint action-hint">{missingConfig}</p>}
      <footer className="assist-actions">
        {config.key && (
          <button className="outline" type="button" onClick={onClear}>
            断开并清除 Key
          </button>
        )}
        <button className="primary" disabled={!valid} aria-describedby={missingConfig ? 'connection-hint' : undefined}>
          在本标签页启用
        </button>
      </footer>
    </form>
  );
}

export type AuthorizedCrop = PageInputPreview;

interface ReviewRequestProps {
  parallelism: number;
  onParallelismChange(value: number): void;
  onChangeMasks(index: number, masks: Region[]): boolean;
  batch: Batch;
  doc: DocumentView;
  index: number;
  model: string;
  reasoningEffort: ReasoningEffort;
  onStart: (c: AuthorizedCrop[]) => void;
  onSetup: () => void;
}

export function ReviewRequestPanel(props: ReviewRequestProps) {
  const { batch, doc, index, onSetup } = props;
  if (!batch.setup.confirmed) {
    return (
      <>
        <p>先确认本批次的任务与批阅规则，再选择批阅页。</p>
        <button className="primary" onClick={onSetup}>
          打开任务与模板
        </button>
      </>
    );
  }
  const revision = [doc.id, batch.id, batch.instance, batch.setup.revision, index];
  return <AnswerSelection key={JSON.stringify(revision)} {...props} />;
}

function AnswerSelection({ batch, doc, index: current, model, reasoningEffort, parallelism,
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
  const firstUnseen = indices.find(i => !viewed.includes(i));
  const sendHint = editingMask ? '请先应用或取消本页遮挡。'
    : !indices.length ? '请选择至少一页。'
    : firstUnseen === undefined ? '' : firstUnseen === index
      ? '请待当前整页预览显示；载入失败时可在预览区重试。'
      : `请先预览第 ${firstUnseen + 1} 页。可使用「下一页预览」。`;
  const ready = !sendHint;
  function send() {
    if (!ready || sending.current) return;
    const authorized = indices.flatMap(i => currentPreview(i) ?? []);
    if (authorized.length !== indices.length) return;
    sending.current = true;
    onStart(authorized);
  }
  return (
    <div className="api-send">
      <PageRangePicker count={batch.pages.length} current={current} preview={index}
        selected={indices} pending={pending} disabled={editingMask} onSelect={setIndices} onPreview={setIndex} />
      <div className="range-preview-bar">
        <p className="send-page-count">正在预览 · 第 {index + 1} 页 / 共 {batch.pages.length} 页</p>
        {nextUnseen !== undefined && (
          <button type="button" className="outline" disabled={editingMask || !currentPreview(index)}
            onClick={() => setIndex(nextUnseen)}>
            下一页预览 <ChevronRight size={15} aria-hidden="true" />
          </button>
        )}
      </div>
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
            <p className="send-page-count" role="status">已预览 {viewed.length} / {indices.length} 页</p>
          )}
        </div>
        <div className="send-page-options">
          <details className="run-history">
            <summary>{batch.setup.scoringEnabled === false ? '查看将发送的题干' : '查看将发送的题干与细则'}</summary>
            <strong>
              {batch.setup.task.title}{batch.setup.scoringEnabled !== false && ' · 满分 ' + batch.maxScore}
            </strong>
            <pre>{batch.setup.task.prompt}</pre>
            {batch.setup.task.reviewGuidance && <p>批阅重点与例外 · {batch.setup.task.reviewGuidance}</p>}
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
          <ParallelismSelect pages={indices.length} value={parallelism} onChange={onParallelismChange} />
          <p>将所选 {indices.length} 张整页 JPEG 与已确认的批次任务发送至 OpenAI，按用量计费。</p>
          {sendHint && <p className="assist-hint action-hint" id="send-page-hint" role="status">{sendHint}</p>}
          <footer className="assist-actions">
            <button className="outline" onClick={onSetup}>
              调整批次任务
            </button>
            <button className="primary" disabled={!ready} aria-describedby={sendHint ? 'send-page-hint' : undefined} onClick={send}>
              <ScanLine size={16} aria-hidden="true" />
              批阅 {indices.length} 页
            </button>
          </footer>
        </div>
      </div>
    </div>
  );
}
