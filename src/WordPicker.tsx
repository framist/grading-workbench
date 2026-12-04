import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { Region } from './provider-contract';
import type { DocumentView, Page, Point } from './types';
import { wordTargetOk } from './assistance';
import { renderCrop } from './pdf';

/** Select on the original answer crop, then return coordinates on the oriented whole page. */
export function WordPicker({ doc, page, crop, quote, onPick, onCancel }: {
  doc: DocumentView;
  page: Page;
  crop: Region;
  quote: string;
  onPick: (target: Region) => void;
  onCancel: () => void;
}) {
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [box, setBox] = useState<Region | null>(null);
  const start = useRef<{ point: Point; pointer: number } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    renderCrop(doc.pdf, page, crop, controller.signal).then((url) => {
      if (!controller.signal.aborted) setImage(url);
    }).catch(() => {
      if (!controller.signal.aborted) setError('无法显示答题裁片。可保留旁批，稍后核对。');
    });
    return () => controller.abort();
  }, [doc.pdf, page, crop]);

  const position = (e: PointerEvent<HTMLDivElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    };
  };
  function update(e: PointerEvent<HTMLDivElement>) {
    if (!start.current || e.pointerId !== start.current.pointer) return;
    const a = start.current.point;
    const b = position(e);
    setBox({
      x: Math.min(a.x, b.x), x2: Math.max(a.x, b.x),
      y: Math.min(a.y, b.y), y2: Math.max(a.y, b.y),
    });
  }
  const target = box && {
    x: crop.x + box.x * (crop.x2 - crop.x), x2: crop.x + box.x2 * (crop.x2 - crop.x),
    y: crop.y + box.y * (crop.y2 - crop.y), y2: crop.y + box.y2 * (crop.y2 - crop.y),
  };
  const valid = target && wordTargetOk(target, crop);
  return <div className="word-picker">
    <p>对照原稿，拖框选中「{quote}」的字迹。</p>
    {image ? <>
      <div className="word-picker-image"
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = { point: position(e), pointer: e.pointerId };
          update(e);
        }}
        onPointerMove={update}
        onPointerUp={(e) => { update(e); start.current = null; }}
        onPointerCancel={() => { start.current = null; setBox(null); }}>
        <img src={image} alt="用于人工定位的原始答题裁片" draggable={false} />
        {box && box.x2 > box.x && box.y2 > box.y && <span style={{
          left: box.x * 100 + '%', top: box.y * 100 + '%', width: (box.x2 - box.x) * 100 + '%',
          height: (box.y2 - box.y) * 100 + '%',
        }} />}
      </div>
      <details>
        <summary>用裁片百分比框选</summary>
        <div className="region-inputs">
          {(['x', 'y', 'x2', 'y2'] as const).map((edge, i) =>
            <label key={edge}>{['左', '上', '右', '下'][i]} %
              <input type="number" min="0" max="100" step=".1"
                value={box ? Math.round(box[edge] * 1000) / 10 : ''}
                onChange={(e) => {
                  const v = e.currentTarget.valueAsNumber;
                  if (Number.isFinite(v) && v >= 0 && v <= 100)
                    setBox((b) => ({ ...(b ?? { x: 0, y: 0, x2: 0, y2: 0 }), [edge]: v / 100 }));
                }} />
            </label>)}
        </div>
      </details>
    </> : <p role="status">{error || '正在打开原稿…'}</p>}
    {!!box && !valid && <small role="status">请缩小选区并完整框住原词。</small>}
    <div className="assist-actions left">
      <button type="button" className="outline compact" onClick={onCancel}>取消框选</button>
      <button type="button" className="outline compact" disabled={!valid}
        onClick={() => { if (target && valid) onPick(target); }}>预览此处笔迹</button>
    </div>
  </div>;
}
