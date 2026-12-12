import { useLayoutEffect, useRef, useState } from 'react';
import { t } from './i18n';
import './tutorial.css';

const videoDirectory = import.meta.env.VITE_GRADING_TUTORIAL_BASE_URL;
const published = import.meta.env.GRADING_PUBLISHED_TUTORIALS;

export const hasTutorialVideos = !!videoDirectory;

const videos = ['mobile', 'desktop'] as const;

function title(device: typeof videos[number]) {
  return device === 'mobile' ? t('手机版', 'Mobile') : t('电脑版', 'Desktop');
}

export function TutorialPanel() {
  const [device, setDevice] = useState<typeof videos[number]>(() =>
    window.matchMedia('(max-width: 780px)').matches ? 'mobile' : 'desktop',
  );
  const [failed, setFailed] = useState(false);
  const player = useRef<HTMLVideoElement>(null);
  useLayoutEffect(() => {
    const video = player.current;
    return () => video?.pause();
  }, [device]);
  const url = new URL(`${device}.mp4`, videoDirectory).href;

  return <div className="tutorial-panel" data-device={device}>
    <div className="tutorial-choices" role="group" aria-label={t('视频版本', 'Video version')}>
      {videos.map(version => <button key={version} type="button"
        className={device === version ? 'primary' : 'outline'} aria-pressed={device === version}
        onClick={() => {
          if (version === device) return;
          setDevice(version);
          setFailed(false);
        }}>
        {title(version)}
      </button>)}
    </div>
    <video key={device} ref={player} aria-label={title(device)} src={url} controls playsInline preload="none"
      poster={published ? new URL(`${device}-cover.png`, videoDirectory).href : undefined}
      onError={() => setFailed(true)} />
    {published && <span className="assist-hint">
      {device === 'mobile' ? t('45 秒', '45 seconds') : t('1 分 20 秒', '1 min 20 sec')}
      {' · '}{t('实卷已脱敏，AI 批阅结果为模拟示例。', 'The videos use anonymized work and simulated AI feedback.')}
    </span>}
    {failed && <div className="tutorial-error" role="status">
      <span>{t('播放器暂时无法加载视频。', 'The player could not load this video.')}</span>
      <a href={url} target="_blank" rel="noopener noreferrer">{t('直接打开视频', 'Open video directly')}</a>
    </div>}
  </div>;
}
