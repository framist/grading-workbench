import type { Mark, Region, ScoreSpot } from './provider-contract';
import type { InkSurface } from './inkSurface';

export const PAPER_WIDTH = 595.2756;
export const SCORE_TILT = -.085;
export const MIN_SCORE_SCALE = .6;
const sin = Math.sin(SCORE_TILT), cos = Math.cos(SCORE_TILT);
const intersects = (a: Region, b: Region) => a.x < b.x2 && a.x2 > b.x && a.y < b.y2 && a.y2 > b.y;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const inside = (v: unknown): v is number => finite(v) && v >= 0 && v <= 1;

// The renderer caps advance to this width for a fitted score. Include italic overhang,
// its underline and rotation, even if the teacher changes the grade to a half-point value.
export const scoreAdvance = (value: number) =>
  String(value).split('').reduce((sum, digit) => sum + (digit === '.' ? 8 : 14), 0);
function footprint(advance: number, scale: number) {
  const w = advance+6, h = 29;
  return {
    x: (-3*cos+3*sin)*scale, y: (w*sin-3*cos)*scale,
    x2: (w*cos-h*sin)*scale, y2: (-3*sin+h*cos)*scale,
  };
}
function maxAdvance(maximum: number) {
  return Math.max(scoreAdvance(maximum), scoreAdvance(maximum-.5));
}
export function scoreBounds(spot: ScoreSpot, value: number, height: number): Region {
  const box = footprint(scoreAdvance(value), spot.scale ?? 1);
  return {x:spot.x+box.x/PAPER_WIDTH, y:spot.y+box.y/height,
    x2:spot.x+box.x2/PAPER_WIDTH, y2:spot.y+box.y2/height};
}
export function validScoreSpot(spot: ScoreSpot, aspect: number, value: number) {
  if (!spot || !inside(spot.x) || !inside(spot.y)) return false;
  if (spot.scale === undefined) return spot.x <= .88 && spot.y <= .95;
  if (!finite(spot.scale) || spot.scale < MIN_SCORE_SCALE || spot.scale > 1 || !(aspect > 0)) return false;
  const height = PAPER_WIDTH*aspect, box = footprint(scoreAdvance(value),spot.scale);
  return spot.x+box.x/PAPER_WIDTH >= 0 && spot.y+box.y/height >= 0 &&
    spot.x+box.x2/PAPER_WIDTH <= 1 && spot.y+box.y2/height <= 1;
}

export interface ScorePaper {
  surface: InkSurface;
  marks: readonly Mark[];
}
export function fitScoreLocation(value: unknown, paper: ScorePaper | undefined, masks: readonly Region[],
  proposedMarks: Mark[], maximum: number, aspect: number): ScoreSpot | null {
  if (!paper || !value || typeof value !== 'object') return null;
  const field = value as Record<string, unknown>;
  const {kind,evidence,left,top,right,bottom} = field;
  if ((kind !== 'score-field' && kind !== 'blank-margin') ||
      typeof evidence !== 'string' || !evidence.trim() || evidence.length > 120 ||
      !inside(left) || !inside(top) || !inside(right) || !inside(bottom) || left >= right || top >= bottom ||
      right-left > .32 || bottom-top > .18) return null;
  const {surface} = paper;
  // A cached raster from another orientation cannot validate this proposal.
  if (Math.abs(surface.height-aspect*surface.width) > 1+aspect) return null;
  const region = {x:left, y:top, x2:right, y2:bottom};
  if (masks.some(m => intersects(region,m))) return null;
  const height = PAPER_WIDTH*aspect;
  if (/姓名|考号|学号|班级|准考证|考號|學號|班級|\b(?:name|id|candidate number)\b/iu.test(evidence)) return null;
  if (kind === 'blank-margin') {
    if (!(right <= .23 || left >= .77 || bottom <= .24 || top >= .76)) return null;
  } else {
    if (!/得分|评分|分数|总分|成绩|總分|成績|評分|分數|\b(?:scores?|grades?|marks?|points?)\b/iu.test(evidence)) return null;
    if (/分项|分項|小分|内容|內容|结构|結構|语法|語法|表达|表達|书写|書寫|量表|标准|標準|\b(?:criterion|rubric|grammar|content|structure|vocabulary|handwriting)\b/iu.test(evidence))
      return null;
    // A printed frame may surround the empty field. Ink well inside it can be an
    // existing score: do not squeeze a second score into the remainder.
    const padX = Math.min((right-left)/5,2.5/PAPER_WIDTH), padY = Math.min((bottom-top)/5,2.5/height);
    if (surface.coverage({x:left+padX, y:top+padY, x2:right-padX, y2:bottom-padY}) > .003) return null;
    const near = {x:Math.max(0,left-.025), y:Math.max(0,top-.02), x2:Math.min(1,right+.025), y2:Math.min(1,bottom+.02)};
    if (masks.some(m => intersects(near,m)) || surface.coverage(near) < .0005) return null;
  }
  const box = {x:Math.max(left*PAPER_WIDTH,4), y:Math.max(top*height,4),
    x2:Math.min(right*PAPER_WIDTH,PAPER_WIDTH-4), y2:Math.min(bottom*height,height-4)};
  const markRegions = [...paper.marks,...proposedMarks].flatMap(mark => {
    const geometry = {x:Math.min(mark.x,mark.x2)-2/PAPER_WIDTH, y:Math.min(mark.y,mark.y2)-3/height,
      x2:Math.max(mark.x,mark.x2)+2/PAPER_WIDTH, y2:Math.max(mark.y,mark.y2)+3/height};
    return mark.sourceBox ? [geometry,mark.sourceBox] : [geometry];
  });
  for (const scale of [1,.85,.72,MIN_SCORE_SCALE]) {
    const ink = footprint(maxAdvance(maximum),scale);
    const roomX = box.x2-box.x-(ink.x2-ink.x), roomY = box.y2-box.y-(ink.y2-ink.y);
    if (roomX < 0 || roomY < 0) continue;
    for (const fy of [.5,.25,.75,0,1]) for (const fx of [.5,.25,.75,0,1]) {
      const x = box.x+roomX*fx, y = box.y+roomY*fy;
      const bounds = {x:x/PAPER_WIDTH, y:y/height, x2:(x+ink.x2-ink.x)/PAPER_WIDTH, y2:(y+ink.y2-ink.y)/height};
      if (!markRegions.some(mark => intersects(mark,bounds)) && surface.coverage(bounds) < .0001)
        return {x:(x-ink.x)/PAPER_WIDTH,y:(y-ink.y)/height,scale};
    }
  }
  return null;
}
