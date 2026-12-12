import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import type { ApiConfig } from './ApiPanels';
import { Modal } from './Workspace';
import { formatUSD } from './billing';
import { extractCard } from './cardLinks';
import { t } from './i18n';
import { SiteCreditError, type CreditBalance } from './siteCredits';
import type { CreditActions } from './useSiteCredits';

interface LinkProps {
  config?: ApiConfig;
  credit: CreditActions;
  blocked: boolean;
  configure(next: ApiConfig): Promise<void>;
  notify(message: string, error: boolean): void;
}

export function CardLink({ config, credit, blocked, configure, notify }: LinkProps) {
  const [code, setCode] = useState<string | null>(null);
  const importing = useRef(false);

  useLayoutEffect(() => {
    function consume() {
      const url = new URL(location.href);
      const value = extractCard(url);
      if (value === null) return;
      history.replaceState(history.state, '', url);
      if (window.top === window) setCode(value);
    }
    consume();
    window.addEventListener('hashchange', consume);
    return () => window.removeEventListener('hashchange', consume);
  }, []);

  async function signIn(value: string, prefs: ApiConfig) {
    setCode(null);
    if (importing.current) return;
    importing.current = true;
    try {
      await credit.signIn(value, prefs.source === 'managed' ? undefined :
        () => configure({ ...prefs, source: 'managed' }));
    } catch (error) {
      notify(error instanceof SiteCreditError ? error.message : new SiteCreditError('server_error').message, true);
    } finally {
      importing.current = false;
    }
  }

  // Wait for both the cookie and the saved billing preference before replacing either.
  const ready = !!config && credit.status !== 'checking';
  const confirmSwitch = !!credit.balance || config?.source === 'personal';
  useEffect(() => {
    if (code === null || !ready) return;
    if (!code || blocked || credit.status !== 'available') {
      setCode(null);
      notify(!code ? new SiteCreditError('invalid_card').message : blocked
        ? t('请先完成当前操作，再打开卡密链接。', 'Finish the current task before opening the access link.')
        : new SiteCreditError('server_error').message, true);
    } else if (!confirmSwitch) {
      void signIn(code, config);
    }
  }, [code, ready, blocked, confirmSwitch, credit.status]);

  if (!ready || !code || blocked || credit.status !== 'available' || !confirmSwitch) return null;
  return <Modal name={t('使用链接中的卡密', 'Use the linked access code')} onClose={() => setCode(null)}>
    <p>{t('这将切换到链接中的站点额度，替换本浏览器当前的卡密会话。已保存的个人 Api Key 会保留。',
      'This switches billing to the linked site credits and replaces any current card session in this browser. Your saved API key will be kept.')}</p>
    <footer className="assist-actions">
      <button type="button" className="outline" autoFocus onClick={() => setCode(null)}>{t('取消', 'Cancel')}</button>
      <button type="button" className="primary" onClick={() => void signIn(code, config)}>
        {t('切换并使用', 'Switch and use')}
      </button>
    </footer>
  </Modal>;
}

function confetti(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const scale = Math.min(devicePixelRatio, 2);
  canvas.width = width * scale;
  canvas.height = height * scale;
  ctx.scale(scale, scale);
  const colors = ['#df5456', '#e79c23', '#248578', '#689cce', '#8854ad', '#ffcc52'];
  const pieces = Array.from({ length: width < 600 ? 112 : 210 }, (_, i) => ({
    fromLeft: i % 2 === 0,
    delay: (i % 3) * 0.24 + Math.random() * 0.18,
    vx: width * (0.18 + Math.random() * 0.76),
    vy: height * (1.02 + Math.random() * 0.94),
    spin: 4 + Math.random() * 10,
    size: 5 + Math.random() * 7,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));
  let frame = 0;
  const start = performance.now();
  const draw = (now: number) => {
    const age = (now - start) / 1000;
    ctx.clearRect(0, 0, width, height);
    if (age >= 3.2) return;
    for (const piece of pieces) {
      const time = age - piece.delay;
      if (time < 0) continue;
      const dx = piece.vx * (1 - Math.exp(-1.55 * time));
      const y = height * (0.82 + 0.91 * time ** 2) - piece.vy * time;
      if (y > height + 12) continue;
      ctx.save();
      ctx.translate(piece.fromLeft ? dx : width - dx, y);
      ctx.rotate(piece.spin * time);
      ctx.fillStyle = piece.color;
      ctx.fillRect(-piece.size / 2, -2, piece.size, 5 * Math.cos(time * piece.spin));
      ctx.restore();
    }
    frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(frame);
}

export function CreditCelebration({ balance, onFinish }: {
  balance: CreditBalance;
  onFinish(value: null): void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    // Keep the receipt above any dialog the teacher returns to after signing in.
    layer.current?.showPopover?.();
    const stop = canvas.current && !matchMedia('(prefers-reduced-motion: reduce)').matches
      ? confetti(canvas.current) : undefined;
    const timer = window.setTimeout(() => onFinish(null), 3500);
    return () => {
      stop?.();
      window.clearTimeout(timer);
    };
  }, [balance, onFinish]);

  return <div ref={layer} popover="manual" className="credit-celebration">
    <canvas ref={canvas} aria-hidden="true" />
    <div className="credit-receipt" role="status">
      <span><BadgeCheck size={21} aria-hidden="true" />{t('卡密导入成功', 'Access code imported')}</span>
      <strong>{formatUSD(balance.availableNanoUsd)}</strong>
      <small>{t('可用余额', 'Available balance')}</small>
    </div>
  </div>;
}
