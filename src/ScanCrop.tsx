import { useEffect, useRef, useState } from 'react';
import { createCornerEditor, extractDocument, scanDocument, type CornerEditor, type CornerPoints } from 'scanic';
import { snapshot } from './photoPages';
import { t } from './i18n';

export function ScanCrop({ image, initialCorners, onCrop, onRetake }: {
  image: HTMLCanvasElement; initialCorners?: CornerPoints;
  onCrop: (canvas: HTMLCanvasElement, corners: CornerPoints) => void; onRetake: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<CornerEditor | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    let cancelled = false;
    mounted.current = true;
    async function start() {
      let corners = initialCorners;
      if (!corners) {
        try {
          const result = await scanDocument(image, { mode: 'detect', minDetectionConfidence: 0.5 });
          if (result.isValid && result.corners) corners = result.corners;
        } catch { /* A missed outline can be placed manually. */ }
      }
      if (cancelled) return;
      const right = image.width - 1, bottom = image.height - 1;
      editor.current = createCornerEditor({
        container: host.current!, image,
        corners: corners ?? { topLeft: { x: 0, y: 0 }, topRight: { x: right, y: 0 },
          bottomRight: { x: right, y: bottom }, bottomLeft: { x: 0, y: bottom } },
        toolbar: { enabled: false }, magnifier: { enabled: true },
      });
      setReady(true);
    }
    void start().catch(() => { if (!cancelled) setError(t('无法打开裁边工具，请重拍。', 'Could not open the corner editor. Retake the photo.')); });
    return () => { cancelled = true; mounted.current = false; editor.current?.destroy(); editor.current = null; };
  }, [image, initialCorners]);
  async function apply() {
    if (!editor.current || busy) return;
    setBusy(true);
    try {
      const corners = editor.current.getCorners();
      const result = await extractDocument(image, corners, { output: 'canvas' });
      if (!result.success || !(result.output instanceof HTMLCanvasElement)) throw new Error();
      const flat = snapshot(result.output);
      if (Math.min(flat.width, flat.height) < Math.max(64, 0.075 * Math.max(flat.width, flat.height))) throw new Error();
      if (mounted.current) onCrop(flat, corners);
    } catch {
      if (mounted.current) { setBusy(false); setError(t('选区太小或形状异常，请调整四角。', 'Adjust the corners to include a larger, valid page.')); }
    }
  }
  return <>
    <p>{t('拖动四角，使边框贴合试卷边缘。', 'Drag the four corners to the edges of the paper.')}</p>
    <div className="scan-crop" ref={host}/>
    {error && <p role="alert">{error}</p>}
    <div className="scan-actions">
      <button type="button" className="outline" onClick={onRetake}>{t('重拍', 'Retake')}</button>
      <button type="button" className="primary" disabled={!ready || busy} onClick={() => void apply()}>{t('预览校正效果', 'Preview correction')}</button>
    </div>
  </>;
}

