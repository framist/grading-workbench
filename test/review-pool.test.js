import assert from 'node:assert/strict';
import test from 'node:test';
import { ReviewPool, validReviewParallelism } from '../src/reviewPool.ts';

const turn = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function queue(ids, limit) {
  const pool = new ReviewPool(limit), ctl = new AbortController();
  const prepared = new Map(), responses = new Map(), sends = [], events = [];
  const finished = pool.run(ids, async id => {
    const local = deferred();
    prepared.set(id, local);
    await local.promise;
    return () => {
      assert.ok(!responses.has(id), 'An authorized page may only be sent once');
      const response = deferred();
      sends.push(id);
      responses.set(id,response);
      return response.promise;
    };
  }, { signal:ctl.signal, stopOnError:true, onEvent:e => events.push(e) });
  return {pool, ctl, prepared, responses, sends, events, finished};
}

test('the live limit wakes work immediately; already prepared pages wait after a decrease and retain teacher order', async () => {
  const q = queue([7,2,9,4],2);
  assert.deepEqual([...q.prepared.keys()],[7,2]);
  q.prepared.get(2).resolve();
  await turn();
  assert.deepEqual(q.sends,[]);
  q.pool.setLimit(1);
  q.prepared.get(7).resolve();
  await turn();
  assert.deepEqual(q.sends,[7]);
  q.pool.setLimit(3);
  assert.deepEqual(q.sends,[7,2]);
  q.prepared.get(9).resolve();
  await turn();
  assert.deepEqual(q.sends,[7,2,9]);
  q.pool.setLimit(1);
  q.responses.get(9).resolve('third');
  q.responses.get(7).resolve('first');
  await turn();
  assert.equal(q.prepared.has(4),false);
  q.responses.get(2).resolve('second');
  await turn();
  q.prepared.get(4).resolve();
  await turn();
  assert.deepEqual(q.sends,[7,2,9,4]);
  q.responses.get(4).resolve('last');
  const results = await q.finished;
  assert.deepEqual(results.map(r=>r.result),['first','second','third','last']);
  assert.deepEqual(q.events.filter(e=>e.status==='ready').map(e=>e.done),[1,2,3,4]);
});

test('one failure retires all unsent work including a prepared scan without cancelling other sent pages', async () => {
  const q = queue([1,2,3,4,5],3);
  q.prepared.get(1).resolve(); q.prepared.get(2).resolve();
  await turn();
  q.responses.get(2).reject(new Error('page two failed'));
  await turn();
  q.pool.setLimit(8);
  q.prepared.get(3).resolve();
  q.responses.get(1).resolve('valid independent answer');
  const results = await q.finished;
  assert.deepEqual(q.sends,[1,2]);
  assert.deepEqual(results.map(r=>r.status),['ready','failed','cancelled','cancelled','cancelled']);
  assert.equal(results[0].result,'valid independent answer');
  assert.equal(results[1].error,'page two failed');
  assert.deepEqual([...q.prepared.keys()],[1,2,3]);
});

test('a billing stop during an active follow-up keeps sent results and cancels only unsent pages', async () => {
  const q = queue([1, 2, 3, 4], 3);
  q.prepared.get(1).resolve();
  q.prepared.get(2).resolve();
  await turn();
  q.pool.halt('No available site credits');
  q.pool.setLimit(8);
  q.prepared.get(3).resolve();
  q.responses.get(1).resolve('initial proposal preserved');
  q.responses.get(2).resolve('independent proposal');
  const results = await q.finished;
  assert.deepEqual(q.sends, [1, 2]);
  assert.deepEqual(results.map(result => result.status), ['ready', 'ready', 'cancelled', 'cancelled']);
  assert.equal(results[0].result, 'initial proposal preserved');
  assert.ok(results.slice(2).every(result => result.error === 'No available site credits'));
});

test('an explicit abort marks every unfinished page cancelled, including a transport which resolves late', async () => {
  const q = queue([1,2,3,4],3);
  for (const [id,scan] of q.prepared) if(id!==3) scan.resolve();
  await turn();
  q.ctl.abort();
  q.pool.setLimit(8);
  q.responses.get(2).reject(new DOMException('stopped','AbortError'));
  q.responses.get(1).resolve('late queued response with usage');
  q.prepared.get(3).resolve();
  const results = await q.finished;
  assert.deepEqual(q.sends,[1,2]);
  assert.ok(results.every(r=>r.status==='cancelled' && !r.result));
  assert.deepEqual(q.events.filter(e=>e.status==='cancelled').map(e=>e.done),[1,2,3,4]);
});

test('only integer limits from one through eight are accepted', async () => {
  for (const value of [undefined,0,9,1.5,'3',Infinity,null]) {
    assert.equal(validReviewParallelism(value),false);
    assert.throws(()=>new ReviewPool(value));
  }
  assert.ok(Array.from({length:8},(_,i)=>i+1).every(validReviewParallelism));
  const q = queue([1,2],1);
  q.pool.setLimit(99);
  assert.equal(q.prepared.has(2),false);
  q.ctl.abort(); q.prepared.get(1).resolve();
  await q.finished;
  const alreadyStopped = new AbortController();
  alreadyStopped.abort();
  assert.deepEqual((await new ReviewPool(8).run([1,2],()=>{throw Error('must stay local');},
    {signal:alreadyStopped.signal})).map(r=>r.status),['cancelled','cancelled']);
});
