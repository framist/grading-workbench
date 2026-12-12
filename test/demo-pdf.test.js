import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PDFBool,PDFDocument,PDFName} from 'pdf-lib';
import {createHash} from 'node:crypto';
import {newBatch,markOk} from '../src/model.ts';
import {assistedNew,basisFor,reviseSetup,scaleRubric,validateResult} from '../src/assistance.ts';
import {offlineProvider} from '../src/provider.ts';
import {REAL_SAMPLE_HASH,REAL_TASK} from '../src/realSample.ts';
import {
  GENERAL_CRITERIA, MIXED_CRITERIA, MIXED_SAMPLE_HASH, MIXED_TASK, RIVER_SAMPLE_HASH, RIVER_TASK,
} from '../src/mixedSample.ts';
import {fixedTemplateDraft} from '../src/templateDraft.ts';

const fixture = async name => JSON.parse(await readFile(new URL('../public/demo/'+name, import.meta.url),'utf8'));

test('the high school sample grades three parts per page and keeps each mark tied to the answer', async () => {
  const bytes = await readFile(new URL('../public/demo/mixed.pdf',import.meta.url));
  const asset = await fixture('mixed-results.json');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), MIXED_SAMPLE_HASH);
  assert.equal(asset.sha256, MIXED_SAMPLE_HASH);
  assert.deepEqual(asset.pages.map(p => p.reference), ['数学','语文','物理','历史','地理']);
  const pdf = await PDFDocument.load(bytes);
  const infos = pdf.getPages().map(p => ({...p.getSize(),rotate:p.getRotation().angle,printSafe:true}));
  assert.equal(infos.length, 5);
  assert.ok(infos.every(p => Math.abs(p.width-595.276)<.015 && Math.abs(p.height-841.89)<.015 && p.rotate===0));
  const draft = fixedTemplateDraft('demo', true, asset.sha256);
  const fresh = assistedNew(newBatch(asset.sha256,'mixed.pdf','demo',infos));
  assert.equal(fresh.maxScore, 12);
  assert.equal(draft.maximum, fresh.maxScore);
  assert.deepEqual(fresh.setup.task,MIXED_TASK);
  assert.equal(draft.prompt, MIXED_TASK.prompt);
  assert.deepEqual(draft.criteria, MIXED_CRITERIA);
  assert.deepEqual(draft.criteria.map(c => [c.id,c.label,c.weight]), [
    ['part1','第（1）问',4], ['part2','第（2）问',4], ['part3','第（3）问',4],
  ]);
  assert.deepEqual(draft.criteria, fresh.setup.rubric);
  const upload = assistedNew(newBatch(asset.sha256,'mixed.pdf','upload',infos));
  assert.equal(upload.maxScore, 25);
  assert.equal(upload.setup.task.prompt, '');
  const batch = reviseSetup(fresh, fresh.setup);
  const provider = offlineProvider(asset.pages);
  const garden = offlineProvider((await fixture('results.json')).pages);
  const river = offlineProvider((await fixture('mixed-river-results.json')).pages);
  for (const [i,page] of asset.pages.entries()) {
    const scan = {...infos[i],inkCoverage:.1,contrast:180,borderInk:0,rotationHint:'none',quality:'ok',evidence:[]};
    const req = {version:1,basis:basisFor(batch,i,'offline'),kind:'demo',setup:batch.setup,maxScore:batch.maxScore,scan};
    const result = await provider.run(req);
    assert.equal(result.taskEvidence,page.question);
    assert.equal(result.taskMatch,'match');
    assert.equal(result.grade.score,page.score);
    assert.equal(result.priority, page.score <= 8.5 ? 'review' : 'normal');
    assert.ok(result.scoreSpot);
    assert.deepEqual(result.grade.breakdown.map(c => c.id), ['part1','part2','part3']);
    assert.deepEqual(result.grade.breakdown.map(c => c.points),page.points);
    assert.deepEqual(result.grade.breakdown.map(c => c.reason),page.reasons);
    assert.equal(result.transcript.text,page.transcript);
    const marks = result.ink.map(e => e.mark);
    assert.equal(marks.filter(m => m.kind==='comment').length,1);
    const edits = marks.filter(m => m.kind!=='comment');
    assert.ok(edits.length && edits.every(m => markOk(m) && m.sourceBox && m.excerpt && page.transcript.includes(m.excerpt)));
    const masked = await provider.run({...req,privacyMasks:[edits[0].sourceBox],pageCommentPresent:true});
    assert.ok(masked.ink.every(e => e.mark.kind!=='comment' && e.mark.id!==edits[0].id));
    const off = await provider.run({...req,setup:{...batch.setup,scoringEnabled:false,rubric:[]}});
    assert.equal(off.grade,null);
    assert.equal(off.scoreSpot,null);
    assert.deepEqual(off.ink,result.ink);
    const changed = await provider.run({...req, setup:{...batch.setup,task:{...MIXED_TASK,reviewGuidance:''}}});
    assert.equal(changed.grade,null);
    assert.deepEqual(changed.ink,[]);
    const rescaled = await provider.run({...req,maxScore:25,setup:{...batch.setup,rubric:scaleRubric(MIXED_CRITERIA,25)}});
    assert.equal(rescaled.grade,null);
    assert.equal(rescaled.scoreSpot,null);
    const uploaded = await provider.run({...req,kind:'upload'});
    assert.equal(uploaded.transcript,null);
    assert.deepEqual(uploaded.ink,[]);
    await assert.rejects(garden.run(req), /不匹配/);
    await assert.rejects(river.run(req), /不匹配/);
  }
});

test('saved river study papers still load their original questions and 25-point rubric', async () => {
  const asset = await fixture('mixed-river-results.json');
  assert.equal(asset.sha256, RIVER_SAMPLE_HASH);
  assert.notEqual(asset.sha256, MIXED_SAMPLE_HASH);
  const infos = asset.pages.map(() => ({width:595.276,height:841.89,rotate:0,printSafe:true}));
  const draft = fixedTemplateDraft('demo', true, asset.sha256);
  const fresh = assistedNew(newBatch(asset.sha256,'mixed.pdf','demo',infos));
  assert.equal(fresh.maxScore, 25);
  assert.equal(draft.maximum, fresh.maxScore);
  assert.deepEqual(fresh.setup.task, RIVER_TASK);
  assert.deepEqual(draft.criteria, GENERAL_CRITERIA);
  assert.deepEqual(fresh.setup.rubric, draft.criteria);
  const batch = reviseSetup(fresh, fresh.setup);
  const provider = offlineProvider(asset.pages);
  for (const [i,page] of asset.pages.entries()) {
    const scan = {...infos[i],inkCoverage:.1,contrast:180,borderInk:0,rotationHint:'none',quality:'ok',evidence:[]};
    const req = {version:1,basis:basisFor(batch,i,'offline'),kind:'demo',setup:batch.setup,maxScore:batch.maxScore,scan};
    const result = await provider.run(req);
    assert.equal(result.taskEvidence, page.question);
    assert.equal(result.grade.score, page.score);
    assert.equal(result.priority, page.score <= 18 ? 'review' : 'normal');
    assert.deepEqual(result.grade.breakdown.map(c => c.points), page.points);
    assert.equal(result.transcript.text, page.transcript);
    assert.deepEqual(result.ink.map(e => e.mark), page.marks);
  }
  for (let max=1;max<=150;max++)
    assert.equal(scaleRubric(GENERAL_CRITERIA,max).reduce((s,c)=>s+c.weight,0),max);
});

test('the archived garden batch contains five upright A4 scans',async()=>{
  const bytes=await readFile(new URL('../public/demo/practice.pdf',import.meta.url));
  const pdf=await PDFDocument.load(bytes,{updateMetadata:false});
  assert.equal(pdf.getPageCount(),5);
  for (const {marks,transcript} of (await fixture('results.json')).pages) {
    assert.ok(marks.filter(m => ['underline','circle','strike','caret'].includes(m.kind)).length >= 5);
    assert.doesNotMatch(transcript, /[~\[\]]/);
    assert.ok(marks.every(m => markOk(m) && m.sourceBox && m.excerpt && transcript.includes(m.excerpt)));
  }
  for(const page of pdf.getPages()){
    const {width,height}=page.getSize();
    assert.ok(Math.abs(width-595.276)<.015 && Math.abs(height-841.890)<.015);
    assert.equal(page.getRotation().angle,0);
  }
});

test('free AI reviews are bound to the two corrected camera scans and the practice rubric',async()=>{
  const bytes=await readFile(new URL('../public/demo/real.pdf',import.meta.url));
  const pdf=await PDFDocument.load(bytes,{updateMetadata:false});
  const asset=await fixture('real-results.json');
  assert.equal(createHash('sha256').update(bytes).digest('hex'),REAL_SAMPLE_HASH);
  assert.equal(asset.sha256,REAL_SAMPLE_HASH);
  assert.equal(pdf.catalog.get(PDFName.of('GradingWorkbenchCameraScan')),PDFBool.True);
  assert.equal(pdf.getPageCount(),2);
  assert.deepEqual(asset.pages.map(p=>p.sourceIndex),[0,1]);
  const infos=pdf.getPages().map(p=>({...p.getSize(),rotate:p.getRotation().angle,printSafe:false}));
  assert.ok(infos.every(p=>p.height>p.width && p.rotate===0));
  const draft=fixedTemplateDraft('photo',true);
  assert.equal(fixedTemplateDraft('photo').maximum,null);
  assert.equal(draft.maximum,25);
  const batch=reviseSetup(assistedNew(newBatch(asset.sha256,'real.pdf','photo',infos)),{
    task:REAL_TASK,rubric:draft.criteria,
  });
  const provider=offlineProvider(asset.pages);
  for(const {sourceIndex:i,ai,transcript,score} of asset.pages){
    const scan={...infos[i],inkCoverage:.12,contrast:190,borderInk:.005,rotationHint:'none',quality:'ok',evidence:[]};
    const req={version:1,basis:basisFor(batch,i,'offline'),kind:batch.kind,setup:batch.setup,maxScore:25,scan};
    const result=await provider.run(req);
    assert.equal(result.model,ai.model);
    assert.equal(result.taskMatch,'match');
    assert.equal(result.transcript.origin,'model-page');
    assert.equal(result.grade.review,ai.summary);
    assert.equal(result.grade.score,score);
    assert.ok(result.scoreSpot);
    assert.equal(result.ink.filter(e=>e.mark.kind==='comment').length,1);
    const edits=result.ink.filter(e=>e.mark.kind!=='comment');
    assert.ok(edits.length>10);
    for(const {mark} of edits){
      const line=Number(mark.id.split('-')[1]);
      assert.ok(mark.sourceBox && mark.excerpt && transcript.split('\n')[line-1].includes(mark.excerpt));
    }
    const masked=await provider.run({...req,pageCommentPresent:true,privacyMasks:[edits[0].mark.sourceBox]});
    assert.ok(masked.ink.length && masked.ink.every(e=>e.mark.kind!=='comment' && e.mark.id!==edits[0].mark.id));
    const ungraded=await provider.run({...req,setup:{...batch.setup,scoringEnabled:false}});
    assert.equal(ungraded.grade,null);
    assert.equal(ungraded.scoreSpot,null);
    assert.deepEqual(ungraded.ink,result.ink);
    const changed=await provider.run({...req,maxScore:20});
    assert.equal(changed.grade,null);
    assert.equal(changed.scoreSpot,null);
    for (const altered of [
      {...req,basis:{...req.basis,angle:90}},
      {...req,setup:{...req.setup,task:{...REAL_TASK,prompt:'Another question'}}},
      {...req,kind:'upload'},
      {...req,basis:{...req.basis,batchId:'different'}},
    ]) {
      const skipped=await provider.run(altered);
      assert.equal(skipped.grade,null);
      assert.equal(skipped.transcript,null);
      assert.deepEqual(skipped.ink,[]);
    }
    assert.throws(()=>validateResult(result,{...req,kind:'upload'}));
  }
});
