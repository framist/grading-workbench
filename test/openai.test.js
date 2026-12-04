import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newBatch} from '../src/model.ts';
import {assistedNew,suggestSetup,reviseSetup,basisFor,validateResult} from '../src/assistance.ts';
import {gradeCrop,draftRubric,SOURCE,ENDPOINT} from '../src/responses.ts';
import {interpretReview} from '../src/interpret.ts';
const meta={width:595,height:842,rotate:0,printSafe:true};
const b=reviseSetup(assistedNew(newBatch('private-pdf-id','private-file.pdf','upload',[meta])),suggestSetup({kind:'upload',title:'Practice',prompt:'Describe an experience.',maxScore:25}));
const req={version:1,basis:basisFor(b,0,'local-attempt'),kind:'upload',setup:b.setup,maxScore:25,
  scan:{width:595,height:842,inkCoverage:.1,borderInk:.01,contrast:170,rotationHint:'none',quality:'ok',proposedRegion:null,evidence:[]}};
const input={legible:true,transcript:'Everyone bring a book.\nI went home.',summary:'内容完整。',uncertainties:[],
  breakdown:b.setup.rubric.map(c=>({id:c.id,points:c.weight,reason:'有证据。'})),
  corrections:[{line:1,quote:'bring',substitution:'brings',certain:true,left:.25,right:.4,top:.1,bottom:.15,reason:'主谓一致。'}]};
const response=value=>({ok:true,json:async()=>({status:'completed',usage:{input_tokens:456,output_tokens:123},output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(value)}]}]})});
test('Responses API sends only image crop and teacher task, fixed origin, no retries, logging or provider-controlled binding',async()=>{
  let calls=0;
  const r=await gradeCrop('unit-only',req,'data:image/jpeg;base64,VEVTVA==',{fetcher:async(url,options)=>{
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
  await assert.rejects(gradeCrop('test',req,'data:image/jpeg;base64,QQ==',{fetcher:async()=>{calls++;return {ok:false,status:401,json(){throw Error('must not return credentials')}}}}),/401/);
  assert.equal(calls,1);
  await assert.rejects(gradeCrop('test',req,'data:image/jpeg;base64,QQ==',{fetcher:async()=>({ok:true,json:async()=>({status:'incomplete'})})}),/未完成/);
});
test('AI task draft receives text only and requires exact criterion budget',async()=>{
  const task={title:'Exam',prompt:'Describe a garden.'},draft={...task,criteria:[{label:'内容',weight:25,guidance:'论据具体。'}]};
  const r=await draftRubric('test',task,25,{fetcher:async(_,o)=>{assert.ok(!o.body.includes('input_image'));return response(draft);}});
  assert.equal(r.setup.rubric[0].weight,25);
  await assert.rejects(draftRubric('test',task,20,{fetcher:async()=>response(draft)}),/满分|分值/);
});

test('metadata test uses the configured model and never falls back to a billable request',async()=>{
  const {testConnection,validModel}=await import('../src/responses.ts');
  const model='ft:visual.test-1';
  let calls=0;
  const ok=await testConnection('unit-only',{model,fetcher:async(url,options)=>{
    calls++;
    assert.equal(url,'https://api.openai.com/v1/models/'+encodeURIComponent(model));
    assert.equal(options.method,'GET');assert.equal(options.body,undefined);assert.equal(options.redirect,'error');
    return Response.json({id:model});
  }});
  assert.match(ok,/尚未验证批阅能力或余额/);assert.equal(calls,1);
  for(const [status,pattern] of [[401,/Key 无效/],[403,/元数据权限/],[404,/不可见/],[429,/限制/]]){
    await assert.rejects(testConnection('unit-only',{model,fetcher:async()=>new Response('unit-only',{status})}),err=>!err.message.includes('unit-only')&&pattern.test(err.message));
  }
  await assert.rejects(testConnection('unit-only',{model,fetcher:async()=>{throw new Error('unit-only');}}),/网络或浏览器跨域/);
  await assert.rejects(testConnection('unit-only',{model,fetcher:async()=>Response.json({id:'other'})}),/不匹配/);
  assert.equal(validModel('../another-host'),false);assert.equal(validModel('a/b'),false);
});
test('full-page region is rejected before transport; custom model used for crop and provenance',async()=>{
  let called=0;
  const fetcher=async(_,init)=>{
    called++;const body=JSON.parse(init.body);assert.equal(body.model,'model-for-test');
    assert.equal(body.reasoning,undefined);return response(input);
  };
  const options={model:'model-for-test',fetcher};
  await assert.rejects(gradeCrop('unit-only',{...req,setup:{...req.setup,region:{x:0,y:0,x2:1,y2:1}}},'data:image/jpeg;base64,QQ==',options),/裁片/);
  assert.equal(called,0);const result=await gradeCrop('unit-only',req,'data:image/jpeg;base64,QQ==',options);
  assert.equal(result.requestedModel,'model-for-test');assert.equal(result.model,'model-for-test');assert.equal(called,1);
});

test('feedback-only requests omit scoring inputs and discard even malformed returned scores', async () => {
  const unscored = { ...req, setup: { ...req.setup, scoringEnabled: false, rubric: [] } };
  const result = await gradeCrop('unit-only', unscored, 'data:image/jpeg;base64,QQ==', {
    fetcher: async (_, init) => {
      const body = JSON.parse(init.body);
      assert.match(body.instructions, /Do not score/);
      assert.equal(body.text.format.name, 'essay_feedback');
      assert.deepEqual(JSON.parse(body.input[0].content[0].text), { task: req.setup.task });
      assert.ok(!Object.hasOwn(body.text.format.schema.properties, 'breakdown'));
      return response({ ...input, score: 90, breakdown: 'invalid', summary: '90 points' });
    },
  });
  assert.equal(result.grade, null);
  assert.equal(result.scoreSpot, null);
  assert.equal(result.transcript.text, input.transcript);
  assert.equal(result.ink.length, 1);
  assert.ok(!JSON.stringify(result).includes('90 points'));
});
