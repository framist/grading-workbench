import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PDFBool,PDFDocument,PDFName} from 'pdf-lib';
import {createHash} from 'node:crypto';
import {newBatch,markOk} from '../src/model.ts';
import {assistedNew,basisFor,reviseSetup,validateResult} from '../src/assistance.ts';
import {offlineProvider} from '../src/provider.ts';
import {REAL_SAMPLE_HASH,REAL_TASK} from '../src/realSample.ts';
import {fixedTemplateDraft} from '../src/templateDraft.ts';

const fixture = async name => JSON.parse(await readFile(new URL('../public/demo/'+name, import.meta.url),'utf8'));

test('the practice batch contains five upright A4 scans',async()=>{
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
