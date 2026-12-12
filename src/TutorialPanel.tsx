import { useLayoutEffect, useRef, useState } from 'react';
import { t } from './i18n';
import './tutorial.css';

const videoDirectory = import.meta.env.VITE_GRADING_TUTORIAL_BASE_URL;
const published = import.meta.env.GRADING_PUBLISHED_TUTORIALS;

export const hasTutorialVideos = !!videoDirectory;

const videos = ['mobile', 'desktop'] as const;
type Device = typeof videos[number];

function title(device: Device) {
  return device === 'mobile' ? t('手机版', 'Mobile') : t('电脑版', 'Desktop');
}

function videoUrl(file: string) {
  const url = new URL(file, videoDirectory);
  // The previous OSS objects were cached as immutable for one year.
  if (published) url.searchParams.set('v', '3');
  return url.href;
}

export function TutorialVideo({ device }: { device: Device }) {
  const [seen, setSeen] = useState(false);
  const [failed, setFailed] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  useLayoutEffect(() => {
    const video = player.current!;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setSeen(true);
      else video.pause();
    });
    observer.observe(video);
    return () => {
      observer.disconnect();
      video.pause();
    };
  }, []);
  const url = videoUrl(`${device}.mp4`);

  return <>
    <video className="tutorial-video" data-device={device} ref={player} aria-label={title(device)}
      src={url} controls playsInline preload="none"
      poster={published && seen ? videoUrl(`${device}-cover.png`) : undefined}
      onPlay={event => {
        for (const other of document.querySelectorAll<HTMLVideoElement>('video.tutorial-video')) {
          if (other !== event.currentTarget) other.pause();
        }
      }}
      onError={() => setFailed(true)} />
    {failed && <div className="tutorial-error" role="status">
      <span>{t('播放器暂时无法加载视频。', 'The player could not load this video.')}</span>
      <a href={url} target="_blank" rel="noopener noreferrer">{t('直接打开视频', 'Open video directly')}</a>
    </div>}
  </>;
}

export function TutorialPanel() {
  const [device, setDevice] = useState<Device>(() =>
    window.matchMedia('(max-width: 780px)').matches ? 'mobile' : 'desktop',
  );
  return <div className="tutorial-panel">
    <div className="tutorial-choices" role="group" aria-label={t('视频版本', 'Video version')}>
      {videos.map(version => <button key={version} type="button"
        className={device === version ? 'primary' : 'outline'} aria-pressed={device === version}
        onClick={() => setDevice(version)}>
        {title(version)}
      </button>)}
    </div>
    <TutorialVideo key={device} device={device} />
  </div>;
}
