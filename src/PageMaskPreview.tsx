import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { pageInputKey, previewPageInput, type PageInputPreview } from './pageInput';
import type { Region } from './provider-contract';
import type { Batch, DocumentView } from './types';
import './page-mask.css';

const edges = [['x', '左'], ['y', '上'], ['x2', '右'], ['y2', '下']] as const;
const emptyFields = { x: '', y: '', x2: '', y2: '' };
type Point = { x: number; y: number };

function position(event: PointerEvent<HTMLDivElement>): Point {
  const box = event.currentTarget.getBoundingClientRect();
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  return { x: clamp((event.clientX - box.left) / box.width), y: clamp((event.clientY - box.top) / box.height) };
}
function rectangle(a: Point, b: Point): Region {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y) };
}

interface PreviewProps {
  doc: DocumentView;
  batch: Batch;
  index: number;
  cached?: PageInputPreview | null;
  onReady(input: PageInputPreview): void;
  onUnavailable(): void;
  onEditing(value: boolean): void;
  onChangeMasks(index: number, masks: Region[]): boolean;
}
export function PageMaskPreview({ doc, batch, index, cached, onReady, onUnavailable, onEditing, onChangeMasks }: PreviewProps) {
  const key = pageInputKey(batch, index);
  const masks = batch.pages[index].privacyMasks ?? [];
  const [prepared, setPrepared] = useState<PageInputPreview | null>(null);
  const [error, setError] = useState('');
  const [maskError, setMaskError] = useState('');
  const [attempt, retry] = useState(0);
  const [open, setOpen] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [fields, setFields] = useState(emptyFields);
  const [drag, setDrag] = useState<Region | null>(null);
  const anchor = useRef<Point | null>(null);
  const image = cached?.inputKey === key ? cached : prepared?.inputKey === key ? prepared : null;

  useEffect(() => {
    const ctl = new AbortController();
    setError('');
    if (!cached || cached.inputKey !== key) {
      void previewPageInput(doc, batch, index, ctl.signal)
        .then(input => { if (!ctl.signal.aborted) setPrepared(input); })
        .catch(() => { if (!ctl.signal.aborted) setError('整页图像生成失败，请重试。'); });
    }
    return () => ctl.abort();
  }, [key, doc, attempt]);

  function clearDraft() {
    anchor.current = null;
    setDrag(null);
    setFields(emptyFields);
    setMaskError('');
    onEditing(false);
  }
  function addMask(region: Region) {
    if (onChangeMasks(index, [...masks, region])) {
      clearDraft();
      return;
    }
    anchor.current = null;
    setDrag(null);
    setFields({ x: String(region.x * 100), y: String(region.y * 100),
      x2: String(region.x2 * 100), y2: String(region.y2 * 100) });
    setMaskError('遮挡未生效，请重新添加或取消修改。');
    onEditing(true);
  }
  const coordinates = { x: Number(fields.x) / 100, y: Number(fields.y) / 100,
    x2: Number(fields.x2) / 100, y2: Number(fields.y2) / 100 };
  const hasFields = edges.some(([edge]) => fields[edge] !== '');
  const valid = edges.every(([edge]) => fields[edge] !== '' && Number.isFinite(coordinates[edge])
    && coordinates[edge] >= 0 && coordinates[edge] <= 1)
    && coordinates.x < coordinates.x2 && coordinates.y < coordinates.y2;

  return (
    <div className="page-mask-preview">
      <div className="page-image-heading">
        <details className="page-mask-tools" onToggle={e => {
          setOpen(e.currentTarget.open);
          if (!e.currentTarget.open) clearDraft();
        }}>
          <summary>遮挡身份信息（可选）</summary>
          <p>拖动盖住预览中的姓名、考号等信息，也可输入边界百分比。遮挡仅用于发给 AI 的图像。</p>
          <div className="page-mask-fields">
            {edges.map(([edge, label]) => (
              <label key={edge}>{label} %
                <input type="number" min="0" max="100" step="any" aria-label={'遮挡' + label + '边界 (%)'}
                  value={fields[edge]} onChange={e => {
                    const next = { ...fields, [edge]: e.target.value };
                    setFields(next);
                    onEditing(edges.some(([k]) => next[k] !== ''));
                  }} onKeyDown={e => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    if (image && valid) addMask(coordinates);
                  }} />
              </label>
            ))}
          </div>
          <div className="page-mask-actions">
            <button type="button" className="outline" disabled={!image || !valid}
              onClick={() => addMask(coordinates)}>添加遮挡</button>
            {hasFields && <button type="button" className="outline" onClick={clearDraft}>取消坐标修改</button>}
            {masks.length > 0 && <button type="button" className="outline" onClick={() => {
              if (onChangeMasks(index, masks.slice(0, -1))) clearDraft();
              else setMaskError('未能撤销，本页仍使用预览中的遮挡。');
            }}>撤销上一个遮挡</button>}
          </div>
          {maskError && <p role="alert">{maskError}</p>}
          {hasFields && !maskError && <p role="status">{valid ? '添加遮挡后可发送。' : '请填写完整边界，右边界应大于左边界，下边界应大于上边界。'}</p>}
        </details>
        {image && <button type="button" className="page-zoom" aria-pressed={zoomed}
          onClick={() => setZoomed(v => !v)}>{zoomed ? '适合宽度' : '放大预览'}</button>}
      </div>
      {masks.length > 0 && <small className="page-mask-count">本页已遮挡 {masks.length} 处</small>}
      {error ? (
        <p role="alert">{error} <button type="button" className="outline"
          onClick={() => retry(n => n + 1)}>重试整页预览</button></p>
      ) : image ? (
        <div className="page-image-viewport" data-zoomed={zoomed}
          tabIndex={zoomed ? 0 : undefined} aria-label={zoomed ? '放大的整页预览，可滚动查看' : undefined}>
          <div className="page-mask-surface" data-editing={open}
            onPointerDown={e => {
              if (!open || !e.isPrimary || e.button !== 0) return;
              anchor.current = position(e);
              e.currentTarget.setPointerCapture(e.pointerId);
              onEditing(true);
            }}
            onPointerMove={e => {
              if (e.isPrimary && anchor.current) setDrag(rectangle(anchor.current, position(e)));
            }}
            onPointerUp={e => {
              if (!anchor.current || !e.isPrimary) return;
              const rect = rectangle(anchor.current, position(e));
              if (rect.x2 > rect.x && rect.y2 > rect.y) addMask(rect);
              else clearDraft();
            }}
            onLostPointerCapture={() => { if (anchor.current) clearDraft(); }}
          >
            <img key={key} src={image.image} alt="将发送的整页 JPEG" draggable={false}
              onLoad={() => onReady(image)} onError={() => {
                setPrepared(null);
                setError('预览无法显示。');
                onUnavailable();
              }} />
            {drag && <span aria-hidden="true" className="page-mask-drawing" style={{
              left: drag.x * 100 + '%', top: drag.y * 100 + '%',
              width: (drag.x2 - drag.x) * 100 + '%', height: (drag.y2 - drag.y) * 100 + '%',
            }} />}
          </div>
        </div>
      ) : <p role="status">正在准备第 {index + 1} 页整页图像…</p>}
    </div>
  );
}
