import { useState, useEffect, useRef } from 'react';
import { KeyRound, ScanLine } from 'lucide-react';
import { renderCrop } from './pdf.ts';
import { DEFAULT_MODEL, testConnection, validModel, isCrop } from './responses.ts';
import { messageOf, type Batch, type DocumentView } from './types';
import { approved } from './model.ts';

export interface ApiConfig {
  key: string;
  model: string;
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
  const [key, setKey] = useState(config.key),
    [model, setModel] = useState(config.model),
    [accept, setAccept] = useState(Boolean(config.key));
  const [status, setStatus] = useState(''),
    [testing, setTesting] = useState(false);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  function invalidate() {
    current.current?.abort();
    current.current = null;
    setStatus('');
    setTesting(false);
  }
  const valid =
    !!key.trim() && !/\s/.test(key.trim()) && validModel(model.trim()) && model.trim() !== key.trim();
  async function test() {
    invalidate();
    const ctl = new AbortController();
    current.current = ctl;
    setTesting(true);
    try {
      const msg = await testConnection(key, { model: model.trim(), signal: ctl.signal });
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
        if (valid && accept) onSave({ key: key.trim(), model: model.trim() });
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
          value={key}
          onChange={(e) => {
            invalidate();
            setKey(e.target.value);
          }}
        />
      </label>
      <p className="assist-hint">
        Key 只在本标签页内存中使用，刷新即清除。请在可信设备使用可撤销的限权 Key。
      </p>
      <label className="reason-label">
        OpenAI 模型 ID
        <input
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          value={model}
          placeholder={DEFAULT_MODEL}
          onChange={(e) => {
            invalidate();
            setModel(e.target.value);
          }}
        />
      </label>
      <p className="assist-hint">
        默认 {DEFAULT_MODEL}。可输入项目有权使用的模型。批阅需要图像输入和结构化输出能力。
      </p>
      <button type="button" className="outline" disabled={!valid || testing} onClick={test}>
        <KeyRound size={15} />
        {testing ? '正在测试…' : '测试连接'}
      </button>
      <p className="assist-hint" role="status" aria-live="polite">
        {status || '仅向 OpenAI 查询模型元数据，不发送题干或图像，不发起推理。'}
      </p>
      <label className="assist-check">
        <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
        我了解客户端风险，在可信浏览器中使用自己的限权 Key。
      </label>
      <footer className="assist-actions">
        {config.key && (
          <button className="outline" type="button" onClick={onClear}>
            断开并清除 Key
          </button>
        )}
        <button className="primary" disabled={!valid || !accept}>
          在本标签页启用
        </button>
      </footer>
    </form>
  );
}

export interface AuthorizedCrop {
  index: number;
  image: string;
  pageRevision: number;
  setupRevision: number;
}
export function ConsentPanel({
  batch,
  doc,
  index,
  onStart,
  onSetup,
}: {
  batch: Batch;
  doc: DocumentView;
  index: number;
  onStart: (c: AuthorizedCrop[]) => void;
  onSetup: () => void;
}) {
  const [all, setAll] = useState(false),
    [seen, setSeen] = useState(false);
  const [crops, setCrops] = useState<AuthorizedCrop[]>([]),
    [current, setCurrent] = useState(0),
    [error, setError] = useState('');
  const [viewed, setViewed] = useState<number[]>([]);
  useEffect(() => {
    const ctl = new AbortController();
    setSeen(false);
    setCrops([]);
    setViewed([]);
    setCurrent(0);
    setError('');
    if (!batch.setup.confirmed || !isCrop(batch.setup.region)) return;
    const indices = all
      ? batch.pages
          .filter((p) => !approved(p, batch.maxScore) && !p.aid.decision)
          .map((p) => p.sourceIndex)
      : [index];
    (async () => {
      const result: AuthorizedCrop[] = [];
      for (const i of indices) {
        const p = batch.pages[i];
        const image = await renderCrop(doc.pdf, p, batch.setup.region, ctl.signal);
        result.push({ index: i, image, pageRevision: p.revision, setupRevision: batch.setup.revision });
      }
      if (!ctl.signal.aborted) {
        setCrops(result);
        setViewed(result.length ? [0] : []);
      }
    })().catch((e) => {
      if (!ctl.signal.aborted) setError(messageOf(e));
    });
    return () => ctl.abort();
  }, [doc, batch, index, all]);
  if (!batch.setup.confirmed || !isCrop(batch.setup.region))
    return (
      <>
        <p>请先确认题干、细则，并框选纸面中的作答区域。</p>
        <button className="primary" onClick={onSetup}>
          打开任务与模板
        </button>
      </>
    );
  return (
    <div className="api-send">
      <p>发送本次题干、评分细则与下方裁片。请检查题干和各页裁片中的姓名、学号等身份信息。</p>
      <details className="run-history">
        <summary>查看将发送的题干与细则</summary>
        <strong>{batch.setup.task.title}</strong>
        <pre>{batch.setup.task.prompt}</pre>
        <ul>
          {batch.setup.rubric.map((c) => (
            <li key={c.id}>
              {c.label} · {c.weight} 分 · {c.guidance}
            </li>
          ))}
        </ul>
      </details>
      {batch.kind !== 'photo' && (
        <label className="reason-label">
          批阅范围
          <select value={all ? 'all' : 'one'} onChange={(e) => setAll(e.target.value === 'all')}>
            <option value="one">当前页</option>
            <option value="all">全部待处理页</option>
          </select>
        </label>
      )}
      {crops.length > 0 && (
        <>
          <label className="reason-label">
            预览待发送页
            <select
              value={current}
              onChange={(e) => {
                const n = Number(e.target.value);
                setCurrent(n);
                setViewed((v) => Array.from(new Set([...v, n])));
                setSeen(false);
              }}
            >
              {crops.map((v, i) => (
                <option key={v.index} value={i}>
                  第 {v.index + 1} 页
                </option>
              ))}
            </select>
          </label>
          <img className="api-crop" src={crops[current].image} alt="将发送的答题框裁片" />
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <p>
        已预览 {viewed.length} / {crops.length}{' '}
        页，每页一次请求，按项目用量计费。已发请求取消后仍可能计费。请求使用 <code>store:false</code>。
      </p>
      <p className="assist-hint">
        相同题干、细则和裁片可以重新生成类似建议。措辞、分数和红笔位置可能随模型和轮次变化。
      </p>
      <label className="assist-check">
        <input
          type="checkbox"
          checked={seen}
          disabled={!crops.length || viewed.length !== crops.length}
          onChange={(e) => setSeen(e.target.checked)}
        />
        {batch.kind === 'photo'
          ? '我已核对这张早期实卷裁片，拥有本次单页传输权限，授权向 OpenAI 发送并同意费用。'
          : '我已核对所选页答题框，确认无身份信息，授权发送给 OpenAI 并同意本次费用。'}
      </label>
      <footer className="assist-actions">
        <button className="outline" onClick={onSetup}>
          调整题干或裁剪框
        </button>
        <button
          className="primary"
          disabled={!seen || !crops.length || viewed.length !== crops.length}
          onClick={() => onStart(crops)}
        >
          <ScanLine size={16} />
          发送 {crops.length} 页并生成建议
        </button>
      </footer>
    </div>
  );
}
