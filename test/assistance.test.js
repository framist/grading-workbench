import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {newBatch,changePage,approved,pageApproval} from '../src/model.ts';
import {
  assistedNew,basisFor,basisCurrent,checkStoredAssist,reviseSetup,suggestSetup,suggestedRubric,
  setJob,gateMessage,decide,jobDisplay,DEMO_REGION,markedChange,validateResult,withAssist
} from '../src/assistance.ts';
import {analyzeScan} from '../src/scan.ts';
import {offlineProvider,runQueue} from '../src/provider.ts';
const asset=JSON.parse(readFileSync(new URL('../public/demo/results.json',import.meta.url),'utf8'));
const meta={width:595.2756,height:841.8898,rotate:0,printSafe:true};
const scan={width:meta.width,height:meta.height,inkCoverage:.12,contrast:190,borderInk:.005,rotationHint:'none',
  quality:'ok',proposedRegion:DEMO_REGION,evidence:[{title:'练习纸面',detail:'Synthetic metric only',origin:'local-geometry'}]};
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
  assert.throws(()=>reviseSetup(create('upload'),suggestSetup({kind:'upload',maxScore:25})),/真实题名/);
  assert.throws(()=>reviseSetup(create(),{...suggestSetup({kind:'demo',maxScore:25}),region:{x:.8,y:.7,x2:.1,y2:.2}}),/答题框/);
  assert.match(gateMessage(create(),create().pages[0]),/先在/);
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
  assert.equal(rewritten.grade,null);assert.ok(rewritten.transcript);
  const shifted=await offlineProvider(asset.pages).run({...Request(setupBatch(),0),setup:{...setupBatch().setup,region:{x:.4,y:.4,x2:.85,y2:.85}}});
  assert.equal(shifted.transcript,null);assert.deepEqual(shifted.ink,[]);
});
test('compatibility preserves previously approved v0 records without pretending they used assistance',()=>{
  const old=newBatch('legacy','legacy.pdf','upload',[meta]);
  const version=withAssist(pageApproval(changePage(old,0,{checked:true,score:18}),0));
  assert.equal(gateMessage(version,version.pages[0]),'');
  assert.equal(version.setup.legacy,true);assert.equal(version.pages[0].aid.decision,null);
  assert.equal(approved(version.pages[0],25),true);
});
test('scanner flags blank, mixed and incomplete geometry, returns a template candidate only when supported',()=>{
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
  const row=analyzeScan(typed,meta);assert.equal(row.quality,'ok');assert.ok(row.proposedRegion);
  assert.ok(row.proposedRegion.y<.3&&row.proposedRegion.y2>.72);
  const mixed=analyzeScan(typed,{width:meta.height,height:meta.width,printSafe:false},{baselineSize:meta,region:DEMO_REGION});
  assert.equal(mixed.rotationHint,'check-quarter-turn');assert.ok(mixed.evidence.find(e=>e.title==='套印禁止'));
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

test('a teacher may retain a sidebar suggestion or ground a pending correction only on a selected word', async () => {
  const scored = setupBatch();
  const b = reviseSetup(scored, { ...scored.setup, scoringEnabled: false });
  const { request, next, result } = await reply(b, 0);
  const item = {
    id: 'proof-walk', edit: 'insert-after', line: 2, quote: 'walk',
    substitution: 'to', reason: '核对介词。', locationReason: '原词位置待核对。',
  };
  const note = { ...item, edit: 'note', id: 'proof-note', quote: 'tomorrow', reason: '核对叙事顺序。' };
  const review = { ...result, provider: 'openai-responses-v2', transcript: null, pendingInk: [item, note], ink: [] };
  const data = setJob(next, 0, request.basis, 'ready', { result: review });
  const crop = b.setup.region;
  const target = { x: crop.x + .1, x2: crop.x + .15, y: crop.y + .1, y2: crop.y + .12 };
  function adopt(selections) { return decide(data, 0, 'adopted', { selections }); }
  assert.equal(adopt({ intake: true }).pages[0].aid.feedback, undefined);
  assert.throws(() => adopt({ feedbackIds: ['absent'] }), /不存在/);
  assert.throws(() => adopt({ feedbackIds: [item.id, item.id] }), /重复/);
  assert.throws(() => adopt({ feedbackIds: [item.id], placements: [{ id: item.id, target }] }), /重复/);
  assert.throws(() => adopt({ placements: [{ id: item.id, target: crop }] }), /原词/);
  assert.throws(() => adopt({ placements: [{ id: item.id, target: { ...target, y: 0 } }] }), /原词/);
  assert.throws(() => adopt({ placements: [{ id: note.id, target }] }), /原词/);
  const saved = adopt({ feedbackIds: [note.id], placements: [{ id: item.id, target }] });
  const page = saved.pages[0];
  assert.deepEqual(page.aid.feedback, [note]);
  assert.deepEqual(page.marks.map((m) => m.id), [item.id]);
  assert.deepEqual(page.marks[0].target, target);
  assert.deepEqual(page.aid.decision.proofReview, { paper: [], placements: [{ id: item.id, target }], sidebar: [note.id] });
  assert.equal(page.score, null);
  assert.equal(page.checked, false);
  assert.deepEqual(checkStoredAssist(JSON.parse(JSON.stringify(saved))).pages[0].aid.feedback, [note]);
  const sameRoundNewBasis = basisFor(saved, 0, 'new-round');
  const queued = setJob(saved, 0, sameRoundNewBasis, 'queued');
  const duplicate = setJob(queued, 0, sameRoundNewBasis, 'ready', { result: { ...review, basis: sameRoundNewBasis } });
  assert.throws(() => decide(duplicate, 0, 'adopted', { selections: { feedbackIds: [note.id] } }), /已采用/);
  assert.throws(() => validateResult({ ...review, pendingInk: [{ ...item, edit: 'bad' }] }, request), /旁批/);
  assert.throws(() => validateResult({ ...review, pendingInk: [item, item] }, request), /旁批/);
});

test('ambiguous readings require explicit original-page verification to adopt or edit a model score', async () => {
  const { request, next, result } = await reply(setupBatch(), 0);
  const review = {
    ...result, provider: 'openai-responses-v2', readingChecks: ['farm'],
    transcript: { text: 'The farm is signed.', review: 'Read the handwriting.', origin: 'model-crop' },
  };
  const job = setJob(next, 0, request.basis, 'ready', { result: review });
  const b = { ...job, runs: [{ basis: request.basis, status: 'ready', result: review }] };
  const apply = (selections) => decide(b, 0, 'adopted', { selections });
  assert.throws(() => apply({ score: true, scoreValue: review.grade.score }), /核对待核词/);
  assert.throws(() => apply({ score: true, scoreValue: review.grade.score + 1, scoreReadingChecked: 'true' }), /核对待核词/);
  const textOnly = apply({ transcript: true, transcriptText: 'The form is signed.' });
  assert.equal(textOnly.pages[0].score, null);
  assert.equal(textOnly.pages[0].aid.transcript, 'The form is signed.');
  assert.equal(textOnly.runs[0].result.transcript.text, 'The farm is signed.');
  assert.equal(textOnly.runs[0].decision.scoreReadingReview, undefined);
  const edited = apply({ score: true, scoreValue: 21, scoreReadingChecked: true });
  assert.deepEqual(edited.runs[0].decision.scoreReadingReview, { checked: true, score: 21 });
  assert.deepEqual(edited.runs[0].result.grade, review.grade);
  assert.equal(edited.pages[0].aid.criterionScores, null);
  assert.equal(edited.pages[0].aid.scoreOrigin, 'teacher');
  const exact = apply({ score: true, scoreValue: review.grade.score, scoreReadingChecked: true });
  assert.deepEqual(exact.pages[0].aid.criterionScores, review.grade.breakdown);
  assert.equal(exact.pages[0].aid.scoreOrigin, 'model');
  assert.throws(() => validateResult({ ...review, readingChecks: ['farm', 'farm'] }, request), /待核原词/);
});

// Dialogue and narrative passages may mention an opinion or a report inside a continuation task.
test('explicit continuation directions select the narrative practice criterion', () => {
  const narrative = suggestedRubric(25, 'Story', 'Describe an experience.')[0].guidance;
  for (const [title, prompt] of [
    ['英语读后续写', 'They asked whether the survey was useful.'],
    ['The exhibition', 'Continue the story. The reporter asked whether I agreed.'],
  ]) assert.equal(suggestedRubric(25, title, prompt)[0].guidance, narrative);
  assert.match(suggestedRubric(25, 'An opinion essay', 'Explain whether you agree.')[0].guidance, /观点/);
});
