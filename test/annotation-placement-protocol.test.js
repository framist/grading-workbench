import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assistedNew, basisFor, reviseSetup, suggestSetup, validateResult} from '../src/assistance.ts';
import {instructionsForLanguage} from '../src/i18n.ts';
import {interpretReview} from '../src/interpret.ts';
import {markOk, newBatch} from '../src/model.ts';
import {reviewInstructions, reviewSchema} from '../src/protocol.ts';
import {ENDPOINT, gradePage} from '../src/responses.ts';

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

test('the requested review mode controls both actual API schema and instructions, independently of scoring', async () => {
  for (const scoringEnabled of [true,false]) for (const mode of [undefined,'frontend','ai']) {
    const req = {...base, setup:{...base.setup,scoringEnabled},proofLayout:mode};
    const original = value();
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
      assert.equal(Object.hasOwn(correction.properties,'labelLocation'), mode === 'ai');
      assert.equal(correction.required.includes('labelLocation'), mode === 'ai');
      if (mode === 'ai') {
        const location = correction.properties.labelLocation;
        assert.deepEqual(location.type,['object','null']);
        assert.equal(location.additionalProperties,false);
        assert.deepEqual(new Set(location.required),new Set(['side','left','top','right','bottom','fontSize']));
        assert.deepEqual(location.properties.fontSize,{type:'number',minimum:6,maximum:18});
        for (const key of ['left','top','right','bottom']) {
          assert.deepEqual(location.properties[key],{type:'number',minimum:0,maximum:1});
        }
        assert.match(b.instructions,/fontSize between 6 and 18/);
        assert.match(b.instructions,/labelLocation:null/);
      } else {
        assert.doesNotMatch(b.instructions,/labelLocation|fontSize/);
      }
      // The captured request mode must survive a setting change while the answer is in flight.
      req.proofLayout = mode === 'ai' ? 'frontend' : 'ai';
      return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(original)}]}]});
    }});
    assert.equal(calls,1);
    assert.equal(Object.hasOwn(answer.ink[0].mark,'labelLocation'),mode === 'ai');
    if (mode === 'ai') assert.deepEqual(answer.ink[0].mark.labelLocation,stored(label));
    assert.equal(answer.grade !== null,scoringEnabled);
  }
});

test('four writable sides preserve the exact model rectangle, size and separate oriented source coordinates', () => {
  for (const candidate of [
    label,
    {...label,side:'below',top:.531,bottom:.551,fontSize:6},
    {...label,side:'left-margin',left:.035,right:.16,top:.499,bottom:.524,fontSize:18},
    {...label,side:'right-margin',left:.82,right:.945,top:.499,bottom:.524},
  ]) {
    const [entry] = interpretReview(ai,value({...example,labelLocation:candidate})).ink;
    assert.deepEqual(entry.mark.sourceBox,anchors);
    assert.deepEqual(entry.mark.labelLocation,stored(candidate));
    assert.equal(entry.mark.y,source.bottom);
    assert.equal(markOk(entry.mark),true);
  }
});

test('AI rejects unsuitable locations without dropping the supported correction; masks protect source and label independently', () => {
  const withoutLabel = {...example};
  delete withoutLabel.labelLocation;
  const wrong = [null,undefined,'above',{}, {...label,left:-.1}, {...label,top:NaN},
    {...label,bottom:Infinity}, {...label,top:label.bottom}, {...label,left:label.right},
    {...label,side:'above',top:.51,bottom:.53}, {...label,side:'below'},
    {...label,left:.02,right:.09}, {...label,top:.1,bottom:.11}, {...label,side:'right-margin'},
    {...label,side:'auto'}, {...label,fontSize:5.999}, {...label,fontSize:18.01},
    {...label,fontSize:undefined}, {...label,fontSize:'10'}, {...label,fontSize:Infinity}];
  for (const correction of [withoutLabel,...wrong.map(location=>({...example,labelLocation:location}))]) {
    const [entry] = interpretReview(ai,value(correction)).ink;
    assert.deepEqual(entry.mark.sourceBox,anchors);
    assert.equal(entry.mark.label,'brings');
    assert.equal(Object.hasOwn(entry.mark,'labelLocation'),true);
    assert.equal(entry.mark.labelLocation,null);
  }
  const sensitive = {...ai,privacyMasks:[{x:.45,y:.477,x2:.49,y2:.48}]};
  const safe = interpretReview(sensitive,value());
  assert.equal(safe.ink[0].mark.labelLocation,null);
  assert.doesNotThrow(()=>validateResult(safe,sensitive));
  assert.throws(()=>validateResult(interpretReview(ai,value()),sensitive));
  assert.equal(interpretReview({...ai,privacyMasks:[anchors]},value()).ink.length,0);
});

test('a deletion never carries a paper label; an insertion may nominate a box over its verified gap', () => {
  const deletion = {...example,edit:'delete',quote:'the',context:'The the books remained.',substitution:''};
  const [strike] = interpretReview(ai,value(deletion)).ink;
  assert.equal(strike.mark.kind,'strike');
  assert.equal(strike.mark.labelLocation,null);
  const atGap = {...label,side:'below',left:.503,right:.536,top:.526,bottom:.542};
  const caret = {...example,edit:'insert-after',quote:'tried',context:'I tried fix this.',substitution:'to',
    gapX:.506,labelLocation:atGap};
  const [insertion] = interpretReview(ai,value(caret)).ink;
  assert.equal(insertion.mark.x,.506);
  assert.deepEqual(insertion.mark.sourceBox,anchors);
  assert.deepEqual(insertion.mark.labelLocation,stored(atGap));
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
