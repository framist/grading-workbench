import assert from 'node:assert/strict';
import test from 'node:test';
import { createReviewQueue, finishReviewQueue, recordQueueReceipt, updateQueuePage } from '../src/reviewQueue.ts';

const tasks = [{attemptId:'one', sourceIndex:2},{attemptId:'two', sourceIndex:0},{attemptId:'three', sourceIndex:4}];
const receipt = {input:21, output:8, cachedInput:3};

test('a queue follows exactly the teacher selection; input totals become known only from the receipt', () => {
  let q = createReviewQueue(tasks);
  assert.deepEqual(q.pages.map(p=>p.sourceIndex), [2,0,4]);
  assert.ok(q.pages.every(p=>p.phase==='queued' && !p.sent && p.usage===null));
  q = updateQueuePage(q, 'one', {phase:'sending', sent:true});
  q = updateQueuePage(q, 'one', {phase:'waiting', sent:true});
  assert.equal(q.pages[0].visibleTokens, null);
  q = updateQueuePage(q, 'one', {phase:'receiving', sent:true, visibleTokens:4, tokensPerSecond:3});
  assert.equal(q.pages[0].usage, null);
  q = updateQueuePage(q, 'one', {phase:'completed', usage:receipt});
  q = updateQueuePage(q, 'two', {phase:'sending', sent:true});
  assert.equal(q.currentIndex, 1);
  assert.equal(q.pages[0].visibleTokens, 4);
  assert.deepEqual(q.pages[0].usage, receipt);
  assert.equal(q.pages[1].visibleTokens, null);
});

test('a failed request remains selected while untouched remaining pages are marked unsent', () => {
  let q=createReviewQueue(tasks);
  q=updateQueuePage(q,'one',{phase:'sending', sent:true});
  q=updateQueuePage(q,'one',{phase:'failed'});
  q=updateQueuePage(q,'two',{phase:'cancelled'});
  q=updateQueuePage(q,'three',{phase:'cancelled'});
  q=finishReviewQueue(q);
  assert.equal(q.active,false);
  assert.equal(q.currentIndex,0);
  assert.deepEqual(q.pages.map(p=>[p.phase,p.sent,p.usage]), [
    ['failed',true,null],['cancelled',false,null],['cancelled',false,null],
  ]);
});

test('input measurements stay on their attempt through overlapping streams, cancellation and failure', () => {
  let q=createReviewQueue(tasks);
  q=updateQueuePage(q,'one',{phase:'receiving',sent:true,visibleTokens:5});
  q=updateQueuePage(q,'two',{phase:'waiting',sent:true});
  q=updateQueuePage(q,'two',{reportedInput:399});
  q=updateQueuePage(q,'one',{reportedInput:16});
  assert.deepEqual(q.pages.map(p=>[p.reportedInput,p.phase,p.usage]),[
    [16,'receiving',null],[399,'waiting',null],[null,'queued',null],
  ]);
  q=updateQueuePage(q,'one',{phase:'failed',usage:null});
  q=finishReviewQueue(q);
  assert.deepEqual(q.pages.map(p=>[p.reportedInput,p.phase,p.usage]),[
    [16,'failed',null],[399,'cancelled',null],[null,'cancelled',null],
  ]);
  q=recordQueueReceipt(q,'two',{input:0,output:7});
  assert.equal(q.pages[1].usage.input,0);
  assert.equal(q.pages[0].usage,null);
});

test('cancel preserves completed and partial counters; a late receipt cannot reopen or duplicate a round', () => {
  let q = createReviewQueue(tasks);
  q = updateQueuePage(q,'one',{phase:'completed', usage:receipt, sent:true});
  q = updateQueuePage(q,'two',{phase:'receiving', visibleTokens:6, tokensPerSecond:2, sent:true});
  const cancelled = finishReviewQueue(q);
  assert.deepEqual(cancelled.pages.map(p=>[p.phase,p.visibleTokens,p.sent]), [
    ['completed',null,true],['cancelled',6,true],['cancelled',null,false],
  ]);
  assert.equal(updateQueuePage(cancelled,'two',{phase:'completed'}),cancelled);
  const metered = recordQueueReceipt(cancelled,'two',receipt);
  assert.equal(metered.pages[1].usage,receipt);
  assert.equal(metered.pages[1].phase,'cancelled');
  assert.equal(metered.active,false);
  assert.equal(recordQueueReceipt(metered,'two',receipt),metered);
  assert.equal(recordQueueReceipt(metered,'other batch',receipt),metered);
  assert.equal(recordQueueReceipt(null,'two',receipt),null);
  const later = createReviewQueue([{attemptId:'new',sourceIndex:0}]);
  assert.equal(updateQueuePage(later,'two',{phase:'completed'}),later);
});

test('a late receipt merges only into the exact attempt and survives a concurrent teacher edit', async () => {
  const {attachRunReceipt, retainRunReceipts} = await import('../src/reviewQueue.ts');
  const batch = {instance:'A', revision:3, runs:[
    {basis:{attemptId:'one'}, status:'cancelled', result:null, usage:null},
    {basis:{attemptId:'two'}, status:'ready', result:{usage:receipt}, usage:receipt},
  ]};
  assert.equal(attachRunReceipt(batch,'other',receipt),batch);
  const metered=attachRunReceipt(batch,'one',receipt);
  assert.equal(metered.revision, 3);
  assert.equal(metered.runs[0].status,'cancelled');
  assert.equal(attachRunReceipt(metered,'one',receipt),metered);
  const edit = {...batch, revision:4, displayTitle:'teacher edit'};
  const saved=retainRunReceipts(edit,metered);
  assert.equal(saved.displayTitle,'teacher edit');
  assert.equal(saved.runs.length,2);
  assert.equal(saved.runs[0].usage,receipt);
  assert.equal(saved.runs[1],batch.runs[1]);
  const reset={...edit, instance:'B'};
  assert.equal(retainRunReceipts(reset,metered),reset);
});
