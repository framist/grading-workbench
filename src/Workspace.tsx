import { t } from './i18n';
import { pageWorkflow } from './pageWorkflow.ts';
import { PaperTooltip, PaperTooltipProvider } from './PaperTooltip';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type PointerEvent,
} from 'react';
import type { RenderTask } from 'pdfjs-dist';
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  Trash2,
  X,
} from 'lucide-react';
import { ToolIcon } from './ToolIcon';
import { approved, correctionBounds, displaySize, scoreOk, toolLabel } from './model.ts';
import { jobDisplay, gateMessage } from './assistance.ts';
import { makeRender } from './pdf.ts';
import { drawInk } from './ink.ts';
import { moveAnnotation, moveTargets, type MoveTarget, type MovePatch } from './annotationMove.ts';
import './annotationMove.css';
import { ensureInkFont, hasChineseInk, inkFontReady } from './inkFontLoader.ts';
import { hitInkText, needsInkLayout, type InkPlacement } from './inkLayout.ts';
import { getInkSurface, type InkSurface } from './inkSurface.ts';
import { correctionCaption, correctionPlacementHint, priorityReason, reviewLabel } from './reviewLabels';
import type { Mark, Region } from './provider-contract';
import {
  messageOf,
  type Batch,
  type DocumentView,
  type Job,
  type Page,
  type Point,
  type Tool,
} from './types';
type Preview = Region & Pick<Mark, 'kind' | 'id' | 'label'>;
export interface PaperProof {
  page: Page;
  doc: DocumentView;
  scoringEnabled: boolean;
  placements: ReadonlyMap<string, InkPlacement>;
}
interface PaperProps {
  previewHost: (element: HTMLDivElement | null) => void;
  doc: DocumentView;
  p: Page;
  batch: Batch;
  tool: Tool;
  zoom: number;
  selected: string | null;
  onSelect: (s: string | null) => void;
  onMark: (m: Mark) => void;
  onMove: (page: Page, patch: MovePatch) => void;
  onScore: (p: Point) => void;
  onReady: (v: boolean) => void;
  onProof: (proof: PaperProof | null) => void;
  onError: (s: string) => void;
  disabled: boolean;
}
interface ReviewProps {
  placements: PaperProof['placements'] | null;
  p: Page;
  batch: Batch;
  selected: string | null;
  onSelect: (id: string | null) => void;
  change: (patch: Partial<Page>) => void;
  onApprove: (advance: boolean) => void;
  onExport: () => void;
  unavailable: string;
  onReopen: () => void;
  onAssistant: () => void;
  job: Job | null;
  queueActive: boolean;
  next: () => void;
  interact: boolean;
  ready: boolean;
}
function scoreOriginLabel(origin: Page['aid']['scoreOrigin']) {
  if (origin === 'preset') return t('样例评分', 'Sample score');
  if (origin === 'model') return t('采自 AI 建议', 'From AI suggestion');
  if (origin === 'teacher') return t('手动评分', 'Entered manually');
  return t('已保存的教师评分', 'Saved teacher score');
}

const bounded = (n: number) => Math.max(0, Math.min(1, n));

export function BoardLogo() {
  return (
    <div className="logo">
      <span className="logomark">
        <BookOpen size={19} />
        <span />
      </span>
      <span>{t("批阅台", "Grading workbench")}</span>
      <b>／</b>
      <span className="logoline">{t("英语作文", "English essays")}</span>
    </div>
  );
}
function RailThumb({ doc, p }: Pick<PaperProps, 'doc' | 'p'>) {
  const c = useRef<HTMLCanvasElement>(null),
    host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let active = true,
      task: RenderTask | undefined,
      observer: IntersectionObserver | undefined;
    const start = async () => {
      try {
        const page = await doc.pdf.getPage(p.sourceIndex + 1);
        if (active && c.current) {
          task = makeRender(page, c.current, p, 99 / displaySize(p).width);
          await task.promise;
        }
      } catch {}
    };
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            observer?.disconnect();
            start();
          }
        },
        { rootMargin: '100px' },
      );
      if (host.current) observer.observe(host.current);
    } else start();
    return () => {
      active = false;
      observer?.disconnect();
      task?.cancel();
    };
  }, [doc, p.sourceIndex, p.angle]);
  return (
    <span ref={host} className="thumb">
      <canvas ref={c} aria-hidden="true" />
    </span>
  );
}
export function PageRail({
  doc,
  batch,
  index,
  onSelect,
  onNext,
  queueActive,
}: {
  doc: DocumentView;
  batch: Batch;
  index: number;
  onSelect: (n: number) => void;
  onNext: () => void;
  queueActive: boolean;
}) {
  const n = batch.pages.filter((p) => approved(p, batch)).length;
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  return (
    <aside className="rail panel" aria-label={t("作业页码", "Assignment pages")}>
      <div className="rail-head">
        <h2>
          {t("作业页码", "Assignment pages")}
        </h2>
      </div>
      <div className="progress-row">
        <span>{t("已确认", "Confirmed")}</span>
        <strong>
          {n}
          <small> / {batch.pages.length} {t("页", "pages")}</small>
        </strong>
      </div>
      <progress value={n} max={batch.pages.length} aria-label={t("复核进度", "Review progress")} />
      <PaperTooltipProvider delayDuration={300}>
      <ol ref={list} className="page-list">
        {batch.pages.map((p, i) => {
          const {state: status, label: statusLabel} = pageWorkflow(batch, p, queueActive);
          const pageNo = String(i + 1).padStart(2, '0');
          const result = jobDisplay(batch, i)?.result;
          const reason = result && result.priority !== 'normal' ? priorityReason(result) : undefined;
          return (
            <li key={p.id}>
              <PaperTooltip text={reason}>
              <button
                type="button"
                className={i === index ? 'page-card current' : 'page-card'}
                aria-current={i === index ? 'page' : undefined}
                onClick={() => onSelect(i)}
                aria-label={t(`第 ${i + 1} 页，${statusLabel}`, `Page ${i + 1}, ${statusLabel}`)}
              >
                <RailThumb doc={doc} p={p} />
                <span className="page-line">
                  <span className="page-number">{t(`第 ${pageNo} 页`, `Page ${pageNo}`)}</span>
                  {p.reference && !(batch.kind === 'demo' && p.reference === '样卷 ' + pageNo) && <small>{p.reference}</small>}
                  <span className={'state ' + status}>
                    <i />
                    {statusLabel}
                    {reason && (
                      <b className="rail-priority">
                        {' '}
                        {t("· 优先", "· Priority")}
                      </b>
                    )}
                  </span>
                </span>
                {i === index && <ChevronRight size={16} className="current-arrow" />}
              </button>
              </PaperTooltip>
            </li>
          );
        })}
      </ol>
      </PaperTooltipProvider>
      <div className="rail-foot">
        <button
          className="subtle wide"
          type="button"
          onClick={onNext}
          disabled={n === batch.pages.length}
        >
          <ArrowRight size={16} /> {t("跳到待批页", "Next page to review")}
        </button>
      </div>
    </aside>
  );
}

// The header can wrap and the phone toolbar can open, close or disappear in review mode.
function observePaperBars(viewport: HTMLElement) {
  const stage = viewport.closest('.desk-paper');
  const head = stage?.querySelector<HTMLElement>('.stage-head');
  const tools = stage?.querySelector<HTMLElement>('.toolbar');
  const sheet = viewport.querySelector<HTMLElement>('.paper');
  if (!head || !tools || !sheet) return;

  const updateOverlap = () => {
    const paper = sheet.getBoundingClientRect();
    const overHead = paper.top < head.getBoundingClientRect().bottom;
    const overTools = paper.bottom > tools.getBoundingClientRect().top;
    head.toggleAttribute('data-over-paper', overHead);
    tools.toggleAttribute('data-over-paper', overTools);
  };
  const measure = () => {
    const top = head.getBoundingClientRect().height;
    const bottom = tools.getBoundingClientRect().height;
    const scrollbar = viewport.offsetHeight - viewport.clientHeight;
    viewport.style.setProperty('--head-height', top + 'px');
    viewport.style.setProperty('--tools-height', bottom + 'px');
    tools.style.setProperty('--horizontal-scrollbar', scrollbar + 'px');
    updateOverlap();
  };
  const observer = new ResizeObserver(measure);
  for (const element of [head, tools, sheet, viewport]) observer.observe(element);
  viewport.addEventListener('scroll', updateOverlap);
  measure();
  return () => {
    observer.disconnect();
    viewport.removeEventListener('scroll', updateOverlap);
  };
}

export function Paper({
  previewHost,
  doc,
  p,
  batch,
  tool,
  zoom,
  selected,
  onSelect,
  onMark,
  onMove,
  onScore,
  onReady,
  onProof,
  onError,
  disabled,
}: PaperProps) {
  const original = useRef<HTMLCanvasElement>(null),
    ink = useRef<HTMLCanvasElement>(null),
    shell = useRef<HTMLDivElement>(null),
    pointer = useRef<{ id: number; start: Point } | null>(null);
  const drag = useRef<{
    id: number; start: Point; client: Point; page: Page; target: MoveTarget; moved: boolean;
  } | null>(null);
  const pan = useRef<{
    id: number; client: Point; left: number; top: number; clickedMark?: string | null; moved: boolean;
  } | null>(null);
  const [panning, setPanning] = useState(false);
  const [targets, setTargets] = useState<MoveTarget[]>([]);
  const [movePreview, setMovePreview] = useState<MovePatch | null>(null);
  const [dragState,setDragState] = useState<'moving' | 'invalid' | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null),
    [hover, setHover] = useState<Point | null>(null),
    [ready, setReady] = useState(false);
  const { width, height } = displaySize(p);
  const placements = useRef<Map<string, InkPlacement> | null>(null);
  const [surfacePage, setSurfacePage] = useState<{
    doc: DocumentView; index: number; angle: number; surface: InkSurface;
  } | null>(null);
  const surface = surfacePage?.doc === doc && surfacePage.index === p.sourceIndex && surfacePage.angle === p.angle
    ? surfacePage.surface : null;
  const needsChinese = hasChineseInk(p.marks);
  const needsSurface = p.marks.some(needsInkLayout) || tool === 'caret' || tool === 'refine' || tool === 'praise';
  useLayoutEffect(() => {
    if (shell.current) return observePaperBars(shell.current);
  }, []);
  useEffect(() => {
    let active = true,
      task: RenderTask | undefined;
    setReady(false);
    onReady(false);
    (async () => {
      try {
        const page = await doc.pdf.getPage(p.sourceIndex + 1);
        if (!active || !original.current) return;
        const scale = Math.min(2.25, 1550 / width) * Math.max(1, Math.min(1.25, zoom));
        task = makeRender(page, original.current, p, scale);
        await Promise.all([task.promise, ensureInkFont(needsChinese)]);
        if (!active) return;
        const next = needsSurface ? await getInkSurface(doc.pdf, p) : null;
        if (active) {
          setSurfacePage(next ? { doc, index: p.sourceIndex, angle: p.angle, surface: next } : null);
          setReady(true);
          onReady(true);
        }
      } catch (e) {
        if (active) {
          onError(t('无法显示本页。', 'Page rendering failed: ') + messageOf(e));
          onReady(false);
        }
      }
    })();
    return () => {
      active = false;
      task?.cancel();
    };
  }, [doc, p.sourceIndex, p.angle, zoom, width, needsSurface, needsChinese]);
  useEffect(() => {
    cancel();
  }, [p.id, p.revision, tool, p.angle, disabled, zoom]);
  function cancel() {
    stopPan();
    pointer.current = null;
    drag.current = null;
    setPreview(null);
    setHover(null);
    setMovePreview(null);
    setDragState(null);
  }
  function stopPan() {
    const current = pan.current;
    pan.current = null;
    if (current && shell.current?.hasPointerCapture(current.id)) shell.current.releasePointerCapture(current.id);
    setPanning(false);
  }
  function startPan(e: PointerEvent<HTMLDivElement>, clickedMark?: string | null) {
    const viewport = shell.current;
    if (!viewport || pan.current || tool !== 'select' || e.pointerType !== 'mouse' || e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    viewport.focus({preventScroll: true});
    pan.current = {id: e.pointerId, client: {x: e.clientX, y: e.clientY},
      left: viewport.scrollLeft, top: viewport.scrollTop, clickedMark, moved: false};
    viewport.setPointerCapture(e.pointerId);
  }
  function movePan(e: PointerEvent<HTMLDivElement>) {
    const current = pan.current;
    if (!current || current.id !== e.pointerId) return;
    const dx = e.clientX - current.client.x, dy = e.clientY - current.client.y;
    if (!current.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      current.moved = true;
      setPanning(true);
    }
    e.currentTarget.scrollLeft = current.left - dx;
    e.currentTarget.scrollTop = current.top - dy;
  }
  useLayoutEffect(() => {
    if (!ink.current) return;
    const c = ink.current,
      w = Math.ceil(width * 2),
      h = Math.ceil(height * 2);
    c.width = w;
    c.height = h;
    if (!ready || !inkFontReady(needsChinese)) {
      placements.current = null;
      return;
    }
    const painted = movePreview ? { ...p, ...movePreview } : p;
    const scoring = batch.setup.scoringEnabled !== false;
    const paperInk = scoring ? painted : { ...painted, score: null, scoreSpot: null };
    placements.current = drawInk(c.getContext('2d')!, w, h, paperInk, batch.maxScore, {
      preview, selected, hover, surface,
    });
    if (!drag.current?.moved && !preview && tool==='select')
      setTargets(moveTargets(p, placements.current, height/width, scoring, surface ? surface.height/surface.width : height/width));
  }, [p, batch.maxScore, batch.setup.scoringEnabled, width, height, ready, preview, movePreview, selected, hover, surface, tool]);

  // Announce committed ink after it is painted. Hover, selection and a drag in progress
  // do not change the committed annotations the teacher is reviewing.
  useLayoutEffect(() => {
    if (preview || drag.current?.moved) return;
    onProof(ready && placements.current?.size
      ? { doc, page: p, scoringEnabled: batch.setup.scoringEnabled !== false, placements: placements.current }
      : null);
  }, [p, doc, batch.setup.scoringEnabled, ready, surface, preview, onProof]);

  function at(e: PointerEvent<HTMLDivElement>, clip = true) {
    const box = e.currentTarget.getBoundingClientRect();
    return {
      x: clip ? bounded((e.clientX-box.left)/box.width) : (e.clientX-box.left)/box.width,
      y: clip ? bounded((e.clientY-box.top)/box.height) : (e.clientY-box.top)/box.height,
    };
  }
  function nearest(atPoint: Point) {
    const label = hitInkText(placements.current, surface, atPoint);
    if (label && p.marks.some(mark => mark.id === label)) return label;
    return (
      p.marks
        .slice()
        .reverse()
        .find((m) => {
          const pad = 0.022,
            mx1 = Math.min(m.x, m.x2) - pad,
            mx2 = Math.max(m.x, m.x2) + pad;
          return (
            atPoint.x >= mx1 &&
            atPoint.x <= mx2 &&
            atPoint.y >= Math.min(m.y, m.y2) - pad &&
            atPoint.y <= Math.max(m.y, m.y2) + pad
          );
        })?.id ?? null
    );
  }
  function moveError(kind: 'edge' | 'mask' | 'changed') {
    onError(kind === 'mask'
      ? t('这里有隐私遮挡。请将批注移到未遮挡处。', 'This area is redacted. Move the annotation to an unredacted area.')
      : kind === 'edge'
        ? t('这个位置超出可落笔范围。请往纸内移动。', 'This position is outside the writable area. Move farther onto the page.')
        : t('本页已更新，请重新选择批注。', 'This page changed. Select the annotation again.'));
  }
  function selectTarget(target: MoveTarget) {
    onSelect(target.kind==='score' ? null : target.id);
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    if (!ready || e.button !== 0 || !e.isPrimary || drag.current || pointer.current) return;
    if (disabled) {
      if (tool === 'select') startPan(e);
      return;
    }
    const a = at(e);
    if (tool === 'select') {
      const button = (e.target as Element).closest<HTMLButtonElement>('.ink-move-target');
      let target = button && targets.find(t=>t.kind===button.dataset.kind && t.id===button.dataset.markId);
      if (!target || !button) {
        if (e.pointerType === 'mouse') startPan(e, nearest(a));
        else onSelect(nearest(a));
        return;
      }
      // A larger touch target may cover an adjacent symbol. Give the actual painted area priority.
      const contains = (r: Region) => a.x>=r.x && a.x<=r.x2 && a.y>=r.y && a.y<=r.y2;
      if (!contains(target.bounds)) {
        target = [...targets].reverse().find(t=>t.kind!=='mark' && contains(t.bounds)) ?? target;
      }
      e.preventDefault();
      const focusTarget = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.ink-move-target')]
        .find(el=>el.dataset.kind===target.kind && el.dataset.markId===target.id);
      focusTarget?.focus({preventScroll:true});
      selectTarget(target);
      drag.current={id:e.pointerId, start:a, client:{x:e.clientX,y:e.clientY}, page:p, target, moved:false};
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    e.preventDefault();
    if (tool === 'score') {
      onScore(correctionBounds('score', a, a));
      return;
    }
    pointer.current = { id: e.pointerId, start: a };
    e.currentTarget.setPointerCapture(e.pointerId);
    const bounds = correctionBounds(tool, a, a);
    setPreview(bounds ? { kind: tool, id: 'preview', ...bounds, label: '' } : null);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (disabled || !ready) return;
    const current = drag.current;
    if (current) {
      if (current.id!==e.pointerId || current.page!==p) return;
      if (!current.moved && Math.hypot(e.clientX-current.client.x,e.clientY-current.client.y)<5) return;
      current.moved=true;
      const point=at(e,false);
      const result=moveAnnotation(p,current.target,{x:point.x-current.start.x,y:point.y-current.start.y},height/width);
      setMovePreview('patch' in result ? result.patch : null);
      setDragState('patch' in result ? 'moving' : 'invalid');
      return;
    }
    const a = at(e);
    if (!pointer.current) {
      if (tool !== 'select') setHover(a);
      return;
    }
    if (pointer.current.id !== e.pointerId || tool === 'score' || tool === 'select') return;
    const bounds = correctionBounds(tool, pointer.current.start, a);
    const value = bounds ? { ...bounds, kind: tool, id: 'preview', label: '' } : null;
    setPreview(value);
    setHover(null);
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    const current=drag.current;
    if (current) {
      if(current.id!==e.pointerId) return;
      cancel();
      if(disabled || !ready || current.page!==p || tool!=='select') return;
      const point=at(e,false);
      const delta={x:point.x-current.start.x,y:point.y-current.start.y};
      if(Math.hypot(e.clientX-current.client.x,e.clientY-current.client.y)<5) return;
      const result=moveAnnotation(p,current.target,delta,height/width);
      if('patch' in result) onMove(current.page,result.patch); else moveError(result.error);
      return;
    }
    if (!pointer.current || pointer.current.id !== e.pointerId || tool === 'score' || tool === 'select')
      return;
    const bounds = correctionBounds(tool, pointer.current.start, at(e));
    pointer.current = null;
    setPreview(null);
    if (bounds)
      onMark({ id: crypto.randomUUID(), kind: tool, ...bounds, label: '', note: '', excerpt: '' });
  }
  return (
    <div className="paper-scroll" ref={shell} tabIndex={0} aria-label={t("扫描页预览区域", "Scanned page preview")}
      data-panning={panning || undefined}
      onPointerDown={e => {
        if ((e.target as Element).matches('.paper-inner')) startPan(e);
      }}
      onPointerMove={movePan}
      onPointerUp={e => {
        const current = pan.current;
        if (current?.id !== e.pointerId) return;
        if (!current.moved && current.clickedMark !== undefined) onSelect(current.clickedMark);
        stopPan();
      }}
      onPointerCancel={e => { if (pan.current?.id === e.pointerId) stopPan(); }}
      onLostPointerCapture={e => { if (pan.current?.id === e.pointerId) stopPan(); }}>
      <div
        className="paper-inner"
        style={{ width: `${zoom * 100}%`, '--max-paper': `${zoom * 680}px` } as CSSProperties}
      >
        <div
          className={'paper ' + (tool === 'select' ? 'paper-select' : 'paper-draw')}
          data-ready={ready}
          data-drag={dragState ?? undefined}
          style={{ aspectRatio: `${width} / ${height}` }}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerLeave={() => setHover(null)}
          onPointerCancel={e => {if(e.pointerId===drag.current?.id || e.pointerId===pointer.current?.id) cancel();}}
          onLostPointerCapture={e => {if(e.target===e.currentTarget && (e.pointerId===drag.current?.id || e.pointerId===pointer.current?.id)) cancel();}}
          aria-label={t(`第 ${p.sourceIndex + 1} 页扫描件，纸面批注预览`, `Scanned page ${p.sourceIndex + 1}, annotation preview`)}
        >
          <canvas ref={original} className="paper-image" aria-hidden="true" />
          <canvas
            ref={ink}
            className="paper-ink"
            aria-hidden="true"
            style={{ visibility: ready ? 'visible' : 'hidden' }}
          />
          <div className="preview-host" ref={previewHost} />
          {tool==='select' && ready && !disabled && targets.map(target=>{
            const {x,y,x2,y2}=target.bounds;
            const mark=p.marks.find(m=>m.id===target.id);
            const name=target.kind==='score' ? t('移动卷面分数','Move score')
              : target.kind==='label' ? t('移动改词 ','Move correction ')+mark?.label
                : target.kind==='stroke' ? t('移动校对符号 ','Move proofreading symbol ')+(mark?.excerpt || '')
                  : t('移动','Move ')+(mark ? toolLabel(mark.kind) : '')+t('批注',' annotation');
            // Leave whitespace inside a large circle or beside a diagonal line available for touch scrolling.
            const outline = target.kind==='mark' && mark && x2-x>.12 && y2-y>.07
              ? mark.kind==='circle' ? 'circle' : mark.kind==='strike' ? 'cross' : ['underline','refine','praise'].includes(mark.kind) ? 'line' : null : null;
            return <button type="button" key={target.kind+':'+target.id} className="ink-move-target"
              data-kind={target.kind} data-mark-id={target.id}
              data-outline={outline ?? undefined} data-selected={target.id && target.id===selected ? true : undefined}
              aria-label={name} aria-describedby="ink-move-help"
              title={name+t(' · 拖动或用方向键微调',' · Drag or use the arrow keys')}
              style={{left:((x+x2)*50)+'%',top:((y+y2)*50)+'%',width:((x2-x)*100)+'%',height:((y2-y)*100)+'%'}}
              onClick={()=>selectTarget(target)}
              onKeyDown={e=>{
                if (e.key==='Escape' && drag.current) {e.stopPropagation();cancel();return;}
                const direction: Record<string,Point>={ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1}};
                if (!Object.hasOwn(direction,e.key) || e.ctrlKey || e.altKey || e.metaKey) return;
                e.preventDefault();e.stopPropagation();
                const step=e.shiftKey?8:1;
                const d=direction[e.key];
                const result=moveAnnotation(p,target,{x:d.x*step/width,y:d.y*step/height},height/width);
                if('patch' in result) { selectTarget(target);onMove(p,result.patch); } else moveError(result.error);
              }}
            >{outline && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {outline==='circle' ? <ellipse cx="50" cy="50" rx="49" ry="49" />
                : outline==='cross' ? <><line x1="0" y1="0" x2="100" y2="100"/><line x1="0" y1="100" x2="100" y2="0"/></>
                : <line x1="0" x2="100" y1={mark && (mark.x2-mark.x)*(mark.y2-mark.y)<0?'100':'0'}
                    y2={mark && (mark.x2-mark.x)*(mark.y2-mark.y)<0?'0':'100'} />}
            </svg>}</button>;
          })}
          {tool==='select' && <span className="visually-hidden" id="ink-move-help">{t(
            '可拖动位置。方向键微调，按住 Shift 加大步长。拖动改词只移动文字。',
            'Drag to reposition. Use arrow keys to nudge, or hold Shift for a larger step. Moving a correction moves only its text.',
          )}</span>}
          {!ready && (
            <div className="paper-loading" role="status">
              <LoaderCircle className="spin" size={22} /> {t("正在显示原卷", "Rendering page…")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function MarkCard({
  m,
  placement,
  selected,
  onSelect,
  onUpdate,
  onDelete,
  disabled,
}: {
  m: Mark;
  placement?: InkPlacement;
  selected: boolean;
  onSelect: () => void;
  onUpdate: (p: Partial<Mark>) => void;
  onDelete: () => void;
  disabled: boolean;
}) {
  const modelCorrection = m.labelLocation !== undefined || (!!m.sourceBox && m.kind !== 'note');
  const hint = modelCorrection ? correctionPlacementHint(m, placement, selected) : '';
  const labelTitle = m.kind === 'comment' ? t('卷面总评', 'Page comment') : modelCorrection ? t('改词文字', 'Correction text') : t('卷面显示的文字', 'Text on paper');
  return (
    <div className={'mark-card' + (selected ? ' mark-active' : '')}>
      <button
        className="mark-title"
        onClick={onSelect}
        aria-expanded={selected}
        type="button"
        aria-label={t(`编辑${toolLabel(m.kind)}批注`, `Edit ${toolLabel(m.kind)} annotation`)}
        aria-description={correctionCaption(m, '') || undefined}
        title={toolLabel(m.kind)}
      >
        <ToolIcon tool={m.kind} />
        <span>
          <strong>{correctionCaption(m, toolLabel(m.kind))}</strong>
        </span>
        <ChevronDown aria-hidden="true" size={15} />
      </button>
      {hint && <p className="placement-hint">{hint}</p>}
      {!selected && !modelCorrection && !m.excerpt && m.note && <p>{m.note}</p>}
      {selected && (
        <div className="mark-edit">
          {modelCorrection && placement?.label && <small className="placement-hint">
            {t('用选择工具分别拖动红字或校对符号。',
              'With Select, drag the red text or the proofreading symbol independently.')}
          </small>}
          {(m.kind === 'comment' || m.kind === 'note' || m.kind === 'underline' || m.kind === 'refine' || m.kind === 'caret') && (
            <label>
              {labelTitle}
              <textarea
                id={m.kind === 'comment' ? 'page-comment-text' : undefined}
                aria-label={labelTitle}
                maxLength={m.kind === 'comment' ? 300 : 120}
                rows={m.kind === 'comment' ? 3 : 2}
                value={m.label}
                onChange={(e) => onUpdate({ label: e.target.value })}
                disabled={disabled}
              />
            </label>
          )}
          <label>
            {t("批注备注（不导出）", "Private note (not exported)")}
            <textarea
              maxLength={300}
              rows={2}
              value={m.note}
              onChange={(e) => onUpdate({ note: e.target.value })}
              disabled={disabled}
            />
          </label>
          <button className="del-button" type="button" onClick={onDelete} disabled={disabled}>
            <Trash2 size={14} /> {t("删除标记", "Delete annotation")}
          </button>
        </div>
      )}
    </div>
  );
}
export function Review({
  placements,
  p,
  batch,
  selected,
  onSelect,
  change,
  onApprove,
  onExport,
  unavailable,
  onReopen,
  onAssistant,
  job,
  queueActive,
  next,
  interact,
  ready,
}: ReviewProps) {
  const isApproved = approved(p, batch);
  const remaining = batch.pages.filter(page => !approved(page, batch)).length;
  const workflow = pageWorkflow(batch, p, queueActive);
  const [scoreText, setScoreText] = useState(p.score === null ? '' : String(p.score));
  useEffect(() => {
    setScoreText(p.score === null ? '' : String(p.score));
  }, [p.id, p.score]);
  const scoreField = useRef<HTMLInputElement>(null);
  const [scoreRequested, setScoreRequested] = useState(false);
  const scoring = batch.setup.scoringEnabled !== false;
  const scoreInvalid = scoring && scoreText.trim() !== '' && !scoreOk(Number(scoreText), batch.maxScore);
  const markCount = p.marks.length;
  const corrections = placements && p.marks.filter(mark => mark.label.trim() && placements.has(mark.id));
  const paperCorrections = corrections?.filter(mark => placements?.get(mark.id)?.label).length;
  const suggestionStatus = p.aid.decision && (!job || job.basis.attemptId === p.aid.decision.attemptId)
    ? reviewLabel(p.aid.decision.status) : job ? reviewLabel(job.status) : '';
  const gate = gateMessage(batch, p, queueActive);
  const scoreHint = scoreInvalid ? t(`请输入 0–${batch.maxScore} 分，可按 0.5 分递增。`, `Enter a score from 0 to ${batch.maxScore} in steps of 0.5.`)
    : scoring && p.score === null ? t("请填写本页得分。", "Enter a score for this page.") : '';
  const reviewSuggestion = workflow.state === 'suggestions';
  const showScoreHint = scoreInvalid || (scoreRequested && !!scoreHint);
  const approvalHint = unavailable || (!ready ? t("正在准备卷面，请等原卷显示后再确认。", "Wait for the original page to load before confirming.") : '')
    || scoreHint;
  const hintAtField = showScoreHint && approvalHint === scoreHint;
  const showFooterHint = !!approvalHint && !hintAtField && (approvalHint !== scoreHint || scoreRequested);
  function confirmPage(advance: boolean) {
    if (!interact || !ready) return;
    if (gate) return;
    if (scoreHint) {
      setScoreRequested(true);
      scoreField.current?.focus();
      return;
    }
    onApprove(advance);
  }
  function updateScore(v: string) {
    setScoreText(v);
    setScoreRequested(false);
    const now = v.trim() === '' ? null : Number(v);
    if (now !== null && !scoreOk(now, batch.maxScore)) {
      if (isApproved) change({ checked: false });
    } else if (now !== p.score) change({ score: now });
  }
  return (
    <aside
      className="review panel"
      aria-label={t("我的批阅", "My review")}
      id="review-panel"
      tabIndex={-1}
    >
      <div className="review-body">
        {scoring && (
          <div className="score-card">
            <div>
              <label htmlFor="teacher-score">{t("本页得分", "Page score")}</label>
              {p.score !== null && (
                <small>{scoreOriginLabel(p.aid.scoreOrigin)}</small>
              )}
            </div>
            <div className="score-field">
              <input
                type="number"
                min="0"
                max={batch.maxScore}
                step=".5"
                inputMode="decimal"
                id="teacher-score"
                ref={scoreField}
                value={scoreText}
                placeholder="—"
                aria-invalid={scoreInvalid || (scoreRequested && p.score === null)}
                aria-describedby={showScoreHint ? 'teacher-score-hint' : undefined}
                onChange={(e) => updateScore(e.target.value)}
                disabled={!interact}
              />
              <span>/ {batch.maxScore}</span>
            </div>
          </div>
        )}
        {showScoreHint && <p id="teacher-score-hint" className="field-error action-hint" role="alert"><span className="marker-text">{scoreHint}</span></p>}
        {!reviewSuggestion && (job || p.aid.decision) && <div className="assistant-inline">
          <button className="outline compact" type="button" onClick={onAssistant} disabled={!interact}>
            {job?.result ? t("查看本页建议", "View page suggestions") : t("查看批阅记录", "Review history")}
          </button>
          <span>{suggestionStatus}</span>
        </div>}
        {scoring && p.aid.criterionScores && (
          <details className="score-breakdown">
            <summary>{t("已采用分项", "Accepted criterion scores")}</summary>
            <ul>
              {p.aid.criterionScores.map((c) => (
                <li key={c.id}>
                  {batch.setup.rubric.find((r) => r.id === c.id)?.label}{t(`：${c.points} 分`, `: ${c.points} points`)}
                </li>
              ))}
            </ul>
          </details>
        )}
        <div className="marks-head">
          <h3>
            {t("卷面批注", "On-page annotations")} <small>{String(markCount).padStart(2, '0')}</small>
          </h3>
          {scoring && p.scoreSpot && (
            <button
              className="tiny"
              type="button"
              disabled={!interact}
              onClick={() => change({ scoreSpot: null })}
              aria-label={t("移除卷面分数", "Remove score from paper")}
            >
              {t("移除卷面分数", "Remove score placement")}
            </button>
          )}
        </div>
        {corrections && paperCorrections !== undefined && paperCorrections < corrections.length && <p className="paper-correction-count">
          {t(`${corrections.length - paperCorrections} 处改词未落纸`, `${corrections.length - paperCorrections} correction${corrections.length - paperCorrections === 1 ? '' : 's'} missing from the page`)}
        </p>}
        <div className="mark-stack">
          {p.marks.map((m) => (
            <MarkCard
              key={m.id}
              m={m}
              placement={placements?.get(m.id)}
              selected={m.id === selected}
              onSelect={() => onSelect(m.id === selected ? null : m.id)}
              disabled={!interact}
              onUpdate={(patch) =>
                change({ marks: p.marks.map((v) => (v.id === m.id ? { ...v, ...patch } : v)) })
              }
              onDelete={() => {
                change({ marks: p.marks.filter((v) => v.id !== m.id) });
                onSelect(null);
              }}
            />
          ))}
        </div>
        <details className="teacher-transcript">
          <summary>
            {t("学生作答文字", "Student response")}{p.aid.transcript && <small> {t("· 已录入", "· Recorded")}</small>}
          </summary>
          <textarea
            aria-label={t("学生作答文字", "Student response")}
            rows={5}
            maxLength={8000}
            value={p.aid.transcript}
            disabled={!interact}
            onChange={(e) => change({ aid: { ...p.aid, transcript: e.target.value } })}
          />
        </details>
        <label className="overall">
          {t('给自己看的备注', 'Private notes')}
          <textarea
            aria-label={t('给自己看的备注', 'Private notes')}
            rows={2}
            value={p.comment}
            maxLength={300}
            disabled={!interact}
            onChange={(e) => change({ comment: e.target.value })}
          />
        </label>
      </div>
      <div className="review-foot">
        {!isApproved && !gate && showFooterHint && (
          <p id="approval-hint" className="approval-hint action-hint"><span className="marker-text">{approvalHint}</span></p>
        )}
        {isApproved ? (
          <div className="approval-actions">
            <button className="outline compact" type="button" disabled={!interact} onClick={onReopen}>
              {t("重新打开", "Reopen")}
            </button>
            {remaining > 0
              ? <button className="primary" type="button" disabled={!interact} onClick={next}><CheckCheck size={16}/>{t('下一待批页', 'Next pending page')}</button>
              : <button className="primary" type="button" disabled={!interact} onClick={onExport}>{t('导出整份作业', 'Export all pages')}</button>}
          </div>
        ) : !gate && (
          <>
            <button className="primary wide" type="button" id="confirm-teacher-page"
              onClick={() => confirmPage(remaining > 1)}
              aria-describedby={hintAtField ? 'teacher-score-hint' : showFooterHint ? 'approval-hint' : undefined}
              disabled={!interact || !ready}>
              <Check size={19}/>
              {remaining > 1 ? t('确认并批下一页', 'Confirm and continue') : t('确认本页', 'Confirm page')}
            </button>
            {remaining > 1 && <button type="button" className="tiny wide" disabled={!interact || !ready}
              onClick={() => confirmPage(false)}>{t('仅确认本页', 'Confirm this page only')}</button>}
          </>
        )}
      </div>
    </aside>
  );
}

export function Modal({
  name,
  onClose,
  children,
  wide = false,
}: {
  name: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.showModal();
    return () => {
      const box = el.getBoundingClientRect();
      el.close();
      if (box.width && window.matchMedia('(prefers-reduced-motion: no-preference)').matches) {
        // Animate only the paper edge. Closing releases the form, its focus and the backdrop immediately.
        const edge = document.createElement('div');
        edge.className = 'desk-dialog-edge';
        edge.inert = true;
        edge.setAttribute('aria-hidden', 'true');
        Object.assign(edge.style, {
          left: box.x + 'px',
          top: box.y + 'px',
          width: box.width + 'px',
          height: box.height + 'px',
        });
        document.body.append(edge);
        const motion = edge.getAnimations?.()[0];
        const remove = () => edge.remove();
        if (motion) void motion.finished.then(remove, remove);
        else remove();
      }
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'modal modal-wide' : 'modal'}
      aria-label={name}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-inner">
        <header>
          <h2>{name}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label={t("关闭", "Close")}>
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
