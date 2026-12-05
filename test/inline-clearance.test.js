import test from 'node:test';
import assert from 'node:assert/strict';
import {layoutProofInk, PAPER_WIDTH} from '../src/inkLayout.ts';

const source = {x:.40,y:.48,x2:.50,y2:.505};
const mark = {id:'word',kind:'underline',excerpt:'walk',label:'walked',sourceBox:source,
  x:source.x,x2:source.x2,y:source.y2,y2:source.y2};
const page = {score:null,scoreSpot:null};
const metrics = {actualBoundingBoxLeft:1,actualBoundingBoxRight:25,actualBoundingBoxAscent:7,actualBoundingBoxDescent:2};

// A ruled row with editable density. Thin proof strokes and the outer margins are clear.
function sheet(density, sourceDensity=.25) {
  return {width:600,height:800,coverage(r) {
    if (r.x2<=.1 || r.x>=.9 || (r.y2-r.y)*800<4.5) return 0;
    if (r === source) return sourceDensity;
    return density(r);
  }};
}
function layout(surface, marks=[mark], state=page) {
  return layoutProofInk(surface,marks,state,()=>metrics).get(mark.id);
}
function pageBounds(label) {
  const b=label.bounds, height=PAPER_WIDTH*800/600;
  return {x:b.x/PAPER_WIDTH,x2:b.x2/PAPER_WIDTH,y:b.y/height,y2:b.y2/height};
}
const overlaps = (a,b) => a.x < b.x2 && a.x2 > b.x && a.y < b.y2 && a.y2 > b.y;

test('a clear nearby place takes precedence, then a lightly inked place in the verified word row',()=>{
  const clear=layout(sheet(()=>0)), ruled=layout(sheet(()=>.06));
  assert.equal(clear.labelSide,'above');
  assert.equal(ruled.labelSide,'inline');
  const b=pageBounds(ruled.label);
  assert.ok((b.x+b.x2)/2>=source.x && (b.x+b.x2)/2<=source.x2);
  assert.ok(b.y2>=source.y && b.y2<source.y2);
  assert.ok(ruled.stroke.length>0);
});

test('crowded lettering, an unverified source or a redaction cannot acquire a local overlap',()=>{
  const crowded=sheet(()=>.5);
  assert.equal(layout(crowded).inMargin,true);
  // Total coverage below the cutoff can still conceal the first letters.
  const patchy=sheet(r=>(r.x2-r.x)*PAPER_WIDTH<20?.22:.11);
  assert.equal(layout(patchy).inMargin,true);
  assert.equal(layout(sheet(()=>.06),[{...mark,excerpt:''}]).inMargin,true);
  const blankAnchor=sheet(()=>.06,0);
  assert.equal(layout(blankAnchor).inMargin,true);
  assert.equal(layout(sheet(()=>.06),[mark],{...page,privacyMasks:[source]}).label,null);
});

test('same-row overlap leaves neighbouring annotations clear and keeps inserted text tied to its gap',()=>{
  const surface=sheet(()=>.05);
  const occupied=pageBounds(layout(surface).label);
  const note={id:'teacher',kind:'note',label:'teacher',...occupied};
  const relocated=layout(surface,[mark,note]);
  assert.ok(relocated.label && !overlaps(pageBounds(relocated.label),occupied));
  const caret={...mark,kind:'caret',label:'to',x:source.x-.008,x2:source.x-.008};
  const insertion=layout(surface,[caret]);
  assert.equal(insertion.labelSide,'inline');
  const b=pageBounds(insertion.label);
  assert.ok(Math.abs((b.x+b.x2)/2-caret.x) <= b.x2-b.x);
});
