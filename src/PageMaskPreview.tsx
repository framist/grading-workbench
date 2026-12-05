import { t } from './i18n';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { pageInputKey, previewPageInput, type PageInputPreview } from './pageInput';
import type { Region } from './provider-contract';
import type { Batch, DocumentView } from './types';
import './page-mask.css';

const edges = [['x', '左', 'Left'], ['y', '上', 'Top'], ['x2', '右', 'Right'], ['y2', '下', 'Bottom']] as const;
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
  const [error, setError] = useState<'' | 'generate' | 'display'>('');
  const [maskError, setMaskError] = useState<'' | 'add' | 'undo'>('');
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
        .catch(() => { if (!ctl.signal.aborted) setError('generate'); });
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
    setMaskError('add');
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
          <summary>{t('遮挡身份信息（可选）', 'Redact identifying details (optional)')}</summary>
          <p>{t('拖动盖住预览中的姓名、考号等信息，也可输入边界百分比。遮挡仅用于发给 AI 的图像。', 'Drag over names or exam IDs, or enter the edges as percentages. Redaction applies only to the image sent to AI.')}</p>
          <div className="page-mask-fields">
            {edges.map(([edge, zh, en]) => (
              <label key={edge}>{t(zh, en)} %
                <input type="number" min="0" max="100" step="any" aria-label={t(`遮挡${zh}边界 (%)`, `${en} redaction edge (%)`)}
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
              onClick={() => addMask(coordinates)}>{t('添加遮挡', 'Add redaction')}</button>
            {hasFields && <button type="button" className="outline" onClick={clearDraft}>{t('取消坐标修改', 'Cancel coordinate changes')}</button>}
            {masks.length > 0 && <button type="button" className="outline" onClick={() => {
              if (onChangeMasks(index, masks.slice(0, -1))) clearDraft();
              else setMaskError('undo');
            }}>{t('撤销上一个遮挡', 'Undo last redaction')}</button>}
          </div>
          {maskError && <p role="alert">{maskError === 'add'
            ? t('遮挡未生效，请重新添加或取消修改。', 'The redaction was not applied. Add it again or cancel the change.')
            : t('未能撤销，本页仍使用预览中的遮挡。', 'Could not undo. The redaction shown in the preview still applies.')}</p>}
          {hasFields && !maskError && <p role="status">{valid ? t('添加遮挡后可发送。', 'Apply the redaction before sending.') : t('请填写完整边界，右边界应大于左边界，下边界应大于上边界。', 'Enter all four edges. Right must exceed left, and bottom must exceed top.')}</p>}
        </details>
        {image && <button type="button" className="page-zoom" aria-pressed={zoomed}
          onClick={() => setZoomed(v => !v)}>{zoomed ? t('适合宽度', 'Fit width') : t('放大预览', 'Zoom in')}</button>}
      </div>
      {masks.length > 0 && <small className="page-mask-count">{t(`本页已遮挡 ${masks.length} 处`, `Redactions on this page: ${masks.length}`)}</small>}
      {error ? (
        <p role="alert">{error === 'generate'
          ? t('整页图像生成失败，请重试。', 'The full-page image could not be generated. Try again.')
          : t('预览无法显示。', 'The preview could not be displayed.')} <button type="button" className="outline"
          onClick={() => retry(n => n + 1)}>{t('重试整页预览', 'Retry full-page preview')}</button></p>
      ) : image ? (
        <div className="page-image-viewport" data-zoomed={zoomed}
          tabIndex={zoomed ? 0 : undefined} aria-label={zoomed ? t('放大的整页预览，可滚动查看', 'Zoomed full-page preview. Scroll to explore.') : undefined}>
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
            <img key={key} src={image.image} alt={t('将发送的整页 JPEG', 'Full-page JPEG to be sent')} draggable={false}
              onLoad={() => onReady(image)} onError={() => {
                setPrepared(null);
                setError('display');
                onUnavailable();
              }} />
            {drag && <span aria-hidden="true" className="page-mask-drawing" style={{
              left: drag.x * 100 + '%', top: drag.y * 100 + '%',
              width: (drag.x2 - drag.x) * 100 + '%', height: (drag.y2 - drag.y) * 100 + '%',
            }} />}
          </div>
        </div>
      ) : <p role="status">{t(`正在准备第 ${index + 1} 页整页图像…`, `Preparing the full image for page ${index + 1}…`)}</p>}
    </div>
  );
}
