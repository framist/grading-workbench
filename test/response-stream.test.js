import test from 'node:test';
import assert from 'node:assert/strict';
import { readResponseStream, ReviewResponseError } from '../src/responseStream.ts';

const enc = new TextEncoder();
const completed = {status:'completed', output:[]};
const frame = (type, fields = {}, eol = '\n') =>
  'event: ' + type + eol + 'data: ' + JSON.stringify({type, ...fields}) + eol + eol;
const delta = (text, seq) => frame('response.output_text.delta', {delta:text, sequence_number:seq});
const terminal = () => frame('response.completed', {response:completed});
const freshSignal = () => new AbortController().signal;
function chunks(...bytes) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of bytes) controller.enqueue(chunk);
      controller.close();
    },
  });
}

test('SSE survives splits in UTF-8, CRLF and data lines; only visible deltas leave numeric measurements', async () => {
  const text = '写作🙂';
  const first = frame('response.reasoning_text.delta', {delta:'private reasoning'}, '\r\n');
  const second = frame('response.output_text.delta', {delta:text,sequence_number:2}, '\r\n');
  // The final arrives as data-only SSE with JSON across multiple data fields.
  const end = 'data: {"type":"response.completed",\rdata: "response":{"status":"completed","output":[]}}\r\r';
  const wire = enc.encode('\ufeff: heartbeat\r\nid: 6\r\n\r\n' + first + second + frame('response.output_text.done', {text}) + end);
  const oneByteChunks = Array.from(wire, byte => Uint8Array.of(byte));
  const observations = [];
  assert.deepEqual(await readResponseStream(chunks(...oneByteChunks), freshSignal(), e => observations.push(e)), completed);
  assert.deepEqual(observations, [{phase:'receiving', visibleTokens:3, tokensPerSecond:null}]);
});

test('samples real arrivals, flushes pending deltas once, and excludes repeated sequence numbers, done and reasoning', async t => {
  const timestamps = [100, 150, 400, 425];
  t.mock.method(performance, 'now', () => timestamps.shift() ?? 9999);
  const text = delta('1234', 1) + delta('abcdef', 2) + delta('abcdef', 2) +
    frame('response.reasoning_summary_text.delta', {delta:'not emitted or counted'}) +
    delta('材料', 4) + delta('z', 5) + frame('response.output_text.done', {text:'not counted twice'}) +
    terminal() + 'data: [DONE]\n\n';
  const observations = [];
  await readResponseStream(chunks(enc.encode(text)), freshSignal(), e => observations.push(e));
  assert.deepEqual(observations, [
    {phase:'receiving',visibleTokens:1,tokensPerSecond:null},
    {phase:'receiving',visibleTokens:4,tokensPerSecond:10},
    {phase:'receiving',visibleTokens:5,tokensPerSecond:10},
  ]);
});

test('only a framed, matching terminal response completes the stream; partial data and server errors stay private', async () => {
  const bad = 'confidential-intermediate';
  for (const wire of [
    delta(bad, 0), 'data: [DONE]\n\n',
    frame('response.output_text.done', {text:bad}),
    terminal().trimEnd(), 'event: response.completed\ndata: ' + bad + '\n\n',
    frame('response.failed', {response:completed}),
    frame('error', {message:bad}),
  ]) {
    await assert.rejects(readResponseStream(chunks(enc.encode(wire)), freshSignal()),
      e => e instanceof ReviewResponseError && e.usage === null && !e.message.includes(bad));
  }
  await assert.rejects(readResponseStream(chunks(Uint8Array.of(0xe4)), freshSignal()), ReviewResponseError);
  await assert.rejects(readResponseStream(null, freshSignal()), ReviewResponseError);
});

test('a dropped connection ends promptly with the last received measurement, without guessing a receipt', async () => {
  let pulls = 0;
  const source = new ReadableStream({
    pull(controller) {
      if (pulls++ === 0) controller.enqueue(enc.encode(delta('abcdefgh', 0) + delta('1234', 1)));
      else controller.error(new Error('untrusted connection text'));
    },
  });
  const observations = [];
  await assert.rejects(readResponseStream(source, freshSignal(), e => observations.push(e)),
    e => e.usage === null && /可能计费/.test(e.message) && !e.message.includes('untrusted'));
  assert.equal(observations.at(-1).visibleTokens, 3);
});

test('only valid live response snapshots emit reported input, without a phase change or billing', async () => {
  const snap = (type,status,input,extra={}) => frame('response.'+type,{response:{
    object:'response',status,usage:{input_tokens:input,output_tokens:9999},...extra}});
  const stream = [
    snap('created','in_progress',0), snap('in_progress','in_progress',-1),
    snap('queued','queued',1.5), snap('queued','queued','4'),
    snap('queued','queued',Number.MAX_SAFE_INTEGER+1), snap('queued','queued',4,{object:'response.output_item'}),
    snap('created','in_progress',4,{usage:null}), snap('created','completed',8),
    snap('queued','in_progress',9), snap('output_item.added','in_progress',999),
    snap('created','queued',12), snap('queued','queued',12), snap('queued','queued',0),
    delta('abcd',12), snap('in_progress','in_progress',13),
    snap('in_progress','in_progress',0), terminal(),
  ].join('');
  const events = [];
  await readResponseStream(chunks(enc.encode(stream)),freshSignal(),e=>events.push(e));
  assert.deepEqual(events,[{reportedInput:12},{phase:'receiving',visibleTokens:1,tokensPerSecond:null},{reportedInput:13}]);
});
