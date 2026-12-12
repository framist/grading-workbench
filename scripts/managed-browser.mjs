import { showTranscript, showSuggestions, showEditor } from './desk-layout.mjs';
import { verifyCardImport } from './card-import-browser.mjs';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { PDFDocument } from 'pdf-lib';
import { activeBatch } from './desk-layout.mjs';
import { practiceScoreField } from './score-pixels.mjs';
import { batchData, draft, gradeResult, inspectTemplateMask, materials, practicePages, upload } from './template-browser.mjs';

const binary = process.env.GRADING_SERVER_BIN;
assert.ok(binary, 'Set GRADING_SERVER_BIN to the compiled grading-server executable.');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist = resolve('dist');
const temp = await mkdtemp(resolve(tmpdir(), 'grading-managed-browser-'));
const db = resolve(temp, 'credits.sqlite3');
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};
const received = [];
const digest = (image) => createHash('sha256').update(image).digest('hex');
const charged = 164_000;
const model = 'gpt-6.2-sol';
let backend, browser, apiAddress;
const listener = async (server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
};

const upstream = createServer(async (req, res) => {
  try {
    assert.equal(req.headers.authorization, 'Bearer local-mock-key');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks));
    const schema = input.text.format.name;
    const count = req.url === '/v1/responses/input_tokens';
    const image = input.input[0].content.find(part => part.type === 'input_image')?.image_url;
    received.push({ count, schema, image: image && digest(image) });
    const contentType = { 'Content-Type': 'application/json' };
    if (count) {
      assert.deepEqual(Object.keys(input).sort(), ['input', 'instructions', 'model', 'reasoning', 'text']);
      return res.writeHead(200, contentType).end(JSON.stringify({ input_tokens: 32 }));
    }
    assert.equal(req.url, '/v1/responses');
    assert.equal(input.store, false);
    assert.equal(input.model, model);
    const context = JSON.parse(input.input[0].content[0].text);
    const projection = {
      batch_template_draft: () => draft,
      essay_review: () => ({ ...gradeResult(context), scoreLocation: practiceScoreField }),
      annotation_revision: () => ({ changes: [] }),
    }[schema]();
    const envelope = {
      status: 'completed', model, service_tier: 'default',
      usage: { input_tokens: 32, output_tokens: 10,
        input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 } },
      output: [{ type: 'message', role: 'assistant',
        content: [{ type: 'output_text', text: JSON.stringify(projection) }] }],
    };
    if (!input.stream) return res.writeHead(200, contentType).end(JSON.stringify(envelope));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = (type, data) => res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n');
    send('response.in_progress', { response: { status: 'in_progress' } });
    send('response.output_text.delta', { delta: JSON.stringify(projection).slice(0, 60) });
    send('response.completed', { response: envelope });
    res.end();
  } catch {
    res.writeHead(500).end();
  }
});

const frontend = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname.startsWith('/api/')) {
    const forward = request(new URL(req.url, apiAddress), { method: req.method, headers: req.headers }, result => {
      res.writeHead(result.statusCode, result.headers);
      result.pipe(res);
    });
    forward.on('error', () => res.writeHead(502).end());
    res.on('close', () => forward.destroy());
    return req.pipe(forward);
  }
  try {
    const file = resolve(dist, '.' + pathname, pathname.endsWith('/') ? 'index.html' : '');
    assert.ok(file.startsWith(dist + sep) && (await stat(file)).isFile());
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});

const button = (page, name) => page.getByRole('button', { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
async function close(page) {
  if (!await page.getByRole('dialog').count()) return showEditor(page);
  const dialog = page.getByRole('dialog');
  await button(dialog, '关闭').click();
  await dialog.waitFor({ state: 'hidden' });
}

async function savedBatch(page, predicate) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const batch = await batchData(page, 'Managed synthetic.pdf');
    if (batch && predicate(batch)) return batch;
    await delay(100);
  }
  assert.fail('Managed work was not saved.');
}

try {
  const mockOrigin = await listener(upstream);
  const origin = await listener(frontend);
  const { stdout } = await promisify(execFile)(binary, ['--db', db, 'cards', 'issue', '--usd', '1']);
  const [card, code] = stdout.trim().split('\t');
  assert.ok(card && code);
  backend = spawn(binary, ['--db', db, 'serve', '--listen', '127.0.0.1:0', '--origin', origin, '--mock-upstream', mockOrigin],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  const lines = createInterface({ input: backend.stdout });
  const [ready] = await once(lines, 'line', { signal: AbortSignal.timeout(10000) });
  lines.close();
  assert.match(ready, /^Listening on 127\.0\.0\.1:\d+$/);
  apiAddress = 'http://' + ready.slice('Listening on '.length);

  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  await verifyCardImport({ browser, origin, binary, db, temp });
  assert.equal(received.length, 0);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' });
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    return route.abort();
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const apiCalls = [];
  page.on('request', request => {
    if (request.url() === origin + '/api/responses') apiCalls.push(request.headers().authorization);
  });
  const balance = async (expected) => {
    const response = await page.request.get(origin + '/api/session');
    assert.equal(response.status(), 200);
    const status = await response.json();
    assert.equal(status.card_id, card);
    assert.equal(status.available_nano_usd, expected);
    assert.equal(status.reserved_nano_usd, 0);
  };
  await page.goto(origin); await page.locator(".start-example").click();
  await upload(page, 'Managed synthetic', await practicePages([1]));
  await button(page, '填写题目与批阅要求').click();
  const previewDraft = button(page, '让 AI 帮我填写');
  if (await previewDraft.isVisible()) await previewDraft.click();
  await button(page, '设置 AI 连接').click();
  assert.equal(await field(page, '费用来源').inputValue(), 'managed');
  assert.equal(await field(page, 'Api Key').count(), 0);
  await field(page, '卡密').fill(code);
  await button(page, '登录').click();
  await page.locator('.credit-receipt').getByText('$1.00', { exact: true }).waitFor();
  await field(page, '教师资料').fill(materials);
  const { masked } = await inspectTemplateMask(page);
  const draftPixels = digest(masked);
  assert.equal(received.length, 0);
  await balance(1_000_000_000);
  await button(page, '发送并起草').click();
  await button(page, '使用这份草案').click();
  await button(page, '确认批阅要求').click();
  await balance(1_000_000_000 - charged);

  await button(page, '请 AI 先批').click();
  const preview = page.getByAltText('将发送的整页 JPEG');
  await preview.evaluate(image => image.decode());
  const answerPixels = digest(await preview.getAttribute('src'));
  assert.equal(answerPixels, draftPixels);
  assert.deepEqual(received, [true, false].map(count => ({ count, schema: 'batch_template_draft', image: draftPixels })));
  await button(page, '批阅 1 页').click();
  await showTranscript(page);
  const state = await savedBatch(page, batch => batch.runs.at(-1)?.visualReviews?.[0]?.usage);
  assert.equal(state.runs.at(-1).usage.input, 32);
  assert.equal(state.runs.at(-1).visualReviews[0].usage.input, 32);
  assert.deepEqual(received.map(({ count, schema }) => [count, schema]), [
    [true, 'batch_template_draft'], [false, 'batch_template_draft'],
    [true, 'essay_review'], [false, 'essay_review'],
    [true, 'annotation_revision'], [false, 'annotation_revision'],
  ]);
  assert.equal(received[2].image, answerPixels);
  assert.equal(received[3].image, answerPixels);
  assert.equal(received[4].image, received[5].image);
  assert.notEqual(received[4].image, answerPixels);
  assert.deepEqual(apiCalls, [undefined, undefined, undefined]);
  await balance(1_000_000_000 - 3 * charged);
  await page.reload();
  await activeBatch(page, draft.title);
  await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
  await page.getByText(/可用余额.*\$0\.999508/).waitFor();
  await balance(1_000_000_000 - 3 * charged);
  await close(page);
  await showSuggestions(page);
  await field(page, '要采用的分数').fill('22.5');
  await button(page, '采用所选建议').click();
  await close(page);
  await button(page, /^(仅确认本页|确认本页)$/).last().click();
  await savedBatch(page, batch => batch.pages[0].score === 22.5 && batch.pages[0].approvedRevision !== null);
  await button(page, '导出整份作业').click();
  const dialog = page.getByRole('dialog');
  const download = page.waitForEvent('download');
  await button(dialog, '下载 PDF').click();
  const file = await download;
  const parts = [];
  for await (const chunk of await file.createReadStream()) parts.push(chunk);
  assert.equal((await PDFDocument.load(Buffer.concat(parts))).getPageCount(), 1);
  await dialog.waitFor({ state: 'hidden' });
  await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
  await button(page, '退出卡密').click();
  await field(page, '卡密').waitFor();
  assert.equal((await page.request.get(origin + '/api/session')).status(), 401);
  await ctx.route('https://api.openai.com/v1/models/' + model, route => {
    assert.equal(route.request().headers().authorization, 'Bearer personal-browser-test');
    return route.fulfill({ json: { id: model } });
  });
  await field(page, '费用来源').selectOption('personal');
  await field(page, 'Api Key').fill('personal-browser-test');
  await button(page, '测试连接').click();
  await page.getByText('已连接，可访问此模型。', { exact: true }).waitFor();
  await field(page, '网站语言').selectOption('en');
  await field(page, 'Billing source').selectOption('managed');
  await field(page, 'Access code').waitFor();
  await button(page, 'Sign in').waitFor();
  assert.equal(received.length, 6);
  console.log('Managed browser check passed: card login, draft, streamed review, revision, balance, refresh and PDF.');
} finally {
  await browser?.close();
  if (backend && backend.exitCode === null && backend.signalCode === null) {
    const closed = once(backend, 'exit');
    backend.kill();
    await closed;
  }
  for (const server of [upstream, frontend]) {
    if (server.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
  }
  assert.equal(dirname(temp), resolve(tmpdir()));
  assert.ok(basename(temp).startsWith('grading-managed-browser-'));
  await rm(temp, { recursive: true, force: true });
}
