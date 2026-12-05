import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {PDFDict, PDFName} from 'pdf-lib';

// Original 1240 × 1754 JPEG embedded in the published practice.pdf, page 2.
const rect = (l,t,r,b) => ({left:l/1240,top:t/1754,right:r/1240,bottom:b/1754});
export const labelFixture = {
  transcript: 'He had left three\npaper labels in a tray near the gate.',
  context: 'He had left three', quote: 'three', substitution: '3',
  edit: 'optional', reason: '可选数字格式：three 和 3 表达同一数量。',
  source: rect(925,1200,1034,1228),
  // Both blank regions have zero original pixels darker than luminance 161.
  // The identical above region fits 8 and 14 pt. At 18 pt its height clips the digit.
  above: {side:'above', ...rect(945,1168,992,1193), fontSize:8},
  below: {side:'below', ...rect(933,1232,956,1247), fontSize:6},
  'left-margin': {side:'left-margin', ...rect(32,1201,78,1224), fontSize:8},
  'right-margin': {side:'right-margin', ...rect(1151,1201,1197,1224), fontSize:8},
  // Close enough to belong to the source word, but overlaps 200 dark pixels on the next line.
  invalid: {side:'below', ...rect(939,1248,993,1265), fontSize:6},
  fontSizes: {small:8,large:14,tooBig:18},
};

function measure(offsets,width,height) {
  const sides=['above','below','left-margin','right-margin'];
  // Allow the word underline and a close side tick. Text elsewhere, including in either
  // outer margin, is measured separately. The two selected lettering zones are disjoint.
  const baseline = rect(922,1225,1038,1237);
  const sideTick = rect(1034,1200,1047,1228);
  const groups = {symbol:null,above:null,below:null,'left-margin':null,'right-margin':null,elsewhere:null,lettering:null};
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
  for (const i of offsets) {
    const px=i%width, py=Math.floor(i/width), x=(px+.5)/width, y=(py+.5)/height;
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
  return {width,height,total:offsets.length,symbolRuns,...groups};
}

export async function canvasLabelInk(locator) {
  const {red,width,height}=await locator.evaluate(canvas=>{
    const {width,height}=canvas;
    const pixels=canvas.getContext('2d').getImageData(0,0,width,height).data, red=[];
    for (let i=0; i<pixels.length; i+=4) {
      if (pixels[i+3]>=64 && pixels[i]>pixels[i+1]+50 && pixels[i]>pixels[i+2]+35) red.push(i/4);
    }
    return {red,width,height};
  });
  return measure(red,width,height);
}

export function pdfLabelInk(pdf,pageIndex=0) {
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
  return measure(red,width,height);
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
  if (expected==='legacy') return;
  assert.ok(['above','below','left-margin','right-margin'].includes(expected),'Unexpected label expectation');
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
