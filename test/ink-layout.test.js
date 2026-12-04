import assert from 'node:assert/strict';
import test from 'node:test';
import { createInkSurface } from '../src/inkSurface.ts';
import { layoutProofInk, PAPER_WIDTH } from '../src/inkLayout.ts';

const box = (x, y, x2, y2) => ({ x, y, x2, y2 });
const metrics = text => ({
  actualBoundingBoxLeft: 1, actualBoundingBoxRight: 5 * text.length,
  actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 3,
});
const mark = (id, target, edit = 'replace', label = 'walked') => ({
  ...target, y: target.y2, target, edit, id, label,
  kind: edit === 'delete' ? 'strike' : 'underline', note: '', excerpt: '',
});
const page = (...marks) => ({ marks, score: null, scoreSpot: null });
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

test('an old labeled underline keeps its endpoints and fits full italic glyph extents into nearby clear paper', () => {
  const target = box(.47, .497, .55, .518);
  const nextLine = box(.45, .524, .57, .548);
  const legacy = { ...mark('old', target), edit: undefined, target: undefined };
  const surface = raster([target, nextLine]);
  const location = layoutProofInk(surface, page(legacy), metrics).get('old');
  assert.ok(location.label);
  const bounds = paperToPage(location.label.bounds, surface);
  assert.equal(surface.coverage(bounds), 0);
  assert.ok(!overlap(bounds, target) && !overlap(bounds, nextLine));
  assert.deepEqual(location.stroke[0], { x: target.x*PAPER_WIDTH, y: target.y2*(PAPER_WIDTH*surface.height/surface.width) });
  assert.deepEqual(location.stroke[1], { x: target.x2*PAPER_WIDTH, y: target.y2*(PAPER_WIDTH*surface.height/surface.width) });
  assert.ok(location.label.bounds.x < location.label.x && location.label.bounds.y2 > location.label.y);
});

test('insertion is a caret on the correct side of the original word; a deletion crosses the target without a text label', () => {
  const word = box(.32, .32, .38, .35);
  const surface = raster([word]);
  for (const edit of ['insert-before', 'insert-after']) {
    const placed = layoutProofInk(surface, page(mark('insert', word, edit, 'to')), metrics).get('insert');
    assert.equal(placed.stroke.length, 3);
    assert.ok(edit === 'insert-before' ? placed.stroke[1].x < word.x*PAPER_WIDTH : placed.stroke[1].x > word.x2*PAPER_WIDTH);
    assert.ok(placed.stroke[1].y < placed.stroke[0].y);
    assert.ok(placed.label);
  }
  const deleted = layoutProofInk(surface, page(mark('delete', word, 'delete', '')), metrics).get('delete');
  const mid = (word.y+word.y2)/2*PAPER_WIDTH*surface.height/surface.width;
  assert.ok(deleted.stroke.every(p => Math.abs(p.y-mid)<1));
  assert.equal(deleted.label, null);
});

test('nearby labels cannot overlap each other, score and manual notes reserve their own space, and a later page starts fresh', () => {
  const a = mark('a', box(.34,.4,.39,.43));
  const b = mark('b', box(.40,.4,.45,.43));
  const surface = raster();
  const one = layoutProofInk(surface, page(a), metrics).get('a');
  const laid = layoutProofInk(surface, page(a,b), metrics);
  assert.ok(laid.get('a').label && laid.get('b').label);
  assert.equal(overlap(laid.get('a').label.bounds, laid.get('b').label.bounds), false);
  const note = { ...paperToPage(one.label.bounds,surface), id:'note', kind:'note', label:'teacher', note:'', excerpt:'' };
  const withNote = layoutProofInk(surface, page(a,note), metrics).get('a');
  assert.ok(!withNote.label || !overlap(withNote.label.bounds, one.label.bounds));
  const scoreSpot = { x: note.x, y: note.y };
  const withScore = layoutProofInk(surface, { ...page(a), score: 25, scoreSpot }, metrics).get('a');
  assert.ok(!withScore.label || !overlap(withScore.label.bounds, one.label.bounds));
  assert.deepEqual(layoutProofInk(surface, { ...page(a), scoreSpot }, metrics).get('a'), one);
  assert.deepEqual(layoutProofInk(surface, page(a), metrics).get('a'), one);
});

test('dense original pixels suppress text; completely occupied paper keeps only the review explanation', () => {
  const target = box(.52,.5,.57,.53);
  const surface = raster([box(0,0,1,1)]);
  const placed = layoutProofInk(surface, page(mark('crowded',target)), metrics).get('crowded');
  assert.deepEqual(placed, {stroke: [], label: null});
});

test('dark local paper remains available in a shadow while pencil strokes and page borders remain occupied', () => {
  const originalWord = box(.55,.72,.59,.75);
  const surface = raster([originalWord, box(0,0,.013,1)], true);
  assert.ok(surface.coverage(box(.55,.725,.585,.745)) > .7);
  assert.equal(surface.coverage(box(.60,.72,.68,.75)), 0);
  assert.ok(surface.coverage(box(.001,.4,.008,.5)) > .8);
  for (const nearEdge of [box(.001,.001,.018,.013),box(.982,.985,.999,.999)]) {
    const placed = layoutProofInk(surface, page(mark('edge',nearEdge)), metrics).get('edge');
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
