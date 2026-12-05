import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {PDFDict, PDFName} from 'pdf-lib';

// The outlined score field on the published practice sheet. Inspect the full header around
// it so a score just outside a border cannot pass a crop-only assertion.
export const practiceScoreField = {
  kind: 'score-field', evidence: '得分 / 25', left: .82, top: .038, right: .923, bottom: .0735,
};

function headerInk(mask, width, height) {
  let count = 0, left = width, top = height, right = 0, bottom = 0;
  for (let y = 0; y < Math.ceil(height * .12); y++) {
    for (let x = Math.floor(width * .72); x < width; x++) {
      if (mask[y * width + x] < 64) continue;
      count++;
      left = Math.min(left,x); top = Math.min(top,y);
      right = Math.max(right,x); bottom = Math.max(bottom,y);
    }
  }
  if (!count) return null;
  return {count, left:left/width, top:top/height, right:(right+1)/width, bottom:(bottom+1)/height};
}

export async function canvasScoreInk(canvas) {
  const pixels = await canvas.evaluate(canvas => {
    const {width,height} = canvas;
    const rgba = canvas.getContext('2d').getImageData(0,0,width,Math.ceil(height*.12)).data;
    const mask = new Uint8Array(rgba.length/4);
    for (let i=0; i<mask.length; i++) {
      const at = i*4;
      if (rgba[at] > rgba[at+1]+50 && rgba[at] > rgba[at+2]+35) mask[i] = rgba[at+3];
    }
    return {width,height,mask:Array.from(mask)};
  });
  return headerInk(pixels.mask,pixels.width,pixels.height);
}

export function pdfScoreInk(pdf) {
  const objects = pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject'), PDFDict);
  const layer = objects.entries().map(([,ref])=>pdf.context.lookup(ref))
    .find(image => image.dict.has(PDFName.of('SMask')));
  assert.ok(layer, 'Expected a separate transparent paper overlay');
  const mask = layer.dict.lookup(PDFName.of('SMask'));
  const width = mask.dict.lookup(PDFName.of('Width')).asNumber();
  const height = mask.dict.lookup(PDFName.of('Height')).asNumber();
  const alpha = inflateSync(mask.contents);
  assert.equal(alpha.length,width*height);
  return headerInk(alpha,width,height);
}

export function assertFitsScoreField(ink, surface) {
  assert.ok(ink && ink.count > 12, surface + ' must contain a visible score');
  assert.ok(ink.left >= practiceScoreField.left-.001 && ink.top >= practiceScoreField.top-.001 &&
    ink.right <= practiceScoreField.right+.001 && ink.bottom <= practiceScoreField.bottom+.001,
    surface + ' must keep all the score ink inside the printed field: ' + JSON.stringify(ink));
}
