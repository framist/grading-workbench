import type { Mark, Region } from './provider-contract';
import type { Page, Point } from './types';
import { deletionCross, inkFont, layoutProofInk, needsInkLayout, PAPER_WIDTH, PROOF_FONT } from './inkLayout.ts';
import { drawPageComment } from './pageComment.ts';
import { scoreAdvance, SCORE_TILT } from './scorePlacement.ts';
import type { InkSurface } from './inkSurface.ts';
type Preview = (Region & Pick<Mark, 'id' | 'label' | 'kind'>) | (Point & { kind: 'score' });
export const INK = '#ab323b';
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
export function drawInk(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  p: Pick<Page, 'marks' | 'score' | 'scoreSpot' | 'privacyMasks'>,
  _maxScore: number,
  {
    preview = null,
    selected = null,
    hover = null,
    surface = null,
  }: { preview?: Preview | null; selected?: string | null; hover?: Point | null; surface?: InkSurface | null } = {},
) {
  const unit = width / 595.2756;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  const marks = preview?.kind && preview.kind !== 'score' ? [...p.marks, preview] : p.marks;
  ctx.font = PROOF_FONT;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const placements = surface && layoutProofInk(surface, marks, p, label => ctx.measureText(label));
  for (const m of marks) {
    if (m.kind === 'note' && !(m.label || m === preview)) continue;
    // Never paint optical edits against a stale or unavailable scan.
    if (!placements && needsInkLayout(m)) continue;
    const x = m.x * width,
      y = m.y * height,
      x2 = m.x2 * width,
      y2 = m.y2 * height;
    ctx.save();
    if (m.id === selected) {
      ctx.shadowColor = '#a9373d75';
      ctx.shadowBlur = 7 * unit;
    }
    if (m === preview) ctx.globalAlpha = 0.64;
    const placed = placements?.get(m.id);
    if (placed && surface) {
      ctx.scale(width / PAPER_WIDTH, height / (PAPER_WIDTH * surface.height / surface.width));
      if (placed.stroke.length) {
        ctx.lineWidth = 1.05;
        if (placed.dashed) ctx.setLineDash([2.3, 2.6]);
        ctx.beginPath();
        for (const [i,point] of placed.stroke.entries()) {
          if (i === 0 || (m.kind === 'strike' && i === 2)) ctx.moveTo(point.x, point.y);
          else ctx.lineTo(point.x, point.y);
        }
        ctx.stroke();
      }
      for (const letter of [placed.label, placed.tag]) {
        if (!letter) continue;
        ctx.save();
        ctx.translate(letter.x, letter.y);
        ctx.scale(letter.scale, letter.scale);
        ctx.fillText(letter.text, 0, 0);
        ctx.restore();
      }
    } else if (m.kind === 'circle') {
      const l = Math.min(x, x2),
        t = Math.min(y, y2),
        w = Math.abs(x2 - x),
        h = Math.abs(y2 - y);
      ctx.lineWidth = 1.38 * unit;
      ctx.beginPath();
      ctx.ellipse(
        l + w / 2,
        t + h / 2,
        Math.max(2 * unit, w / 2),
        Math.max(6 * unit, h / 2),
        -0.04,
        0.04,
        Math.PI * 2.07,
      );
      ctx.stroke();
    } else if (m.kind === 'comment') {
      ctx.translate(x, y);
      ctx.scale(unit, unit);
      const w = (x2 - x) / unit, h = (y2 - y) / unit;
      if (m === preview) {
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(0, 0, w, h);
      } else {
        drawPageComment(ctx, m.label, w, h);
      }
    } else if (m.kind === 'note') {
      const font = 14;
      ctx.translate(x, y);
      ctx.rotate(-0.026);
      ctx.scale(unit,unit);
      ctx.font = inkFont(font);
      ctx.textBaseline = 'top';
      const msg = m.label || '…',
        maxW = (x2 - x)/unit;
      let line = '',
        row = 0,
        maxRows = Math.max(1, Math.floor((y2 - y) / (unit * font * 1.28)));
      for (const c of msg) {
        const explicit = c === '\n';
        if (explicit || (line && ctx.measureText(line + c).width > maxW)) {
          if (row === maxRows - 1) {
            ctx.fillText(line + '…', 0, row * font * 1.28, maxW);
            line = '';
            break;
          }
          ctx.fillText(line, 0, row * font * 1.28, maxW);
          line = explicit ? '' : c;
          row++;
        } else line += c;
      }
      if (line && row < maxRows) ctx.fillText(line, 0, row * font * 1.28, maxW);
    } else if (m.kind === 'strike') {
      const [a,b,c,d] = deletionCross(m,height/unit);
      ctx.scale(unit,unit);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y);
      ctx.moveTo(c.x,c.y); ctx.lineTo(d.x,d.y);
      ctx.stroke();
    } else if (m.kind === 'underline') {
      ctx.lineWidth = 1.48 * unit;
      const bend = clamp(Math.abs(x2 - x) * 0.024, 0.6 * unit, 2.4 * unit);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(
        x + (x2 - x) * 0.28,
        y + (y2 - y) * 0.28 + bend,
        x + (x2 - x) * 0.67,
        y + (y2 - y) * 0.67 - bend,
        x2,
        y2,
      );
      ctx.stroke();
    }
    ctx.restore();
  }
  const score = preview?.kind === 'score' ? preview : p.scoreSpot;
  if (score && p.score !== null) {
    ctx.save();
    ctx.translate(score.x * width, score.y * height);
    const scale = 'scale' in score && typeof score.scale === 'number' ? score.scale : 1;
    ctx.scale(scale*unit, scale*unit);
    ctx.rotate(SCORE_TILT);
    ctx.font = inkFont(24,700);
    ctx.textBaseline = 'top';
    const n = String(p.score);
    const measured = ctx.measureText(n).width;
    const w = 'scale' in score ? Math.min(measured, scoreAdvance(p.score)) : measured;
    if ('scale' in score) ctx.fillText(n, 0, 0, w);
    else ctx.fillText(n, 0, 0);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(1, 23);
    ctx.quadraticCurveTo(w * 0.42, 25, w + 3, 21);
    ctx.stroke();
    ctx.restore();
  }
  if (hover) {
    const x = hover.x * width,
      y = hover.y * height;
    ctx.lineWidth = 1 * unit;
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(x - 6 * unit, y);
    ctx.lineTo(x + 6 * unit, y);
    ctx.moveTo(x, y - 6 * unit);
    ctx.lineTo(x, y + 6 * unit);
    ctx.stroke();
  }
  ctx.restore();
  return placements;
}
