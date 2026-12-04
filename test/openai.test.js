import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newBatch} from '../src/model.ts';
import {assistedNew,suggestSetup,reviseSetup,basisFor,validateResult} from '../src/assistance.ts';
import {gradeCrop,draftRubric,SOURCE,ENDPOINT,wireAnchors} from '../src/responses.ts';
import {interpretReview} from '../src/interpret.ts';
const meta={width:595,height:842,rotate:0,printSafe:true};
const b=reviseSetup(assistedNew(newBatch('private-pdf-id','private-file.pdf','upload',[meta])),suggestSetup({kind:'upload',title:'Practice',prompt:'Describe an experience.',maxScore:25}));
const word=(x,x2)=>({x,x2,y:.1,y2:.15});
const lineAnchors={version:1,lines:[{id:'L3',box:word(.02,.64),words:[word(.02,.23),word(.25,.4),word(.43,.455),word(.49,.64)]}]};
const req={version:1,lineAnchors,basis:basisFor(b,0,'local-attempt'),kind:'upload',setup:b.setup,maxScore:25,
  scan:{width:595,height:842,inkCoverage:.1,borderInk:.01,contrast:170,rotationHint:'none',quality:'ok',proposedRegion:null,evidence:[]}};
const input={legible:true,transcript:'Everyone bring a book.\nI went home.',summary:'内容完整。',uncertainties:[],
  breakdown:b.setup.rubric.map(c=>({id:c.id,points:c.weight,reason:'有证据。'})),
  corrections:[{edit:'replace', writing:'active', issueId:'subject-verb', anchorId:'L3', line:1,quote:'bring',substitution:'brings',certain:true,left:.25,right:.4,top:.1,bottom:.15,reason:'主谓一致。'}]};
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
  const ok=await testConnection('unit-only',{model,reasoningEffort:'high',fetcher:async(url,options)=>{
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
      assert.deepEqual(JSON.parse(body.input[0].content[0].text), { task: req.setup.task, lineAnchors: wireAnchors(lineAnchors) });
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

test('uses a verified target only for active writing, keeps polish and unlocalized feedback off paper', () => {
  const edit = input.corrections[0];
  const read = (changes, context = req) => interpretReview(context, { ...input, corrections: [{ ...edit, ...changes }] });
  for (const writing of ['printed','crossed-out','superseded','unclear']) {
    assert.equal(read({writing}).ink.length, 0);
    assert.equal(read({writing}).pendingInk.length, 0);
  }
  const supplied = read({}, { ...req, setup: { ...req.setup, task: { title:'Task', prompt:'Begin with “Everyone bring a book.”' } } });
  assert.equal(supplied.pendingInk.length + supplied.ink.length, 0);
  const opt = read({edit:'note',substitution:'措辞可选'});
  assert.equal(opt.ink.length, 0);
  assert.equal(opt.pendingInk[0].edit,'note');
  const missing = read({anchorId:null,left:0,top:0,right:0,bottom:0});
  assert.equal(missing.ink.length, 0);
  assert.equal(missing.pendingInk[0].quote, 'bring');
  const old = { ...edit };
  for (const field of ['edit','anchorId','issueId','writing']) delete old[field];
  const legacy = interpretReview(req, { ...input, corrections: [old] });
  assert.equal(legacy.ink.length, 0);
  assert.match(legacy.pendingInk[0].locationReason,/早期/);
  const second = {...edit, issueId:'alternative', substitution:'brought'};
  assert.equal(interpretReview(req, {...input, corrections:[edit,second]}).ink.length,1);
});

test('insertion and deletion preserve operation and never rewrite the surrounding sentence', () => {
  const grade = (line, entry) => interpretReview(req, { ...input, transcript:line,
    corrections:[{...input.corrections[0], ...entry}] });
  const insert = grade('I prefer draw maps.', {edit:'insert-before',quote:'draw',substitution:'to',anchorId:null});
  assert.equal(insert.pendingInk[0].edit,'insert-before');
  assert.equal(insert.pendingInk[0].substitution,'to');
  const tooBroad = grade('I prefer draw maps.', {quote:'prefer draw',substitution:'prefer to draw',anchorId:null});
  assert.equal(tooBroad.pendingInk[0].quote, 'draw');
  assert.equal(tooBroad.pendingInk[0].edit, 'insert-before');
  assert.equal(tooBroad.pendingInk[0].substitution, 'to');
  const del = grade(input.transcript, {edit:'delete',quote:'bring',substitution:''});
  assert.equal(del.ink[0].mark.kind,'strike');
  assert.equal(del.ink[0].mark.label,'');
  assert.ok(del.ink[0].mark.target.y < del.ink[0].mark.y);
});

test('tiny punctuation and apparent crossing remain readable in review without emitting paper marks', () => {
  const base = input.corrections[0];
  const read = (context, c) => interpretReview(context, { ...input, corrections: [{...base, ...c}] });
  const period = read(req, {edit:'insert-after', quote:'book', substitution:'.'});
  assert.equal(period.ink.length,0);
  assert.equal(period.pendingInk[0].edit,'note');
  assert.match(period.pendingInk[0].locationReason,/标点/);
  const replace = read(req, {quote:'book.', substitution:'book!'});
  assert.equal(replace.ink.length,0);
  assert.equal(replace.pendingInk[0].edit,'note');
  const conflict = read({...req,lineAnchors:{version:1,lines:[{...lineAnchors.lines[0],blocked:[1]}]}}, {});
  assert.equal(conflict.ink.length,0);
  assert.equal(conflict.pendingInk[0].edit,'note');
  assert.match(conflict.pendingInk[0].locationReason,/划除/);
});

test('an aligned word box alone cannot settle a one-letter reading or an adjacent transposition', () => {
  const correction=input.corrections[0];
  // This second word has an independently located word box, but no character-level evidence.
  for (const [before,after] of [['form','farm'],['form','from']]) {
    const value={...input, transcript:'Everyone '+before+' a book.',
      corrections:[{...correction, quote:before, substitution:after}]};
    const result=interpretReview(req,value);
    assert.deepEqual(result.readingChecks,[before]);
    assert.equal(result.ink.length,0);
    assert.equal(result.pendingInk[0].substitution,after);
    assert.match(result.pendingInk[0].locationReason,/字形/);
    assert.equal(result.grade.score,25);
    assert.deepEqual(result.grade.breakdown,input.breakdown);
    const unscored=interpretReview({...req, setup:{...req.setup, scoringEnabled:false}},value);
    assert.deepEqual(unscored.readingChecks,[before]);
    assert.equal(unscored.grade,null);
  }
  // Adding a morphological ending does not depend on distinguishing two letter shapes.
  const normal=interpretReview(req,input);
  assert.deepEqual(normal.readingChecks ?? [],[]);
  assert.equal(normal.ink[0].mark.label,'brings');
});

test('Sol changes only the selected effort and returns the setting captured at dispatch', async () => {
  const sent = [];
  for (const choice of [undefined, 'high']) {
    const settings = {
      reasoningEffort: choice,
      fetcher: async (url, options) => {
        assert.equal(url, ENDPOINT);
        const body = JSON.parse(options.body);
        sent.push(body);
        settings.reasoningEffort = 'medium';
        return response(input);
      },
    };
    const r = await gradeCrop('unit-only', req, 'data:image/jpeg;base64,QQ==', settings);
    assert.equal(r.reasoningEffort, choice ?? 'medium');
    assert.equal(r.requestedModel, 'gpt-6.2-sol');
  }
  const [{reasoning: defaultReasoning, ...baseline}, {reasoning: highReasoning, ...candidate}] = sent;
  assert.deepEqual(defaultReasoning, {effort:'medium'});
  assert.deepEqual(highReasoning, {effort:'high'});
  assert.deepEqual(candidate, baseline);

  let count = 0;
  await assert.rejects(gradeCrop('unit-only', req, 'data:image/jpeg;base64,QQ==', {
    reasoningEffort:'unsupported',
    fetcher:async () => { count++; return response(input); },
  }), /推理强度/);
  assert.equal(count, 0);

  const custom = await gradeCrop('unit-only', req, 'data:image/jpeg;base64,QQ==', {
    model:'custom-model', reasoningEffort:'high',
    fetcher:async (_, init) => {
      assert.ok(!Object.hasOwn(JSON.parse(init.body), 'reasoning'));
      return response(input);
    },
  });
  assert.equal(custom.reasoningEffort, null);
});

test('effort rejection and truncated high-effort output surface once and preserve available usage', async () => {
  let posts = 0;
  const data = [
    {status:400, body:{error:{param:'reasoning.effort',message:'untrusted diagnostic'}}},
    {status:200, body:{status:'incomplete',incomplete_details:{reason:'max_output_tokens'},usage:{input_tokens:81,output_tokens:1024}}},
  ];
  for (const {status,body} of data) {
    await assert.rejects(gradeCrop('unit-only', req, 'data:image/jpeg;base64,QQ==', {
      reasoningEffort:'high',
      fetcher:async (_,init) => {
        assert.equal(JSON.parse(init.body).reasoning.effort,'high');
        posts++;
        return Response.json(body,{status});
      },
    }), e => {
      assert.ok(!e.message.includes('untrusted diagnostic'));
      if (status === 400) return /400.*high/.test(e.message);
      return /token 上限/.test(e.message) && e.usage.input === 81 && e.usage.output === 1024;
    });
  }
  assert.equal(posts,2);
});

test('metadata, default grading, explicit high and custom grading apply the matching network deadlines', async (t) => {
  const durations = [];
  t.mock.method(AbortSignal, 'timeout', ms => {
    durations.push(ms);
    return new AbortController().signal;
  });
  const {testConnection} = await import('../src/responses.ts');
  await testConnection('unit-only', {
    reasoningEffort:'high', fetcher:async () => Response.json({id:'gpt-6.2-sol'}),
  });
  for (const settings of [{},{reasoningEffort:'medium'},{reasoningEffort:'high'},{model:'custom',reasoningEffort:'high'}])
    await gradeCrop('unit-only', req, 'data:image/jpeg;base64,QQ==', {...settings, fetcher:async () => response(input)});
  assert.deepEqual(durations,[10000,180000,180000,475000,180000]);
});

test('spent POSTs instruct the user to check usage after a timeout, even after receiving headers', async (t) => {
  const timeout = new AbortController();
  t.mock.method(AbortSignal,'timeout', () => timeout.signal);
  let requests = 0;
  await assert.rejects(gradeCrop('unit-only',req,'data:image/jpeg;base64,QQ==',{
    reasoningEffort:'high',
    fetcher:async () => {
      requests++;
      return {ok:true, json:async () => {timeout.abort(); throw Error('read aborted');}};
    },
  }), /超时.*可能计费.*核对 OpenAI 用量/);
  assert.equal(requests,1);
});

test('an unrelated parameter error never blames reasoning strength or leaks the server message', async () => {
  await assert.rejects(gradeCrop('unit-only',req,'data:image/jpeg;base64,QQ==',{
    reasoningEffort:'high',
    fetcher:async () => Response.json({error:{param:'text.format',message:'untrusted message'}},{status:400}),
  }), e => /HTTP 400/.test(e.message) && !/强度|untrusted/.test(e.message));
});
