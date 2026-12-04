import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newBatch} from '../src/model.js';
import {assistedNew,suggestSetup,reviseSetup,basisFor,validateResult} from '../src/assistance.js';
import {gradeWithSol,interpretReview,draftWithSol,SOURCE,ENDPOINT} from '../src/openai.js';
const meta={width:595,height:842,rotate:0,printSafe:true};
const b=reviseSetup(assistedNew(newBatch('private-pdf-id','private-file.pdf','upload',[meta])),suggestSetup({kind:'upload',title:'Practice',prompt:'Describe an experience.',maxScore:25}));
const req={version:1,basis:basisFor(b,0,'local-attempt'),kind:'upload',setup:b.setup,maxScore:25,
  scan:{width:595,height:842,inkCoverage:.1,borderInk:.01,contrast:170,rotationHint:'none',quality:'ok',proposedRegion:null,evidence:[]}};
const input={legible:true,transcript:'Everyone bring a book.\nI went home.',summary:'内容完整。',uncertainties:[],
  breakdown:b.setup.rubric.map(c=>({id:c.id,points:c.weight,reason:'有证据。'})),
  corrections:[{line:1,quote:'bring',substitution:'brings',certain:true,left:.25,right:.4,top:.1,bottom:.15,reason:'主谓一致。'}]};
const response=value=>({ok:true,json:async()=>({status:'completed',usage:{input_tokens:456,output_tokens:123},output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(value)}]}]})});
test('Sol sends only image crop and teacher task, fixed origin, no retries, logging or provider-controlled binding',async()=>{
  let calls=0;
  const r=await gradeWithSol('unit-only',req,'data:image/jpeg;base64,VEVTVA==',{fetcher:async(url,options)=>{
    calls++;assert.equal(url,ENDPOINT);assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');
    const body=JSON.parse(options.body);assert.equal(body.model,'gpt-6.2-sol');assert.equal(body.store,false);assert.equal(body.text.format.strict,true);
    assert.ok(!options.body.includes('private-file')&&!options.body.includes('private-pdf')&&!options.body.includes('unit-only')&&!options.body.includes('local-attempt'));
    return response(input);
  }});assert.equal(calls,1);assert.equal(r.provider,SOURCE);assert.equal(r.basis.attemptId,'local-attempt');assert.equal(r.ink[0].mark.label,'brings');assert.equal(r.scoreSpot,null);
  assert.equal(r.grade.score,25);assert.equal(r.usage.output,123);assert.ok(Math.abs(r.ink[0].mark.x-.29)<1e-9);
  assert.throws(()=>validateResult({...r,provider:'offline-assistant-v1'},req));
});
test('ambiguous, ungrounded, out-of-range or uncertain ink withheld; illegible answer not scored',()=>{
  for(const correction of [{line:22},{left:-1},{certain:false},{quote:'soup'}]){
    const r=interpretReview(req,{...input,corrections:[{...input.corrections[0],...correction}]});assert.deepEqual(r.ink,[]);
  }
  assert.equal(interpretReview(req,{...input,transcript:'bring bring'}).ink.length,0);
  assert.equal(interpretReview(req,{...input,legible:false}).grade,null);
  assert.throws(()=>interpretReview(req,{...input,breakdown:[{id:'task',points:80,reason:'x'}]}));
});
test('HTTP errors sanitized; no external retry, incomplete/refusal never adopted',async()=>{
  let calls=0;
  await assert.rejects(gradeWithSol('test',req,'data:image/jpeg;base64,QQ==',{fetcher:async()=>{calls++;return {ok:false,status:401,json(){throw Error('must not return credentials')}}}}),/401/);
  assert.equal(calls,1);
  await assert.rejects(gradeWithSol('test',req,'data:image/jpeg;base64,QQ==',{fetcher:async()=>({ok:true,json:async()=>({status:'incomplete'})})}),/未完成/);
});
test('Sol task draft receives text only and requires exact criterion budget',async()=>{
  const task={title:'Exam',prompt:'Describe a garden.'},draft={...task,criteria:[{label:'内容',weight:25,guidance:'论据具体。'}]};
  const r=await draftWithSol('test',task,25,{fetcher:async(_,o)=>{assert.ok(!o.body.includes('input_image'));return response(draft);}});
  assert.equal(r.setup.rubric[0].weight,25);
  await assert.rejects(draftWithSol('test',task,20,{fetcher:async()=>response(draft)}),/满分|分值/);
});
