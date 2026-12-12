import { useEffect, useRef, useState } from 'react';
import { scanDocument, type CornerPoints } from 'scanic';
import { t } from './i18n';
import { snapshot } from './photoPages';
import { assetUrl } from './sitePaths';

// This 1920 × 2560 close-up has no visible paper edges. Start with the whole
// sheet instead of letting the detector outline only the handwritten answer.
const shadowCorners: CornerPoints = {
  topLeft: { x: 12, y: 63 }, topRight: { x: 1868, y: 2 },
  bottomLeft: { x: 40, y: 2530 }, bottomRight: { x: 1903, y: 2521 },
};

export function ScanCamera({ onImage }: { onImage: (image: HTMLCanvasElement, corners?: CornerPoints) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [outline, setOutline] = useState<CornerPoints | null>(null);
  const [cameraUnavailable, setCameraUnavailable] = useState(false);
  const [message, setMessage] = useState('');
  const [loadingFile, setLoadingFile] = useState(false);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    const video = videoRef.current!;
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let generation = 0;
    function stop() {
      generation++;
      window.clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      stream = null;
      video.srcObject = null;
      setFrame({ width: 0, height: 0 });
      setOutline(null);
    }
    async function detect(token: number) {
      if (token !== generation) return;
      try {
        if (video.readyState >= 2) {
          const scan = await scanDocument(video, { mode: 'detect', maxProcessingDimension: 480, minDetectionConfidence: 0.5 });
          if (token === generation) setOutline(scan.success && scan.isValid ? scan.corners : null);
        }
      } catch {
        if (token === generation) setOutline(null);
      }
      if (token === generation) timer = window.setTimeout(() => void detect(token), 180);
    }
    async function start() {
      const token = ++generation;
      try {
        setCameraUnavailable(false);
        const media = await navigator.mediaDevices.getUserMedia({ video: {
          facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 },
        }, audio: false });
        if (token !== generation) { media.getTracks().forEach(track => track.stop()); return; }
        stream = media;
        video.srcObject = media;
        await video.play();
        if (token === generation) void detect(token);
      } catch {
        if (token === generation) {
          stop();
          setCameraUnavailable(true);
        }
      }
    }
    function visibility() {
      if (document.hidden) stop();
      else void start();
    }
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => { active.current = false; document.removeEventListener('visibilitychange', visibility); stop(); };
  }, []);

  async function pick(source: File | string, initialCorners?: CornerPoints) {
    const sample = typeof source === 'string';
    const url = sample ? assetUrl('demo/' + source) : URL.createObjectURL(source);
    setMessage('');
    setLoadingFile(true);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (active.current) onImage(snapshot(img), initialCorners);
    } catch {
      if (active.current) setMessage(sample
        ? t('样例照片加载失败，请重试或从相册选图。', 'Could not load the sample. Try again or choose your own photo.')
        : t('无法读取这张照片，请选择浏览器支持的图片。', 'Cannot read this photo. Choose an image your browser supports.'));
    } finally {
      if (!sample) URL.revokeObjectURL(url);
      if (active.current) setLoadingFile(false);
    }
  }
  const corners = outline && [outline.topLeft, outline.topRight, outline.bottomRight, outline.bottomLeft];
  return <section className="scan-camera">
    <div className="scan-view" hidden={cameraUnavailable} style={{ width: `min(100%, ${48 * (frame.width / frame.height || 1.3)}dvh)` }}>
      <video ref={videoRef} autoPlay muted playsInline aria-label={t('实时取景', 'Live camera')}
        onResize={e => setFrame({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })}/>
      {corners && frame.width > 0 && <svg aria-hidden="true" viewBox={`0 0 ${frame.width} ${frame.height}`}>
        <polygon points={corners.map(p => p.x + ',' + p.y).join(' ')} vectorEffect="non-scaling-stroke"/>
      </svg>}
    </div>
    {cameraUnavailable && <p role="status">{t('摄像头不可用。可从相册选图，或检查浏览器的相机权限。', 'Camera unavailable. Choose a photo or check camera permission.')}</p>}
    {message && <p role="alert">{message}</p>}
    <div className="scan-actions">
      {!cameraUnavailable && <button type="button" className="primary" disabled={!frame.width || loadingFile} onClick={() => {
        try { onImage(snapshot(videoRef.current!)); } catch { setMessage(t('取景未就绪，请再拍一次。', 'Camera is not ready. Try again.')); }
      }}>{t('拍摄', 'Take photo')}</button>}
      <button type="button" className={cameraUnavailable ? 'primary' : 'outline'} disabled={loadingFile} onClick={() => input.current?.click()}>{t('从相册选图', 'Choose a photo')}</button>
      <input ref={input} type="file" hidden accept="image/*" aria-label={t('选择试卷照片', 'Choose paper photo')}
        onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void pick(file); }}/>
    </div>
    <div className="scan-actions scan-examples" role="group" aria-label={t('用未校正的样例照片试试', 'Try an uncorrected sample photo')}>
      <button type="button" className="tiny" disabled={loadingFile} onClick={() => void pick('case-a-source.jpg', shadowCorners)}>{t('样例 1 · 阴影', 'Sample 1 · Shadow')}</button>
      <button type="button" className="tiny" disabled={loadingFile} onClick={() => void pick('case-b-source.jpg')}>{t('样例 2 · 斜拍', 'Sample 2 · Tilt')}</button>
    </div>
    {loadingFile && <p className="scan-page-number" role="status">{t('正在加载照片…', 'Loading photo…')}</p>}
  </section>;
}

