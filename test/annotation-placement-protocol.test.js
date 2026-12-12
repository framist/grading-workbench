import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assistedNew, basisFor, reviseSetup, suggestSetup, validateResult} from '../src/assistance.ts';
import {getLocale, instructionsForLanguage, setLocale} from '../src/i18n.ts';
import {interpretReview} from '../src/interpret.ts';
import {drawPageComment} from '../src/pageComment.ts';
import {layoutProofInk, PAPER_WIDTH} from '../src/inkLayout.ts';
import {correctionPlacementHint} from '../src/reviewLabels.ts';
import {correctionBounds, markOk, newBatch, PAGE_COMMENT_ID} from '../src/model.ts';
import {annotationRevisionContext, applyAnnotationRevision} from '../src/annotationRevision.ts';
import {reviewInstructions, reviewSchema} from '../src/protocol.ts';
import {ENDPOINT, gradePage, revisePageAnnotations, ReviewResponseError} from '../src/responses.ts';

const geometry = {width:842,height:595,rotate:90,printSafe:true};
const batch = reviseSetup(assistedNew(newBatch('synthetic','test.pdf','upload',[geometry])),
  suggestSetup({kind:'upload',title:'Narrative',prompt:'Describe a day in the garden.',maxScore:25}));
const base = {
  version:1, kind:'upload', basis:basisFor(batch,0,'annotation-test'), setup:batch.setup, maxScore:25,
  scan:{...geometry,inkCoverage:.1,borderInk:.01,contrast:180,rotationHint:'none',quality:'ok',proposedRegion:null,evidence:[]},
};
const source = {left:.43,top:.50,right:.50,bottom:.525};
const anchors = {x:.43,y:.50,x2:.50,y2:.525};
const label = {side:'above',left:.425,top:.474,right:.505,bottom:.495,fontSize:10.375};
const example = {
  source:'student', line:1, quote:'bring', context:'Everyone bring a book.', edit:'replace', substitution:'brings',
  gapX:null, certain:true, reason:'Use the singular verb.', ...source, labelLocation:label,
};
function value(correction = example, transcript = correction.context) {
  return {taskMatch:'match',taskEvidence:'Garden narrative.',legible:true,transcript,summary:'Clear.',
    breakdown:batch.setup.rubric.map(c=>({id:c.id,points:c.weight,reason:'Supported.'})),
    corrections:[correction],uncertainties:[]};
}
const stored = r => ({side:r.side,x:r.left,y:r.top,x2:r.right,y2:r.bottom,fontSize:r.fontSize});
const ai = {...base, proofLayout:'ai'};

test('revision sends one masked proof, only changes identified suggestions, and reports its own usage', async () => {
  const proof='data:image/jpeg;base64,U1RBTVA=';
  const previous=interpretReview(ai,value({...example,labelLocation:label}));
  const snapshot=structuredClone(previous);
  const id=previous.ink[0].mark.id;
  const newSource={...source,top:.47,bottom:.49};
  const newLabel={...label,top:.45,bottom:.47};
  async function revise(changes, req=ai) {
    return revisePageAnnotations('test-only',req,previous,proof,{fetcher:async(url,init) => {
      assert.equal(url,ENDPOINT);
      const body=JSON.parse(init.body);
      assert.equal(body.text.format.name,'annotation_revision');
      assert.equal(body.store,false);
      assert.equal(body.stream,true);
      const [text,image]=body.input[0].content;
      assert.deepEqual(image,{type:'input_image',detail:'high',image_url:proof});
      const context=JSON.parse(text.text);
      assert.deepEqual(Object.keys(context).sort(),['allowLabelMove','annotations']);
      assert.equal(context.annotations[0].id,id);
      assert.equal(context.annotations[0].quote,'bring');
      assert.equal(context.annotations[0].line,1);
      assert.equal(context.annotations[0].substitution,'brings');
      return Response.json({status:'completed',usage:{input_tokens:225,output_tokens:81},
        output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({changes})}]}]});
    }});
  }
  const adjust={id,action:'adjust',sourceBox:newSource,gapX:null,labelLocation:newLabel};
  const revised=await revise([adjust]);
  assert.equal(revised.usage.input,225);
  assert.equal(revised.usage.output,81);
  assert.deepEqual(revised.ink[0].mark.sourceBox,{x:newSource.left,y:newSource.top,x2:newSource.right,y2:newSource.bottom});
  assert.equal(revised.ink[0].mark.y,newSource.bottom);
  assert.deepEqual(revised.ink[0].mark.labelLocation,stored(newLabel));
  assert.equal(revised.ink[0].mark.excerpt,'bring');
  assert.equal(revised.ink[0].mark.label,'brings');
  assert.equal((await revise([])).ink,previous.ink);
  assert.deepEqual((await revise([{id,action:'remove'}])).ink,[]);
  for (const illegal of [
    [adjust,{id,action:'remove'}], [{...adjust,id:'teacher-mark'}], [{...adjust,grade:25}],
    [{...adjust,gapX:.8}], [{...adjust,labelLocation:{...newLabel,fontSize:120}}],
  ]) await assert.rejects(revise(illegal),e=>e instanceof ReviewResponseError && e.usage.output===81);
  await assert.rejects(revise([adjust],{...ai,privacyMasks:[{x:.43,y:.465,x2:.50,y2:.47}]}),ReviewResponseError);
  await assert.rejects(revise([adjust],{...ai,proofLayout:'frontend'}),ReviewResponseError);
  await assert.rejects(revise([adjust],{...ai,scorePaper:{surface:{coverage:()=>0}}}),ReviewResponseError);
  assert.deepEqual(previous,snapshot);
  const signal=AbortSignal.abort();
  let sent=false;
  await assert.rejects(revisePageAnnotations('test-only',ai,previous,proof,{signal,fetcher:()=>{sent=true;}}),{name:'AbortError'});
  assert.equal(sent,false);
});

test('the requested review mode controls both actual API schema and instructions, independently of scoring', async () => {
  for (const scoringEnabled of [true,false]) for (const mode of [undefined,'frontend','ai']) {
    const req = {...base, setup:{...base.setup,scoringEnabled},proofLayout:mode};
    const inline = {...label,side:'inline',top:source.top,bottom:source.bottom};
    const original = value({...example,labelLocation:inline});
    let calls = 0;
    const language = scoringEnabled ? 'en' : 'zh';
    const answer = await gradePage('test-only',req,'data:image/jpeg;base64,QQ==',{language,fetcher:async(url,init)=>{
      ++calls;
      assert.equal(url,ENDPOINT);
      const b = JSON.parse(init.body);
      assert.equal(b.store,false);
      const schema = b.text.format.schema;
      assert.deepEqual(schema,reviewSchema(scoringEnabled,mode));
      assert.equal(b.instructions,instructionsForLanguage(reviewInstructions(scoringEnabled,mode),language));
      assert.equal(Object.hasOwn(schema.properties,'scoreLocation'),scoringEnabled);
      const correction = schema.properties.corrections.items;
      if (mode === 'ai') {
        assert.equal(correction.anyOf.length,2);
        const [writing,symbol] = correction.anyOf;
        for (const branch of correction.anyOf) {
          assert.equal(branch.additionalProperties,false);
          assert.ok(branch.required.includes('labelLocation'));
          assert.equal(Object.hasOwn(branch.properties,'labelLocationIssue'),false);
        }
        assert.deepEqual(writing.properties.edit.enum,['replace','insert-before','insert-after','optional']);
        assert.equal(new RegExp(writing.properties.substitution.pattern).test(''),false);
        assert.deepEqual(symbol.properties.edit.enum,['delete','optional','praise']);
        assert.deepEqual(symbol.properties.substitution.enum,['']);
        assert.equal(symbol.properties.labelLocation.type,'null');
        const location = writing.properties.labelLocation;
        assert.equal(location.type,'object');
        assert.deepEqual(location.properties.side.enum,['inline','above','below','left-margin','right-margin']);
        assert.equal(location.additionalProperties,false);
        assert.deepEqual(new Set(location.required),new Set(['side','left','top','right','bottom','fontSize']));
        assert.deepEqual(location.properties.fontSize,{type:'number',minimum:8,maximum:18});
        for (const key of ['left','top','right','bottom']) {
          assert.deepEqual(location.properties[key],{type:'number',minimum:0,maximum:1});
        }
        assert.match(b.instructions,/fontSize between 8 and 18/);
        assert.match(b.instructions,/labelLocation:null/);
        assert.match(b.instructions,/must supply labelLocation and fontSize/);
        assert.match(b.instructions,/Prefer inline placement on the same line/);
        assert.match(b.instructions,/overlap with the word, nearby handwriting, or ruling is acceptable/);
        assert.match(b.instructions,/Use a margin only when a nearby placement cannot clearly show which word/);
        assert.match(b.instructions,/strictly outside the anchor/);
      } else {
        assert.equal(Object.hasOwn(correction.properties,'labelLocation'),false);
        assert.doesNotMatch(b.instructions,/labelLocation|fontSize/);
      }
      // The captured request mode must survive a setting change while the answer is in flight.
      req.proofLayout = mode === 'ai' ? 'frontend' : 'ai';
      return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(original)}]}]});
    }});
    assert.equal(calls,1);
    assert.equal(Object.hasOwn(answer.ink[0].mark,'labelLocation'),mode === 'ai');
    assert.equal(Object.hasOwn(answer.ink[0].mark,'labelLocationIssue'),false);
    if (mode === 'ai') assert.deepEqual(answer.ink[0].mark.labelLocation,stored(inline));
    assert.equal(answer.grade !== null,scoringEnabled);
  }
});

test('grading and revision both use the chosen range and preserve historical small labels', async () => {
  const req = {...ai, correctionFontRange:{min:16,max:24}};
  const large = {...label,fontSize:23};
  const withSize = fontSize => value({...example,labelLocation:{...label,fontSize}});
  const fetchAnswer = (getValue, inspect) => async (_url, init) => {
    const body = JSON.parse(init.body);
    inspect(body.text.format.schema);
    assert.match(body.instructions,/fontSize between 16 and 24/);
    return Response.json({status:'completed',output:[{type:'message',role:'assistant',
      content:[{type:'output_text',text:JSON.stringify(getValue())}]}]});
  };
  const limits = {type:'number',minimum:16,maximum:24};
  const image = 'data:image/jpeg;base64,QQ==';
  const graded = await gradePage('test-only',req,image,{fetcher:fetchAnswer(() => withSize(23), schema => {
    assert.deepEqual(schema.properties.corrections.items.anyOf[0].properties.labelLocation.properties.fontSize,limits);
    req.correctionFontRange.min = 24;
  })});
  const mark = graded.ink[0].mark;
  assert.deepEqual(mark.labelLocation,stored(large));
  req.correctionFontRange.min = 16;
  const change = fontSize => ({id:mark.id,action:'adjust',sourceBox:null,gapX:null,labelLocation:{...label,fontSize}});
  const revise = fontSize => revisePageAnnotations('test-only',req,graded,image,{fetcher:fetchAnswer(
    () => ({changes:[change(fontSize)]}), schema => {
      const adjust = schema.properties.changes.items.anyOf.find(branch => branch.properties.action.enum.includes('adjust'));
      assert.deepEqual(adjust.properties.labelLocation.properties.fontSize,limits);
    })});
  assert.equal((await revise(24)).ink[0].mark.labelLocation.fontSize,24);
  await assert.rejects(revise(15),ReviewResponseError);
  assert.equal(interpretReview(req,withSize(15)).ink[0].mark.labelLocation,null);
  assert.equal(interpretReview({...req,proofLayout:'frontend'},withSize(15)).ink[0].mark.localLabelFontSize,16);
  const historic = {...mark,labelLocation:stored({...label,fontSize:6})};
  assert.equal(markOk(historic),true);
});

test('an inline correction over existing writing stays at its exact position and reports teacher edits separately', () => {
  const inline = {...source,side:'inline',fontSize:9.5};
  const [entry] = interpretReview(ai,value({...example,labelLocation:inline})).ink;
  const {mark} = entry;
  assert.deepEqual(mark.sourceBox,anchors);
  assert.deepEqual(mark.labelLocation,stored(inline));
  const surface = {width:600,height:800,coverage:()=>1};
  const measure = () => ({actualBoundingBoxLeft:0,actualBoundingBoxRight:22,actualBoundingBoxAscent:7,actualBoundingBoxDescent:2});
  const placed = layoutProofInk(surface,[mark],{score:null,scoreSpot:null},measure).get(mark.id);
  assert.equal(placed.labelSide,'inline');
  assert.equal(placed.label.text,example.substitution);
  assert.equal(placed.label.scale,inline.fontSize/10);
  const {x,x2,y,y2} = placed.label.bounds;
  assert.ok(Math.abs((x+x2)/2/PAPER_WIDTH - (source.left+source.right)/2) < 1e-8);
  assert.ok(Math.abs((y+y2)/2/(PAPER_WIDTH*surface.height/surface.width) - (source.top+source.bottom)/2) < 1e-8);
  const adjusted = {...mark,teacherLabel:{x:.625,y:.8,fontSize:11}};
  const preview = {...placed,teacherPlaced:true,label:{...placed.label,scale:1.1}};
  const language = getLocale();
  try {
    for (const [locale,inlineText,movedText] of [['zh','原词所在行','手动定位'],['en','Same line','Manually positioned']]) {
      setLocale(locale);
      assert.equal(correctionPlacementHint(mark,placed), '');
      assert.ok(correctionPlacementHint(mark,placed,true).includes(inlineText));
      assert.equal(correctionPlacementHint(adjusted,preview), '');
      const teacherHint = correctionPlacementHint(adjusted,preview,true);
      for (const value of [movedText,'11']) assert.ok(teacherHint.includes(value));
      assert.doesNotMatch(teacherHint,/AI|9\.5/);
    }
  } finally { setLocale(language); }
});

test('AI positions are kept exactly, independent of overlap, word distance, size or named side', () => {
  for (const candidate of [
    label,
    {...label,side:'below',top:.531,bottom:.551,fontSize:8},
    {...label,side:'left-margin',left:.035,right:.16,top:.499,bottom:.524,fontSize:18},
    {...label,side:'right-margin',left:.82,right:.945,top:.499,bottom:.524},
    {...label,bottom:source.top + 1/2048}, // One physical scan pixel extends into the source box.
    {...label,side:'above',top:.51,bottom:.53}, {...label,side:'below'},
    {...label,left:.02,right:.09}, {...label,top:.1,bottom:.11}, {...label,side:'right-margin'},
    {...label,left:0,right:.8,top:.1,bottom:.23}, {...label,left:.402,right:.4021},
  ]) {
    const [entry] = interpretReview(ai,value({...example,labelLocation:candidate})).ink;
    assert.deepEqual(entry.mark.sourceBox,anchors);
    assert.deepEqual(entry.mark.labelLocation,stored(candidate));
    assert.equal(Object.hasOwn(entry.mark,'labelLocationIssue'),false);
    assert.equal(entry.mark.y,source.bottom);
    assert.equal(markOk(entry.mark),true);
  }
});

test('AI rejects unsuitable locations without dropping the supported correction; masks protect source and label independently', () => {
  const withoutLabel = {...example};
  delete withoutLabel.labelLocation;
  const wrong = [null,undefined,'above',{}, {...label,left:-.1}, {...label,top:NaN},
    {...label,bottom:Infinity}, {...label,top:label.bottom}, {...label,left:label.right},
    {...label,right:1.001}, {...label,bottom:1.001}, {...label,top:-.001},
    {...label,side:'auto'}, {...label,fontSize:5.999}, {...label,fontSize:18.01},
    {...label,fontSize:undefined}, {...label,fontSize:'10'}, {...label,fontSize:Infinity}];
  for (const correction of [withoutLabel,...wrong.map(location=>({...example,labelLocation:location}))]) {
    const [entry] = interpretReview(ai,value(correction)).ink;
    assert.deepEqual(entry.mark.sourceBox,anchors);
    assert.equal(entry.mark.label,'brings');
    assert.equal(Object.hasOwn(entry.mark,'labelLocation'),true);
    assert.equal(entry.mark.labelLocation,null);
    assert.equal(entry.mark.labelLocationIssue,correction.labelLocation === null ? 'not-proposed' : 'invalid');
  }
  const sensitive = {...ai,privacyMasks:[{x:.45,y:.477,x2:.49,y2:.48}]};
  const safe = interpretReview(sensitive,value());
  assert.equal(safe.ink[0].mark.labelLocation,null);
  assert.equal(safe.ink[0].mark.labelLocationIssue,'invalid');
  assert.doesNotThrow(()=>validateResult(safe,sensitive));
  assert.throws(()=>validateResult(interpretReview(ai,value()),sensitive));
  assert.equal(interpretReview({...ai,privacyMasks:[anchors]},value()).ink.length,0);
});

test('a deletion never carries a paper label; an insertion may nominate a box over its verified gap', () => {
  const deletion = {...example,edit:'delete',quote:'the',context:'The the books remained.',substitution:''};
  const [strike] = interpretReview(ai,value(deletion)).ink;
  assert.equal(strike.mark.kind,'strike');
  assert.equal(strike.mark.labelLocation,null);
  assert.equal(Object.hasOwn(strike.mark,'labelLocationIssue'),false);
  const atGap = {...label,side:'below',left:.503,right:.536,top:.526,bottom:.542};
  const caret = {...example,edit:'insert-after',quote:'tried',context:'I tried fix this.',substitution:'to',
    gapX:.506,labelLocation:atGap};
  const [insertion] = interpretReview(ai,value(caret)).ink;
  assert.equal(insertion.mark.x,.506);
  assert.deepEqual(insertion.mark.sourceBox,anchors);
  assert.deepEqual(insertion.mark.labelLocation,stored(atGap));
  // Accepting absolute writing positions must not make an unsupported source/gap writable.
  assert.equal(interpretReview(ai,value({...caret,gapX:source.right})).ink.length,0);
  assert.equal(interpretReview(ai,value({...caret,certain:false})).ink.length,0);
  assert.equal(interpretReview(ai,value({...caret,source:'printed'})).ink.length,0);
});

test('local layout ignores unsolicited diagnostic fields and retains no rejected geometry', () => {
  const offered = {...example,labelLocation:{...label,left:-0.12345},labelLocationIssue:'not-proposed'};
  const [local] = interpretReview(base,value(offered)).ink;
  assert.equal(Object.hasOwn(local.mark,'labelLocation'),false);
  assert.equal(Object.hasOwn(local.mark,'labelLocationIssue'),false);
  const [checked] = interpretReview(ai,value(offered)).ink;
  assert.equal(checked.mark.labelLocationIssue,'invalid');
  assert.equal(checked.mark.labelLocation,null);
  assert.deepEqual(checked.mark.sourceBox,anchors);
  assert.ok(!JSON.stringify(checked).includes('-0.12345'));
});

test('legacy marks continue to validate, while malformed persisted AI geometry cannot pass as legacy', () => {
  const [entry] = interpretReview(ai,value()).ink;
  const old = {...entry.mark};
  delete old.labelLocation;
  assert.equal(markOk(old),true);
  assert.equal(markOk({...old,labelLocation:null}),true);
  assert.equal(markOk({...old,labelLocation:undefined}),false);
  assert.equal(markOk({...old,labelLocation:{...stored(label),fontSize:0}}),false);
  assert.equal(markOk({...old,label:'',labelLocation:stored(label)}),false);
  assert.equal(markOk({...old,sourceBox:undefined,labelLocation:stored(label)}),false);
});

test('page comments keep their own model-selected rectangle in both review modes', () => {
  const rect = {left:.12, top:.78, right:.72, bottom:.94};
  const text = 'The turning point is clear. Give the last decision a concrete detail.';
  const response = {...value(), pageComment:{...rect,text}};
  const mark = {id:PAGE_COMMENT_ID, kind:'comment', x:rect.left, y:rect.top, x2:rect.right, y2:rect.bottom, label:text, excerpt:'', note:''};
  for (const scoringEnabled of [true,false]) for (const proofLayout of ['frontend','ai']) {
    const req = {...base, setup:{...base.setup,scoringEnabled}, proofLayout};
    const schema = reviewSchema(scoringEnabled, proofLayout);
    assert.ok(schema.required.includes('pageComment'));
    assert.deepEqual(schema.properties.pageComment.required.sort(), ['bottom','left','right','text','top']);
    const result = interpretReview(req, response);
    assert.deepEqual(result.ink.at(-1).mark, mark);
    assert.deepEqual(annotationRevisionContext(result,req).annotations.at(-1), {id:mark.id,edit:'page-comment',text,box:rect});
    const move = {id:mark.id,action:'move-comment',box:{...rect,top:.10,bottom:.24}};
    assert.deepEqual(applyAnnotationRevision(result, req, {changes:[move]}).at(-1).mark,{...mark,y:.10,y2:.24});
    assert.deepEqual(result.ink.at(-1).mark,mark);
    assert.throws(() => applyAnnotationRevision(result, req, {changes:[{...move,id:result.ink[0].mark.id}]}));
    assert.throws(() => applyAnnotationRevision(result, {...req,privacyMasks:[{x:.2,y:.1,x2:.4,y2:.3}]}, {changes:[move]}));
    for (const invalid of [null,{...rect,text:''},{...rect,text:'a'.repeat(301)},{...rect,text,left:-.1},{...rect,text,top:.95}]) {
      assert.ok(!interpretReview(req,{...response,pageComment:invalid}).ink.some(item => item.mark.kind === 'comment'));
    }
    for (const altered of [{legible:false},{taskMatch:'uncertain'},{transcript:''}])
      assert.ok(!interpretReview(req,{...response,...altered}).ink.some(item => item.mark.kind === 'comment'));
    for (const setting of [{pageCommentPresent:true},{privacyMasks:[{x:.23,y:.8,x2:.3,y2:.83}]}])
      assert.ok(!interpretReview({...req,...setting},response).ink.some(item => item.mark.kind === 'comment'));
  }
  for (const [a,b] of [[{x:1,y:1},{x:1,y:1}],[{x:.9,y:.6},{x:.4,y:.3}],[{x:.98,y:.99},{x:.97,y:.95}]]) {
    assert.ok(markOk({...mark,...correctionBounds('comment',a,b)}));
  }
});

test('Chinese comments keep punctuation attached to the corresponding phrase', () => {
  const rows = [];
  drawPageComment({
    measureText: s => ({width: Array.from(s).length*7}),
    beginPath() {}, rect() {}, clip() {}, scale() {}, fillText: s => rows.push(s),
  }, '抓住“却又”，看动作。', 23, 120);
  assert.equal(rows.join(''), '抓住“却又”，看动作。');
  assert.ok(rows.every(row => !/^[”，。]|“$/u.test(row)));
});

test('long page comments wrap in the selected box without dropping their ending', () => {
  const text = '段落开头清楚，结尾可以回应开头。\n' + 'Strengthen the final detail. '.repeat(6) + 'VeryLongUnbrokenWordForWrapping. 完';
  for (const [width,height] of [[95,40],[240,120]]) {
    let scale = 1;
    const rows = [];
    const ctx = {
      measureText: line => ({width: Array.from(line).length*7}),
      beginPath() {}, rect() {}, clip() {}, scale(x) { scale=x; },
      fillText(line,x,y) {
        assert.ok((x + this.measureText(line).width)*scale <= width);
        assert.ok(y*scale < height);
        rows.push(line);
      },
    };
    drawPageComment(ctx,text,width,height);
    assert.ok(rows.length>1);
    assert.equal(rows.join('').replace(/\s/g,''),text.replace(/\s/g,''));
  }
});
