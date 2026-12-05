import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewAnnotatedPage } from '../src/visualReview.ts';
import { ReviewResponseError } from '../src/responseStream.ts';
import { reviewTotals } from '../src/reviewReceipts.ts';
import { attachVisualReview, retainRunReceipts } from '../src/reviewQueue.ts';

const initial = {ink:[{mark:{id:'a'}}]};
const usage = {input:10,output:5,estimate:{nanoUSD:7000}};
test('a late visual receipt survives a stale save and belongs only to its attempt and working copy', () => {
  const run = {basis:{attemptId:'a'},status:'cancelled',usage, result:null};
  const opened = {instance:'copy',runs:[run]};
  const late = {round:1,status:'cancelled',sent:true,usage};
  const stored = attachVisualReview(opened,'a',late);
  const next = retainRunReceipts(opened,stored);
  assert.deepEqual(next.runs[0],{...run,visualReviews:[late]});
  assert.equal(retainRunReceipts({...opened,instance:'reset'},stored).runs[0],run);
  assert.equal(attachVisualReview(opened,'unrelated',late),opened);
});
function fixture(rounds, revise) {
  const controller = new AbortController(), passes = [], images = [];
  const options = {
    rounds, signal:controller.signal, ensureCurrent:() => {},
    render:async result => { images.push(JSON.stringify(result.ink)); return images.at(-1); },
    hash:async image => image,
    revise:async (result,image,send) => { send(); return revise(result,image,images.length); },
    record:pass => passes.push(pass),
  };
  return {controller,passes,images,options};
}

test('zero visual passes and an empty annotation set never transmit another image', async () => {
  for (const [rounds,ink] of [[0,initial.ink],[3,[]]]) {
    const {options,images} = fixture(rounds,assert.fail);
    assert.deepEqual((await reviewAnnotatedPage({ink},options)).ink,ink);
    assert.deepEqual(images,[]);
  }
});

test('a failed follow-up keeps the most recent valid ink and its own billing receipt', async () => {
  const corrected = [{mark:{id:'a',x:0.4}}];
  const {options,passes,images} = fixture(3,(_result,_image,n) => {
    if (n===1) return {ink:corrected,usage,model:'test'};
    throw new ReviewResponseError('incomplete',usage);
  });
  assert.equal((await reviewAnnotatedPage(initial,options)).ink,corrected);
  assert.deepEqual(images,[JSON.stringify(initial.ink),JSON.stringify(corrected)]);
  const finals = passes.filter(p => ['changed','failed'].includes(p.status));
  assert.deepEqual(finals.map(p => p.round),[1,2]);
  assert.equal(reviewTotals(usage,finals).nanoUSD,21000);
  assert.equal(reviewTotals(usage,[...finals,{sent:true}]).cost,'$0.000021+');
});

test('an abort after transmission can retain a receipt without publishing revised ink', async () => {
  const {options,passes,controller} = fixture(3,() => {
    controller.abort();
    return {ink:[],usage,model:'test'};
  });
  await assert.rejects(reviewAnnotatedPage(initial,options),{name:'AbortError'});
  assert.equal(passes.at(-1).status,'cancelled');
  assert.equal(passes.at(-1).usage,usage);
  assert.equal(passes.at(-1).sent,true);
});

test('a service-cancelled follow-up retains its receipt and leaves the last valid suggestions available', async () => {
  const corrected = [{mark:{id:'a',x:0.4}}];
  const {options,passes} = fixture(3,(_result,_image,round) => {
    if (round===1) return {ink:corrected,usage,model:'test'};
    throw ReviewResponseError.cancelled('Service cancelled the review',usage);
  });
  assert.equal((await reviewAnnotatedPage(initial,options)).ink,corrected);
  assert.deepEqual(passes.at(-1),{
    round:2,status:'cancelled',sent:true,imageHash:JSON.stringify(corrected),usage,error:'Service cancelled the review',
  });
  assert.equal(options.signal.aborted,false);
});

test('a local current-page guard can abort an invalidated revision without publishing earlier ink', async () => {
  const {options} = fixture(1,assert.fail);
  let rendered=false;
  options.render=async () => { rendered=true; return 'image'; };
  options.ensureCurrent=() => { if (rendered) throw new DOMException('stale page','AbortError'); };
  await assert.rejects(reviewAnnotatedPage(initial,options),{name:'AbortError',message:'stale page'});
});

test('editing the source while rendering prevents sending the obsolete proof', async () => {
  const {options,passes} = fixture(2,assert.fail);
  let stale = false;
  options.render = async () => { stale=true; return 'rendered'; };
  options.ensureCurrent = () => { if (stale) throw Error('stale page'); };
  await assert.rejects(reviewAnnotatedPage(initial,options),/stale page/);
  assert.equal(passes.at(-1).sent,false);
});
