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
  const bounds=paperToPage(label.bounds, surface);
  assert.equal(surface.coverage(bounds),0);
  assert.ok(!overlap(bounds,word) && !overlap(bounds,next) && bounds.y2<=word.y2);
  const legacy={...m,sourceBox:undefined};
  const old=layout(surface,page(legacy)).get(m.id);
  assert.ok(old.stroke.length);
  if (old.label) assert.equal(surface.coverage(paperToPage(old.label.bounds,surface)),0);
});

test('caret keeps the exact gap x; optional improvements use dashes and deletions use a centered strike', () => {
  const word=box(.32,.32,.38,.35), surface=raster([word]);
  const caret={...mark('insert',word,'caret','to'), x:.40,x2:.40};
  const inserted=layout(surface,page(caret)).get(caret.id);
  assert.equal(inserted.stroke.length,3);
  assert.equal(inserted.stroke[1].x,.40*PAPER_WIDTH);
  assert.ok(inserted.stroke[1].y < inserted.stroke[0].y);
  const optional=mark('refine',word,'refine');
  assert.equal(layout(surface,page(optional)).get(optional.id).dashed,true);
  assert.equal(layout(surface,page(mark('delete',word,'strike',''))).size,0);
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
  const blocked = layout(crowded(false), page(first,second));
  assert.ok([...blocked.values()].every(p => !p.label && !p.tag && p.stroke.length));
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

test('unsafe, unrelated, undersized, missing and ambiguous nominations retain the source symbol without choosing a fallback', () => {
  const occupied = box(.425,.436,.46,.451);
  const mask = box(.428,.437,.449,.445);
  const other = {...mark('other',box(.39,.46,.50,.49),'strike',''), y:.475,y2:.475};
  const note = {...box(.41,.438,.47,.453),kind:'note',label:'teacher',id:'note',note:'',excerpt:''};
  const clear = raster([proofWord]);
  const cases = [
    [clear,page(nominated(null))],
    [clear,page(nominated({...belowWord,side:'above'}))],
    [clear,page(nominated({...belowWord,y:.64,y2:.66}))],
    [clear,page(nominated({...belowWord,x:.55,x2:.61}))],
    [clear,page(nominated({...belowWord,x:.445,x2:.453}))],
    [clear,page(nominated({...belowWord,fontSize:5.9}))],
    [clear,page(nominated({...belowWord,fontSize:18.1}))],
    [clear,page(nominated({...belowWord,fontSize:18}))], // exact type size cannot fit; never shrink it.
    [raster([proofWord,occupied]),page(nominated(belowWord))],
    [raster([proofWord,box(.41,.428,.48,.430)]),page(nominated(belowWord))],
    [clear,{...page(nominated(belowWord)),privacyMasks:[mask]}],
    [clear,{...page(nominated(belowWord)),score:24.5,scoreSpot:{x:.43,y:.438}}],
    [clear,page(nominated(belowWord),note)],
    [clear,page(nominated(belowWord),other)], // another marked word is as close to the label.
    [raster(),page(nominated(belowWord))], // no local visible source at the nominated word.
  ];
  for(const [surface,p] of cases) {
    const placed=layout(surface,p).get('model');
    assert.ok(placed.stroke.length);
    assert.equal(placed.label,null);
    assert.equal(placed.labelSide,undefined);
  }
  const legacy = mark('previous',proofWord);
  assert.ok(layout(clear,page(legacy)).get(legacy.id).label);
});

test('same-line model margin labels carry paired numbers inside the requested boxes; overlapping labels are withheld', () => {
  const otherWord=box(.54,.4,.63,.425);
  const surface=raster([proofWord,otherWord]);
  const left=nomination('left-margin',box(.025,.4,.16,.425),9);
  const right=nomination('right-margin',box(.82,.4,.97,.425),11);
  const one=nominated(left,'first'), two={...mark('second',otherWord),labelLocation:right};
  const result=layout(surface,page(one,two));
  assert.equal(result.get('first').label.text,'1. walked');
  assert.equal(result.get('second').label.text,'2. walked');
  assert.equal(result.get('first').tag.text,'1');
  assert.equal(result.get('second').tag.text,'2');
  const collision=layout(surface,page(one,{...two,labelLocation:left}));
  assert.equal(collision.get('first').labelSide,'left-margin');
  assert.equal(collision.get('second').label,null);
});
