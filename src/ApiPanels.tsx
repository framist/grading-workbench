import { useEffect, useRef, useState } from 'react';
import { ChevronRight, KeyRound, ScanLine } from 'lucide-react';
import { approved } from './model.ts';
import { PageMaskPreview } from './PageMaskPreview';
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

export type AuthorizedCrop = PageInputPreview;

interface ReviewRequestProps {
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

type Scope = 'one' | 'all' | 'custom';

function AnswerSelection({ batch, doc, index, model, reasoningEffort, onSetup, onStart, onChangeMasks }: ReviewRequestProps) {
  const [scope, setScope] = useState<Scope>('one');
  const [editingMask, setEditingMask] = useState(false);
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
          <select value={scope} disabled={editingMask} onChange={(e) => setScope(e.target.value as Scope)}>
            <option value="one">当前页</option>
            <option value="all">全部待处理页（{pending.length}）</option>
            <option value="custom">手动选择页</option>
          </select>
        </label>
      )}
      {scope === 'custom' && (
        <fieldset className="answer-page-picker" disabled={editingMask}>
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
        <PageReview
          key={`${scope}:${indices.join(',')}`}
          batch={batch}
          doc={doc}
          indices={indices}
          model={model}
          reasoningEffort={reasoningEffort}
          onSetup={onSetup}
          editingMask={editingMask}
          onEditingMask={setEditingMask}
          onChangeMasks={onChangeMasks}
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

function PageReview({
  batch, doc, indices, model, reasoningEffort, onSetup, onStart, onChangeMasks, editingMask, onEditingMask,
}: Omit<ReviewRequestProps, 'index'> & { indices: number[]; editingMask: boolean; onEditingMask(value: boolean): void }) {
  const [index, setIndex] = useState(indices[0]);
  const [previews, setPreviews] = useState(() => new Map<number, PageInputPreview>());
  const sending = useRef(false);
  function currentPreview(i: number) {
    const item = previews.get(i);
    return item?.inputKey === pageInputKey(batch, i) ? item : undefined;
  }
  const viewed = indices.filter(i => currentPreview(i));
  const nextUnseen = indices.find(i => i !== index && !viewed.includes(i));
  const ready = !editingMask && viewed.length === indices.length;
  function send() {
    if (!ready || sending.current) return;
    const authorized = indices.flatMap(i => currentPreview(i) ?? []);
    if (authorized.length !== indices.length) return;
    sending.current = true;
    onStart(authorized);
  }
  return (
    <>
      <p className="send-page-count">发送整页 · 第 {index + 1} 页</p>
      {indices.length > 1 && (
        <div className="send-page-nav">
          <label className="reason-label">
            预览待发送页
            <select value={index} disabled={editingMask} onChange={e => setIndex(Number(e.target.value))}>
              {indices.map(i => <option key={i} value={i}>第 {i + 1} 页</option>)}
            </select>
          </label>
          {nextUnseen !== undefined && (
            <button type="button" className="outline" disabled={editingMask || !viewed.includes(index)}
              onClick={() => setIndex(nextUnseen)}>
              下一页预览 <ChevronRight size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      <div className="send-page-layout">
        <div>
          <PageMaskPreview key={index} doc={doc} batch={batch} index={index} cached={currentPreview(index)}
            onReady={input => setPreviews(old => old.get(index) === input ? old : new Map(old).set(index, input))}
            onUnavailable={() => setPreviews(old => {
              const next = new Map(old);
              next.delete(index);
              return next;
            })}
            onEditing={onEditingMask} onChangeMasks={onChangeMasks} />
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
          <p>将所选 {indices.length} 张整页 JPEG 与已确认的批次任务发送至 OpenAI，按用量计费。</p>
          <footer className="assist-actions">
            <button className="outline" onClick={onSetup}>
              调整批次任务
            </button>
            <button className="primary" disabled={!ready} onClick={send}>
              <ScanLine size={16} aria-hidden="true" />
              批阅 {indices.length} 页
            </button>
          </footer>
        </div>
      </div>
    </>
  );
}
