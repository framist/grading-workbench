import type { Mark, Region } from './provider-contract';
import type { Page, Point } from './types';
import { deletionCross, needsInkLayout, type InkPlacement } from './inkLayout.ts';
import { PAPER_WIDTH, scoreBounds, validScoreSpot } from './scorePlacement.ts';
import { pointOk, touchesPrivacyMask } from './model.ts';

export interface MoveTarget {
  kind: 'label' | 'mark' | 'stroke' | 'score';
  id: string;
  bounds: Region;
  fontSize?: number;
  attachedLabel?: Region;
}
export type MovePatch = Partial<Pick<Page, 'marks' | 'scoreSpot'>>;
type MoveResult = {patch: MovePatch} | {error: 'edge' | 'mask' | 'changed'};

function shift(r: Region, d: Point): Region {
  return {x:r.x+d.x, y:r.y+d.y, x2:r.x2+d.x, y2:r.y2+d.y};
}
function markBounds(m: Mark, h: number): Region {
  let x = Math.min(m.x,m.x2), y = Math.min(m.y,m.y2);
  let x2 = Math.max(m.x,m.x2), y2 = Math.max(m.y,m.y2);
  if (m.kind === 'strike') {
    const [a,b] = deletionCross(m,h);
    x=a.x/PAPER_WIDTH; x2=b.x/PAPER_WIDTH; y=a.y/h; y2=b.y/h;
  } else if (m.kind === 'caret') {
    x -= 2.25/PAPER_WIDTH; x2 += 2.25/PAPER_WIDTH; y -= .75/h; y2 += 3.5/h;
  } else if (m.kind === 'circle') {
    const cy = (y+y2)/2, radius = Math.max(6/h,(y2-y)/2);
    y = cy-radius; y2=cy+radius;
    const cx = (x+x2)/2, rx = Math.max(2/PAPER_WIDTH,(x2-x)/2);
    x=cx-rx; x2=cx+rx;
  } else if (m.kind === 'note') {
    // The handwritten note leans counterclockwise and may extend slightly beyond its frame.
    y -= (x2-x)*PAPER_WIDTH/h*.027;
    y2 = Math.max(y2,m.y+18/h);
    x2 += (y2-y)*h/PAPER_WIDTH*.027;
  }
  return {x:x-1/PAPER_WIDTH,y:y-1/h,x2:x2+1/PAPER_WIDTH,y2:y2+1/h};
}

export function moveTargets(page: Page, placements: ReadonlyMap<string,InkPlacement> | null,
  aspect: number, scoring: boolean, inkAspect = aspect): MoveTarget[] {
  const h = PAPER_WIDTH*aspect, inkHeight = PAPER_WIDTH*inkAspect;
  const targets: MoveTarget[] = [], labels: MoveTarget[] = [];
  for (const m of page.marks) {
    const ink = placements?.get(m.id);
    const label=ink?.label, r=label?.bounds;
    const labelBounds=r && {x:r.x/PAPER_WIDTH,y:r.y/inkHeight,x2:r.x2/PAPER_WIDTH,y2:r.y2/inkHeight};
    const sourceStroke=(!!m.sourceBox || Object.hasOwn(m,'labelLocation') || !!m.excerpt) &&
      (m.kind==='underline' || m.kind==='caret' || m.kind==='refine' || m.kind==='praise' || m.kind==='strike');
    if (ink ? ink.stroke.length > 0 : !needsInkLayout(m) && (m.kind !== 'note' || !!m.label.trim())) {
      const stroke=ink?.stroke;
      const bounds=stroke?.length ? {
        x:(Math.min(...stroke.map(q=>q.x))-1)/PAPER_WIDTH, y:(Math.min(...stroke.map(q=>q.y))-1)/inkHeight,
        x2:(Math.max(...stroke.map(q=>q.x))+1)/PAPER_WIDTH, y2:(Math.max(...stroke.map(q=>q.y))+1)/inkHeight,
      } : shift(markBounds(m,h),m.teacherStrokeOffset ?? {x:0,y:0});
      if (sourceStroke) targets.push({kind:'stroke',id:m.id,bounds});
      else targets.push({kind:'mark',id:m.id,bounds,attachedLabel:m.teacherLabel ? labelBounds : undefined});
    }
    if (label && labelBounds && m.label.trim()) {
      labels.push({kind:'label',id:m.id,fontSize:label.scale*10,bounds:labelBounds});
    }
  }
  if (scoring && page.scoreSpot && page.score!==null)
    targets.push({kind:'score',id:'',bounds:scoreBounds(page.scoreSpot,page.score,h)});
  return [...targets,...labels];
}

export function moveAnnotation(page: Page, target: MoveTarget, delta: Point, aspect: number): MoveResult {
  const area = shift(target.bounds,delta);
  const regions=target.attachedLabel ? [area,shift(target.attachedLabel,delta)] : [area];
  if (regions.some(r=>![r.x,r.y,r.x2,r.y2].every(pointOk))) return {error:'edge'};
  if (regions.some(r=>touchesPrivacyMask(r,page.privacyMasks))) return {error:'mask'};
  if (target.kind === 'score') {
    if (!page.scoreSpot || page.score===null) return {error:'changed'};
    const spot={...page.scoreSpot,x:page.scoreSpot.x+delta.x,y:page.scoreSpot.y+delta.y};
    return validScoreSpot(spot,aspect,page.score) ? {patch:{scoreSpot:spot}} : {error:'edge'};
  }
  const mark=page.marks.find(m=>m.id===target.id);
  if (!mark) return {error:'changed'};
  let moved: Mark;
  if (target.kind==='label' && target.fontSize && mark.label.trim()) {
    const origin = mark.teacherLabel ?? {x:(target.bounds.x+target.bounds.x2)/2,y:(target.bounds.y+target.bounds.y2)/2,fontSize:target.fontSize};
    moved={...mark,teacherLabel:{x:origin.x+delta.x,y:origin.y+delta.y,fontSize:origin.fontSize}};
  } else if (target.kind==='stroke') {
    const old=mark.teacherStrokeOffset ?? {x:0,y:0};
    const offset={x:old.x+delta.x,y:old.y+delta.y};
    if (Math.abs(offset.x)>1 || Math.abs(offset.y)>1) return {error:'edge'};
    moved={...mark,teacherStrokeOffset:offset};
  } else if (target.kind==='mark') {
    const endpoints=shift(mark,delta);
    if (![endpoints.x,endpoints.y,endpoints.x2,endpoints.y2].every(pointOk)) return {error:'edge'};
    moved={...mark,...endpoints};
    if (mark.teacherLabel) {
      const {x,y,fontSize}=mark.teacherLabel;
      if (!pointOk(x+delta.x) || !pointOk(y+delta.y)) return {error:'edge'};
      moved.teacherLabel={x:x+delta.x,y:y+delta.y,fontSize};
    }
  } else return {error:'changed'};
  return {patch:{marks:page.marks.map(m=>m.id===mark.id?moved:m)}};
}
