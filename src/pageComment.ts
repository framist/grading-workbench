import { inkFont } from './inkLayout.ts';

// Work in reference-page points so the line breaks survive zoom and PDF export.
function wrapComment(text: string, width: number, measure: (text: string) => number) {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    // Keep opening quotes with the following character and closing punctuation
    // with the preceding character when a Chinese comment wraps.
    for (const token of paragraph.match(/\s+|[“‘「《（]*(?:[\p{Script=Latin}\p{Number}'’-]+|\S)[，。！？、：；”’」》）]*/gu) ?? []) {
      if (line && measure(line + token) > width) {
        lines.push(line.trimEnd());
        line = '';
      }
      if (!line && !token.trim()) continue;
      if (measure(token) <= width) {
        line += token;
      } else {
        for (const glyph of token) {
          if (line && measure(line + glyph) > width) {
            lines.push(line);
            line = '';
          }
          line += glyph;
        }
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export function drawPageComment(ctx: CanvasRenderingContext2D, text: string, width: number, height: number) {
  if (!text.trim() || width <= 0 || height <= 0) return;
  ctx.font = inkFont(13);
  ctx.textBaseline = 'middle';
  const measure = (s: string) => ctx.measureText(s).width;
  const lineHeight = 17;
  const linesAt = (scale: number) => wrapComment(text.trim(), width / scale - 2, measure);
  let scale = 1, lines = linesAt(scale);
  if (lines.length * lineHeight > height || lines.some(line => measure(line) + 2 > width)) {
    let low = 0, high = 1;
    for (let step = 0; step < 12; step++) {
      const mid = (low + high) / 2, trial = linesAt(mid);
      if (trial.length * lineHeight * mid <= height && trial.every(line => (measure(line) + 2) * mid <= width)) low = mid;
      else high = mid;
    }
    scale = low;
    if (!scale) return;
    lines = linesAt(scale);
  }
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  ctx.scale(scale, scale);
  lines.forEach((line, i) => ctx.fillText(line, 1, (i + .5) * lineHeight));
}
