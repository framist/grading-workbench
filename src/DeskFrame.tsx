import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { t } from './i18n';

type Side = 'library' | 'review';
type Widths = Partial<Record<Side, number>>;
const key = 'grading-workbench.sidebar-widths';
const sides: Side[] = ['library', 'review'];
const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, value)));

function readWidths(): Widths {
  const widths: Widths = {};
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? '{}');
    for (const side of sides) if (Number.isFinite(stored?.[side])) widths[side] = stored[side];
  } catch { /* Defaults also work when local storage is unavailable. */ }
  return widths;
}

function bounds(side: Side, viewport: number) {
  const small = viewport <= 1070;
  const paper = clamp(viewport * .36, 350, 520);
  const spare = Math.max(0, viewport - paper - 174 - 204);
  if (side === 'library') return {min:174, max:Math.min(480, 174 + Math.floor(spare * .45)),
    initial:small ? 180 : clamp(viewport * .169, 200, 254)};
  return {min:204, max:Math.min(600, 204 + Math.floor(spare * .55)),
    initial:small ? clamp(viewport * .28, 224, 292) : clamp(viewport * .25, 288, 390)};
}

export function DeskFrame({children, busy, screen, resizable}: {
  children: ReactNode; busy: boolean; screen: string; resizable: boolean;
}) {
  const desk = useRef<HTMLElement>(null);
  const [viewport, setViewport] = useState(() => document.documentElement.clientWidth);
  const [saved, setSaved] = useState(readWidths);
  const [preview, setPreview] = useState<Widths>({});
  const drag = useRef<{side: Side; pointer: number; x: number; width: number} | null>(null);
  useLayoutEffect(() => {
    const element = desk.current!;
    const measure = () => setViewport(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (drag.current) {
      drag.current = null;
      setPreview({});
    }
  }, [viewport, resizable]);
  const limits = {library:bounds('library', viewport), review:bounds('review', viewport)};
  function width(side: Side, value = preview[side] ?? saved[side] ?? limits[side].initial) {
    return clamp(value, limits[side].min, limits[side].max);
  }
  function save(side: Side, value?: number) {
    const next = {...saved};
    if (value === undefined) delete next[side];
    else next[side] = width(side, value);
    setSaved(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep this session's sizes. */ }
  }
  function cancelDrag() {
    drag.current = null;
    setPreview({});
  }
  function move(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const active = drag.current;
    if (!active || event.pointerId !== active.pointer) return;
    const delta = (event.clientX - active.x) * (active.side === 'library' ? 1 : -1);
    const value = width(active.side, active.width + delta);
    if (commit) {
      if (delta) save(active.side, value);
      cancelDrag();
    } else setPreview({[active.side]:value});
  }
  return <main ref={desk} className="app-main immersive-desk" aria-busy={busy} data-screen={screen}
    style={{'--library-width':width('library') + 'px','--review-width':width('review') + 'px'} as CSSProperties}>
    {children}
    {resizable && viewport >= 781 && sides.map(side => {
      const label = side === 'library' ? t('我的作业宽度', 'Assignments sidebar width') : t('批阅栏宽度', 'Review sidebar width');
      return <div key={side} className={'desk-divider divider-' + side} role="separator" tabIndex={0}
        aria-label={label} aria-controls={'desk-' + side} aria-orientation="vertical"
        aria-valuemin={limits[side].min} aria-valuemax={limits[side].max} aria-valuenow={width(side)}
        aria-valuetext={t(width(side) + ' 像素', width(side) + ' pixels')}
        title={t('拖动或用左右方向键调宽，双击或按 Enter 恢复默认宽度。', 'Drag or use the arrow keys to resize. Double-click or press Enter to restore the default.')}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = {side, pointer:event.pointerId, x:event.clientX, width:width(side)};
        }}
        onPointerMove={event => move(event, false)} onPointerUp={event => move(event, true)}
        onLostPointerCapture={cancelDrag} onPointerCancel={cancelDrag} onDoubleClick={() => save(side)}
        onKeyDown={event => {
          if (event.key === 'Escape' && drag.current) { cancelDrag(); return; }
          if (event.key === 'Enter') save(side);
          else if (event.key === 'Home') save(side, limits[side].min);
          else if (event.key === 'End') save(side, limits[side].max);
          else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            const direction = (event.key === 'ArrowRight' ? 1 : -1) * (side === 'library' ? 1 : -1);
            save(side, width(side) + direction * (event.shiftKey ? 32 : 8));
          } else return;
          event.preventDefault();
        }} />;
    })}
  </main>;
}
