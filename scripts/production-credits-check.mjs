import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { activeBatch } from './desk-layout.mjs';

const site = new URL(process.env.GRADING_SMOKE_ORIGIN || 'https://grading.framist.top/');
assert.ok(site.href === 'https://grading.framist.top/' ||
  (site.protocol === 'http:' && site.hostname === '127.0.0.1' && site.href === site.origin + '/'),
'Use the production site or a local mock on 127.0.0.1.');
assert.ok(!process.stdin.isTTY, 'Pipe a fresh test card code to standard input.');
let cardCode = '';
for await (const chunk of process.stdin) {
  cardCode += chunk.toString('utf8');
  assert.ok(cardCode.length <= 160, 'Expected one test card code.');
}
cardCode = cardCode.trim();
assert.ok(/^[A-Za-z0-9_-]{20,128}$/.test(cardCode), 'Expected one test card code.');

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' });
const page = await context.newPage();
page.setDefaultTimeout(20_000);
const button = (name) => page.getByRole('button', { name, exact: true });
const field = (name) => page.getByLabel(name, { exact: true });
const paperReady = () => page.locator('.paper[data-ready="true"]').waitFor();
const sessionUrl = new URL('/api/session', site).href;
const responseUrl = new URL('/api/responses', site).href;
let stage = 'opening the synthetic demo';
let allowGrading = false;
let gradingRequests = 0;
let blockedGradingRequests = 0;

async function session(status) {
  const response = await page.request.get(sessionUrl, { maxRedirects: 0 });
  assert.equal(response.status(), status, 'Unexpected site session status');
  return response.json();
}

async function closeDialog() {
  await button('关闭').click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
}

async function waitForSavedRun() {
  const deadline = Date.now() + 220_000;
  while (Date.now() < deadline) {
    const run = await page.evaluate(() => new Promise((resolve, reject) => {
      const opening = indexedDB.open('essay-grader-v1');
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result;
        const reading = db.transaction('batches').objectStore('batches').getAll();
        reading.onerror = () => {
          db.close();
          reject(reading.error);
        };
        reading.onsuccess = () => {
          db.close();
          const runs = reading.result.find(batch => batch.kind === 'demo')?.runs || [];
          const run = runs.at(-1);
          if (!run || !['ready', 'failed', 'cancelled', 'stale'].includes(run.status)) return resolve(null);
          resolve({ count: runs.length, page: run.basis.sourceIndex, status: run.status,
            hasResult: !!run.result, model: run.model, input: run.usage?.input, output: run.usage?.output });
        };
      };
    }));
    if (run) return run;
    await delay(300);
  }
  throw new Error('The model run did not reach a saved terminal state within 220 seconds.');
}

try {
  await context.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    if (url.origin !== site.origin) return route.abort();
    if (request.url() === responseUrl) {
      const payload = request.postDataJSON();
      if (!allowGrading || gradingRequests !== 0 || request.method() !== 'POST' ||
        request.headers().authorization || payload?.model !== 'gpt-6.2-sol' ||
        payload?.service_tier !== 'default' || payload?.reasoning?.effort !== 'low' ||
        payload?.stream !== true || payload?.store !== false || payload?.text?.format?.name !== 'essay_review') {
        blockedGradingRequests++;
        return route.abort();
      }
      gradingRequests++;
    }
    return route.continue();
  });

  await page.goto(site.href, { waitUntil: 'domcontentloaded' });
  await page.locator('.start-example').click();
  await activeBatch(page, '试批样卷');
  await paperReady();
  assert.equal(await page.locator('.sheet-index').innerText(), '01 / 05');
  assert.equal((await session(401)).error.code, 'login_required');

  stage = 'preparing the confirmed demo task';
  await button('题目与批阅要求').click();
  if (!(await field('题目原文').inputValue()).trim()) {
    await field('作业标题').fill('Practice');
    await field('题目原文').fill('Continue the school garden story beginning On Friday, the rain finally stopped.');
  }
  if (await field('作业满分').inputValue() === '') await button('使用练习用 25 分细则').click();
  await button('确认批阅要求').click();

  stage = 'signing in with the test card';
  await button('设置').click();
  const rounds = page.getByRole('slider', { name: 'AI 批注复核轮数', exact: true });
  await rounds.press('Home');
  assert.equal(await rounds.inputValue(), '0');
  assert.equal(await field('费用来源').inputValue(), 'managed');
  await page.locator('.advanced-settings > summary').click();
  await field('推理强度').selectOption('low');
  await field('服务速度').selectOption('default');
  await field('卡密').fill(cardCode);
  const login = page.waitForResponse(response => response.url() === sessionUrl &&
    response.request().method() === 'POST');
  await button('登录').click();
  assert.equal((await login).status(), 200, 'Card sign-in failed');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  const before = await session(200);
  assert.equal(before.available_nano_usd, 1_000_000_000, 'Expected a fresh USD 1 test card');
  assert.equal(before.reserved_nano_usd, 0);
  if (site.protocol === 'https:') {
    const cookies = await context.cookies(site.href);
    const sessionCookie = cookies.find(cookie => cookie.name === '__Host-grading-session');
    assert.ok(sessionCookie?.httpOnly && sessionCookie.secure && sessionCookie.sameSite === 'Strict',
      'Expected a secure host-bound session cookie');
  }

  stage = 'streaming one synthetic page';
  await button('请 AI 先批').click();
  await page.getByAltText('将发送的整页 JPEG').evaluate(image => image.decode());
  assert.equal(gradingRequests, 0);
  assert.equal(blockedGradingRequests, 0);
  allowGrading = true;
  const grading = page.waitForResponse(response => response.url() === responseUrl, { timeout: 220_000 });
  await button('批阅 1 页').click();
  const response = await grading;
  assert.equal(response.status(), 200, 'Same-origin grading request failed');
  assert.match(response.headers()['content-type'] || '', /^text\/event-stream\b/);

  stage = 'checking the saved result and the charged balance';
  const run = await waitForSavedRun();
  assert.equal(run.status, 'ready', 'The workbench did not save a completed model run');
  assert.equal(run.count, 1);
  assert.equal(run.page, 0);
  assert.ok(run.hasResult && run.input > 0 && run.output > 0, 'Expected suggestions and token usage');
  const after = await session(200);
  assert.equal(after.card_id, before.card_id);
  assert.equal(after.reserved_nano_usd, 0, 'A completed request should release its hold');
  const charge = before.available_nano_usd - after.available_nano_usd;
  assert.ok(charge > 0 && after.available_nano_usd >= 0, 'Expected a positive card charge');

  stage = 'refreshing and turning the demo page';
  await page.reload({ waitUntil: 'domcontentloaded' });
  await paperReady();
  assert.deepEqual(await session(200), after);
  await page.getByRole('button', { name: /^第 2 页，/ }).click();
  await paperReady();
  assert.equal(await page.locator('.sheet-index').innerText(), '02 / 05');

  stage = 'signing out';
  await button('设置').click();
  await button('退出卡密').click();
  await field('卡密').waitFor();
  assert.equal((await session(401)).error.code, 'login_required');
  assert.equal(gradingRequests, 1);
  assert.equal(blockedGradingRequests, 0);
  console.log(JSON.stringify({ verified: true, model: run.model, inputTokens: run.input,
    outputTokens: run.output, chargedNanoUsd: charge }));
} catch (error) {
  console.error(`Production credit smoke failed while ${stage}: ${error.message.replaceAll(cardCode, '[redacted]')}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
