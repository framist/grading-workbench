import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {newBatch,changePage,approved,pageApproval} from '../src/model.ts';
import {
  assistedNew,basisFor,basisCurrent,checkStoredAssist,reviseSetup,suggestSetup,suggestedRubric,
  setJob,gateMessage,decide,jobDisplay,markedChange,validateResult,withAssist
} from '../src/assistance.ts';
import {pageWorkflow, nextPending} from '../src/pageWorkflow.ts';
import {analyzeScan} from '../src/scan.ts';
import {offlineProvider,runQueue} from '../src/provider.ts';
import { countAdoptablePages, planBatchAdoption, suggestionDraftKey } from '../src/batchAdoption.ts';
const asset=JSON.parse(readFileSync(new URL('../public/demo/results.json',import.meta.url),'utf8'));
const legacyRegion = { x: 0.073, y: 0.42, x2: 0.931, y2: 0.917 };
const meta={width:595.2756,height:841.8898,rotate:0,printSafe:true};
const scan={width:meta.width,height:meta.height,inkCoverage:.12,contrast:190,borderInk:.005,rotationHint:'none',
  quality:'ok',proposedRegion:legacyRegion,evidence:[{title:'练习纸面',detail:'Synthetic metric only',origin:'local-geometry'}]};
const create=(kind='demo')=>assistedNew(newBatch(asset.sha256,'practice.pdf',kind,[meta,meta]));
function setupBatch(kind='demo'){
  const b=create(kind);
  return reviseSetup(b,suggestSetup({kind,maxScore:25,title:kind==='upload'?'Practice':'',prompt:kind==='upload'?'Write an essay.':''}));
}
const Request=(b,index,id='try')=>({version:1,basis:basisFor(b,index,id),kind:b.kind,setup:b.setup,maxScore:b.maxScore,scan});
async function reply(b,i){
  const request=Request(b,i,'test-attempt-'+i);
  const queued=setJob(b,i,request.basis,'queued');
  const result=await offlineProvider(asset.pages).run(request);
  return {request,result,next:setJob(queued,i,request.basis,'ready',{result})};
}

test('the synthetic fixture is content-addressed, with matching source index and subscore totals',()=>{
  assert.equal(createHash('sha256').update(readFileSync(new URL('../public/demo/practice.pdf',import.meta.url))).digest('hex'),asset.sha256);
  assert.deepEqual(asset.pages.map(p=>p.sourceIndex),[0,1,2,3,4]);
  for(const p of asset.pages)assert.equal(p.points.reduce((a,b)=>a+b,0),p.score);
});
test('scoring draft is exactly budget-balanced for all totals; meaningful prompt and area are required',()=>{
  for(let max=1;max<=150;max++)assert.equal(suggestedRubric(max).reduce((a,c)=>a+c.weight,0),max);
  const report=suggestedRubric(25,'Survey','Describe a survey with data.');
  assert.match(report[0].guidance,/数据/);
  assert.throws(()=>reviseSetup(create('upload'),suggestSetup({kind:'upload',maxScore:25})),/作业标题和题目原文/);
  const draft = suggestSetup({kind:'demo',maxScore:25});
  const legacy = reviseSetup(create(), {...draft,region:{x:.8,y:.7,x2:.1,y2:.2}});
  assert.deepEqual(legacy.setup.region,{x:0,y:0,x2:1,y2:1});
  assert.ok(reviseSetup(create(), {task:draft.task,rubric:draft.rubric}).setup.confirmed);
  assert.match(gateMessage(create(),create().pages[0]),/请先确认这份作业的批阅要求/);
});
test('adoption records a reason but never overwrites teacher scores, verifies orientation, or auto-approves',async()=>{
  const b=setupBatch(), {next,result}=await reply(b,0);
  const bad=markedChange(next,0,{score:18});
  assert.throws(()=>decide(bad,0,'adopted',{selections:{score:true,scoreValue:19}}),/过时/);
  const {next:refresh}=await reply(bad,0);
  assert.throws(()=>decide(refresh,0,'adopted',{selections:{score:true,scoreValue:19}}),/已有教师评分/);
  const applied=decide(next,0,'adopted',{reason:'对照了教案',
    selections:{score:true,scoreValue:19,scoreSpot:true,transcript:true,transcriptText:'Checked text',ink:[result.ink[0].mark.id]}});
  assert.deepEqual([applied.pages[0].score,applied.pages[0].marks.length,applied.pages[0].checked,approved(applied.pages[0],25)],[19,1,false,false]);
  assert.equal(applied.pages[0].aid.transcript,'Checked text');assert.equal(applied.pages[0].aid.criterionScores.length,4);
  assert.match(applied.pages[0].aid.decision.reason,/对照了教案/);
  assert.equal(gateMessage(applied,applied.pages[0]),'');
  const modified=markedChange(applied,0,{score:21.5});
  assert.equal(modified.pages[0].aid.criterionScores,null);
  assert.doesNotThrow(()=>checkStoredAssist(modified));
});
test('stale / wrong-source results, changed rubric, manual reject and reopened papers',async()=>{
  const {next,request,result}=await reply(setupBatch(),0);
  assert.throws(()=>validateResult({...result,basis:{...result.basis,sourceIndex:1}},request),/不符/);
  assert.throws(()=>validateResult({...result,grade:{...result.grade,score:21}},request),/分项/);
  assert.throws(()=>decide(next,0,'rejected'),/依据/);
  let b=decide(next,0,'rejected',{reason:'评分与证据不一致'});
  assert.equal(b.pages[0].score,null);
  b=pageApproval(changePage(b,0,{score:18,checked:true}),0);
  assert.equal(approved(b.pages[0],25),true);
  const cfg={...b.setup,task:{...b.setup.task,prompt:'Rewrite a poem as a report.'}};
  b=reviseSetup(b,cfg);
  assert.equal(basisCurrent(b,request.basis),false);
  assert.equal(approved(b.pages[0],25),false);
  assert.equal(b.pages[0].score,18);
  assert.equal(b.pages[0].aid.decision,null);
  assert.equal(setJob(b,0,request.basis,'ready',{result}).pages[0].aid.job.status,'stale');
  const upload=await offlineProvider(asset.pages).run(Request(setupBatch('upload'),0));
  assert.equal(upload.transcript,null);assert.equal(upload.grade,null);assert.deepEqual(upload.ink,[]);
  const rewritten=await offlineProvider(asset.pages).run(Request(b,0));
  assert.equal(rewritten.grade, null);
  assert.equal(rewritten.transcript, null);
  assert.deepEqual(rewritten.ink, []);
  assert.match(rewritten.notes.join(' '), /不匹配/);
  const shifted=await offlineProvider(asset.pages).run({...Request(setupBatch(),0),setup:{...setupBatch().setup,region:{x:.4,y:.4,x2:.85,y2:.85}}});
  assert.deepEqual(shifted.transcript, result.transcript);
  assert.deepEqual(shifted.ink, result.ink);
  assert.deepEqual(shifted.grade, result.grade);
  const custom = setupBatch();
  const customGuidance = await offlineProvider(asset.pages).run({
    ...Request(custom, 0),
    setup: {...custom.setup, task: {...custom.setup.task, reviewGuidance: '只评连贯性。'}},
  });
  assert.deepEqual(customGuidance.transcript, result.transcript);
  assert.equal(customGuidance.grade, null);
  assert.deepEqual(customGuidance.ink, []);
});
test('compatibility preserves previously approved v0 records without pretending they used assistance',()=>{
  const old=newBatch('legacy','legacy.pdf','upload',[meta]);
  const version=withAssist(pageApproval(changePage(old,0,{checked:true,score:18}),0));
  assert.equal(gateMessage(version,version.pages[0]),'');
  assert.equal(version.setup.legacy,true);assert.equal(version.pages[0].aid.decision,null);
  assert.equal(approved(version.pages[0],25),true);
});
test('scanner flags blank pages, mixed sizes and unsafe print geometry without proposing a crop',()=>{
  function pattern(width,height,fn){
    const data=new Uint8ClampedArray(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const n=fn(x,y),i=4*(y*width+x);data.set([n,n,n,255],i);
    }
    return {width,height,data};
  }
  const empty=analyzeScan(pattern(150,200,()=>255),meta);
  assert.equal(empty.quality,'poor');assert.equal(empty.proposedRegion,null);
  const typed=pattern(150,200,(x,y)=>y>50&&y<160&&y%11<=2&&x>18&&x<132?42:250);
  const row=analyzeScan(typed,meta);assert.equal(row.quality,'ok');assert.equal(row.proposedRegion,null);
  assert.ok(row.evidence.every(e=>!e.title.includes('答题框')));
  const mixed=analyzeScan(typed,{width:meta.height,height:meta.width,printSafe:false},{baselineSize:meta});
  assert.equal(mixed.rotationHint,'check-quarter-turn');assert.ok(mixed.evidence.find(e=>e.title==='实体套印前建议核对'));
});
test('100 job bounded queue continues past four independent errors and can cancel safely',async()=>{
  let active=0,peak=0,completed=0;
  const inputs=Array.from({length:100},(_,i)=>i);
  const result=await runQueue(inputs,async i=>{
    active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,i%3));active--;
    if([4,7,55,81].includes(i))throw new Error('fixture failure');
    return 'page-'+i;
  },{concurrency:2,onEvent:e=>{completed=Math.max(completed,e.done);}});
  assert.equal(peak,2);assert.equal(completed,100);
  assert.deepEqual(result.filter(r=>r.status==='failed').map(r=>r.task),[4,7,55,81]);assert.equal(result[99].result,'page-99');
  const c=new AbortController();
  const stopped=await runQueue(inputs,(i)=>{if(i===4)c.abort();return Promise.resolve(i);},{concurrency:1,signal:c.signal});
  assert.equal(stopped.filter(x=>x.status==='ready').length,4);
  assert.equal(stopped.filter(x=>x.status==='cancelled').length,96);
});

test('scoring changes revoke approval and old runs while preserving teacher ink, marks and saved scores', async () => {
  const { next, request, result } = await reply(setupBatch(), 0);
  const adopted = decide(next, 0, 'adopted', {
    selections: { score: true, scoreValue: 19, scoreSpot: true, ink: [result.ink[0].mark.id] },
  });
  const saved = pageApproval(changePage(adopted, 0, { checked: true }), 0);
  const off = reviseSetup(saved, { ...saved.setup, scoringEnabled: false });
  assert.ok(!approved(off.pages[0], off));
  assert.deepEqual(off.pages[0].marks, saved.pages[0].marks);
  assert.deepEqual(off.pages[0].scoreSpot, saved.pages[0].scoreSpot);
  assert.equal(off.pages[0].score, 19);
  const late = setJob(off, 0, request.basis, 'ready', { result });
  assert.equal(late.pages[0].aid.job.status, 'stale');
  assert.equal(late.pages[0].aid.job.result, null);
  assert.throws(() => decide(late, 0, 'adopted', { selections: { score: true, scoreValue: 20 } }), /过时/);
  const local = await offlineProvider(asset.pages).run(Request(off, 0));
  assert.equal(local.grade, null);
  assert.equal(local.scoreSpot, null);
  assert.ok(local.ink.length);
  const unexpected = validateResult({ ...local, grade: result.grade, scoreSpot: result.scoreSpot }, Request(off, 0));
  assert.equal(unexpected.grade, null);
  assert.equal(unexpected.scoreSpot, null);
  const on = reviseSetup(off, { ...off.setup, scoringEnabled: true });
  assert.equal(on.pages[0].score, 19);
  assert.deepEqual(on.pages[0].aid.criterionScores, saved.pages[0].aid.criterionScores);
  assert.equal(checkStoredAssist(on), on);
});

test('opening or reconfirming a legacy task never rebases prior ink or approvals on an obsolete crop', () => {
  let b = setupBatch();
  const mark = {id:'legacy',kind:'underline',x:.1,y:.4,x2:.3,y2:.4,label:'',note:'',excerpt:''};
  b = pageApproval(changePage(b,0,{score:18,marks:[mark]}),0);
  b.setup.region = {...legacyRegion};
  delete b.setup.task.reviewGuidance;
  const before = structuredClone(b);
  assert.equal(checkStoredAssist(b), b);
  assert.equal(reviseSetup(b, {...b.setup, task:{...b.setup.task,reviewGuidance:''}, region:{x:0,y:0,x2:1,y2:1}}), b);
  assert.deepEqual(b,before);
  const next = reviseSetup(b, {...b.setup, task:{...b.setup.task,reviewGuidance:'Check these verb forms.'}});
  assert.equal(next.setup.task.reviewGuidance,'Check these verb forms.');
  assert.ok(next.setup.revision > b.setup.revision);
  assert.equal(approved(next.pages[0],next),false);
  assert.deepEqual(next.pages[0].marks,[mark]);
  assert.throws(() => reviseSetup(b, {...b.setup, task:{...b.setup.task, reviewGuidance:'a'.repeat(1501)}}), /1500/);
});

test('per-page task mismatch and uncertainty cannot carry a score, transcript, position or ink for adoption', async () => {
  const req = Request(setupBatch(),0);
  const fixture = await offlineProvider(asset.pages).run(req);
  for (const taskMatch of ['mismatch','uncertain']) {
    const result = {...fixture, provider:'openai-responses-v2', taskMatch, taskEvidence:'Different prompt.',
      transcript:null, grade:null, scoreSpot:null, ink:[]};
    assert.doesNotThrow(()=>validateResult(result,req));
    for (const extra of [{grade:fixture.grade}, {ink:fixture.ink}, {scoreSpot:{x:.1,y:.2}},
      {transcript:{...fixture.transcript, origin:'model-page'}}, {taskEvidence:'x'.repeat(251)}]) {
      assert.throws(()=>validateResult({...result,...extra},req));
    }
  }
});

test('bulk adoption applies current drafts from every page and records the same decisions as individual review', async () => {
  const first = await reply(setupBatch(), 0);
  const second = await reply(first.next, 1);
  const remote = { ...second.result, provider: 'openai-responses-v2', taskMatch: 'match', taskEvidence: '',
    transcript: { ...second.result.transcript, origin: 'model-page' }, scoreSpot: null };
  const ready = setJob(second.next, 1, second.request.basis, 'ready', { result: remote });
  const batch = { ...ready, instance: 'test-copy', runs: [{ basis: second.request.basis, result: remote, status: 'ready' }] };
  const ink = [first.result.ink[0].mark.id];
  const drafts = new Map([
    [suggestionDraftKey(batch, batch.pages[0].id), { attempt: first.request.basis.attemptId,
      draft: { humanScore: '17.5', scoreSpot: false, transcript: false, ink, reason: '已核对' } }],
    [suggestionDraftKey(batch, batch.pages[1].id), { attempt: second.request.basis.attemptId,
      draft: { score: false, ink: [], edited: 'Edited by teacher' } }],
  ]);
  const unchanged = structuredClone(batch);
  const expected = decide(decide(batch, 0, 'adopted', {
    reason: '已核对', selections: { score: true, scoreValue: 17.5, ink },
  }), 1, 'adopted', { selections: { transcript: true, transcriptText: 'Edited by teacher' } });
  const result = planBatchAdoption(batch, drafts);
  assert.equal(countAdoptablePages(batch, drafts), 2);
  assert.deepEqual([result.adopted, result.skipped], [2, 0]);
  assert.deepEqual(result.adoptedPages, batch.pages.map(p => ({ pageId: p.id, attempt: p.aid.job.basis.attemptId })));
  assert.deepEqual(result.batch, expected);
  assert.deepEqual(batch, unchanged);
  assert.equal(countAdoptablePages(result.batch, drafts), 0);
  assert.equal(planBatchAdoption(result.batch, drafts).batch, result.batch);
});

test('bulk adoption preserves prior decisions, approvals, edited pages, and ignores unusable current jobs', async () => {
  const { next, result, request } = await reply(setupBatch(), 0);
  const p = next.pages[0];
  const draft = new Map([[suggestionDraftKey(next, p.id), { attempt: request.basis.attemptId, draft: { intake: true } }]]);
  const update = patch => setJob(next, 0, request.basis, 'ready', { result: { ...result, ...patch } });
  const protectedBatches = [
    markedChange(next, 0, { comment: 'Teacher edited after inference' }),
    reviseSetup(next, { ...next.setup, task: { ...next.setup.task, title: 'Changed task' } }),
    decide(next, 0, 'manual', { reason: 'Keep my review' }),
    decide(next, 0, 'rejected', { reason: 'Do not use' }),
    decide(next, 0, 'adopted', { selections: { intake: true } }),
    setJob(next, 0, basisFor(next, 0, 'new-attempt'), 'queued'),
    setJob(next, 0, request.basis, 'failed'),
    setJob(next, 0, request.basis, 'cancelled'),
    { ...next, setup: { ...next.setup, confirmed: false } },
    { ...next, runs: [{ basis: request.basis, decision: { status: 'rejected' } }] },
    update({ grade: null, scoreSpot: null, transcript: null, ink: [] }),
    update({ provider: 'openai-responses-v2', taskMatch: 'uncertain', taskEvidence: 'Unknown task' }),
    update({ basis: { ...request.basis, attemptId: 'older' } }),
    update({ grade: { ...result.grade, score: 99 } }),
    (await reply(setupBatch('upload'), 0)).next,
    (await reply(pageApproval(changePage(setupBatch(), 0, { score: 20 }), 0), 0)).next,
  ];
  // The teacher may have decided before generating a newer suggestion or completing any job.
  const manual = decide(setupBatch(), 0, 'manual', { reason: 'I will grade this page' });
  protectedBatches.push((await reply(manual, 0)).next);
  for (const batch of protectedBatches) {
    assert.equal(countAdoptablePages(batch, draft), 0);
    assert.equal(planBatchAdoption(batch, draft).batch, batch);
  }
});

test('bulk adoption respects existing ink, score, placement, transcript and remaining capacity', async () => {
  const initial = setupBatch();
  const fixture = await offlineProvider(asset.pages).run(Request(initial, 0));
  const existing = { ...fixture.ink[0].mark, label: 'Edited by teacher' };
  const marks = [existing, ...Array.from({ length: 98 }, (_, i) => ({ ...existing, id: 'hand-' + i }))];
  const teacher = changePage(initial, 0, { marks, score: 12, scoreSpot: { x: 0.1, y: 0.18 },
    aid: { ...initial.pages[0].aid, transcript: 'Teacher transcript' } });
  const { next, result } = await reply(teacher, 0);
  const added = result.ink.find(({ mark }) => mark.id !== existing.id).mark;
  const reviewed = planBatchAdoption(next).batch.pages[0];
  assert.deepEqual(reviewed.marks, [...marks, added]);
  assert.equal(reviewed.score, 12);
  assert.deepEqual(reviewed.scoreSpot, teacher.pages[0].scoreSpot);
  assert.equal(reviewed.aid.transcript, 'Teacher transcript');
  assert.equal(reviewed.checked, false);
  const noScoring = reviseSetup(initial, { ...initial.setup, scoringEnabled: false });
  const disabled = planBatchAdoption((await reply(noScoring, 0)).next).batch.pages[0];
  assert.equal(disabled.score, null);
  assert.equal(disabled.scoreSpot, null);
  assert.ok(disabled.marks.length);
});

test('bulk adoption skips invalid or cancelled selections but ignores drafts from obsolete attempts', async () => {
  const { next: first } = await reply(setupBatch(), 0);
  const { next, request } = await reply(first, 1);
  const key = suggestionDraftKey(next, next.pages[1].id);
  for (const draft of [
    { humanScore: '' }, { humanScore: '25.1' }, { edited: ' ' }, { edited: 'a'.repeat(8001) },
    { score: false, transcript: false, ink: [] },
  ]) {
    const drafts = new Map([[key, { attempt: request.basis.attemptId, draft }]]);
    assert.equal(countAdoptablePages(next, drafts), 1);
    const revision = planBatchAdoption(next, drafts);
    assert.deepEqual([revision.adopted, revision.skipped], [1, 1]);
    assert.equal(revision.batch.pages[1], next.pages[1]);
    drafts.set(key, { attempt: 'obsolete', draft });
    assert.equal(countAdoptablePages(next, drafts), 2);
    assert.equal(planBatchAdoption(next, drafts).adopted, 2);
  }
});

test('page state follows the teacher decision and distinguishes a live request from an interruption',async()=>{
  const state = (batch, live=false) => pageWorkflow(batch,batch.pages[0],live).state;
  assert.equal(state(create()),'setup');
  const batch=setupBatch();
  assert.equal(state(batch),'start');
  const queued=setJob(batch,0,basisFor(batch,0,'pending'),'queued');
  assert.equal(state(queued,true),'working');
  assert.equal(state(queued),'problem');
  const {next}=await reply(batch,0);
  assert.equal(state(next),'suggestions');
  const adopted=decide(next,0,'adopted',{selections:{score:true,scoreValue:19}});
  assert.equal(state(adopted),'editing');
  assert.equal(state(pageApproval(adopted,0)),'approved');
});

test('continuing at the last page wraps around and revisits a changed page',()=>{
  let batch=setupBatch();
  for(const i of [1,0]) {
    batch=decide(batch,i,'manual',{reason:'核对完成'});
    batch=pageApproval(markedChange(batch,i,{score:17}),i);
    assert.equal(nextPending(batch,i),i===1?0:null);
  }
  assert.equal(nextPending(markedChange(batch,0,{score:16}),1),0);
});
