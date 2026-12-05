import { useEffect, useRef, useState } from 'react';
import { scanDocument, type CornerPoints } from 'scanic';
import { t } from './i18n';
import { snapshot } from './photoPages';

export function ScanCamera({ onImage }: { onImage: (image: HTMLCanvasElement) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [outline, setOutline] = useState<CornerPoints | null>(null);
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
        setMessage('');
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
          setMessage(t('摄像头不可用。可从相册选图，或检查浏览器的相机权限。', 'Camera unavailable. Choose a photo or check camera permission.'));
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

  async function pick(file: File) {
    const url = URL.createObjectURL(file);
    setLoadingFile(true);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      if (active.current) onImage(snapshot(img));
    } catch {
      if (active.current) setMessage(t('无法读取这张照片，请选择浏览器支持的图片。', 'Cannot read this photo. Choose an image your browser supports.'));
    } finally {
      URL.revokeObjectURL(url);
      if (active.current) setLoadingFile(false);
    }
  }
  const corners = outline && [outline.topLeft, outline.topRight, outline.bottomRight, outline.bottomLeft];
  return <section className="scan-camera">
    <div className="scan-view" style={{ width: `min(100%, ${48 * (frame.width / frame.height || 1.3)}dvh)` }}>
      <video ref={videoRef} autoPlay muted playsInline aria-label={t('实时取景', 'Live camera')}
        onResize={e => setFrame({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })}/>
      {corners && frame.width > 0 && <svg aria-hidden="true" viewBox={`0 0 ${frame.width} ${frame.height}`}>
        <polygon points={corners.map(p => p.x + ',' + p.y).join(' ')} vectorEffect="non-scaling-stroke"/>
      </svg>}
    </div>
    {message && <p role="status">{message}</p>}
    <div className="scan-actions">
      <button type="button" className="primary" disabled={!frame.width || loadingFile} onClick={() => {
        try { onImage(snapshot(videoRef.current!)); } catch { setMessage(t('取景未就绪，请再拍一次。', 'Camera is not ready. Try again.')); }
      }}>{t('拍摄', 'Take photo')}</button>
      <button type="button" className="outline" disabled={loadingFile} onClick={() => input.current?.click()}>{t('从相册选图', 'Choose a photo')}</button>
      <input ref={input} type="file" hidden accept="image/*" aria-label={t('选择试卷照片', 'Choose paper photo')}
        onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void pick(file); }}/>
    </div>
  </section>;
}

