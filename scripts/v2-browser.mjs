import assert from 'node:assert/strict';
import {activeBatch as selected} from './desk-layout.mjs';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { assistedNew, basisFor, reviseSetup, setJob, suggestSetup } from '../src/assistance.ts';
import { newBatch } from '../src/model.ts';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const close = (page) => button(page, '关闭').click();
const slot = (page, title) => page.locator('.catalog-open').filter({ hasText: title });
const token = 'browser-mock-only';
function checkDirectory(page) {
  return Promise.all(
    ['合成演示批次', '早期实卷案例'].map(async (name) =>
      assert.equal(await slot(page, name).isVisible(), true),
    ),
  );
}
async function inspectLocal(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('essay-grader-v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const read = (store) =>
      new Promise((resolve) => {
        db.transaction(store).objectStore(store).getAll().onsuccess = (e) => resolve(e.target.result);
      });
    const [batches, settings] = await Promise.all([read('batches'), read('settings')]);
    db.close();
    return { batches, settings, webStorage: JSON.stringify([localStorage, sessionStorage]) };
  });
}
async function expectSaved(page) {
  await page.getByText('本机工作台', { exact: true }).waitFor();
}
async function makeSetup(page) {
  await button(page, '任务与模板').click();
  if (!(await page.getByLabel('完整题干').inputValue()).trim()) {
    await page.getByLabel('题名', { exact: true }).fill('Practice');
    await page.getByLabel('完整题干').fill('Describe a garden in English.');
  }
  if (await page.getByLabel('批次满分').inputValue() === '') await page.getByRole('button',{name:'使用练习用 25 分细则',exact:true}).click();
  await button(page, '确认任务、细则与模板').click();
}
export async function verifyAssistant({ browser, origin, root, output }) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    serviceWorkers: 'block',
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const metadata = [],
    requests = [],
    issues = [],
    unexpected = [];
  page.on('pageerror', (e) => issues.push(String(e)));
  page.on('console', (msg) => {
    if (msg.text().includes(token)) issues.push('凭据进入控制台');
  });
  let holdMetadata = false,
    metadataArrived,
    releaseMetadata;
  let returnStatus = 200,
    hold = false,
    release,
    pendingResponse,
    expectedImage;
  const selectedImages = [];
  // Ignore cancellation in this test transport to force a genuine late completion.
  // Chromium still constructs the real production GET/POST. Routing below is fail-closed.
  await ctx.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = (url, init) =>
      String(url).startsWith('https://api.openai.com/')
        ? send(url, { ...init, signal: undefined })
        : send(url, init);
  });
  await ctx.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue();
    if (url.origin !== 'https://api.openai.com') {
      unexpected.push(url.origin);
      return route.abort();
    }
    if (req.method() === 'GET' && url.pathname.startsWith('/v1/models/')) {
      assert.equal(req.postData(), null);
      assert.equal(url.search, '');
      metadata.push(url.pathname);
      if (holdMetadata)
        await new Promise((r) => {
          releaseMetadata = r;
          metadataArrived();
        });
      const id = decodeURIComponent(url.pathname.split('/').at(-1));
      return route.fulfill({
        status: returnStatus,
        contentType: 'application/json',
        body: JSON.stringify(returnStatus === 200 ? { id } : { error: { message: token } }),
      });
    }
    if (req.method() !== 'POST' || url.pathname !== '/v1/responses') {
      unexpected.push(req.method() + ' ' + url.pathname);
      return route.abort();
    }
    const body = req.postDataJSON();
    assert.equal(body.store, false);
    assert.equal(Object.hasOwn(body, 'reasoning'), false, 'A custom model uses the provider default');
    assert.equal(body.text.format.strict, true);
    assert.equal(req.headers().authorization, 'Bearer ' + token);
    assert.equal(body.input.length, 1);
    const [teacher, img] = body.input[0].content;
    assert.deepEqual(
      body.input[0].content.map((v) => v.type),
      ['input_text', 'input_image'],
    );
    assert.equal(
      img.image_url === (selectedImages.length ? selectedImages.shift() : expectedImage),
      true,
      'request pixels must equal the crop the teacher previewed',
    );
    assert.deepEqual(Object.keys(JSON.parse(teacher.text)).sort(), ['maximum', 'rubric', 'task']);
    assert.ok(
      !teacher.text.includes('private-upload') &&
        !teacher.text.includes('case-a') &&
        !teacher.text.includes(token),
    );
    const cropDigest = createHash('sha256')
      .update(Buffer.from(img.image_url.split(',')[1], 'base64'))
      .digest('hex');
    requests.push({ model: body.model, cropDigest, method: req.method() });
    const result = {
      legible: true,
      transcript: 'Everyone bring a book.',
      summary: 'Mock review',
      breakdown: JSON.parse(teacher.text).rubric.map((c) => ({
        id: c.id,
        points: c.weight,
        reason: 'Mock evidence.',
      })),
      corrections: [
        {
          line: 1,
          quote: 'bring',
          substitution: 'brings',
          reason: 'Agreement.',
          certain: true,
          left: 0.2,
          top: 0.15,
          right: 0.29,
          bottom: 0.18,
        },
      ],
      uncertainties: [],
    };
    if (hold) {
      await new Promise((r) => {
        release = r;
        pendingResponse?.();
      });
    }
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'completed',
        model: body.model + '-snapshot',
        usage: { input_tokens: 20, output_tokens: 10 },
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: JSON.stringify(result) }],
          },
        ],
      }),
    });
  });
  const rerun = () => button(page, '查看批阅范围与裁片').click();
  async function send() {
    await rerun();
    const preview = page.getByAltText('将发送的答题框裁片');
    await preview.waitFor();
    expectedImage = await preview.getAttribute('src');
    const sendButton = button(page, '批阅 1 页');
    assert.equal(await page.getByRole('checkbox', {name:/授权.*OpenAI/}).count(), 0);
    await sendButton.click();
  }
  async function finished() {
    await page.getByLabel('建议转写', { exact: true }).waitFor();
    assert.equal(
      await page.getByLabel('建议转写', { exact: true }).inputValue(),
      'Everyone bring a book.',
    );
    assert.equal(await page.getByRole('checkbox', { name: /^采用分数/ }).isChecked(), false);
  }
  await page.goto(root);
  await selected(page, '合成演示批次');
  await checkDirectory(page);
  await makeSetup(page);
  await button(page, 'AI 助手').click();
  await button(page, '生成本页离线建议').click();
  await page.getByLabel('建议转写', { exact: true }).waitFor();
  await page.getByText('模型批阅记录 · 0 轮').waitFor();
  assert.equal((await inspectLocal(page)).batches[0].runs?.length ?? 0, 0);
  await close(page);
  await button(page, '预设结果与原卷').click();
  await page.getByText(/预设分数 19/).waitFor();
  await close(page);
  await button(page, '连接 API').click();
  await page.getByLabel('个人项目 Key').fill(token);
  const test = button(page, '测试连接'),
    id = page.getByLabel('OpenAI 模型 ID');
  assert.equal(await id.inputValue(), 'gpt-6.2-sol');
  const effort = page.getByLabel('推理强度', {exact:true});
  assert.equal(await effort.inputValue(), 'medium');
  await effort.selectOption('high');
  assert.equal(metadata.length, 0);
  await test.click();
  await page.getByText(/API 可连接，当前模型可见/).waitFor();
  await id.fill('mock-vision-a');
  assert.equal(await effort.isDisabled(), true);
  assert.equal(await effort.inputValue(), 'auto');
  assert.equal(await page.getByText(/API 可连接，当前模型可见/).count(), 0);
  holdMetadata = true;
  const waiting = new Promise((r) => {
    metadataArrived = r;
  });
  await test.click();
  await waiting;
  await page.getByLabel('个人项目 Key').fill('different-mock-only');
  const oldReply = page.waitForResponse((r) => r.url().includes('/v1/models/'));
  releaseMetadata();
  await oldReply;
  holdMetadata = false;
  assert.equal(await page.getByText(/API 可连接，当前模型可见/).count(), 0);
  await page.getByLabel('个人项目 Key').fill(token);
  returnStatus = 403;
  await test.click();
  await page.getByText(/缺少模型元数据权限/).waitFor();
  assert.equal((await page.getByRole('dialog').innerText()).includes(token), false);
  assert.equal(requests.length, 0);
  await button(page, '在本标签页启用').click();
  await rerun();
  await page.getByLabel('批阅范围').selectOption('all');
  await button(page, '批阅 5 页').waitFor();
  assert.equal(await button(page,'批阅 5 页').isDisabled(), true);
  for (let i = 0; i < 5; i++) {
    if (i) await page.getByLabel('预览待发送页').selectOption(String(i));
    await page.getByText('已预览 ' + (i+1) + ' / 5 页',{exact:true}).waitFor();
  }
  assert.equal(await button(page, '批阅 5 页').isEnabled(), true);
  await page.getByLabel('批阅范围').selectOption('custom');
  await page.getByLabel('选择第 1 页').uncheck();
  await page.getByText('请选择至少一页。').waitFor();
  await page.getByLabel('选择第 5 页').check();
  await page.getByLabel('选择第 2 页').check();
  await page.getByText('已预览 1 / 2 页',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('预览待发送页').inputValue(),'1');
  await button(page,'下一张裁片').click();
  await page.getByText('已预览 2 / 2 页',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('预览待发送页').inputValue(),'4');
  assert.equal(await button(page,'批阅 2 页').isEnabled(),true);
  await page.getByLabel('选择第 3 页').check();
  assert.equal(await button(page,'批阅 3 页').isEnabled(),false);
  await close(page);
  assert.equal(requests.length, 0);
  await send();
  await finished();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, 'mock-vision-a');
  assert.equal(await page.getByLabel('本页得分').inputValue(), '');
  await page.getByLabel('采用分数', { exact: true }).check();
  await button(page, '采用所选项').click();
  await close(page);
  await page.getByLabel('本页得分').fill('13.5');
  await button(page, '配置 AI 助手').click();
  await id.fill('mock-vision-b');
  await button(page, '在本标签页启用').click();
  await send();
  await finished();
  await close(page);
  assert.equal(requests[1].model, 'mock-vision-b');
  assert.equal(await page.getByLabel('本页得分').inputValue(), '13.5');
  await expectSaved(page);
  let local = await inspectLocal(page);
  const synthetic = local.batches.find((b) => b.kind === 'demo');
  assert.deepEqual(
    synthetic.runs.map((r) => r.model),
    ['mock-vision-a', 'mock-vision-b'],
  );
  assert.deepEqual(
    synthetic.runs.map((r) => r.cropHash),
    requests.map((r) => r.cropDigest),
  );
  assert.equal(synthetic.runs[0].decision.status, 'adopted');
  assert.equal(synthetic.runs[1].decision, undefined);
  assert.equal(synthetic.runs[1].result.model, 'mock-vision-b-snapshot');
  assert.equal(synthetic.runs[1].result.usage.input, 20);
  assert.equal(synthetic.pages[0].approvedRevision, null);
  assert.ok(!JSON.stringify(local).includes(token));
  await button(page, 'AI 助手').click();
  await page.getByText('模型批阅记录 · 2 轮').click();
  await page.getByText('第 2 轮 · mock-vision-b · 已返回').click();
  await page.getByText('未能估算（缺少对应费率或计费明细）', {exact:true}).last().waitFor();
  await page.getByRole('dialog').screenshot({ path: resolve(output, 'model-history.png') });
  await close(page);
  // Keep a model response in flight while changing credentials/configuration.
  hold = true;
  let arrived = new Promise((r) => {
    pendingResponse = r;
  });
  await send();
  await arrived;
  await close(page);
  await button(page, '配置 AI 助手').click();
  await id.fill('mock-vision-c');
  await button(page, '在本标签页启用').click();
  release();
  await expectSaved(page);
  assert.equal(
    (await inspectLocal(page)).batches.find((b) => b.kind === 'demo').runs.at(-1).status,
    'cancelled',
  );
  // Repeat across a batch switch, then re-open the first batch.
  arrived = new Promise((r) => {
    pendingResponse = r;
  });
  await send();
  await arrived;
  await close(page);
  await slot(page, '早期实卷案例').click();
  await selected(page, '早期实卷案例');
  hold = false;
  release();
  await checkDirectory(page);
  await makeSetup(page);
  await send();
  await finished();
  await close(page);
  await expectSaved(page);
  const photo = (await inspectLocal(page)).batches.find((b) => b.kind === 'photo');
  assert.equal(photo.runs.length, 1);
  assert.equal(photo.pages[0].score, null);
  assert.equal(photo.pages[0].meta.printSafe, false);
  const ratio = await page.locator('.paper').evaluate((p) => p.clientWidth / p.clientHeight);
  assert.ok(Math.abs(ratio - 0.75) < 0.005);
  await button(page, '导出批次').click();
  assert.equal(await button(page, '下载套印').isDisabled(), true);
  assert.equal(await button(page, '下载当前纸型校准页（不含原稿）').count(), 0);
  await close(page);
  await button(page, 'AI 助手').click();
  await page.getByLabel('采用分数', { exact: true }).check();
  await button(page, '采用所选项').click();
  await close(page);
  assert.equal(await page.getByLabel(/已核对页码与正向/).count(), 0);
  await button(page, '确认本页').click();
  await expectSaved(page);
  await button(page, '导出批次').click();
  assert.equal(await button(page, '下载套印').isEnabled(), false);
  const downloaded = page.waitForEvent('download');
  await button(page, '下载 PDF').click();
  const annotated = await PDFDocument.load(await readFile(await (await downloaded).path()));
  assert.equal(annotated.getPageCount(), 1);
  assert.equal(annotated.getPage(0).getWidth() / annotated.getPage(0).getHeight(), 0.75);
  await slot(page, '合成演示批次').click();
  await selected(page, '合成演示批次');
  assert.equal(await page.getByLabel('本页得分').inputValue(), '13.5');
  const cancelledRuns = (await inspectLocal(page)).batches.find(b => b.kind === 'demo').runs.slice(-2);
  assert.equal(cancelledRuns.length, 2);
  for (const run of cancelledRuns) {
    assert.equal(run.status, 'cancelled');
    assert.equal(run.result, null);
    assert.deepEqual(run.usage, {input:20, output:10});
  }
  // Import the exact built-in PDF as a separate upload.
  await page.locator('input[type=file]').setInputFiles({
    name: 'private-upload.pdf',
    mimeType: 'application/pdf',
    buffer: await readFile('public/demo/practice.pdf'),
  });
  await selected(page, 'private-upload');
  await checkDirectory(page);
  assert.equal(await page.getByLabel('本页得分').inputValue(), '');
  await makeSetup(page);
  await send();
  await finished();
  await close(page);
  const beforeSelection = requests.length;
  await rerun();
  await page.getByLabel('批阅范围').selectOption('custom');
  await page.getByLabel('选择第 1 页').uncheck();
  for (const n of [2, 5]) await page.getByLabel('选择第 ' + n + ' 页').check();
  for (const [i, sourceIndex] of [1, 4].entries()) {
    await page.getByLabel('预览待发送页').selectOption(String(sourceIndex));
    await page.getByText('已预览 ' + (i + 1) + ' / 2 页', {exact:true}).waitFor();
    selectedImages.push(await page.getByAltText('将发送的答题框裁片').getAttribute('src'));
  }
  assert.equal(requests.length, beforeSelection);
  const received = page.waitForResponse(r => r.url().endsWith('/v1/responses') && requests.length === beforeSelection + 2);
  await button(page,'批阅 2 页').click();
  await received;
  await finished();
  await page.getByRole('button', {name:'查看批阅范围与裁片', exact:true}).last().click({trial:true});
  assert.equal(requests.length, beforeSelection + 2);
  assert.equal(selectedImages.length, 0);
  await close(page);
  await page.getByRole('button', { name: /^第 3 页，/ }).click();
  await page.getByLabel('本页得分').fill('8');
  await expectSaved(page);
  await page.reload();
  await selected(page, 'Practice');
  await checkDirectory(page);
  assert.match(await page.locator('.sheet-index').innerText(), /03/);
  assert.equal(await page.getByLabel('本页得分').inputValue(), '8');
  await button(page, '连接 API').click();
  assert.equal(await id.inputValue(), 'mock-vision-c');
  assert.equal(await page.getByLabel('个人项目 Key').inputValue(), '');
  await close(page);
  await slot(page, '合成演示批次').click();
  await selected(page, '合成演示批次');
  await button(page, '重置合成演示批次').click();
  await button(page, '取消').click();
  assert.equal(await page.getByLabel('本页得分').inputValue(), '13.5');
  await button(page, '重置合成演示批次').click();
  await button(page, '确认重置工作副本').click();
  await page.waitForFunction(() => document.querySelector('#teacher-score')?.value === '');
  await checkDirectory(page);
  local = await inspectLocal(page);
  assert.equal(local.batches.find((b) => b.kind === 'photo').runs.length, 1);
  await slot(page, 'Practice').click();
  await selected(page, 'Practice');
  assert.equal(await page.getByLabel('本页得分').inputValue(), '8');
  await button(page, '删除Practice').click();
  await button(page, '确认删除批次').click();
  await selected(page, '合成演示批次');
  await checkDirectory(page);
  assert.equal(await slot(page, 'Practice').count(), 0);
  // A stale tab with the same numerical revision cannot resurrect a reset copy.
  const second = await ctx.newPage();
  await second.goto(root);
  await selected(second, '合成演示批次');
  const generation = (await inspectLocal(page)).batches.find((b) => b.kind === 'demo').instance;
  await button(page, '重置合成演示批次').click();
  await button(page, '确认重置工作副本').click();
  await page.locator('.busybar').waitFor({ state: 'detached' });
  assert.notEqual(
    (await inspectLocal(page)).batches.find((b) => b.kind === 'demo').instance,
    generation,
  );
  await second.getByLabel('本页得分').fill('7');
  await second.getByRole('alert').filter({ hasText: '其他标签页' }).waitFor();
  assert.equal((await inspectLocal(page)).batches.find((b) => b.kind === 'demo').pages[0].score, null);
  await second.close();
  assert.deepEqual(unexpected, []);
  assert.deepEqual(issues, []);
  assert.equal(requests.length, 8);
  await writeFile(
    resolve(output, 'mock-audit.json'),
    JSON.stringify({ network: 'intercepted locally', metadata, requests, unexpected }, null, 2),
  );
  await ctx.close();
}

export async function verifyMigration({ browser, root, activeDemo = false }) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' }),
    page = await ctx.newPage();
  // Serve a blank same-origin page so the v1 database exists before the first v2 load.
  await page.route(root + 'seed.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' }),
  );
  await page.goto(root + 'seed.html');
  const pdf = await PDFDocument.create();
  pdf.addPage([420, 600]);
  const bytes = Buffer.from(await pdf.save()),
    hash = createHash('sha256').update(bytes).digest('hex');
  const upload = newBatch(hash, 'v1-progress.pdf', 'upload', [
    { width: 420, height: 600, rotate: 0, printSafe: true },
  ]);
  upload.revision = 7;
  Object.assign(upload.pages[0], {
    score: 12,
    checked: true,
    revision: 4,
    approvedRevision: 4,
    comment: '原教师评语',
    marks: [
      {
        id: 'old-note',
        kind: 'note',
        x: 0.2,
        y: 0.3,
        x2: 0.5,
        y2: 0.4,
        label: '旧批注',
        note: '',
        excerpt: '',
      },
    ],
  });
  const practice = await readFile('public/demo/practice.pdf');
  let demo = newBatch(
    createHash('sha256').update(practice).digest('hex'),
    '原有合成工作副本.pdf',
    'demo',
    Array.from({ length: 5 }, () => ({ width: 595.2756, height: 841.8898, rotate: 0, printSafe: true })),
  );
  demo = reviseSetup(assistedNew(demo), suggestSetup({ kind: 'demo', maxScore: 25 }));
  demo.pages[1].score = 9;
  const basis = basisFor(demo, 0, 'v1-model-round');
  const historical = {
    version: 1,
    basis,
    provider: 'openai-sol-v1',
    scan: {
      width: 595,
      height: 842,
      inkCoverage: 0.1,
      borderInk: 0.01,
      contrast: 120,
      rotationHint: 'none',
      quality: 'ok',
      proposedRegion: null,
      evidence: [],
    },
    priority: 'normal',
    notes: [],
    transcript: null,
    grade: null,
    ink: [],
    scoreSpot: null,
    usage: { input: 3, output: 2 },
  };
  demo = setJob(setJob(demo, 0, basis, 'queued'), 0, basis, 'ready', { result: historical });
  await page.evaluate(
    async ({ items, active }) => {
      const db = await new Promise((resolve) => {
        const r = indexedDB.open('essay-grader-v1', 1);
        r.onupgradeneeded = () =>
          ['batches', 'sources', 'settings'].forEach((s) => r.result.createObjectStore(s));
        r.onsuccess = () => resolve(r.result);
      });
      const tx = db.transaction(['batches', 'sources', 'settings'], 'readwrite');
      for (const { batch, b64 } of items) {
        tx.objectStore('batches').put(batch, batch.id);
        tx.objectStore('sources').put(
          new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'application/pdf' }),
          batch.id,
        );
      }
      tx.objectStore('settings').put(active, 'active');
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    },
    {
      items: [
        { batch: upload, b64: bytes.toString('base64') },
        { batch: demo, b64: practice.toString('base64') },
      ],
      active: activeDemo ? demo.id : upload.id,
    },
  );
  await page.goto(root);
  if (activeDemo) {
    await selected(page, '合成演示批次');
    await slot(page, 'v1-progress').click();
  }
  await selected(page, 'v1-progress');
  await checkDirectory(page);
  assert.equal(await page.getByLabel('本页得分').inputValue(), '12');
  await button(page, '重新打开').waitFor();
  assert.equal(await page.getByLabel(/整页评语/).inputValue(), '原教师评语');
  await page.getByRole('button', { name: '编辑文字批注' }).click();
  assert.equal(await page.getByLabel('落在纸上的文字').inputValue(), '旧批注');
  await slot(page, '合成演示批次').click();
  await selected(page, '合成演示批次');
  await button(page, 'AI 助手').click();
  await page.getByText('模型批阅记录 · 1 轮').click();
  await page.getByText(/第 1 轮 · gpt-6.2-sol.*未能估算/).click();
  await page.getByText('未能估算（缺少对应费率或计费明细）', {exact:true}).waitFor();
  await close(page);
  await page.getByRole('button', { name: /^第 2 页，/ }).click();
  assert.equal(await page.getByLabel('本页得分').inputValue(), '9');
  await expectSaved(page);
  await page.reload();
  await selected(page, '合成演示批次');
  assert.equal(await page.getByLabel('本页得分').inputValue(), '9');
  assert.equal((await inspectLocal(page)).batches.length, 2);
  await ctx.close();
}
