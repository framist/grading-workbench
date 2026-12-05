import assert from 'node:assert/strict';
import test from 'node:test';
import { createInkSurface } from '../src/inkSurface.ts';
import { hitInkText, layoutProofInk, PAPER_WIDTH } from '../src/inkLayout.ts';

const box = (x, y, x2, y2) => ({ x, y, x2, y2 });
const metrics = text => ({
  actualBoundingBoxLeft: 1, actualBoundingBoxRight: 5 * text.length,
  actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 3,
});
const mark = (id, target, kind='underline', label='walked') => ({
  ...target, y:target.y2, sourceBox:target, id, kind, label, note:'', excerpt:'walk',
});
const page = (...marks) => ({ marks, score:null, scoreSpot:null });
function layout(surface,page) {
  return layoutProofInk(surface, page.marks, page, metrics);
}
function raster(rectangles = [], shadow = false) {
  const width = 600, height = 800;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dark = rectangles.some(r => x >= r.x*width && x < r.x2*width && y >= r.y*height && y < r.y2*height);
      const shade = dark ? 32 : shadow && y >= height*.6 ? 131 : 244;
      const i = (y*width+x)*4;
      data[i] = data[i+1] = data[i+2] = shade;
      data[i+3] = 255;
    }
  }
  return createInkSurface({ data, width, height });
}
const overlap = (a, b) => a.x < b.x2 && a.x2 > b.x && a.y < b.y2 && a.y2 > b.y;
function paperToPage(r, surface) {
  const height = PAPER_WIDTH*surface.height/surface.width;
  return box(r.x/PAPER_WIDTH, r.y/height, r.x2/PAPER_WIDTH, r.y2/height);
}

test('a replacement stays above or beside the word and clears both the original and its neighboring line', () => {
  const word=box(.32,.32,.38,.35), next=box(.27,.352,.42,.38);
  const surface=raster([word,next]);
  const m=mark('replace',word);
  const {stroke,label}=layout(surface,page(m)).get(m.id);
  assert.ok(stroke.length && label);
  assert.equal(label.scale,1);
  const larger = {...m,localLabelFontSize:24};
  assert.equal(layout(surface,page(larger)).get(m.id).label.scale,2.4);
  const bounds=paperToPage(label.bounds, surface);
  assert.equal(surface.coverage(bounds),0);
  assert.ok(!overlap(bounds,word) && !overlap(bounds,next) && bounds.y2<=word.y2);
  const legacy={...m,sourceBox:undefined};
  const old=layout(surface,page(legacy)).get(m.id);
  assert.ok(old.stroke.length);
  if (old.label) assert.equal(surface.coverage(paperToPage(old.label.bounds,surface)),0);
});

function assertCross(stroke, mark) {
  const [a,b,c,d] = stroke;
  assert.equal(stroke.length,4);
  assert.deepEqual(c,{x:a.x,y:b.y});
  assert.deepEqual(d,{x:b.x,y:a.y});
  assert.ok(a.x<b.x && a.y<b.y);
  assert.ok(Math.abs((a.x+b.x)/2-(mark.x+mark.x2)/2*PAPER_WIDTH)<1e-8);
  assert.ok(Math.abs((a.y+b.y)/2-(mark.y+mark.y2)/2*(PAPER_WIDTH*800/600))<1e-8);
}

test('caret keeps the exact gap x; optional improvements use dashes and deletions use a centered cross', () => {
  const word=box(.32,.32,.38,.35), surface=raster([word]);
  const caret={...mark('insert',word,'caret','to'), x:.40,x2:.40};
  const inserted=layout(surface,page(caret)).get(caret.id);
  assert.equal(inserted.stroke.length,3);
  assert.equal(inserted.stroke[1].x,.40*PAPER_WIDTH);
  assert.ok(inserted.stroke[1].y < inserted.stroke[0].y);
  const optional=mark('refine',word,'refine');
  assert.equal(layout(surface,page(optional)).get(optional.id).dashed,true);
  const midpoint = (word.y + word.y2) / 2;
  const deletion={...mark('delete',word,'strike',''),y:midpoint,y2:midpoint};
  const removed=layout(surface,page(deletion)).get(deletion.id);
  assertCross(removed.stroke,deletion);
  assert.equal(removed.label,null);
});

test('manual strokes retain the teacher’s precise endpoints; dense pages never receive replacement text', () => {
  const source=box(.3,.4,.35,.42), base=mark('teacher',source,'refine');
  const manual={...base, sourceBox:undefined, excerpt:'', y:.39};
  const placed=layout(raster(), page(manual)).get(manual.id);
  assert.deepEqual(placed.stroke,[{x:manual.x*PAPER_WIDTH,y:manual.y*(PAPER_WIDTH*800/600)},
    {x:manual.x2*PAPER_WIDTH,y:manual.y2*(PAPER_WIDTH*800/600)}]);
  const dense=layout(raster([box(0,0,1,1)]),page(base)).get(base.id);
  assert.equal(dense.label,null);
  assert.deepEqual(dense.stroke,[]);
});

test('nearby labels cannot overlap each other, score and manual notes reserve their own space, and a later page starts fresh', () => {
  const a = mark('a', box(.34,.4,.39,.43));
  const b = mark('b', box(.40,.4,.45,.43));
  const surface = raster();
  const one = layout(surface, page(a)).get('a');
  const laid = layout(surface, page(a,b));
  assert.ok(laid.get('a').label && laid.get('b').label);
  assert.equal(overlap(laid.get('a').label.bounds, laid.get('b').label.bounds), false);
  const note = { ...paperToPage(one.label.bounds,surface), id:'note', kind:'note', label:'teacher', note:'', excerpt:'' };
  const withNote = layout(surface, page(a,note)).get('a');
  assert.ok(!withNote.label || !overlap(withNote.label.bounds, one.label.bounds));
  const scoreSpot = { x: note.x, y: note.y };
  const withScore = layout(surface, { ...page(a), score: 25, scoreSpot }).get('a');
  assert.ok(!withScore.label || !overlap(withScore.label.bounds, one.label.bounds));
  assert.deepEqual(layout(surface, { ...page(a), scoreSpot }).get('a'), one);
  assert.deepEqual(layout(surface, page(a)).get('a'), one);
});

test('a dense single line uses its own margin; crowded shared lines require a matching number by each word', () => {
  const first = mark('one', box(.3,.42,.39,.44), 'underline','longer');
  const second = mark('two', box(.61,.42,.69,.44), 'refine','better');
  // Outside the two margins the line only admits thin strokes and (optionally) small digits.
  function crowded(allowDigits) {
    return { width:600, height:800, coverage(r) {
      if (r.x2 <= .1 || r.x >= .9 || (r.y2-r.y)*800 < 2) return 0;
      return allowDigits && (r.x2-r.x)*600 < 7 ? 0 : 1;
    }};
  }
  const single = layout(crowded(true), page(first)).get(first.id);
  assert.equal(single.inMargin,true);
  assert.equal(single.label.text,'longer');
  assert.equal(single.tag,undefined);
  const paired = layout(crowded(true), page(first,second));
  for (const [i, entry] of [first,second].entries()) {
    const location = paired.get(entry.id);
    assert.ok(location.stroke.length);
    assert.equal(location.tag.text,String(i+1));
    assert.equal(location.label.text,(i+1)+'. '+entry.label);
    assert.equal(location.inMargin,true);
    for (const text of [location.label, location.tag]) {
      const r = paperToPage(text.bounds, crowded(true));
      assert.equal(hitInkText(paired,crowded(true),{x:(r.x+r.x2)/2,y:(r.y+r.y2)/2}),entry.id);
    }
  }
  assert.equal(hitInkText(paired,crowded(true),{x:.5,y:.1}),null);
  const moved = layout(crowded(true),page({...first,teacherLabel:{x:.25,y:.52,fontSize:10}},second)).get(first.id);
  assert.equal(moved.label.text,paired.get(first.id).label.text);
  assert.deepEqual(moved.tag,paired.get(first.id).tag);
  const blocked = layout(crowded(false), page(first,second));
  for (const [i,entry] of [first,second].entries()) {
    const p = blocked.get(entry.id);
    assert.equal(p.label,null);
    assert.equal(p.tag.text,'['+(i+1)+']');
    assert.equal(p.reference.number,i+1);
    assert.ok(p.stroke.length);
  }
});

test('dark local paper remains available in a shadow while pencil strokes and page borders remain occupied', () => {
  const originalWord = box(.55,.72,.59,.75);
  const surface = raster([originalWord, box(0,0,.013,1)], true);
  assert.ok(surface.coverage(box(.55,.725,.585,.745)) > .7);
  assert.equal(surface.coverage(box(.60,.72,.68,.75)), 0);
  assert.ok(surface.coverage(box(.001,.4,.008,.5)) > .8);
  for (const nearEdge of [box(.001,.001,.018,.013),box(.982,.985,.999,.999)]) {
    const placed = layout(surface, page(mark('edge',nearEdge))).get('edge');
    if (placed.label) {
      const b = paperToPage(placed.label.bounds,surface);
      assert.ok(b.x>=0 && b.x2<=1 && b.y>=0 && b.y2<=1);
    }
  }
});

test('optical maps are scoped to the source PDF, page and combined rotation across export and preview', async (t) => {
  const { getInkSurface } = await import('../src/inkSurface.ts');
  const draws = [];
  // Two source pages in one PDF. Mimic the rotated viewport's raster, including a dark left/right margin.
  const doc = {
    numPages: 2,
    async getPage(pageNumber) {
      return {
        getViewport({scale, rotation}) {
          const landscape = rotation % 180 !== 0;
          return { width: (landscape ? 40 : 24)*scale, height: (landscape ? 24 : 40)*scale, rotation };
        },
        render({canvas, viewport}) {
          draws.push([pageNumber,viewport.rotation]);
          canvas.darkOnLeft = (pageNumber === 1) === (viewport.rotation === 0);
          return {promise: Promise.resolve()};
        },
      };
    },
  };
  const previous = globalThis.document;
  globalThis.document = {
    createElement() {
      return {
        width: 0, height: 0, darkOnLeft: false,
        getContext() {
          return {getImageData: () => {
            const {width,height,darkOnLeft} = this;
            const data = new Uint8ClampedArray(width*height*4).fill(255);
            for (let y = 0; y < height; y++) {
              for (let x = 0; x < width; x++) {
                if ((darkOnLeft && x < width*.1) || (!darkOnLeft && x > width*.9)) {
                  const i = (y*width+x)*4;
                  data[i] = data[i+1] = data[i+2] = 23;
                }
              }
            }
            return {width,height,data};
          }};
        },
      };
    },
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const p = {sourceIndex:0, angle:0, meta:{rotate:0}};
  const [first, duplicate] = await Promise.all([getInkSurface(doc,p),getInkSurface(doc,p)]);
  const second = await getInkSurface(doc,{...p,sourceIndex:1});
  const rotated = await getInkSurface(doc,{...p,angle:270,meta:{rotate:180}});
  assert.deepEqual(draws, [[1,0],[2,0],[1,90]]);
  assert.equal(duplicate, first);
  assert.ok(first.coverage(box(.01,.2,.05,.3)) > .99);
  assert.equal(second.coverage(box(.01,.2,.05,.3)), 0);
  assert.ok(rotated.width > rotated.height && rotated.coverage(box(.95,.2,.97,.3)) > .99);
  assert.equal(await getInkSurface(doc,p), first);
});

const proofWord = box(.39,.40,.50,.425);
const nomination = (side, r, fontSize=10) => ({ ...r, side, fontSize });
const nominated = (where, id='model') => ({ ...mark(id,proofWord,'underline','walked'), labelLocation:where });
const aboveWord = nomination('above',box(.405,.369,.49,.394));
const belowWord = nomination('below',box(.405,.432,.49,.457));

test('the same word follows only the nominated side and exact font size, with every painted extent inside its rectangle', () => {
  const surface = raster([proofWord]);
  for (const where of [aboveWord, belowWord,
    nomination('left-margin',box(.035,.399,.14,.425)),
    nomination('right-margin',box(.84,.399,.95,.425))]) {
    for (const fontSize of [6,8.5,10,14]) {
      const p = page(nominated({...where,fontSize}));
      const placed = layout(surface,p).get('model');
      assert.equal(placed.labelSide,where.side);
      assert.equal(placed.label.scale,fontSize/10);
      const b = paperToPage(placed.label.bounds,surface);
      assert.ok(b.x>=where.x && b.x2<=where.x2 && b.y>=where.y && b.y2<=where.y2);
      assert.ok(Math.abs((b.x+b.x2)/2-(where.x+where.x2)/2)<1e-8);
      assert.ok(Math.abs((b.y+b.y2)/2-(where.y+where.y2)/2)<1e-8);
      assert.equal(surface.coverage(b),0);
      assert.equal(hitInkText(new Map([['model',placed]]),surface,{x:(b.x+b.x2)/2,y:(b.y+b.y2)/2}),'model');
    }
  }
  const largest = nomination('above',box(.385,.350,.505,.392),18);
  assert.equal(layout(surface,page(nominated(largest))).get('model').label.scale,1.8);
});

test('AI writes at its supplied centre and font despite ink, intervening rows, tiny boxes and other marks', () => {
  const note = {...belowWord,kind:'note',label:'teacher',id:'note',note:'',excerpt:''};
  const other = {...mark('other',box(.39,.46,.50,.49),'strike',''), y:.475,y2:.475};
  const cases = [belowWord, {...belowWord,side:'above'}, {...belowWord,y:.64,y2:.66},
    {...belowWord,x:.445,x2:.446,fontSize:18}, {...belowWord,x:.001,x2:.002}];
  for (const where of cases) {
    const queries = [];
    const surface = {width:600,height:800,coverage(r){queries.push(r);return 1;}};
    const m = nominated(where);
    const p = {...page(m,note,other),score:24.5,scoreSpot:{x:.43,y:.438}};
    const placed = layout(surface,p).get(m.id);
    assert.deepEqual(queries,[proofWord]); // Never consult the target region for collisions.
    assert.equal(placed.label.text,'walked');
    assert.equal(placed.label.scale,where.fontSize/10);
    assert.equal(placed.labelSide,where.side);
    const b = paperToPage(placed.label.bounds,surface);
    assert.ok(Math.abs((b.x+b.x2-where.x-where.x2)/2)<1e-8);
    assert.ok(Math.abs((b.y+b.y2-where.y-where.y2)/2)<1e-8);
    assert.deepEqual(placed.stroke,[{x:m.x*PAPER_WIDTH,y:m.y*(PAPER_WIDTH*800/600)},
      {x:m.x2*PAPER_WIDTH,y:m.y2*(PAPER_WIDTH*800/600)}]);
  }
});

test('AI omits missing or malformed positions, blank sources and redactions in the source, requested or actual glyph area', () => {
  const sheet = raster([proofWord]);
  const tiny = {...belowWord,x:.44,x2:.441,fontSize:18};
  const unsafe = [
    [sheet,page(nominated(null))],
    [sheet,page(nominated({...belowWord,x:-.02}))],
    [sheet,page(nominated({...belowWord,fontSize:5.9}))],
    [sheet,page(nominated({...belowWord,fontSize:36.1}))],
    [raster(),page(nominated(belowWord))],
    [sheet,{...page(nominated(belowWord)),privacyMasks:[proofWord]}],
    [sheet,{...page(nominated(belowWord)),privacyMasks:[box(.44,.436,.45,.442)]}],
    [sheet,{...page(nominated(tiny)),privacyMasks:[box(.40,.438,.402,.449)]}], // only the full-size text reaches this mask
  ];
  for (const [surface,p] of unsafe) {
    const placed=layout(surface,p).get('model');
    assert.equal(placed.label,null);
    assert.equal(placed.tag,undefined);
    assert.deepEqual(placed.stroke,[]);
  }
});

test('overlapping AI labels both draw verbatim and AI insertion carets keep their gap even over ink', () => {
  const otherWord=box(.54,.4,.63,.425);
  const surface=raster([box(0,0,1,1)]);
  const location=nomination('right-margin',box(.83,.4,.92,.425),9);
  const one=nominated(location,'first');
  const two={...mark('second',otherWord,'caret','to'),x:.535,x2:.535,labelLocation:location};
  const result=layout(surface,page(one,two));
  assert.equal(result.get('first').label.text,'walked');
  assert.equal(result.get('second').label.text,'to');
  assert.equal(result.get('first').labelSide,'right-margin');
  assert.equal(result.get('second').labelSide,'right-margin');
  assert.ok(overlap(result.get('first').label.bounds,result.get('second').label.bounds));
  assert.equal(result.get('second').stroke[1].x,.535*PAPER_WIDTH);
  assert.equal(result.get('second').stroke[1].y,two.y*(PAPER_WIDTH*800/600));
});

test('local labels without space on their own row become numbered paper notes quoting the source', () => {
  const dense = box(0,.28,1,.72);
  const sheet = raster([dense]);
  const word = box(.42,.48,.49,.50);
  const one = mark('a',word);
  const two = {...mark('b',box(.58,.48,.64,.50),'caret','to'), x:.575,x2:.575};
  const masked = box(0,.70,1,1);
  const placements = layout(sheet,{...page(one,two), privacyMasks:[masked]});
  for (const [id,expected] of [['a','[1] walk → walked'],['b','[2] walk → to walk']]) {
    const p = placements.get(id);
    assert.equal(p.labelSide,'page-note');
    assert.equal(p.label.text,expected);
    const b = paperToPage(p.label.bounds,sheet);
    assert.equal(sheet.coverage(b),0);
    assert.equal(overlap(b,masked),false);
    assert.equal(hitInkText(placements,sheet,{x:(b.x+b.x2)/2,y:(b.y+b.y2)/2}),id);
  }
  const moved = layout(sheet,{...page({...one,teacherLabel:{x:.4,y:.51,fontSize:10}},two),privacyMasks:[masked]}).get('a');
  assert.equal(moved.label.text,'[1] walk → walked');
  assert.equal(moved.paperNumber,1);
  assert.equal(overlap(placements.get('a').label.bounds,placements.get('b').label.bounds),false);
});

test('adjacent lines touching at their boundaries can each use an unnumbered same-row margin', () => {
  const first=mark('one',box(.31,.40,.39,.42));
  const second=mark('two',box(.62,.42,.69,.44));
  const surface={width:600,height:800,coverage(r){
    return r.x>.90 || r.x2<.10 || (r.y2-r.y)*800<2 ? 0 : 1;
  }};
  const result=layout(surface,page(first,second));
  for (const id of ['one','two']) {
    assert.equal(result.get(id).label.text,'walked');
    assert.equal(result.get(id).inMargin,true);
  }
});

test('local placement has bounded total probe cost on a completely crowded 100-mark sheet', () => {
  let probes = 0;
  const surface = {width:600,height:800,coverage(){probes++;return 1;}};
  const marks = Array.from({length:100},(_,i) => {
    const x = .1 + (i%10)*.08, y = .1 + Math.floor(i/10)*.08;
    return mark(String(i),box(x,y,x+.055,y+.028));
  });
  const placed=layout(surface,page(...marks));
  assert.equal(placed.size,100);
  assert.ok([...placed.values()].every(p => !p.label && !p.tag && !p.stroke.length));
  assert.ok(probes < 15_000, `crowded page took ${probes} optical probes`);
});

test('symbol-only AI refinement and deletion keep their verified source strokes without requesting or drawing letters', () => {
  const source = box(.32,.42,.40,.45);
  const midpoint = (source.y+source.y2)/2;
  const marks = [
    {...mark('optional',source,'refine',''), labelLocation:null},
    {...mark('deleted',source,'strike',''), y:midpoint,y2:midpoint,labelLocation:null},
  ];
  const surface=raster([source]);
  const noLetters=() => assert.fail('A symbol-only correction has no letter metrics');
  const results=layoutProofInk(surface,marks,page(...marks),noLetters);
  for (const m of marks) {
    const placed=results.get(m.id);
    assert.equal(placed.dashed,m.kind==='refine');
    if (m.kind==='strike') assertCross(placed.stroke,m);
    else assert.deepEqual(placed.stroke,[{x:m.x*PAPER_WIDTH,y:m.y*(PAPER_WIDTH*800/600)},
      {x:m.x2*PAPER_WIDTH,y:m.y2*(PAPER_WIDTH*800/600)}]);
    assert.equal(placed.label,null);
    assert.equal(placed.tag,undefined);
  }
  for (const blocked of [
    layoutProofInk(surface,marks,{...page(...marks),privacyMasks:[source]},noLetters),
    layoutProofInk(raster(),marks,page(...marks),noLetters),
  ]) assert.ok([...blocked.values()].every(p => p.stroke.length===0 && p.label===null));
  const missingLabelBox={...marks[0],label:'walked'};
  assert.deepEqual(layout(surface,page(missingLabelBox)).get(missingLabelBox.id).stroke,[]);
});

test('a teacher may place only the correction over handwriting without moving its source mark or neighbours', () => {
  const surface=raster([proofWord,belowWord]);
  const ai=nominated(aboveWord);
  const local=mark('neighbour',box(.1,.6,.2,.63));
  for (const original of [ai,{...mark('local',proofWord)}]) {
    const before=layout(surface,page(original,local));
    const moved={...original,teacherLabel:{x:.44,y:.42,fontSize:12}};
    const after=layout(surface,page(moved,local));
    const placement=after.get(moved.id);
    assert.ok(placement.teacherPlaced);
    assert.equal(placement.label.text,'walked');
    assert.equal(placement.label.scale,1.2);
    assert.deepEqual(placement.stroke,before.get(original.id).stroke);
    assert.deepEqual(after.get(local.id),before.get(local.id));
    const r=paperToPage(placement.label.bounds,surface);
    assert.ok(Math.abs((r.x+r.x2)/2-.44)<1e-8 && Math.abs((r.y+r.y2)/2-.42)<1e-8);
    assert.equal(hitInkText(after,surface,{x:.44,y:.42}),original.id);
    const inMask={...moved,teacherLabel:{x:.72,y:.55,fontSize:12}};
    const masked=layout(surface,{...page(inMask),privacyMasks:[box(.73,.546,.745,.56)]}).get(moved.id);
    assert.equal(masked.privacyBlocked,true);
    assert.equal(masked.label,null);
  }
});

test('moving an adopted proofreading stroke leaves the model label and source word untouched', () => {
  const surface=raster([proofWord]);
  const original=nominated(aboveWord);
  const before=layout(surface,page(original)).get(original.id);
  const delta={x:-.065,y:.013};
  const moved={...original,teacherStrokeOffset:delta};
  const after=layout(surface,page(moved)).get(moved.id);
  assert.deepEqual(after.label,before.label);
  assert.deepEqual(after.stroke,before.stroke.map(p=>({x:p.x+delta.x*PAPER_WIDTH,y:p.y+delta.y*(PAPER_WIDTH*800/600)})));
  const markBounds=paperToPage(box(after.stroke[0].x,after.stroke[0].y-.75,after.stroke[1].x,after.stroke[1].y+.75),surface);
  const masked=layout(surface,{...page(moved),privacyMasks:[markBounds]}).get(moved.id);
  assert.deepEqual(masked.stroke,[]);
  assert.deepEqual(masked.label,before.label);
  const strike={...mark('delete',proofWord,'strike',''),y:.415,y2:.415};
  assertCross(layout(surface,page(strike)).get(strike.id).stroke,strike);
});

test('praise draws a wave under the quoted ink and respects privacy masks', () => {
  const source = box(.25,.34,.56,.37), surface = raster([source]);
  const m = {...mark('praise-1',source,'praise',''), labelLocation:null};
  const wave = layout(surface,page(m)).get(m.id);
  const baseline = m.y * PAPER_WIDTH * surface.height / surface.width;
  assert.equal(wave.label,null);
  assert.equal(wave.stroke[0].x,m.x*PAPER_WIDTH);
  assert.equal(wave.stroke.at(-1).x,m.x2*PAPER_WIDTH);
  assert.ok(wave.stroke.some(p => p.y < baseline-.5) && wave.stroke.some(p => p.y > baseline+.5));
  const masked = layout(surface,{...page(m),privacyMasks:[source]}).get(m.id);
  assert.ok(masked.privacyBlocked);
  assert.deepEqual(masked.stroke,[]);
});
