import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {PDFDict, PDFName} from 'pdf-lib';

// Measured on the 1860 × 2631 JPEG embedded in practice.pdf, page 2.
const rect = (l,t,r,b) => ({left:l/1860,top:t/2631,right:r/1860,bottom:b/2631});
export const practiceWords = {
  bring: rect(589,1228,748,1297),
  water: rect(1137,1241,1311,1285),
  had: rect(1187,1787,1305,1839),
  left: rect(1343,1789,1439,1839),
  three: rect(1469,1792,1627,1839),
};
export const labelFixture = {
  transcript: 'He had left three\npaper labels in a tray near the gate.',
  context: 'He had left three', quote: 'three', substitution: '3',
  edit: 'optional', reason: '可选数字格式：three 和 3 表达同一数量。',
  source: practiceWords.three,
  // Center the model's single-digit correction inside the original handwritten word.
  inline: {side:'inline', ...rect(1495,1794,1534,1828), fontSize:8},
  // Both blank regions have zero original pixels darker than luminance 161.
  // The identical above region fits 8 and 14 pt. A full 18 pt digit extends beyond it.
  above: {side:'above', ...rect(1512,1746,1583,1784), fontSize:8},
  below: {side:'below', ...rect(1547,1852,1585,1880), fontSize:8},
  'left-margin': {side:'left-margin', ...rect(48,1795,117,1830), fontSize:8},
  'right-margin': {side:'right-margin', ...rect(1727,1795,1796,1830), fontSize:8},
  // A valid destination crossing 283 dark source pixels on the next line.
  invalid: {side:'below', ...rect(1478,1857,1512,1884), fontSize:8},
  fontSizes: {small:8,large:14,tooBig:18},
};

function regionBox(region) {
  if (region===undefined) return {left:0,top:0,right:1,bottom:1};
  if (region==='upper') return {left:0,top:0,right:1,bottom:.6};
  if (region==='lower') return {left:0,top:.6,right:1,bottom:1};
  const {left=region?.x,top=region?.y,right=region?.x2,bottom=region?.y2}=region ?? {};
  assert.ok([left,top,right,bottom].every(v=>Number.isFinite(v) && v>=0 && v<=1) &&
    left<right && top<bottom,'Expected a normalized whole-page rectangle');
  return {left,top,right,bottom};
}

// Hash the classified red pixels' exact offsets and values on the same surface:
// RGBA for a canvas, alpha for the PDF ink mask. Cross-surface checks use normalized geometry.
function measure(offsets,width,height,region,values) {
  const sides=['inline','above','below','left-margin','right-margin'];
  // Allow the word underline and a close side tick. Text elsewhere, including in either
  // outer margin, is measured separately. The two selected lettering zones are disjoint.
  const baseline = rect(1464,1832,1633,1850);
  const sideTick = rect(1627,1792,1647,1839);
  const groups = {bounds:null,symbol:null,inline:null,above:null,below:null,'left-margin':null,'right-margin':null,elsewhere:null,lettering:null};
  const roi=regionBox(region), samples=Buffer.alloc(offsets.length*8);
  let total=0;
  const columns = new Set();
  const inside = (x,y,r) => x>=r.left && x<r.right && y>=r.top && y<r.bottom;
  function add(key,px,py) {
    const left=px/width, right=(px+1)/width, top=py/height, bottom=(py+1)/height;
    const box=groups[key];
    if (!box) groups[key]={count:1,left,right,top,bottom};
    else {
      box.count++;
      box.left=Math.min(box.left,left); box.right=Math.max(box.right,right);
      box.top=Math.min(box.top,top); box.bottom=Math.max(box.bottom,bottom);
    }
  }
  for (const [index,i] of offsets.entries()) {
    const px=i%width, py=Math.floor(i/width), x=(px+.5)/width, y=(py+.5)/height;
    if (!inside(x,y,roi)) continue;
    add('bounds',px,py);
    samples.writeUInt32LE(i,total*8);
    samples.writeUInt32LE(values[index],total*8+4);
    total++;
    const side=sides.find(name=>inside(x,y,labelFixture[name]));
    if (side) add(side,px,py);
    else if (inside(x,y,baseline) || inside(x,y,sideTick)) {
      add('symbol',px,py);
      columns.add(px);
      continue;
    } else add('elsewhere',px,py);
    add('lettering',px,py);
  }
  const occupied=[...columns].sort((a,b)=>a-b);
  const symbolRuns=occupied.filter((x,i)=>i===0 || x>occupied[i-1]+1).length;
  const redHash=createHash('sha256').update(width+'x'+height+';').update(samples.subarray(0,total*8)).digest('hex');
  return {width,height,total,redHash,symbolRuns,...groups};
}

export async function canvasLabelInk(locator,region) {
  const {red,rgba,width,height}=await locator.evaluate(canvas=>{
    const {width,height}=canvas;
    const pixels=canvas.getContext('2d').getImageData(0,0,width,height).data, red=[], rgba=[];
    for (let i=0; i<pixels.length; i+=4) {
      if (pixels[i+3]>=64 && pixels[i]>pixels[i+1]+50 && pixels[i]>pixels[i+2]+35) {
        red.push(i/4);
        rgba.push(((pixels[i]<<24) | (pixels[i+1]<<16) | (pixels[i+2]<<8) | pixels[i+3])>>>0);
      }
    }
    return {red,rgba,width,height};
  });
  return measure(red,width,height,region,rgba);
}

export function pdfLabelInk(pdf,pageIndex=0,region) {
  const images=pdf.getPage(pageIndex).node.Resources().lookup(PDFName.of('XObject'),PDFDict);
  const overlays=images.entries().map(([,ref])=>pdf.context.lookup(ref))
    .filter(image=>image.dict.has(PDFName.of('SMask')));
  assert.equal(overlays.length,1,'The synthetic page should contain one transparent ink overlay');
  const mask=overlays[0].dict.lookup(PDFName.of('SMask'));
  const width=mask.dict.lookup(PDFName.of('Width')).asNumber();
  const height=mask.dict.lookup(PDFName.of('Height')).asNumber();
  const alpha=inflateSync(mask.contents);
  assert.equal(alpha.length,width*height);
  const red=[];
  for (let i=0; i<alpha.length; i++) if (alpha[i]>=64) red.push(i);
  return measure(red,width,height,region,red.map(i=>alpha[i]));
}

// Independent visible-ink check against the unannotated canvas, in the overlay's raster.
export async function canvasInkOverDark(paperInk,region) {
  return paperInk.evaluate((ink,r)=>{
    const original=ink.closest('.paper')?.querySelector('canvas.paper-image');
    if (!original?.width || !ink.width) throw new Error('The rendered original and its paper ink overlay are required');
    const {width,height}=ink;
    const x=Math.ceil(r.left*width-.5), y=Math.ceil(r.top*height-.5);
    const w=Math.ceil(r.right*width-.5)-x, h=Math.ceil(r.bottom*height-.5)-y;
    if (w<1 || h<1) throw new Error('The selected rectangle must contain a raster pixel');
    const ctx=new OffscreenCanvas(w,h).getContext('2d');
    ctx.drawImage(original,-x,-y,width,height);
    const source=ctx.getImageData(0,0,w,h).data, overlay=ink.getContext('2d').getImageData(x,y,w,h).data;
    let redPixels=0, collisions=0;
    for (let i=0; i<overlay.length; i+=4) {
      if (overlay[i+3]<64 || overlay[i]<=overlay[i+1]+50 || overlay[i]<=overlay[i+2]+35) continue;
      redPixels++;
      if (.299*source[i]+.587*source[i+1]+.114*source[i+2]<161) collisions++;
    }
    return {redPixels,collisions,passed:collisions===0};
  },regionBox(region));
}

export function assertLabelInk(ink,expected,caption='Page') {
  if (expected==='empty') {
    assert.equal(ink.total,0,caption+' should contain no red ink');
    return;
  }
  assert.ok(ink.symbol?.count>=3,caption+' should show the source-word mark');
  assert.ok(ink.symbolRuns>=2,caption+' should preserve the breaks in the optional suggestion underline');
  if (expected==='symbol') {
    assert.equal(ink.lettering,null,caption+' should contain only the source mark');
    return;
  }
  assert.ok(ink.lettering?.count>=5 && ink.lettering.bottom-ink.lettering.top>.0018,
    caption+' should show visible lettering in addition to the source mark');
  if (expected==='legacy' || expected==='direct') return;
  assert.ok(['inline','above','below','left-margin','right-margin'].includes(expected),'Unexpected label expectation');
  assert.equal(ink.elsewhere,null,caption+' has additional ink outside the offered regions and source mark');
  assert.deepEqual(ink[expected],ink.lettering,caption+' should keep every letter pixel inside the chosen region');
}

export function assertSameLabelInk(first,second,caption='Preview and PDF') {
  for (const key of ['symbol','lettering']) {
    const a=first[key], b=second[key];
    assert.equal(!!a,!!b,caption+' disagree on visible '+key);
    if (a && b) for (const edge of ['left','right','top','bottom']) {
      const rasterSize=(ink)=>edge==='left' || edge==='right' ? ink.width : ink.height;
      const tolerance=2/Math.min(rasterSize(first),rasterSize(second));
      assert.ok(Math.abs(a[edge]-b[edge])<=tolerance,
        caption+' disagree on '+key+' '+edge+': '+a[edge]+' vs '+b[edge]);
    }
  }
}

// Use the same glyph on the same kind of surface as an independent size reference.
// Bounds include any lettering extending outside the nominated rectangle.
export function verifyCenteredGlyph(ink,location,referenceInk,referenceFontSize,caption='Requested label') {
  const box=regionBox(location), glyph=ink.lettering, ref=referenceInk.lettering;
  assert.ok(glyph && ref && location.fontSize>0 && referenceFontSize>0,caption+' requires two visible glyph samples');
  const scale=location.fontSize/referenceFontSize;
  for (const [start,end,pixels] of [['left','right','width'],['top','bottom','height']]) {
    const center=(glyph[start]+glyph[end])/2, expected=(box[start]+box[end])/2;
    assert.ok(Math.abs(center-expected)*ink[pixels]<=2,caption+' glyph centre differs on '+pixels);
    const target=(ref[end]-ref[start])*scale, actual=glyph[end]-glyph[start];
    const tolerance=2/ink[pixels]+scale/referenceInk[pixels];
    assert.ok(Math.abs(actual-target)<=tolerance,caption+' glyph size differs on '+pixels);
  }
}
