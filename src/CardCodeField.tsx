import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { ImagePlus, ScanQrCode, X } from 'lucide-react';
import { readCardInput } from './cardLinks';
import { t } from './i18n';

type Decoder = typeof import('jsqr').default;

function decode(reader: Decoder, image: HTMLVideoElement | ImageBitmap, canvas: HTMLCanvasElement) {
  const video = image instanceof HTMLVideoElement;
  const width = video ? image.videoWidth : image.width;
  const height = video ? image.videoHeight : image.height;
  if (!width || !height) return null;
  const scale = Math.min(1, (video ? 720 : 1440) / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error();
  ctx.drawImage(image, 0, 0, w, h);
  return reader(ctx.getImageData(0, 0, w, h).data, w, h)?.data ?? null;
}

interface Props {
  value: string;
  onChange(code: string): void;
  onScan(code: string): void;
}

const scanErrors = {
  invalid: () => t('未识别到本站卡密，请换一张二维码或手动输入。', 'No valid site code found. Try another QR code or enter the code manually.'),
  camera: () => t('无法使用摄像头。请检查相机权限，或选择二维码图片。', 'Camera unavailable. Check camera permissions or choose a QR image.'),
  image: () => t('图片无法读取，请选择清晰的二维码图片。', 'Cannot read this image. Choose a clear QR image.'),
};

export function CardCodeField({ value, onChange, onScan }: Props) {
  const id = useId();
  const video = useRef<HTMLVideoElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [scanning, setScanning] = useState<true | File | null>(null);
  const [error, setError] = useState<keyof typeof scanErrors | null>(null);
  const scanned = useEffectEvent((text: string | null) => {
    setScanning(null);
    const code = text && readCardInput(text, location.origin);
    if (code) onScan(code);
    else setError('invalid');
  });

  useEffect(() => {
    if (!scanning) return;
    let cancelled = false;
    let timer = 0;
    let stream: MediaStream | undefined;
    const preview = video.current;
    const canvas = document.createElement('canvas');
    function stop() {
      cancelled = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      if (preview && preview.srcObject === stream) preview.srcObject = null;
    }
    function fail() {
      if (cancelled) return;
      stop();
      setScanning(null);
      setError(scanning === true ? 'camera' : 'image');
    }
    async function start(source: true | File) {
      const { default: reader } = await import('jsqr');
      if (cancelled) return;
      if (source !== true) {
        const bitmap = await createImageBitmap(source);
        try {
          if (!cancelled) scanned(decode(reader, bitmap, canvas));
        } finally {
          bitmap.close();
        }
        return;
      }
      if (!preview) return;
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false,
      });
      if (cancelled) return stop();
      preview.srcObject = stream;
      stream.getVideoTracks()[0]?.addEventListener('ended', fail, { once: true });
      await preview.play();
      const scan = () => {
        if (cancelled) return;
        try {
          const text = preview.readyState >= 2 ? decode(reader, preview, canvas) : null;
          if (text !== null) {
            stop();
            scanned(text);
          } else timer = window.setTimeout(scan, 200);
        } catch { fail(); }
      };
      scan();
    }
    void start(scanning).catch(fail);
    function hide() {
      if (document.hidden) {
        stop();
        setScanning(null);
      }
    }
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      stop();
    };
  }, [scanning]);

  return <div className="card-code">
    <label className="reason-label" htmlFor={id}>{t('卡密', 'Access code')}</label>
    <div className="card-code-entry">
      <input type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={2048}
        id={id} value={value} placeholder={t('输入卡密或粘贴链接', 'Code or access link')}
        onChange={event => { setScanning(null); setError(null); onChange(event.currentTarget.value); }} />
      <button type="button" className="outline" aria-expanded={scanning === true}
        onClick={() => { setError(null); setScanning(scanning === true ? null : true); }}>
        {scanning === true ? <><X size={17} />{t('停止扫码', 'Stop')}</> : <><ScanQrCode size={18} />{t('扫码', 'Scan QR')}</>}
      </button>
    </div>
    {scanning === true && <div className="card-camera">
      <video ref={video} playsInline muted aria-label={t('扫码预览', 'Camera preview')} />
      <p role="status">{t('对准卡密二维码，识别后自动登录', 'Point at a QR code to sign in automatically')}</p>
    </div>}
    <div className="card-code-tools">
      <input ref={file} hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={event => {
        const image = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (image) { setError(null); setScanning(image); }
      }} />
      <button type="button" className="tiny" onClick={() => { setScanning(null); file.current?.click(); }}>
        <ImagePlus size={16} />{t('选择二维码图片', 'Choose QR image')}
      </button>
      <small>{t('仅在本机识别', 'Scanned on this device')}</small>
    </div>
    {error && <p role="alert">{scanErrors[error]()}</p>}
  </div>;
}
