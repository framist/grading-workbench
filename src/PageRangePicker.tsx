import { t } from './i18n';
import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import './page-range.css';

interface RangeProps {
  children?: ReactNode;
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

export function PageRangePicker({ children, count, current, preview, selected, pending, disabled, onPreview, onSelect }: RangeProps) {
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

  function navigate(event: KeyboardEvent<HTMLInputElement>, index: number) {
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: count - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(count - 1, target));
    grid.current?.querySelector<HTMLInputElement>(`[data-page-index="${next}"] input`)?.focus();
    onPreview(next);
  }

  return (
    <fieldset className="page-range-picker" disabled={disabled}>
      <legend>{t('批阅页码', 'Pages to review')}</legend>
      <div className="range-toolbar">
        <div className="range-count">{t(`共 ${count} 页`, `${count} page${count === 1 ? '' : 's'}`)} · <strong aria-live="polite">{t(`已选 ${selected.length} 页`, `${selected.length} selected`)}</strong></div>
        <div className="range-shortcuts">
          <button type="button" onClick={() => {
            anchor.current = { index: current, include: true };
            onSelect([current]);
            onPreview(current);
          }}>{t('仅当前页', 'Current page only')}</button>
          <button type="button" onClick={() => setRange(pending)}>{t('全部待处理页', 'All pending pages')}</button>
          <button type="button" disabled={!selected.length} onClick={() => setRange([])}>{t('清空', 'Clear')}</button>
        </div>
      </div>
      <p className="range-instructions">{t('点页码选取或取消。', 'Click a page number to select or deselect it.')}<span>{t('拖动可连续选页，方向键可翻页预览。', 'Drag to select a range. Use the arrow keys to preview pages.')}</span></p>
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
          <label key={i} className="range-page" data-page-index={i} data-select-index={i}
            data-selected={selected.includes(i)} data-preview={preview === i} data-current={current === i}
            title={t(`第 ${i + 1} 页${current === i ? ' · 当前工作页' : ''}${preview === i ? ' · 正在预览' : ''}`,
              `Page ${i + 1}${current === i ? ' · Current work page' : ''}${preview === i ? ' · Previewing' : ''}`)}>
            <input type="checkbox" aria-label={t(`选择第 ${i + 1} 页`, `Select page ${i + 1}`)} aria-current={current === i ? 'page' : undefined}
              checked={selected.includes(i)}
              onChange={e => selectOne(i, e.nativeEvent instanceof MouseEvent && e.nativeEvent.shiftKey)}
              onKeyDown={e => {
                navigate(e, i);
                if (e.key === 'Enter' || (e.shiftKey && e.key === ' ')) {
                  e.preventDefault();
                  if (!e.repeat) selectOne(i, e.shiftKey);
                }
              }} />
            <span aria-hidden="true">{i + 1}</span>
          </label>
        ))}
      </div>
      <div className="range-viewer">
        <label>{t('预览页码', 'Preview page')} <input type="number" min={1} max={count} value={preview + 1}
          onFocus={e => e.currentTarget.select()}
          onChange={e => { const n = e.currentTarget.valueAsNumber; if (Number.isInteger(n) && n >= 1 && n <= count) onPreview(n - 1); }} /></label>
        <span> / {count} · {t(`工作页 ${current + 1}`, `Working on page ${current + 1}`)}</span>
        {children}
      </div>
    </fieldset>
  );
}
