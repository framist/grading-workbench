import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CornerPoints } from 'scanic';
import { t } from './i18n';
import { MAX_PAGES } from './model';
import { messageOf } from './types';
import { ScanCamera } from './ScanCamera';
import { ScanCrop } from './ScanCrop';
import { correctLight, encodePage, scannedPDF, selectedImage, type ScanPage } from './photoPages';
import './photoImport.css';

function PageImage({ page, thumb = false }: { page: ScanPage; thumb?: boolean }) {
  const image = selectedImage(page);
  const blob = thumb ? image.thumbnail : image.full;
  const element = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const next = URL.createObjectURL(blob);
    element.current!.src = next;
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return <img ref={element} className={thumb ? 'scan-thumbnail' : 'scan-preview'}
    alt={thumb ? '' : t('扫描预览', 'Scan preview')} style={{ transform: `rotate(${page.rotation}deg)` }}/>;
}

export function PhotoImport({ upload }: { upload: (file: File) => Promise<unknown> }) {
  const [pages, setPages] = useState<ScanPage[]>([]);
  const [source, setSource] = useState<HTMLCanvasElement | null>(null);
  const crop = useRef<CornerPoints | undefined>(undefined);
  const [draft, setDraft] = useState<ScanPage | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [capturing, setCapturing] = useState(true);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const pageNumber = (selected ?? pages.length) + 1;
  const preview = draft ?? (selected === null ? null : pages[selected]);

  async function process(flat: HTMLCanvasElement) {
    if (job.current) return;
    const ctl = new AbortController();
    job.current = ctl;
    setStatus(t('正在校正纸面光照…', 'Correcting paper lighting…'));
    setError('');
    try {
      const original = await encodePage(flat);
      ctl.signal.throwIfAborted();
      let corrected: ScanPage['corrected'] = null;
      try {
        corrected = await correctLight(flat, ctl.signal);
      } catch {
        ctl.signal.throwIfAborted();
        setError(t('光照校正失败。可返回裁边后重试，或保留此页原色。', 'Light correction failed. Adjust corners and retry, or keep original colors.'));
      }
      if (!ctl.signal.aborted) setDraft({ original, corrected, mode: corrected ? 'corrected' : 'original', rotation: 0 });
    } catch (e) {
      if (!ctl.signal.aborted) setError(messageOf(e));
    } finally {
      if (!ctl.signal.aborted) { job.current = null; setStatus(''); }
    }
  }
  function update(page: ScanPage) {
    if (draft) setDraft(page);
    else setPages(pages.map((old, i) => i === selected ? page : old));
  }
  function done(continueShooting = false) {
    if (draft) setPages([...pages, draft]);
    setDraft(null); setSource(null); setSelected(null); setCapturing(continueShooting); setError('');
  }
  function move(step: number) {
    if (selected === null) return;
    const target = selected + step;
    if (target < 0 || target >= pages.length) return;
    const next = pages.slice();
    [next[target], next[selected]] = [next[selected], next[target]];
    setPages(next); setSelected(target);
  }
  async function finish() {
    if (job.current) return;
    const ctl = new AbortController();
    job.current = ctl;
    setError(''); setStatus(t('正在整理扫描页…', 'Preparing scans…'));
    try {
      const file = await scannedPDF(pages);
      ctl.signal.throwIfAborted();
      await upload(file);
    } catch (e) { if (!ctl.signal.aborted) setError(messageOf(e)); }
    finally { if (!ctl.signal.aborted) { setStatus(''); job.current = null; } }
  }
  return <div className="photo-import">
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="modal-warn">{error}</p>}
    {!status && (preview ? <>
      <p className="scan-page-number">{t(`第 ${pageNumber} 页 · 核对方向和字迹`, `Page ${pageNumber} · Check orientation and handwriting`)}</p>
      <div className="scan-preview-box"><PageImage page={preview}/></div>
      <div className="scan-actions" role="group" aria-label={t('页面颜色', 'Page colors')}>
        <button className="outline" disabled={!preview.corrected} aria-pressed={preview.mode === 'corrected'} onClick={() => update({ ...preview, mode: 'corrected' })}>{t('自动校正', 'Auto correction')}</button>
        <button className="outline" aria-pressed={preview.mode === 'original'} onClick={() => update({ ...preview, mode: 'original' })}>{t('原色', 'Original colors')}</button>
        <button className="outline" onClick={() => update({ ...preview, rotation: (preview.rotation + 90) % 360 })}>{t('旋转', 'Rotate')}</button>
      </div>
      <div className="scan-actions">
        {draft && <button className="outline" onClick={() => { setDraft(null); setError(''); }}>{t('返回裁边', 'Adjust corners')}</button>}
        {selected !== null && <>
          <button className="outline" disabled={selected === 0} onClick={() => move(-1)}>{t('前移一页', 'Move earlier')}</button>
          <button className="outline" disabled={selected === pages.length - 1} onClick={() => move(1)}>{t('后移一页', 'Move later')}</button>
          <button className="outline" onClick={() => { setPages(pages.filter((_, i) => i !== selected)); setSelected(null); setCapturing(pages.length === 1); }}>{t('删除此页', 'Remove page')}</button>
        </>}
        <button className="primary" onClick={() => done()}>{draft ? t('收下此页', 'Keep page') : t('完成调整', 'Done editing')}</button>
        {draft && pages.length + 1 < MAX_PAGES && <button className="subtle" onClick={() => done(true)}>{t("收下并拍下一页", "Keep and scan next")}</button>}
      </div>
    </> : source ? <ScanCrop image={source} initialCorners={crop.current}
      onCrop={(flat, corners) => { crop.current = corners; void process(flat); }}
      onRetake={() => { setSource(null); setError(''); }}/>
      : <>
        {capturing && pages.length < MAX_PAGES && <ScanCamera onImage={(image, corners) => { crop.current = corners; setSource(image); setError(''); }}/>}
        {!!pages.length && <>
          <p className="scan-page-number">{t("点缩略图可旋转、调换顺序或删除。", "Tap a thumbnail to rotate, reorder or delete a page.")}</p>
          <ol className="scan-pages">{pages.map((page, i) => <li key={i}>
            <button className="outline" onClick={() => { setSelected(i); setCapturing(false); setError(''); }}
              aria-label={t(`编辑第 ${i+1} 页`, `Edit page ${i+1}`)}><PageImage page={page} thumb/><span>{i+1}</span></button>
          </li>)}</ol>
          <div className="scan-actions">
            {!capturing && pages.length < MAX_PAGES && <button className="outline" onClick={() => setCapturing(true)}>{t('继续拍摄', 'Add another page')}</button>}
            <button className="primary" onClick={() => void finish()}>{t(`导入 ${pages.length} 页`, `Import ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`)}</button>
          </div>
        </>}
      </>)}
  </div>;
}

