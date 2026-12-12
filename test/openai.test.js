import {test} from 'node:test';
import assert from 'node:assert/strict';
import {newBatch,FULL_PAGE} from '../src/model.ts';
import {assistedNew,suggestSetup,reviseSetup,basisFor,validateResult,markedChange,setJob,decide} from '../src/assistance.ts';
import {gradePage,draftRubric,draftTemplate,SOURCE,ENDPOINT,EFFORTS,SPEEDS,requestSpeed,validSpeed} from '../src/responses.ts';
import {getLocale, setLocale, instructionsForLanguage} from '../src/i18n.ts';
import {feedbackInstructions, gradeInstructions} from '../src/protocol.ts';
import {ReviewPool} from '../src/reviewPool.ts';
import {interpretReview} from '../src/interpret.ts';
import {SiteCreditError} from '../src/siteCredits.ts';
const meta={width:595,height:842,rotate:0,printSafe:true};
const b=reviseSetup(assistedNew(newBatch('private-pdf-id','private-file.pdf','upload',[meta])),suggestSetup({kind:'upload',title:'Practice',prompt:'Describe an experience.',maxScore:25}));
const req={version:1,basis:basisFor(b,0,'local-attempt'),kind:'upload',setup:{...b.setup,region:FULL_PAGE},maxScore:25,
  scan:{width:595,height:842,inkCoverage:.1,borderInk:.01,contrast:170,rotationHint:'none',quality:'ok',proposedRegion:null,evidence:[]}};
const input={taskMatch:'match',taskEvidence:'The student describes an experience.',legible:true,transcript:'Everyone bring a book.\nI went home.',summary:'内容完整。',uncertainties:[],
  breakdown:b.setup.rubric.map(c=>({id:c.id,points:c.weight,reason:'有证据。'})),
  corrections:[{source:'student',line:1,edit:'replace',quote:'bring',context:'Everyone bring a book.',
    substitution:'brings',gapX:null,certain:true,left:.25,right:.4,top:.1,bottom:.15,reason:'主谓一致。'}]};
const response=value=>Response.json({status:'completed',usage:{input_tokens:456,output_tokens:123},output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
test('grading language changes only instructions and is bound across queued pages', async () => {
  const originalLocale = getLocale();
  const image = 'data:image/jpeg;base64,RXhhbQ==';
  const task = {...req.setup.task, title:'中文与 Chinese', prompt:'Keep “Chinese” and 原稿 unchanged.'};
  try {
    for (const scoringEnabled of [true, false]) {
      const request = {...req, setup:{...req.setup, task, scoringEnabled}};
      const instructions = scoringEnabled ? gradeInstructions : feedbackInstructions;
      const bodies = [];
      const fetcher = async (_, init) => {
        bodies.push(JSON.parse(init.body));
        return response(input);
      };
      setLocale('zh');
      await gradePage('unit-only', request, image, {fetcher});
      const {instructions: chinese, ...chineseBody} = bodies[0];
      assert.equal(chinese, instructions);
      assert.match(chinese, /Chinese/);
      assert.deepEqual(JSON.parse(chineseBody.input[0].content[0].text).task, task);
      assert.equal(chineseBody.input[0].content[1].image_url, image);

      setLocale('en');
      const language = getLocale();
      const pool = new ReviewPool(1);
      const done = await pool.run([0, 1], index => async () => {
        // The second page starts after the first has completed and the UI is in Chinese.
        if (index === 1) assert.equal(getLocale(), 'zh');
        const result = await gradePage('unit-only', request, image, {language, fetcher});
        if (index === 0) setLocale('zh');
        return result;
      }, {signal:new AbortController().signal});
      assert.deepEqual(done.map(event => event.status), ['ready', 'ready']);
      assert.equal(bodies.length, 3);
      for (const {instructions: english, ...body} of bodies.slice(1)) {
        assert.deepEqual(body, chineseBody);
        assert.match(english, /teacher-facing feedback.*in English/);
        assert.doesNotMatch(english, /\bChinese\b/);
        assert.match(english, /Preserve original quotations, transcriptions, evidence and criterion IDs/);
        assert.equal(english, instructionsForLanguage(instructions, language));
      }
    }
  } finally {
    setLocale(originalLocale);
  }
});
test('Responses API sends only the reviewed full page and teacher-confirmed task, fixed origin, no retries, logging or provider-controlled binding',async()=>{
  let calls=0;
  const r=await gradePage('unit-only',req,'data:image/jpeg;base64,VEVTVA==',{fetcher:async(url,options)=>{
    calls++;assert.equal(url,ENDPOINT);assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');
    const body=JSON.parse(options.body);assert.equal(body.model,'gpt-6.2-sol');assert.equal(body.stream,true);assert.equal(body.store,false);assert.equal(body.text.format.strict,true);
    assert.ok(!options.body.includes('private-file')&&!options.body.includes('private-pdf')&&!options.body.includes('unit-only')&&!options.body.includes('local-attempt'));
    return response(input);
  }});assert.equal(calls,1);assert.equal(r.provider,SOURCE);assert.equal(r.basis.attemptId,'local-attempt');assert.equal(r.ink[0].mark.label,'brings');assert.equal(r.scoreSpot,null);
  assert.equal(r.grade.score,25);assert.equal(r.usage.output,123);assert.ok(Math.abs(r.ink[0].mark.x-.25)<1e-9);
  assert.throws(()=>validateResult({...r,provider:'offline-assistant-v1'},req));
});

test('site credits use same-origin session credentials and a unique ID for each explicit request', async () => {
  const image = 'data:image/jpeg;base64,VEVTVA==';
  const cardId = 'card-fixture';
  const ids = new Set();
  const activity = [];
  const credential = {cardId, trackRequest() {
    activity.push('start');
    return () => activity.push('finish');
  }};
  for (let index = 0; index < 2; index++) {
    await gradePage(credential, req, image, {fetcher: async (url, options) => {
      assert.equal(url, '/api/responses');
      assert.equal(options.mode, 'same-origin');
      assert.equal(options.credentials, 'same-origin');
      const headers = new Headers(options.headers);
      assert.equal(headers.has('Authorization'), false);
      assert.equal(headers.get('X-Card-Id'), cardId);
      const id = headers.get('X-Request-Id');
      assert.match(id, /^[0-9a-f-]{36}$/);
      ids.add(id);
      const body = JSON.parse(options.body);
      assert.equal(body.store, false);
      assert.equal(body.stream, true);
      assert.equal(body.input[0].content[1].image_url, image);
      assert.ok(!options.body.includes(cardId));
      return response(input);
    }});
  }
  assert.equal(ids.size, 2);
  assert.deepEqual(activity, ['start', 'finish', 'start', 'finish']);
});

test('site credit rejection stops new requests without negotiating a different key or exposing gateway text', async () => {
  const blocked = [];
  const image = 'data:image/jpeg;base64,VEVTVA==';
  const credential = {cardId: 'card-fixture', onBlocked: error => blocked.push(error.code)};
  let posts = 0;
  await assert.rejects(gradePage(credential, req, image, {fetcher: async () => {
    posts++;
    return Response.json({error: {code: 'insufficient_balance', message: 'private upstream text'}}, {status: 402});
  }}), error => error instanceof SiteCreditError && !error.message.includes('private upstream text'));
  await assert.rejects(gradePage({...credential, beforeSend() { throw new SiteCreditError('login_required'); }}, req, image, {
    fetcher: async () => { posts++; throw new Error('stale session must stay local'); },
  }), error => error instanceof SiteCreditError && error.code === 'login_required');
  assert.equal(posts, 1);
  assert.deepEqual(blocked, ['insufficient_balance', 'login_required']);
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
  await assert.rejects(gradePage('test',req,'data:image/jpeg;base64,QQ==',{fetcher:async()=>{calls++;return {ok:false,status:401,json(){throw Error('must not return credentials')}}}}),/401/);
  assert.equal(calls,1);
  await assert.rejects(gradePage('test',req,'data:image/jpeg;base64,QQ==',{fetcher:async()=>Response.json({status:'incomplete'})}),/未完成/);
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
  assert.equal(ok,'已连接，可访问此模型。');assert.equal(calls,1);
  for(const [status,pattern] of [[401,/Key 无效/],[403,/元数据权限/],[404,/不可见/],[429,/限制/]]){
    await assert.rejects(testConnection('unit-only',{model,fetcher:async()=>new Response('unit-only',{status})}),err=>!err.message.includes('unit-only')&&pattern.test(err.message));
  }
  await assert.rejects(testConnection('unit-only',{model,fetcher:async()=>{throw new Error('unit-only');}}),/网络或浏览器跨域/);
  await assert.rejects(testConnection('unit-only',{model,fetcher:async()=>Response.json({id:'other'})}),/不匹配/);
  assert.equal(validModel('../another-host'),false);assert.equal(validModel('a/b'),false);
});
test('partial page is rejected before transport; custom model used for the page and provenance',async()=>{
  let called=0;
  const fetcher=async(_,init)=>{
    called++;const body=JSON.parse(init.body);assert.equal(body.model,'model-for-test');
    assert.equal(body.reasoning,undefined);return response(input);
  };
  const options={model:'model-for-test',fetcher};
  await assert.rejects(gradePage('unit-only',{...req,setup:{...req.setup,region:{x:0.1,y:0.2,x2:0.9,y2:0.7}}},'data:image/jpeg;base64,QQ==',options),/整页/);
  assert.equal(called,0);const result=await gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',options);
  assert.equal(result.requestedModel,'model-for-test');assert.equal(result.model,'model-for-test');assert.equal(called,1);
});

test('feedback-only requests omit scoring inputs and discard even malformed returned scores', async () => {
  const unscored = { ...req, setup: { ...req.setup, scoringEnabled: false, rubric: [] } };
  const result = await gradePage('unit-only', unscored, 'data:image/jpeg;base64,QQ==', {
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
    const r = await gradePage('unit-only', req, 'data:image/jpeg;base64,QQ==', settings);
    assert.equal(r.reasoningEffort, choice ?? 'medium');
    assert.equal(r.requestedModel, 'gpt-6.2-sol');
  }
  const [{reasoning: defaultReasoning, ...baseline}, {reasoning: highReasoning, ...candidate}] = sent;
  assert.deepEqual(defaultReasoning, {effort:'medium'});
  assert.deepEqual(highReasoning, {effort:'high'});
  assert.deepEqual(candidate, baseline);

  let count = 0;
  await assert.rejects(gradePage('unit-only', req, 'data:image/jpeg;base64,QQ==', {
    reasoningEffort:'unsupported',
    fetcher:async () => { count++; return response(input); },
  }), /推理强度/);
  assert.equal(count, 0);

  const custom = await gradePage('unit-only', req, 'data:image/jpeg;base64,QQ==', {
    model:'custom-model', reasoningEffort:'max',serviceSpeed:'ultrafast',
    fetcher:async (_, init) => {
      assert.ok(!Object.hasOwn(JSON.parse(init.body), 'reasoning'));
      assert.equal(JSON.parse(init.body).service_tier,'default');
      return response(input);
    },
  });
  assert.equal(custom.reasoningEffort, null);
  assert.equal(custom.serviceSpeed,'default');
});

test('Sol sends independent, explicit speed and effort on each request and prices only the served tier', async () => {
  assert.deepEqual(EFFORTS,['low','medium','high','xhigh','max']);
  assert.deepEqual(SPEEDS,['default','fast','ultrafast']);
  for (const effort of EFFORTS) for (const speed of SPEEDS) {
    const posts=[];
    const settings={reasoningEffort:effort, serviceSpeed:speed,fetcher:async (url,init) => {
      const body=JSON.parse(init.body);
      posts.push([url,init.method,body.service_tier,body.reasoning.effort]);
      settings.serviceSpeed='default';
      const data=await response(input).json();
      return Response.json({...data,model:'gpt-6.2-sol',service_tier:'default',
        usage:{...data.usage,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}}});
    }};
    const result=await gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',settings);
    assert.deepEqual(posts,[[ENDPOINT,'POST',speed,effort]]);
    assert.equal(result.serviceSpeed,speed);
    assert.equal(result.reasoningEffort,effort);
    assert.equal(result.usage.estimate.tier,'Standard');
    assert.equal(result.usage.estimate.nanoUSD,456*2000+123*10000);
  }
  let calls=0;
  for (const invalid of ['priority','standard','auto','turbo','',null]) {
    assert.equal(validSpeed(invalid),false);
    await assert.rejects(gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',{
      serviceSpeed:invalid,fetcher:async()=>{calls++;return response(input);},
    }),/服务速度/);
  }
  assert.equal(calls,0);
  assert.equal(requestSpeed('ft:private','ultrafast'),'default');
  assert.equal(requestSpeed('gpt-6.2-sol'),'default');
});

test('rejection of accelerated processing surfaces once without replay or downgrade', async () => {
  for (const status of [400,403,429]) {
    const sent=[];
    await assert.rejects(gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',{
      serviceSpeed:'ultrafast',fetcher:async(url,init)=>{
        sent.push([url,JSON.parse(init.body).service_tier]);
        return Response.json({error:{param:'service_tier',message:'internal-only'}},{status});
      },
    }),e=>e.message.includes(String(status)) && e.message.includes('超快') && !e.message.includes('internal-only'));
    assert.deepEqual(sent,[[ENDPOINT,'ultrafast']]);
  }
  const fast=await gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',{
    serviceSpeed:'fast',fetcher:async()=>response(input),
  });
  assert.equal(fast.serviceSpeed,'fast');
  assert.equal(fast.usage.serviceTier,undefined);
  assert.equal(fast.usage.estimate,undefined);
});

test('scored and feedback-only template drafts bind the chosen speed and effort before dispatch',async()=>{
  const task={title:'Garden',prompt:'Describe a garden.',maximum:25,maximumEvidence:'满分25分',
    reviewGuidance:'Use relevant details.',criteria:[{label:'Details',guidance:'Reward observations.',weight:25}],uncertainties:[]};
  for (const scoringEnabled of [false,true]) {
    const opts={reasoningEffort:'xhigh',serviceSpeed:'fast',fetcher:async(url,init)=>{
      assert.equal(url,ENDPOINT);
      const body=JSON.parse(init.body);
      assert.equal(body.service_tier,'fast');
      assert.equal(body.reasoning.effort,'xhigh');
      assert.equal(body.text.format.name,scoringEnabled ? 'batch_template_draft' : 'batch_task_only');
      opts.serviceSpeed='ultrafast';
      opts.reasoningEffort='low';
      return response(task);
    }};
    const draft=await draftTemplate('unit-only',{materials:'Describe a garden.\n满分25分',crop:null,answerRegion:null,scoringEnabled},opts);
    assert.equal(draft.serviceSpeed,'fast');
    assert.equal(draft.reasoningEffort,'xhigh');
    assert.equal(draft.usage.serviceTier,undefined);
  }
});

test('effort rejection and truncated high-effort output surface once and preserve available usage', async () => {
  let posts = 0;
  const data = [
    {status:400, body:{error:{param:'reasoning.effort',message:'untrusted diagnostic'}}},
    {status:200, body:{status:'incomplete',incomplete_details:{reason:'max_output_tokens'},usage:{input_tokens:81,output_tokens:1024}}},
  ];
  for (const {status,body} of data) {
    await assert.rejects(gradePage('unit-only', req, 'data:image/jpeg;base64,QQ==', {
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
  for (const settings of [{},{reasoningEffort:'low'},{reasoningEffort:'medium'},{reasoningEffort:'high'},
    {reasoningEffort:'xhigh'},{reasoningEffort:'max'},{model:'custom',reasoningEffort:'high'}])
    await gradePage('unit-only', req, 'data:image/jpeg;base64,QQ==', {...settings, fetcher:async () => response(input)});
  assert.deepEqual(durations,[10000,180000,180000,180000,475000,600000,600000,180000]);
});

test('spent POSTs instruct the user to check usage after a timeout, even after receiving headers', async (t) => {
  const timeout = new AbortController();
  t.mock.method(AbortSignal,'timeout', () => timeout.signal);
  let requests = 0;
  await assert.rejects(gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',{
    reasoningEffort:'high',
    fetcher:async () => {
      requests++;
      return {ok:true, headers:new Headers({'Content-Type':'application/json'}), json:async () => {timeout.abort(); throw Error('read aborted');}};
    },
  }), /超时.*可能计费.*核对 OpenAI 用量/);
  assert.equal(requests,1);
});

test('an unrelated parameter error never blames reasoning strength or leaks the server message', async () => {
  await assert.rejects(gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',{
    reasoningEffort:'high',
    fetcher:async () => Response.json({error:{param:'text.format',message:'untrusted message'}},{status:400}),
  }), e => /HTTP 400/.test(e.message) && !/强度|untrusted/.test(e.message));
});

test('metered incomplete, malformed, refused and unsuccessful replies keep the same cost on the error', async () => {
  const receipt = {
    model:'gpt-6.2-sol', service_tier:'fast',
    usage:{input_tokens:2, output_tokens:1,input_tokens_details:{cached_tokens:1,cache_write_tokens:0}},
  };
  const output = content => [{type:'message',role:'assistant',content}];
  const examples = [
    [200, {status:'incomplete',incomplete_details:{reason:'max_output_tokens'}}],
    [200, {status:'completed',output:output([{type:'output_text',text:'{'}])}],
    [200, {status:'completed',output:output([{type:'output_text',text:'null'}])}],
    [200, {status:'completed',output:output([{type:'refusal'}])}],
    [400, {error:{param:'reasoning.effort'}}],
  ];
  let calls = 0;
  for (const [status, data] of examples) {
    await assert.rejects(gradePage('unit-only', req, 'data:image/jpeg;base64,QQ==', {
      fetcher:async () => { calls++; return Response.json({...receipt, ...data}, {status}); },
    }), err => err.usage?.estimate?.nanoUSD === 24200);
  }
  assert.equal(calls, examples.length);
});

test('one grading or feedback POST consumes SSE and uses only the terminal output and receipt', async () => {
  const meter = {model:'gpt-6.2-sol',service_tier:'default',usage:{
    input_tokens:10, output_tokens:20, output_tokens_details:{reasoning_tokens:12},
    input_tokens_details:{cached_tokens:2,cache_write_tokens:0},
  }};
  for (const scoring of [false,true]) {
    const events = [];
    const enabled = {...req, setup:{...req.setup,scoringEnabled:scoring}};
    let calls = 0;
    const result = await gradePage('unit-only',enabled,'data:image/jpeg;base64,QQ==',{
      onProgress:e => events.push(e),
      fetcher:async (_,init) => {
        calls++;
        assert.equal(JSON.parse(init.body).stream,true);
        const body = [
          {type:'response.created',response:{status:'in_progress'}},
          {type:'response.output_text.delta',delta:'untrusted unfinished transcript'},
          {type:'response.output_text.done',text:'not the final grade'},
          {type:'response.completed',response:{...meter,status:'completed',
            output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(input)}]}]}},
        ].map(e => 'data: '+JSON.stringify(e)+'\r\n\r\n').join('');
        return new Response(body,{headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
      },
    });
    assert.equal(calls,1);
    assert.equal(result.transcript.text,input.transcript);
    assert.equal(result.grade?.score ?? null,scoring ? 25 : null);
    assert.equal(result.usage.estimate.nanoUSD,216200);
    assert.deepEqual(events.map(e=>e.phase), ['sending','waiting','receiving']);
    assert.ok(!JSON.stringify(events).includes('transcript'));
  }
});

test('SSE incomplete and failed terminals keep their receipt and never produce a grade or retry', async () => {
  for (const status of ['incomplete','failed','cancelled']) {
    let calls = 0;
    await assert.rejects(gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',{
      fetcher:async () => {
        calls++;
        const envelope = {status,model:'gpt-6.2-sol',service_tier:'default',
          usage:{input_tokens:3,output_tokens:1,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}},
          incomplete_details:{reason:'max_output_tokens'},error:{message:'secret diagnostic'}};
        return new Response('data: '+JSON.stringify({type:'response.'+status,response:envelope})+'\n\n',{
          headers:{'Content-Type':'text/event-stream'},
        });
      },
    }), e => e.usage?.estimate?.nanoUSD === 16000 && (e.name === 'AbortError') === (status === 'cancelled') && !e.message.includes('secret diagnostic'));
    assert.equal(calls,1);
  }
});

test('official terminal input can stand alone for streamed and JSON responses; no counting request or invented output', async () => {
  for (const sse of [true,false]) for (const status of ['completed','incomplete','failed','cancelled']) {
    const snapshots = [], posts = [];
    const final = {status,usage:{input_tokens:0},output:[{type:'message',role:'assistant',
      content:[{type:'output_text',text:JSON.stringify(input)}]}]};
    const result = gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',{
      onProgress:e => { if ('reportedInput' in e) snapshots.push(e.reportedInput); },
      fetcher:async (url,init) => {
        posts.push([url,init.method]);
        if (!sse) return Response.json(final);
        const records = [
          {type:'response.created',response:{status:'in_progress',usage:{input_tokens:13}}},
          {type:'response.'+status,response:final},
        ];
        return new Response(records.map(v=>'data: '+JSON.stringify(v)+'\n\n').join(''),
          {headers:{'Content-Type':'text/event-stream'}});
      },
    });
    if (status === 'completed') assert.equal((await result).usage,null);
    else await assert.rejects(result,e=>e.usage===null);
    assert.deepEqual(snapshots,sse ? [13,0] : [0]);
    assert.deepEqual(posts,[['https://api.openai.com/v1/responses','POST']]);
  }
});

test('hanging SSE reads abort on cancellation and hard deadline without retry or fabricated usage', async t => {
  for (const expires of [false,true]) {
    const ctl = new AbortController(), timeout = new AbortController();
    t.mock.method(AbortSignal, 'timeout', () => timeout.signal);
    const started = Promise.withResolvers();
    let calls = 0, released = 0;
    const run = gradePage('unit-only', req, 'data:image/jpeg;base64,QQ==', {
      signal:ctl.signal,
      fetcher:async () => {
        calls++;
        return new Response(new ReadableStream({
          pull:() => { started.resolve(); }, cancel:() => { released++; },
        }), {headers:{'Content-Type':'text/event-stream'}});
      },
    });
    await started.promise;
    await new Promise(resolve => setImmediate(resolve));
    (expires ? timeout : ctl).abort();
    await assert.rejects(run, e => e.usage === null && (expires ? /超时.*可能计费/.test(e.message) : e.name === 'AbortError'));
    assert.equal(calls,1);
    assert.equal(released,1);
  }
});

test('unrecognized content type does not cause a second request or a JSON replay', async () => {
  let calls = 0;
  await assert.rejects(gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',{
    fetcher:async()=>{calls++; return new Response('{"status":"completed","output":[]}');},
  }),e => /事件流或 JSON/.test(e.message) && e.usage === null);
  assert.equal(calls,1);
});

test('streaming parameter rejection explains the option without a nonstreaming retry', async () => {
  let requests = 0;
  await assert.rejects(gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',{
    fetcher:async () => {
      requests++;
      return Response.json({error:{param:'stream',message:'untrusted diagnostic'}},{status:400});
    },
  }),e => /400.*流式批阅/.test(e.message) && !e.message.includes('untrusted'));
  assert.equal(requests,1);
});

test('cancellation at a terminal chunk preserves its receipt without exposing a result', async () => {
  const ctl = new AbortController();
  const terminal = {type:'response.completed',response:{status:'completed',model:'gpt-6.2-sol',service_tier:'default',
    usage:{input_tokens:2,output_tokens:1,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}},output:[]}};
  const body = [{type:'response.output_text.delta',delta:'visible'},terminal]
    .map(e => 'data: ' + JSON.stringify(e) + '\n\n').join('');
  await assert.rejects(gradePage('unit-only',req,'data:image/jpeg;base64,QQ==',{
    signal:ctl.signal,
    onProgress:e => { if (e.phase === 'receiving') ctl.abort(); },
    fetcher:async () => new Response(body,{headers:{'Content-Type':'text/event-stream'}}),
  }), e => e.name === 'AbortError' && e.usage?.estimate?.nanoUSD === 14000);
});

test('only the confirmed batch brief and rubric reach the network; local paper metadata stays local', async () => {
  const task = { ...req.setup.task, reviewGuidance: 'Preserve plausible endings.' };
  const setup = {
    ...req.setup,
    task: { ...task, oldFilename: 'private-extra' },
    rubric: req.setup.rubric.map(row => ({ ...row, priorSource: 'private-extra' })),
  };
  const page = 'data:image/jpeg;base64,V0hPTEU=';
  await gradePage('unit-only', { ...req, setup, privacyMasks: [{ x:0,y:0,x2:.3,y2:.05 }] }, page, {
    fetcher: async (_, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.input.length, 1);
      const content = body.input[0].content;
      assert.equal(content.length, 2);
      assert.deepEqual(JSON.parse(content[0].text), { task, rubric:req.setup.rubric, maximum:25 });
      assert.deepEqual(content[1], { type:'input_image', image_url:page, detail:'high' });
      assert.doesNotMatch(init.body, /private-extra|private-file|private-pdf|local-attempt|privacyMasks|proposedRegion/);
      return response(input);
    },
  });
});

test('mixed-subject reviews require teacher scope and keep original notation in either feedback language', async () => {
  const task = {title:'分科练习', prompt:'每页可为不同科目的独立题，按本页印刷题干批阅。'};
  const rubric = [{id:'reasoning', label:'解题过程', weight:25, guidance:'核对算式和单位。'}];
  const transcript = '总路程是3×5=12米。';
  const correction = {...input.corrections[0], quote:'12', substitution:'15', context:'3×5=12米', reason:'核对乘法。'};
  for (const language of ['zh','en']) for (const scoringEnabled of [true, false]) {
    const request = {...req, setup:{...req.setup, task, rubric, scoringEnabled}};
    const result = await gradePage('unit-only', request, 'data:image/jpeg;base64,QQ==', {
      language,
      fetcher: async (_, init) => {
        const body = JSON.parse(init.body);
        assert.match(body.instructions, /Only if the confirmed task explicitly allows different questions or subjects/);
        assert.match(body.instructions, /If the question varies by page and cannot be identified, return uncertain/);
        assert.match(body.instructions, /For a story continuation/);
        assert.doesNotMatch(body.instructions, /as an English teacher/);
        assert.deepEqual(JSON.parse(body.input[0].content[0].text),
          scoringEnabled ? {task, rubric, maximum:25} : {task});
        return response({...input, taskEvidence:'按题干“每秒3米，持续5秒”求路程。', transcript,
          corrections:[correction], breakdown:[{id:'reasoning', points:20, reason:'列式正确，乘积有误。'}]});
      },
    });
    assert.equal(result.transcript.text, transcript);
    assert.equal(result.ink[0].mark.excerpt, '12');
    assert.equal(result.ink[0].mark.label, '15');
    assert.equal(result.grade?.score, scoringEnabled ? 20 : undefined);
  }
});

test('unrelated and unverified tasks retain evidence and receipt but cannot generate adoptable work', () => {
  const usage = { input:3, output:2 };
  for (const scoringEnabled of [true, false]) {
    for (const [asked, taskEvidence, expected] of [
      ['mismatch','This is a notice, whereas the batch asks for a narrative.','mismatch'],
      ['uncertain','The task is obscured.','uncertain'],
      ['match','  ','uncertain'],
      [undefined,undefined,'uncertain'],
    ]) {
      const result = interpretReview({ ...req, setup:{ ...req.setup, scoringEnabled } }, {
        ...input, taskMatch:asked, taskEvidence, breakdown:[{ id:'wrong-task', points:100, reason:'Unrelated rubric.' }],
      }, usage);
      assert.equal(result.taskMatch, expected);
      assert.equal(result.taskEvidence, taskEvidence?.trim() ?? '');
      assert.equal(result.priority, 'urgent');
      assert.equal(result.transcript, null);
      assert.equal(result.grade, null);
      assert.equal(result.scoreSpot, null);
      assert.deepEqual(result.ink, []);
      assert.deepEqual(result.usage, usage);
    }
  }
});

test('separated and interleaved print are withheld, with only the student suffix available for a correction', () => {
  const printed = 'Describe an experience.';
  for (const gap of [' ','\n']) {
    const studentLine = gap === '\n' ? 2 : 1;
    const result = interpretReview(req, {
      ...input, transcript:printed + gap + input.transcript,
      corrections:[
        { ...input.corrections[0], line:1, source:'student', quote:'Describe', substitution:'Described' },
        { ...input.corrections[0], line:studentLine },
        { ...input.corrections[0], line:studentLine, source:'printed', left:.6 },
        { ...input.corrections[0], line:studentLine, source:'uncertain', left:.7 },
      ],
    });
    assert.equal(result.transcript.text, input.transcript);
    assert.equal(result.transcript.origin, 'model-page');
    assert.deepEqual(result.ink.map(s => s.mark.excerpt), ['bring']);
    assert.match(result.ink[0].reason, /第 1 行/);
    assert.equal(result.grade, null);
  }
  for (const transcript of [printed,'[?] … [?]']) {
    const result = interpretReview(req, { ...input, transcript });
    assert.equal(result.grade,null);
    assert.deepEqual(result.ink,[]);
  }
});

test('paragraph separators may be unnumbered but every shifted quote still needs unambiguous evidence', () => {
  const transcript = 'My story.\n \nEveryone bring a book.\nI went home.';
  const afterBreak = {...input.corrections[0],line:2};
  const review = (corrections, text=transcript) => interpretReview(req,{...input,transcript:text,corrections});
  const shifted = review([afterBreak]);
  assert.equal(shifted.transcript.text, transcript);
  assert.match(shifted.ink[0].mark.id, /^ai-3-/);
  assert.match(shifted.ink[0].reason, /第 3 行/);
  assert.deepEqual(review([{...afterBreak,line:3}]).ink, shifted.ink);
  assert.deepEqual(review([afterBreak], 'Everyone bring a book.\n\nEveryone bring a book.').ink, []);
  assert.deepEqual(review([afterBreak], 'My story.\nI went home.\nEveryone bring a book.').ink, []);
  assert.deepEqual(review([afterBreak], 'Describe an experience.\n\nEveryone bring a book.').ink, []);
  const literal = {...afterBreak,line:4,quote:'went',context:'I went home.',substitution:'go'};
  assert.deepEqual(review([afterBreak,literal]).ink.map(i=>i.mark.excerpt), ['went']);
});

test('positions are measured in whole-page coordinates; masked, ungrounded and doubtful marks stay off paper', () => {
  const correction = input.corrections[0];
  const low = { ...correction,left:.05,top:.91,right:.11,bottom:.94 };
  const result = interpretReview(req, { ...input,corrections:[low] });
  const mark = result.ink[0].mark;
  assert.deepEqual([mark.x,mark.x2,mark.y,mark.y2],[.05,.11,.94,.94]);
  const mask = { x:.10,y:.92,x2:.2,y2:.99 };
  const masked = interpretReview({ ...req,privacyMasks:[mask] }, { ...input,corrections:[low] });
  assert.deepEqual(masked.ink,[]);
  assert.match(masked.notes.join(''), /遮挡/);
  for (const change of [{ top:.1,bottom:.9 }, { certain:false }, { left:NaN }]) {
    const held = interpretReview(req,{ ...input,corrections:[{...low,...change}] });
    assert.deepEqual(held.ink,[]);
    assert.match(held.notes.join(''),/需人工定位.*bring/);
  }
  const substring = interpretReview(req,{ ...input,transcript:'I am bringing a book.' });
  assert.deepEqual(substring.ink,[]);
});

test('the scored and unscored provider requests produce the same grounded inline operations', async () => {
  const transcript = 'We hope visit the gallery.\nThe the guide arrive early.\nShe gave a nice explanation.\nA hush fell over the room.';
  const row = (line, edit, quote, substitution, context, left, right, gapX = null) => ({
    source:'student', line, edit, quote, context, substitution, gapX, certain:true, left, right,
    top:line * .1, bottom:line * .1 + .02, reason:'原句有据，可对照原稿。',
  });
  const corrections = [
    row(1,'insert-after','hope','to','We hope visit',.14,.20,.209),
    row(2,'delete','the','','the guide',.16,.21),
    row(2,'replace','arrive','arrives','guide arrive early',.37,.47),
    row(3,'optional','nice','clear','a nice explanation',.30,.36),
    row(4,'praise','A hush fell over the room','','A hush fell over the room.',.12,.56),
  ];
  for (const scoringEnabled of [true,false]) {
    const review = await gradePage('unit-only',{...req,setup:{...req.setup,scoringEnabled}},
      'data:image/jpeg;base64,QQ==', { fetcher: async (_, init) => {
        const body = JSON.parse(init.body);
        const fields = body.text.format.schema.properties.corrections.items;
        assert.deepEqual(fields.properties.edit.enum,['replace','delete','insert-before','insert-after','optional','praise']);
        for (const field of ['edit','context','gapX']) assert.ok(fields.required.includes(field));
        assert.match(body.instructions,/no target count/i);
        assert.match(body.instructions,/Exclude optional refinements and doubtful readings from deductions|Do not score/);
        return response({...input,transcript,corrections});
      }});
    const marks = review.ink.map(i => i.mark);
    assert.deepEqual(marks.map(m=>m.kind),['caret','strike','underline','refine','praise']);
    assert.deepEqual(marks.map(m=>m.label),['to','','arrives','clear','']);
    assert.equal(marks[4].excerpt, 'A hush fell over the room');
    assert.match(marks[4].note,/亮点/);
    assert.deepEqual([marks[0].x,marks[0].x2,marks[0].y,marks[0].y2],[.209,.209,.1+.02,.1+.02]);
    assert.deepEqual(marks[0].sourceBox,{x:.14,x2:.2,y:.1,y2:.1+.02});
    assert.equal(marks[1].y,(.2+.2+.02)/2);
    assert.equal(marks[1].y2,marks[1].y);
    assert.match(marks[0].note,/hope.*后补.*to/);
    assert.match(marks[3].note,/可选润色/);
    assert.equal(review.grade?.score ?? null,scoringEnabled?25:null);
  }
});

test('a caret needs both a verbatim anchor and a nearby measured gap on the specified side', () => {
  const transcript = 'I tried walk home.';
  const c = {...input.corrections[0],edit:'insert-before',quote:'walk',context:'tried walk home',
    substitution:'to',left:.4,right:.48,gapX:.391};
  const interpret = (changes, text = transcript, masks = []) => interpretReview(
    {...req,privacyMasks:masks}, {...input,transcript:text,corrections:[{...c,...changes}]});
  const mark = interpret({}).ink[0].mark;
  assert.equal(mark.kind,'caret');
  assert.equal(mark.x,.391);
  assert.match(mark.note,/walk.*前补.*to/);
  for (const patch of [{gapX:.45},{gapX:.4},{gapX:.09},{gapX:null},{gapX:NaN},
    {certain:false},{context:'walk'},{context:'want to walk'},{edit:'insert-after'},
    {edit:'replace',substitution:'to walk',gapX:null},{quote:'tried walk'},
    {edit:'delete'},{edit:'invented'}, {substitution:''}])
    assert.equal(interpret(patch).ink.length,0,JSON.stringify(patch));
  assert.equal(interpret({context:'to walk home'},'I tried to walk home.').ink.length,0);
  assert.equal(interpret({line:2,context:'walk home'},'I tried to\nwalk home.').ink.length,0);
  assert.equal(interpret({line:1,edit:'insert-after',quote:'tried',context:'I tried',gapX:.488},
    'I tried\nto walk home.').ink.length,0);
  assert.equal(interpret({},transcript,[{x:.388,x2:.394,y:.12,y2:.16}]).ink.length,0);
  assert.equal(interpret({},transcript,[{x:.395,x2:.397,y:.11,y2:.13}]).ink.length,0);
  const unverified = {...c}; delete unverified.edit; delete unverified.context; delete unverified.gapX;
  assert.equal(interpretReview(req,{...input,transcript,corrections:[unverified]}).ink.length,0);
});

test('repeated words can be located by exact local context; contradictory or uncertain evidence stays off paper', () => {
  const transcript = 'I set the the box down.';
  const c = {...input.corrections[0],edit:'delete',quote:'the',context:'the box down',substitution:''};
  const run = (...corrections) => interpretReview(req,{...input,transcript,corrections});
  assert.equal(run(c).ink[0].mark.kind,'strike');
  assert.equal(run(c,c).ink.length,1);
  assert.equal(run({...c,context:'the the box'}).ink.length,0);
  assert.equal(run({...c,context:'the'}).ink.length,0);
  assert.equal(run(c,{...c,edit:'replace',substitution:'a'}).ink.length,0);
  assert.equal(run({...c,context:'the box',certain:false}).ink.length,0);
  assert.equal(run({...c,edit:'optional',substitution:'a'},c).ink[0].mark.kind,'strike');
  assert.equal(run(c,{...c,edit:'optional',substitution:'a'}).ink[0].mark.kind,'strike');
  assert.equal(run({...c,edit:'optional',substitution:'a'},{...c,edit:'optional',substitution:'one'},c).ink[0].mark.kind,'strike');
  assert.equal(run({...c,source:'printed'}).ink.length,0);
});

test('a Chinese or mathematical quote still needs a unique, verbatim context and a complete token', () => {
  const marks = (transcript, quote, context, substitution) => interpretReview(req, {
    ...input, transcript, corrections:[{...input.corrections[0],quote,context,substitution}],
  }).ink.map(entry => entry.mark);

  const repeated = '先说水位上升，后说水位下降。';
  const [second] = marks(repeated,'水位','说水位下降','流量');
  assert.equal(second.id, 'ai-1-word-' + repeated.lastIndexOf('水位') + '-2');
  assert.equal(second.excerpt, '水位');
  assert.deepEqual(marks(repeated,'水位','说水位','流量'),[]);
  assert.deepEqual(marks(repeated,'水位',repeated,'流量'),[]);
  assert.deepEqual(marks(repeated,'水位','水位','流量'),[]);
  assert.deepEqual(marks(repeated,'水位','水位降低','流量'),[]);

  assert.equal(marks('所以共需15米绳子。','15','需15米','12')[0].label,'12');
  assert.equal(marks('算出v=3.5m/s可知','3.5m/s','v=3.5m/s','7m/s')[0].excerpt,'3.5m/s');
  for (const [text,quote,context] of [
    ['所以共需15米绳子。','5','需15米'],
    ['所以共需15米绳子。','5','5米'],
    ['得到3.5米','3','得到3.5米'],
    ['得到3.5米','5','5米'],
    ['原式是2x+1','x','是2x+1'],
    ['原文是bringing','bring','是bringing'],
    ['原文是bringing it','ing','ing it'],
  ]) assert.deepEqual(marks(text,quote,context,'1'),[],context);
});

test('a complete factor can be corrected inside an implicit product with explicit subscript notation', () => {
  const edits = (transcript, quote, context, substitution) => interpretReview(req, {
    ...input, transcript, corrections:[{...input.corrections[0],quote,context,substitution}],
  }).ink.map(({mark}) => [mark.excerpt, mark.label]);
  const math = '(x₁ − x₂)² = (x₁ + x₂)² − 2x₁x₂';
  assert.deepEqual(edits(math,'2','− 2x₁x₂','4'), [['2','4']]);
  assert.deepEqual(edits('x = v_Bt = 5 × 0.6','v_B','x = v_Bt','v_C'), [['v_B','v_C']]);
  for (const [line,quote,substitution] of [
    ['x = 12x₁x₂','2','4'], ['x = 2.5x₁x₂','2','4'], ['x = 2.5x₁x₂','5','4'],
    ['x = 2x₁x₂ + 2x₁x₂','2','4'], ['x = 2x₁x₂','2','two'], ['x = 2kg','2','4'],
    ['x = 2x₁value','2','4'], ['x = v_Btime','v_B','v_C'], ['x = v_Bt','v_B','speed'],
    ['The label − 2x₁x₂','2','4'],
  ]) assert.deepEqual(edits(line,quote,line,substitution),[],line);
});

test('whole formulas and quantities can retain their outer tokens without allowing disguised English insertions', () => {
  const marks = (quote, substitution) => interpretReview(req, {
    ...input, transcript:quote, corrections:[{...input.corrections[0],quote,context:quote,substitution}],
  }).ink.map(entry => entry.mark);
  for (const [quote,substitution] of [
    ['0 < x < 40','22 ≤ x < 40'],
    ['x = 20','x = 22'],
    ['20 米','22 米'],
    ['800 平方米','792 平方米'],
    ['12 m','6 m'],
    ['2.75 m/s','2.25 m/s'],
    ['3 × 4 = 12 m','3 × 4 / 2 = 6 m'],
  ]) assert.deepEqual(marks(quote,substitution).map(mark => [mark.excerpt,mark.label]),[[quote,substitution]]);
  for (const [quote,substitution] of [
    ['walk','to walk'],
    ['the the guide','the guide'],
    ['2 books','2 more books'],
    ['run 3-4 miles','run 3-4 more miles'],
    ['x = 20','x = 20 is correct'],
    ['12 m','12 m'],
  ]) assert.deepEqual(marks(quote,substitution),[],quote);
});

test('the printed prompt filter must not cut a student calculation at a decimal point', () => {
  const prompt = '实验测得水的质量为3.5千克。';
  const review = transcript => interpretReview({...req,setup:{...req.setup,task:{...req.setup.task,prompt}}},
    {...input,transcript,corrections:[{...input.corrections[0],quote:'3.8',context:'为3.8千克',substitution:'3.5'}]});
  const answer = '实验测得水的质量为3.8千克。';
  const result = review(answer);
  assert.equal(result.transcript.text,answer);
  assert.equal(result.ink[0].mark.excerpt,'3.8');
  assert.equal(result.grade.score,25);
  const copied = review(prompt + answer);
  assert.equal(copied.transcript.text,answer);
  assert.equal(copied.grade,null);
});

test('an insertion beside a Han character must not repeat neighboring text, even at a line break', () => {
  const marks = transcript => interpretReview(req, {
    ...input, transcript, corrections:[{...input.corrections[0],edit:'insert-after',quote:'取',
      context:'可取',gapX:.405,substitution:'整'}],
  }).ink;
  assert.equal(marks('因此可取到十位。')[0].mark.kind,'caret');
  assert.deepEqual(marks('因此可取整到十位。'),[]);
  assert.deepEqual(marks('因此可取\n整到十位。'),[]);
});

test('a dense page retains each evidenced occurrence, beyond the former 12 and 40 item limits', () => {
  const lines = Array.from({length:45},(_,i)=>'Row '+(i+1)+': I are here.');
  const result = interpretReview(req,{...input,transcript:lines.join('\n'),corrections:lines.map((context,i)=>({
    ...input.corrections[0],quote:'are',substitution:'am',context,line:i+1,
    top:.035+i*.019,bottom:.051+i*.019,
  }))});
  assert.equal(result.ink.length,45);
  assert.equal(new Set(result.ink.map(e=>e.mark.id)).size,45);
});

test('a grounded location fits the entire editable grade and underline inside the designated source field', async () => {
  const {scoreBounds,validScoreSpot,PAPER_WIDTH} = await import('../src/scorePlacement.ts');
  const field = {kind:'score-field',evidence:'得分 / 25',left:.82,top:.038,right:.923,bottom:.0735};
  const box = {x:field.left, y:field.top, x2:field.right, y2:field.bottom};
  const printed = {x:.822,y:.078,x2:.885,y2:.084};
  const overlap = (a,b) => Math.max(0,Math.min(a.x2,b.x2)-Math.max(a.x,b.x)) *
    Math.max(0,Math.min(a.y2,b.y2)-Math.max(a.y,b.y));
  const surface = (...occupied) => ({width:595, height:842, coverage(b) {
    return occupied.reduce((sum,item)=>sum+overlap(b,item),0)/((b.x2-b.x)*(b.y2-b.y));
  }});
  const base = {...req, scorePaper:{surface:surface(printed),marks:[]}};
  const candidate = {...input,scoreLocation:field};
  const spot = interpretReview(base,candidate).scoreSpot;
  assert.ok(spot && spot.scale>=.6 && spot.scale<=1);
  for (const grade of [0,9.5,24.5,25]) {
    const ink = scoreBounds(spot,grade,PAPER_WIDTH*842/595);
    assert.ok(validScoreSpot(spot,842/595,grade));
    assert.ok(ink.x>=box.x-1e-8 && ink.y>=box.y-1e-8 && ink.x2<=box.x2+1e-8 && ink.y2<=box.y2+1e-8);
  }
  const fieldNote={id:'local-teacher-note',kind:'note',label:'Keep',note:'',excerpt:'',...box};
  for (const q of [
    {...req}, {...req,scorePaper:{surface:surface(),marks:[]}},
    {...base,privacyMasks:[box]},
    {...req,scorePaper:{surface:surface(printed,{x:.835,y:.05,x2:.845,y2:.065}),marks:[]}},
    {...req,scorePaper:{surface:surface(printed),marks:[fieldNote]}},
    {...base,scan:{...req.scan,width:842,height:595}},
  ]) {
    const result=interpretReview(q,candidate);
    assert.equal(result.scoreSpot,null);
    assert.equal(result.grade.score,25);
  }
  for (const changes of [
    {right:1.01}, {bottom:.039}, {left:.1}, {kind:'fixed'}, {evidence:''},
    {evidence:'Structure score'}, {evidence:'Student ID'}, {evidence:'print box'},
  ]) assert.equal(interpretReview(base,{...candidate,scoreLocation:{...field,...changes}}).scoreSpot,null);
  assert.equal(interpretReview(base,{...candidate,taskMatch:'uncertain'}).scoreSpot,null);
  assert.equal(interpretReview(base,{...candidate,legible:false}).scoreSpot,null);

  let payload;
  const result=await gradePage('unit-only',base,'data:image/jpeg;base64,VEVTVA==',{fetcher:async(_url,o)=>{
    payload=JSON.parse(o.body);return response(candidate);
  }});
  assert.ok(result.scoreSpot);
  assert.ok(payload.text.format.schema.required.includes('scoreLocation'));
  assert.equal(JSON.stringify(payload).includes('scorePaper'),false);
  const off={...base,setup:{...base.setup,scoringEnabled:false}};
  const feedback=await gradePage('unit-only',off,'data:image/jpeg;base64,VEVTVA==',{fetcher:async(_url,o)=>{
    payload=JSON.parse(o.body);return response(candidate);
  }});
  assert.equal(feedback.grade,null);
  assert.equal(feedback.scoreSpot,null);
  assert.equal(payload.text.format.schema.properties.scoreLocation,undefined);
  assert.ok(!payload.instructions.includes('scoreLocation'));
});

test('an explicit blank margin can be used on an oriented page; a blank middle, masked space or guessed location cannot', () => {
  const q={...req,scorePaper:{marks:[],surface:{width:842,height:595,coverage:()=>0}},
    scan:{...req.scan,width:842,height:595}};
  const margin={kind:'blank-margin',evidence:'clear right margin next to the response',
    left:.86,top:.33,right:.98,bottom:.44};
  assert.ok(interpretReview(q,{...input,scoreLocation:margin}).scoreSpot);
  for(const scoreLocation of [null,undefined,{...margin,left:.33,right:.45}, {...margin,evidence:'Student ID box'},
    {...margin,left:.998,right:1}, {...margin,bottom:NaN}]) {
    assert.equal(interpretReview(q,{...input,scoreLocation}).scoreSpot,null);
  }
  assert.equal(interpretReview({...q,privacyMasks:[{x:.86,y:.33,x2:.98,y2:.44}]},
    {...input,scoreLocation:margin}).scoreSpot,null);
});

test('only the verified paper position can be adopted alongside an existing teacher grade without replacing it or its origin', () => {
  const teacher=markedChange(b,0,{score:16});
  const basis=basisFor(teacher,0,'spot-only-attempt');
  const q={...req,basis,scorePaper:{marks:[],surface:{width:595,height:842,coverage:()=>0}}};
  const result=interpretReview(q,{...input,scoreLocation:{kind:'blank-margin',evidence:'clear outer margin',
    left:.86,top:.33,right:.98,bottom:.44}});
  assert.ok(result.scoreSpot);
  const ready=setJob(setJob(teacher,0,basis,'queued'),0,basis,'ready',{result});
  const saved=decide(ready,0,'adopted',{selections:{score:false,scoreSpot:true}});
  assert.equal(saved.pages[0].score,16);
  assert.equal(saved.pages[0].aid.scoreOrigin,teacher.pages[0].aid.scoreOrigin);
  assert.equal(saved.pages[0].aid.criterionScores,teacher.pages[0].aid.criterionScores);
  assert.deepEqual(saved.pages[0].scoreSpot,result.scoreSpot);
  assert.equal(saved.pages[0].checked,false);
  assert.match(saved.pages[0].aid.decision.reason,/落分位置/);
});
