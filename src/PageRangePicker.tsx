import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import './page-range.css';

interface RangeProps {
  count: number;
  current: number;
  preview: number;
  selected: number[];
  pending: number[];
  disabled: boolean;
  onPreview(index: number): void;
  onSelect(indices: number[]): void;
}

function withRange(selected: number[], start: number, end: number, include: boolean) {
  const next = new Set(selected);
  for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
    if (include) next.add(i);
    else next.delete(i);
  }
  return [...next].sort((a, b) => a - b);
}

export function PageRangePicker({ count, current, preview, selected, pending, disabled, onPreview, onSelect }: RangeProps) {
  const anchor = useRef<{ index: number; include: boolean } | null>({ index: current, include: true });
  const drag = useRef<{ id: number; start: number; last: number; include: boolean; base: number[]; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const grid = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const list = grid.current;
    const tile = list?.querySelector<HTMLElement>(`[data-page-index="${preview}"]`);
    if (!list || !tile) return;
    const bounds = list.getBoundingClientRect();
    const page = tile.getBoundingClientRect();
    if (page.top < bounds.top) list.scrollTop += page.top - bounds.top;
    else if (page.bottom > bounds.bottom) list.scrollTop += page.bottom - bounds.bottom;
  }, [preview]);

  function selectOne(index: number, shift: boolean) {
    const prior = shift ? anchor.current : null;
    const include = prior?.include ?? !selected.includes(index);
    anchor.current = prior ?? { index, include };
    onSelect(withRange(selected, anchor.current.index, index, include));
  }

  function setRange(indices: number[]) {
    anchor.current = null;
    onSelect(indices);
  }

  function beginDrag(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    if (disabled || event.pointerType !== 'mouse' || event.button !== 0 || event.shiftKey) return;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-select-index]') : null;
    if (!target) return;
    const start = Number(target.dataset.selectIndex);
    drag.current = { id: event.pointerId, start, last: start, include: !selected.includes(start), base: selected, moved: false };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId || !(event.buttons & 1) || disabled) return;
    const tile = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-page-index]');
    if (!tile || !event.currentTarget.contains(tile)) return;
    const end = Number(tile.dataset.pageIndex);
    if (end === gesture.last) return;
    if (!gesture.moved) {
      gesture.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      anchor.current = { index: gesture.start, include: gesture.include };
    }
    gesture.last = end;
    onSelect(withRange(gesture.base, gesture.start, end, gesture.include));
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: count - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(count - 1, target));
    grid.current?.querySelector<HTMLButtonElement>(`[data-page-index="${next}"] button`)?.focus();
    onPreview(next);
  }

  return (
    <fieldset className="page-range-picker" disabled={disabled}>
      <legend>批阅页码</legend>
      <div className="range-toolbar">
        <div className="range-count">共 {count} 页 · <strong aria-live="polite">已选 {selected.length} 页</strong></div>
        <div className="range-shortcuts">
          <button type="button" onClick={() => {
            anchor.current = { index: current, include: true };
            onSelect([current]);
            onPreview(current);
          }}>仅当前页</button>
          <button type="button" onClick={() => setRange(pending)}>全部待处理页</button>
          <button type="button" disabled={!selected.length} onClick={() => setRange([])}>清空</button>
        </div>
      </div>
      <p className="range-instructions">点页码预览，勾选要发送的页。<span>按住 Shift 点勾选框或从勾选框拖动可连续选页。</span></p>
      <div className="range-pages" ref={grid} onPointerDown={beginDrag} onPointerMove={moveDrag}
        onPointerUp={() => { suppressClick.current = !!drag.current?.moved; drag.current = null; }}
        onPointerCancel={() => { if (drag.current?.moved) onSelect(drag.current.base); drag.current = null; }}
        onPointerLeave={() => { if (!drag.current?.moved) drag.current = null; }}
        onClickCapture={e => {
          if (suppressClick.current && e.detail !== 0) {
            e.preventDefault();
            e.stopPropagation();
            suppressClick.current = false;
          }
        }}>
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className="range-page" data-page-index={i} data-selected={selected.includes(i)}>
            <button type="button" className="range-preview" aria-label={`预览第 ${i + 1} 页`}
              aria-pressed={preview === i} aria-current={current === i ? 'page' : undefined}
              onKeyDown={e => navigate(e, i)} onClick={() => onPreview(i)}>
              {i + 1}{i === current && <small>当前页</small>}
            </button>
            <label className="range-select" data-select-index={i} title={`选择第 ${i + 1} 页`}>
              <input type="checkbox" aria-label={`选择第 ${i + 1} 页`} checked={selected.includes(i)}
                onChange={e => selectOne(i, e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || (e.shiftKey && e.key === ' ')) {
                    e.preventDefault();
                    if (!e.repeat) selectOne(i, e.shiftKey);
                  }
                }} />
            </label>
          </div>
        ))}
      </div>
    </fieldset>
  );
}
