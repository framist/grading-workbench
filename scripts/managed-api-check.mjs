import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, rmdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

assert.ok(process.env.GRADING_SERVER_BIN, 'Set GRADING_SERVER_BIN to the built Rust executable');
const binary = resolve(process.env.GRADING_SERVER_BIN);
const directory = await mkdtemp(join(tmpdir(), 'grading-managed-api-'));
const database = join(directory, 'credits.sqlite3');
const browserOrigin = 'http://127.0.0.1:5173';
const ambientKey = 'test-ambient-key-must-not-leave-the-process';
const mockKey = 'local-mock-key';
const privateMaterial = 'synthetic-private-essay-do-not-persist';
const face = 100_000_000;
const maximum = 70_000_000; // 1,000 input tokens at the highest cache rate plus 6,500 output.
const charge = 2_100_000; // 1,000 ordinary input tokens and 10 output tokens.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  name.toUpperCase() !== 'OPENAI_API_KEY'));
env.OPENAI_API_KEY = ambientKey;

const counts = new Map();
const generations = new Map();
const mockErrors = [];
const releaseCounts = Promise.withResolvers();
const releaseRace = Promise.withResolvers();
const releaseDisconnect = Promise.withResolvers();
const isRacer = label => label.startsWith('race-');
const receipt = {
  object: 'response',
  model: 'gpt-6.2-sol',
  status: 'completed',
  service_tier: 'default',
  usage: {
    input_tokens: 1_000,
    output_tokens: 10,
    total_tokens: 1_010,
    input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
  },
  output: [],
};

function json(response, value) {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify(value));
}

function event(type, response) {
  return `event: ${type}\ndata: ${JSON.stringify({ type, response })}\n\n`;
}

const mock = createServer(async (request, response) => {
  try {
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.authorization, `Bearer ${mockKey}`);
    assert.equal(request.headers.cookie, undefined);
    const pieces = [];
    for await (const chunk of request) pieces.push(chunk);
    const payload = JSON.parse(Buffer.concat(pieces));
    const { label, text } = JSON.parse(payload.input[0].content[0].text);
    assert.equal(text, privateMaterial);
    if (request.url === '/v1/responses/input_tokens') {
      assert.equal(payload.store, undefined);
      assert.equal(payload.stream, undefined);
      assert.equal(payload.max_output_tokens, undefined);
      counts.set(label, (counts.get(label) ?? 0) + 1);
      if (isRacer(label)) await releaseCounts.promise;
      json(response, { object: 'response.input_tokens', input_tokens: 1_000 });
    } else {
      assert.equal(request.url, '/v1/responses');
      assert.equal(payload.store, false);
      assert.equal(payload.max_output_tokens, 6_500);
      generations.set(label, (generations.get(label) ?? 0) + 1);
      if (isRacer(label)) {
        await releaseRace.promise;
        json(response, receipt);
      } else if (label === 'credential-error') {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: request.headers.authorization } }));
      } else if (!payload.stream) {
        json(response, { ...receipt, status: 'failed' });
      } else {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write(event('response.created', { object: 'response', status: 'in_progress' }));
        if (label === 'disconnect') {
          await releaseDisconnect.promise;
          response.end(event('response.completed', receipt));
        } else {
          assert.equal(label, 'missing-receipt');
          response.end();
        }
      }
    }
  } catch (error) {
    mockErrors.push(error);
    if (!response.headersSent) response.writeHead(500);
    response.end();
  }
});

function invoke(...args) {
  return execFileSync(binary, ['--db', database, ...args], { env, encoding: 'utf8', timeout: 10_000 });
}

async function serviceAddress(child) {
  const lines = createInterface({ input: child.stdout });
  try {
    for await (const line of lines) {
      const startup = /^Listening on (127\.0\.0\.1:\d+)$/.exec(line);
      if (startup) return `http://${startup[1]}`;
    }
    throw new Error('Rust service exited before listening');
  } finally {
    lines.close();
  }
}

async function waitUntil(check, description) {
  for (let tries = 0; tries < 100; tries++) {
    if (await check()) return;
    await delay(50);
  }
  throw new Error(description);
}

function assertPrivate(text) {
  for (const secret of [ambientKey, mockKey]) {
    assert.ok(!text.includes(secret), 'An upstream credential appeared in a public response');
  }
}

async function consume(response) {
  assertPrivate([...response.headers].flat().join('\n'));
  const body = await response.text();
  assertPrivate(body);
  return body;
}

let child;
try {
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  const [card, code] = invoke('cards', 'issue', '--usd', '0.10').trim().split('\t');
  assert.ok(card && code, 'The issue command must yield a card ID and card code');
  assert.equal(JSON.parse(invoke('cards', 'show', card)).face_nano_usd, face);
  invoke('cards', 'rename', card, '数学组');
  invoke('cards', 'topup', card, '--usd', '1.25', '--reason', 'term two');
  assert.match(invoke('cards', 'list'), /数学组\s+\$1\.35/);
  const [listed] = JSON.parse(invoke('cards', 'list', '--json'));
  assert.equal(listed.card_id, card);
  assert.equal(listed.name, '数学组');
  assert.ok(!JSON.stringify(listed).includes(code));
  invoke('cards', 'set-limit', card, '--usd', '0.10');
  const adjustments = JSON.parse(invoke('cards', 'adjustments', card));
  assert.deepEqual(adjustments.map(item => item.after_nano_usd), [face, face + 1_250_000_000]);
  assert.equal(adjustments[1].reason, 'term two');
  child = spawn(binary, [
    '--db', database, 'serve', '--listen', '127.0.0.1:0', '--origin', browserOrigin,
    '--mock-upstream', `http://127.0.0.1:${mock.address().port}`,
  ], { env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const address = await Promise.race([
    serviceAddress(child),
    once(child, 'exit').then(() => { throw new Error('Rust service exited before listening'); }),
    delay(10_000, undefined, { ref: false }).then(() => { throw new Error('Rust service startup timed out'); }),
  ]);

  function request(path, { method = 'GET', cookie, origin = browserOrigin, headers, body } = {}) {
    return fetch(address + path, {
      method,
      signal: AbortSignal.timeout(8_000),
      headers: {
        origin,
        ...(cookie && { cookie }),
        ...(body && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body && JSON.stringify(body),
    });
  }

  async function error(response, status, cause) {
    assert.equal(response.status, status);
    assert.equal(JSON.parse(await consume(response)).error.code, cause);
  }

  async function session(cookie) {
    const response = await request('/api/session', { cookie });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return JSON.parse(await consume(response));
  }

  async function login() {
    const response = await request('/api/session', { method: 'POST', body: { code } });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.ok(/HttpOnly/i.test(cookie) && /SameSite=Strict/i.test(cookie), 'Session cookie flags');
    assert.equal((await session(cookie.split(';', 1)[0])).card_id, card);
    assert.deepEqual(JSON.parse(await consume(response)), {
      card_id: card, available_nano_usd: face, reserved_nano_usd: 0,
    });
    return cookie.split(';', 1)[0];
  }

  function evaluate(cookie, label, { id = randomUUID(), stream = false, origin, extra } = {}) {
    return request('/api/responses', {
      method: 'POST', cookie, origin,
      headers: { 'x-card-id': card, 'x-request-id': id },
      body: {
        model: 'gpt-6.2-sol',
        reasoning: { effort: 'medium' },
        service_tier: 'default',
        max_output_tokens: 6500,
        stream,
        store: true,
        instructions: 'Review the local synthetic test essay.',
        input: [{ role: 'user', content: [{ type: 'input_text', text: JSON.stringify({ label, text: privateMaterial }) }] }],
        text: { format: { type: 'json_schema', name: 'batch_task_only', strict: true, schema: { type: 'object' } } },
        ...extra,
      },
    });
  }

  await error(await request('/api/session'), 401, 'login_required');
  await error(await request('/api/session', {
    method: 'POST', origin: 'https://elsewhere.example', body: { code },
  }), 403, 'invalid_origin');
  await error(await request('/api/session', {
    method: 'POST', body: { code: 'bad-card' },
  }), 401, 'invalid_card');
  const first = await login();
  const second = await login();
  assert.ok(first !== second, 'Two devices must have different sessions');
  await error(await evaluate(first, 'foreign-origin', { origin: 'https://elsewhere.example' }),
    403, 'invalid_origin');
  await error(await evaluate(undefined, 'anonymous'), 401, 'login_required');
  await error(await evaluate(first, 'invalid', { extra: { tools: [{ type: 'web_search' }] } }),
    400, 'invalid_request');
  assert.equal(counts.size, 0, 'Rejected requests must not reach the mock');

  const race = [
    { cookie: first, label: 'race-a', id: randomUUID() },
    { cookie: second, label: 'race-b', id: randomUUID() },
  ];
  const responses = race.map(({ cookie, label, id }, index) =>
    evaluate(cookie, label, { id }).then(response => ({ index, response }), cause => ({ cause })));
  await waitUntil(() => counts.has('race-a') && counts.has('race-b'), 'Both token counts must start');
  releaseCounts.resolve();
  const loser = await Promise.race(responses);
  if (loser.cause) throw loser.cause;
  await error(loser.response, 402, 'insufficient_balance');
  const winner = race[1 - loser.index];
  assert.deepEqual(await session(second), {
    card_id: card, available_nano_usd: face - maximum, reserved_nano_usd: maximum,
  });
  await error(await evaluate(second, 'duplicate', { id: winner.id }), 409, 'duplicate_request');
  releaseRace.resolve();
  const result = await responses[1 - loser.index];
  if (result.cause) throw result.cause;
  const settled = result.response;
  assert.equal(settled.status, 200);
  assert.equal(JSON.parse(await consume(settled)).status, 'completed');
  assert.equal(generations.get(winner.label), 1);
  assert.equal(generations.size, 1, 'Only one generation can afford this reservation');
  assert.equal((await session(first)).available_nano_usd, face - charge);
  await error(await evaluate(first, 'duplicate', { id: winner.id }), 409, 'duplicate_request');
  assert.ok(!counts.has('duplicate'), 'Repeating a request ID must skip token counting too');

  await error(await request('/api/session', {
    method: 'DELETE', cookie: first, origin: 'https://elsewhere.example',
  }), 403, 'invalid_origin');
  assert.equal((await request('/api/session', { method: 'DELETE', cookie: first })).status, 204);
  await error(await request('/api/session', { cookie: first }), 401, 'login_required');
  const interrupted = await evaluate(second, 'disconnect', { stream: true });
  assert.equal(interrupted.status, 200);
  assert.equal(interrupted.headers.get('content-type'), 'text/event-stream');
  assertPrivate([...interrupted.headers].flat().join('\n'));
  const reader = interrupted.body.getReader();
  const decoder = new TextDecoder();
  let start = '';
  while (!start.includes('\n\n')) {
    const { value, done } = await reader.read();
    assert.equal(done, false, 'Expected an event before disconnecting');
    start += decoder.decode(value, { stream: true });
  }
  assert.match(start, /response\.created/);
  assertPrivate(start);
  await reader.cancel();
  assert.equal((await session(second)).reserved_nano_usd, maximum);
  releaseDisconnect.resolve();
  await waitUntil(async () => (await session(second)).available_nano_usd === face - 2 * charge,
    'A terminal receipt after disconnect must settle against the card');

  const unfinished = await evaluate(second, 'missing-receipt', { stream: true });
  assert.equal(unfinished.status, 200);
  assert.doesNotMatch(await consume(unfinished), /response\.completed/);
  assert.deepEqual(await session(second), {
    card_id: card, available_nano_usd: face - 2 * charge, reserved_nano_usd: 0,
  });
  const failed = await evaluate(second, 'failed-with-usage');
  assert.equal(failed.status, 200);
  assert.equal(JSON.parse(await consume(failed)).status, 'failed');
  assert.equal((await session(second)).available_nano_usd, face - 3 * charge);
  await error(await evaluate(second, 'credential-error'), 502, 'upstream_unavailable');
  assert.equal((await session(second)).available_nano_usd, face - 3 * charge);

  const history = JSON.parse(invoke('cards', 'history', card));
  assert.equal(history.filter(entry => entry.charged_nano_usd === charge).length, 3);
  assert.equal(history.filter(entry => entry.state === 'released').length, 3);
  assert.ok(history.filter(entry => entry.state === 'settled')
    .every(entry => entry.usage.input_tokens === 1_000));
  invoke('cards', 'disable', card);
  await error(await request('/api/session', { cookie: second }), 401, 'login_required');
  await error(await evaluate(second, 'disabled'), 401, 'login_required');
  assert.ok(!counts.has('disabled'));
  const stopped = once(child, 'exit');
  child.kill();
  await stopped;
  const databaseName = basename(database);
  for (const file of await readdir(directory)) {
    if (![databaseName, databaseName + '-wal', databaseName + '-shm'].includes(file)) continue;
    const bytes = await readFile(join(directory, file));
    for (const value of [code, first.split('=')[1], second.split('=')[1], ambientKey, mockKey, privateMaterial]) {
      assert.ok(!bytes.includes(value), 'Database contains a plaintext credential or submitted text');
    }
  }
  assert.deepEqual(mockErrors, []);
  console.log('Verified managed login, parallel reservations, charges, disconnects, refunds, and card revocation');
} finally {
  releaseCounts.resolve();
  releaseRace.resolve();
  releaseDisconnect.resolve();
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
  if (mock.listening) {
    const closed = once(mock, 'close');
    mock.close();
    mock.closeAllConnections();
    await closed;
  }
  for (const file of await readdir(directory)) await rm(join(directory, file), { force: true });
  await rmdir(directory);
}
