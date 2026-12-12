import { showTranscript, showSuggestions, showEditor } from './desk-layout.mjs';
import assert from 'node:assert/strict';
import {activeBatch as selected, verifyWholePagePreview, verifyOptionalMask} from './desk-layout.mjs';
import {expectErrorNotification} from './notifications-browser.mjs';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PDFDocument, PDFName } from 'pdf-lib';
import { inflateSync } from 'node:zlib';
import { assistedNew, basisFor, reviseSetup, setJob, suggestSetup } from '../src/assistance.ts';
import { newBatch } from '../src/model.ts';
import mixed from '../public/demo/mixed-results.json' with {type:'json'};

const button = (page, name) => page.getByRole('button', { name, exact: true });
async function close(page) {
  if (!await page.getByRole('dialog').count()) return showEditor(page);
  const dialog = page.getByRole('dialog');
  await button(dialog, '关闭').click();
  await dialog.waitFor({state:'hidden'});
}
const slot = (page, title) => page.locator('.catalog-open').filter({ hasText: title });
const token = 'browser-mock-only';
function checkDirectory(page) {
  return Promise.all(
    ['试批样卷', '手写作文'].map(async (name) =>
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
  await page.getByText('已保存到本机', { exact: true }).waitFor();
}
async function makeSetup(page, earlyCase = false) {
  await button(page, '题目与批阅要求').click();
  if (!(await page.getByLabel('题目原文').inputValue()).trim()) {
    await page.getByLabel('作业标题', { exact: true }).fill(earlyCase ? 'Meghan and the bib-bibs' : 'Practice');
    await page.getByLabel('题目原文').fill(earlyCase
      ? 'Continue the story about Meghan, her father and the bib-bibs. Unfortunately, she came again soon, with her shoes in hands and preparing for an outing. Out of the corner of my eye I could see the little girl sobbing because I didn’t have time for her.'
      : 'Continue the school garden story beginning On Friday, the rain finally stopped.');
  }
  if (await page.getByLabel('作业满分').inputValue() === '') await page.getByRole('button',{name:'使用练习用 25 分细则',exact:true}).click();
  await button(page, '确认批阅要求').click();
}
export async function verifyFreePapers({ browser, origin, root, output }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' });
  const requests = [];
  const click = name => button(page, name).click();
  const savedPhotos = async () => {
    await expectSaved(page);
    return (await inspectLocal(page)).batches.find(b => b.kind === 'photo');
  };
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (['data:', 'blob:'].includes(url.protocol) || (url.origin === origin && req.method() === 'GET'))
      return route.continue();
    requests.push([req.method(), url.origin, url.pathname]);
    return route.abort();
  });
  try {
    await page.goto(root);
    await page.locator('.start-samples').waitFor();
    const featured = page.locator('.start-samples button').first();
    assert.equal((await featured.locator('strong').innerText()).trim(), '免费试批');
    assert.equal(await featured.locator('small').innerText(), '2 页手写作文 · 无需登录');
    await click(/^免费试批/);
    await selected(page, '手写作文');
    await click('查看批阅要求');
    await page.getByText(/练习用 25 分细则/).waitFor();
    assert.equal(await page.getByLabel('作业满分').inputValue(), '25');
    await click('确认批阅要求');
    for (const index of [0, 1]) {
      if (index) await click('下页');
      await click('载入样例建议');
      await page.getByText('预设 AI 建议', {exact: true}).waitFor();
      await page.locator('.annotation-option').first().waitFor();
      const batch = await savedPhotos();
      assert.equal(batch.runs.length, 0);
      const current = batch.pages[index];
      assert.equal(current.score, null);
      assert.equal(current.marks.length, 0);
      const result = current.aid.job.result;
      assert.equal(result.provider, 'offline-assistant-v1');
      assert.equal(result.transcript.origin, 'model-page');
      assert.ok(result.transcript.text && result.grade && result.ink.length);
      assert.equal(await page.locator('.score-breakdown p').textContent(), result.grade.review);
      assert.equal(await page.locator('.annotation-option').count(), result.ink.length);
    }
    await page.screenshot({path:resolve(output,'real-sample-suggestions.png')});
    await click('批量采用所选建议（2 页）');
    await click('返回欢迎页');
    const resume = button(page, /^继续批阅.*手写作文.*第 2 页/);
    await resume.waitFor();
    await page.screenshot({path:resolve(output,'resume-real.png')});
    await page.reload();
    await resume.click();
    await selected(page, '手写作文');
    assert.equal(await page.locator('.sheet-index').innerText(), '02 / 02');
    await page.reload();
    await selected(page, '手写作文');
    const saved = await savedPhotos();
    for (const p of saved.pages) {
      assert.equal(p.aid.scoreOrigin, 'preset');
      assert.equal(p.marks.length, p.aid.job.result.ink.length);
      assert.equal(p.checked, false);
    }
    await click('重置手写作文');
    await click('确认重置样卷');
    await click('查看批阅要求');
    await page.getByLabel('启用评分').uncheck();
    await click('确认批阅要求');
    await click('载入样例建议');
    await page.locator('.annotation-option').first().waitFor();
    const result = (await savedPhotos()).pages[0].aid.job.result;
    assert.equal(result.grade, null);
    assert.equal(result.scoreSpot, null);
    assert.equal(await page.getByText('建议得分', {exact: true}).count(), 0);

    // These same bytes imported as an assignment must not unlock the example suggestions.
    await page.locator('input[type=file]').setInputFiles('public/demo/real.pdf');
    await selected(page, 'real');
    await makeSetup(page, true);
    await button(page, '我自己批').waitFor();
    assert.equal(await button(page, '载入样例建议').count(), 0);
    assert.deepEqual(requests, [], 'The free review must not contact AI or spend credits.');
  } finally {
    await page.close();
  }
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
  // Page 1 after perspective correction, at the handwritten "choose keep".
  const photoQuote = {
    transcript: 'where I had no choice but to choose keep working and promised',
    quote:'choose', substitution:'to', edit:'insert-after', context:'choose keep working', gapX:0.536,
    left:0.466, top:0.531, right:0.524, bottom:0.547,
  };
  function sampleCorrection(index) {
    const sample = mixed.pages[index];
    const {excerpt, label, sourceBox} = sample.marks.find(mark => mark.kind === 'underline');
    const transcript = sample.transcript.split('\n').find(line => line.includes(excerpt));
    return { transcript, quote:excerpt, substitution:label, edit:'replace', context:transcript, gapX:null,
      left:sourceBox.x, top:sourceBox.y, right:sourceBox.x2, bottom:sourceBox.y2 };
  }
  const practiceQuote = sampleCorrection(0);
  const selectedPractice = {1:sampleCorrection(1), 4:sampleCorrection(4)};
  let photoReview = false;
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
    const selection = selectedImages.shift();
    assert.equal(
      img.image_url === (selection?.image ?? expectedImage),
      true,
      'request pixels must match the selected whole page with its saved redactions',
    );
    assert.deepEqual(Object.keys(JSON.parse(teacher.text)).sort(), ['maximum', 'rubric', 'task']);
    assert.ok(
      !teacher.text.includes('private-upload') &&
        !teacher.text.includes('case-a') &&
        !teacher.text.includes(token),
    );
    const imageDigest = createHash('sha256')
      .update(Buffer.from(img.image_url.split(',')[1], 'base64'))
      .digest('hex');
    requests.push({ model: body.model, imageDigest, method: req.method() });
    const fixture = selection ? selectedPractice[selection.index] : photoReview ? photoQuote : practiceQuote;
    const {transcript, ...correction} = fixture;
    const praise = photoReview && !selection ? [{
      source:'student', line:1, edit:'praise', quote:'had no choice but to', context:'I had no choice but to choose',
      substitution:'', gapX:null, labelLocation:null, left:.192, right:.447, top:.531, bottom:.547,
      reason:'这组表达写出了叙述者当时的无奈。', certain:true,
    }] : [];
    const result = {
      taskMatch:'match', taskEvidence:JSON.parse(teacher.text).task.prompt.slice(0,100),
      legible: true,
      transcript,
      summary: 'Mock review',
      breakdown: JSON.parse(teacher.text).rubric.map((c) => ({
        id: c.id,
        points: c.weight,
        reason: 'Mock evidence.',
      })),
      corrections: [
        {
          line: 1,
          ...correction,
          source:'student', reason:'Mock evidence from the original line.', certain:true,
        },
        ...praise,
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
  const rerun = () => button(page, '请 AI 先批').click();
  async function send({mask = false} = {}) {
    await rerun();
    const preview = page.getByAltText('将发送的整页 JPEG');
    await preview.waitFor();
    const before = requests.length;
    await verifyWholePagePreview(page);
    if (mask) await verifyOptionalMask(page, preview);
    expectedImage = await preview.getAttribute('src');
    assert.equal(requests.length,before,'Previewing and editing masks must remain local');
    const sendButton = button(page, '批阅 1 页');
    assert.equal(await page.getByRole('checkbox', {name:/授权.*OpenAI/}).count(), 0);
    await sendButton.click();
  }
  async function finished(transcript = photoReview ? photoQuote.transcript : practiceQuote.transcript) {
    await showTranscript(page);
    assert.equal(
      await page.getByLabel('识别出的作答文字', { exact: true }).inputValue(),
      transcript,
    );
    const suggestedScore = page.getByRole('checkbox', {name:/^采用分数/});
    assert.equal(await suggestedScore.isChecked(), await suggestedScore.isEnabled());
    const transcriptChoice = page.getByRole('checkbox', {name:/^采用这段作答文字/});
    assert.equal(await transcriptChoice.isChecked(), await transcriptChoice.isEnabled());
  }
  await page.goto(root); await page.locator(".start-example").click();
  await selected(page, '试批样卷');
  await checkDirectory(page);
  await makeSetup(page);
  await button(page, '载入样例建议').click();
  await showTranscript(page);
  assert.equal(await page.getByText(/模型批阅记录/).count(), 0);
  assert.equal((await inspectLocal(page)).batches[0].runs?.length ?? 0, 0);
  await close(page);
  await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
  await page.getByRole('slider',{name:'AI 批注复核轮数'}).press('Home');
  // This fixture supplies source boxes and delegates word placement to the local renderer.
  await page.getByLabel('改词排版',{exact:true}).selectOption('frontend');
  await page.getByLabel('Api Key', { exact: true }).fill(token);
  await page.getByLabel('在此浏览器记住 Api Key').uncheck();
  const test = button(page, '测试连接'),
    id = page.getByLabel('OpenAI 模型 ID');
  assert.equal(await id.inputValue(), 'gpt-6.2-sol');
  const effort = page.getByLabel('推理强度', {exact:true});
  assert.equal(await effort.inputValue(), 'medium');
  await effort.selectOption('high');
  assert.equal(metadata.length, 0);
  await test.click();
  await page.getByText(/已连接，可访问此模型/).waitFor();
  await id.fill('mock-vision-a');
  assert.equal(await effort.isDisabled(), true);
  assert.equal(await effort.inputValue(), 'auto');
  assert.equal(await page.getByText(/已连接，可访问此模型/).count(), 0);
  holdMetadata = true;
  const waiting = new Promise((r) => {
    metadataArrived = r;
  });
  await test.click();
  await waiting;
  await page.getByLabel('Api Key', { exact: true }).fill('different-mock-only');
  const oldReply = page.waitForResponse((r) => r.url().includes('/v1/models/'));
  releaseMetadata();
  await oldReply;
  holdMetadata = false;
  assert.equal(await page.getByText(/已连接，可访问此模型/).count(), 0);
  await page.getByLabel('Api Key', { exact: true }).fill(token);
  returnStatus = 403;
  await test.click();
  await page.getByText(/缺少模型元数据权限/).waitFor();
  assert.equal((await page.getByRole('dialog').innerText()).includes(token), false);
  assert.equal(requests.length, 0);
  await button(page, '启用连接').click();
  await rerun();
  const strip = page.getByRole('group', {name:'批阅页码', exact:true});
  const pickPage = number => strip.getByRole('checkbox', {name:'选择第 ' + number + ' 页', exact:true});
  const previewNumber = strip.getByRole('spinbutton', {name:'预览页码'});
  const viewPage = number => previewNumber.fill(String(number));
  assert.equal(await pickPage(1).isChecked(), true);
  assert.equal(await pickPage(2).isChecked(), false);
  assert.equal(await previewNumber.inputValue(), '1');
  await button(page,'全部待处理页').click();
  const sendAll = button(page,'批阅 5 页');
  assert.equal(await sendAll.isEnabled(), true);
  await page.getByText(/预览.*隐私遮挡.*可跳过/).waitFor();
  for (let i=0; i<5; i++) {
    if (i) await viewPage(i + 1);
    await page.getByText('已预览 ' + (i+1) + ' / 5 页',{exact:true}).waitFor();
  }
  assert.equal(await sendAll.isEnabled(), true);
  await button(page,'清空').click();
  await page.getByText('请选择至少一页。', {exact:true}).waitFor();
  assert.equal(await button(page,'批阅 0 页').isDisabled(), true);
  assert.equal(await previewNumber.inputValue(), '5');
  await pickPage(5).check();
  await pickPage(2).check();
  assert.equal(await previewNumber.inputValue(), '5', 'Checking pages must not move the preview');
  await viewPage(2);
  await page.getByAltText('将发送的整页 JPEG').evaluate(image => image.decode());
  assert.equal(await pickPage(5).isChecked(), true);
  await viewPage(5);
  await page.getByText('已预览 2 / 2 页',{exact:true}).waitFor();
  assert.equal(await button(page,'批阅 2 页').isEnabled(), true);
  await button(page,'仅当前页').click();
  assert.equal(await previewNumber.inputValue(), '1');
  assert.equal(await pickPage(1).isChecked(), true);
  assert.equal(await pickPage(2).isChecked(), false);
  await viewPage(3);
  assert.equal(await pickPage(3).isChecked(), false, 'Previewing a page must not add it to the request');
  assert.equal(await button(page,'批阅 1 页').isEnabled(), true);
  await viewPage(1);
  await page.getByText('遮挡身份信息（可选）', {exact:true}).click();
  await page.getByLabel('遮挡左边界 (%)', {exact:true}).fill('8');
  assert.equal(await pickPage(2).isDisabled(), true);
  assert.equal(await previewNumber.isDisabled(), true);
  assert.equal(await button(page,'批阅 1 页').isDisabled(), true);
  await button(page,'取消坐标修改').click();
  assert.equal(await pickPage(2).isEnabled(), true);
  await close(page);
  assert.equal(requests.length, 0);
  await send();
  await finished();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, 'mock-vision-a');
  assert.equal((await inspectLocal(page)).batches.find(b => b.kind === 'demo').pages[0].score, null);
  const suggestedScore = page.getByLabel('采用分数', {exact:true});
  const suggestedText = page.getByLabel('采用这段作答文字', {exact:true});
  const suggestedMarks = page.locator('.annotation-option input');
  const apply = button(page, '采用所选建议');
  assert.equal(await suggestedMarks.count(), 1);
  assert.equal(await suggestedMarks.first().isChecked(), true);
  assert.equal(await page.getByLabel(/采用验页提醒/).count(), 0);
  await suggestedScore.uncheck();
  await suggestedText.uncheck();
  await suggestedMarks.first().uncheck();
  assert.equal(await apply.isDisabled(), true);
  await button(page, '下页').click();
  await button(page, '上一页').click();
  await showTranscript(page);
  assert.equal(await suggestedScore.isChecked(), false);
  assert.equal(await suggestedText.isChecked(), false);
  assert.equal(await suggestedMarks.first().isChecked(), false);
  await close(page);
  await showSuggestions(page);
  assert.equal(await apply.isDisabled(), true);
  await suggestedScore.check();
  await suggestedScore.uncheck();
  assert.equal(await apply.isDisabled(), true);
  await suggestedScore.check();
  await apply.click();
  assert.equal(await apply.count(), 0, 'A decided run cannot apply twice');
  const firstPage = (await inspectLocal(page)).batches.find(b => b.kind === 'demo').pages[0];
  assert.equal(firstPage.score, 12);
  assert.equal(firstPage.aid.transcript, '');
  assert.equal(firstPage.marks.length, 0);
  assert.equal(firstPage.approvedRevision, null);
  await close(page);
  await page.getByLabel('本页得分').fill('8.5');
  await expectSaved(page);
  assert.equal((await inspectLocal(page)).batches.find(b => b.kind === 'demo').pages[0].score, 8.5);
  await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
  await id.fill('mock-vision-b');
  await button(page, '启用连接').click();
  await send();
  await finished();
  assert.equal(await page.getByRole('checkbox', {name:/^采用分数/}).isDisabled(), true);
  assert.equal(await suggestedText.isChecked(), true, 'An opt-out in an earlier run does not carry forward');
  assert.equal(await suggestedMarks.first().isChecked(), true);
  await close(page);
  assert.equal(requests[1].model, 'mock-vision-b');
  assert.equal(await page.getByLabel('本页得分').inputValue(), '8.5');
  await expectSaved(page);
  let local = await inspectLocal(page);
  const synthetic = local.batches.find((b) => b.kind === 'demo');
  assert.equal(synthetic.maxScore,12);
  assert.deepEqual(synthetic.setup.rubric.map(c=>c.id),['part1','part2','part3']);
  assert.deepEqual(
    synthetic.runs.map((r) => r.model),
    ['mock-vision-a', 'mock-vision-b'],
  );
  assert.deepEqual(
    synthetic.runs.map((r) => r.cropHash),
    requests.map((r) => r.imageDigest),
  );
  assert.ok(synthetic.runs.every(r => r.inputScope === 'whole-page' && r.maskCount === 0));
  assert.equal(synthetic.runs[0].decision.status, 'adopted');
  assert.equal(synthetic.runs[1].decision, undefined);
  assert.equal(synthetic.runs[1].result.model, 'mock-vision-b-snapshot');
  assert.equal(synthetic.runs[1].result.usage.input, 20);
  assert.equal(synthetic.pages[0].approvedRevision, null);
  assert.ok(!JSON.stringify(local).includes(token));
  await showSuggestions(page);
  await page.getByText('模型批阅记录 · 2 轮').click();
  await page.getByText('第 2 轮 · mock-vision-b · 已返回').click();
  await page.getByText('未能估算（缺少对应费率或计费明细）', {exact:true}).last().waitFor();
  await page.locator('.desk-review').screenshot({ path: resolve(output, 'model-history.png') });
  await close(page);
  // Keep a model response in flight while changing credentials/configuration.
  hold = true;
  let arrived = new Promise((r) => {
    pendingResponse = r;
  });
  await send();
  await arrived;
  await close(page);
  await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
  await id.fill('mock-vision-c');
  await button(page, '启用连接').click();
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
  await slot(page, '手写作文').click();
  await selected(page, '手写作文');
  hold = false;
  release();
  await checkDirectory(page);
  await makeSetup(page,true);
  photoReview = true;
  await send({mask:true});
  await finished();
  await close(page);
  await expectSaved(page);
  const photo = (await inspectLocal(page)).batches.find((b) => b.kind === 'photo');
  assert.equal(photo.runs.length, 1);
  assert.deepEqual(photo.pages[0].marks, []);
  assert.equal(photo.runs[0].inputScope,'whole-page');
  assert.equal(photo.runs[0].maskCount,1);
  assert.equal(photo.runs[0].cropHash,requests.at(-1).imageDigest);
  assert.equal(photo.pages[0].score, null);
  const originals = await PDFDocument.load(await readFile('public/demo/real.pdf'));
  assert.equal(photo.pages.length, 2);
  // The workbench stores visible page dimensions to four decimal places.
  const sizes = originals.getPages().map(p => ({
    width: Number(p.getWidth().toFixed(4)), height: Number(p.getHeight().toFixed(4)),
  }));
  assert.deepEqual(photo.pages.map(({meta}) => meta.printSafe), [false, false]);
  const ratio = await page.locator('.paper').evaluate((p) => p.clientWidth / p.clientHeight);
  assert.ok(Math.abs(ratio - sizes[0].width / sizes[0].height) < 0.005);
  await button(page, '导出作业').click();
  assert.equal(await button(page, '仅导出红笔').isDisabled(), true);
  assert.equal(await button(page, '下载校准页').count(), 0);
  await close(page);
  await showSuggestions(page);
  await page.getByText('本轮 AI 建议', {exact: true}).waitFor();
  await page.getByLabel('采用分数', { exact: true }).check();
  const marks = page.locator('.annotation-option input');
  assert.equal(await marks.count(),2);
  assert.ok(await marks.nth(0).isChecked() && await marks.nth(1).isChecked());
  await marks.nth(1).uncheck();
  await marks.nth(1).check();
  await button(page, '采用所选建议').click();
  await close(page);
  await expectSaved(page);
  const [mark, praiseMark] = (await inspectLocal(page)).batches.find(b => b.kind === 'photo').pages[0].marks;
  assert.equal(praiseMark.kind,'praise');
  assert.equal(praiseMark.excerpt,'had no choice but to');
  assert.equal(mark.excerpt,photoQuote.quote);
  assert.equal(mark.kind,'caret');
  assert.equal(mark.label,'to');
  assert.deepEqual(mark.sourceBox,{x:photoQuote.left,y:photoQuote.top,x2:photoQuote.right,y2:photoQuote.bottom});
  assert.deepEqual([mark.x,mark.x2,mark.y,mark.y2], [photoQuote.gapX,photoQuote.gapX,photoQuote.bottom,photoQuote.bottom]);
  const anchor = {x:(mark.x+mark.x2)/2, y:mark.y};
  const screenAlpha = await page.locator('canvas.paper-ink').evaluate((canvas,point) => {
    const x = Math.round(canvas.width*point.x), y = Math.round(canvas.height*point.y);
    const pixels = canvas.getContext('2d').getImageData(x-2,y-2,5,5).data;
    return Math.max(...pixels.filter((_,i) => i%4 === 3));
  }, anchor);
  assert.ok(screenAlpha > 100,'Adopted insertion caret is missing at the word gap on screen');
  const waveInk = await page.locator('canvas.paper-ink').evaluate((canvas,m) => {
    const left = Math.ceil(m.x*canvas.width), width = Math.floor((m.x2-m.x)*canvas.width)-1;
    const y = Math.round(m.y*canvas.height), height = 11;
    const bytes = canvas.getContext('2d').getImageData(left,y-5,width,height).data;
    return Array.from({length:width},(_,x) => Array.from({length:height},(_,dy) => bytes[(dy*width+x)*4+3])
      .some(alpha => alpha>80)).filter(Boolean).length / width;
  },praiseMark);
  assert.ok(waveInk>.95,'The adopted praise should span the phrase on screen');
  await page.locator('.paper').screenshot({path:resolve(output,'whole-page-adopted-mark.png')});
  assert.equal(await page.getByLabel(/已核对页码与正向/).count(), 0);
  await button(page, /^(仅确认本页|确认本页)$/).click();
  await expectSaved(page);
  await button(page, /^第 2 页，/).click();
  await button(page, '我自己批').click();
  await page.getByLabel('本页得分').fill('18');
  await button(page, /^(仅确认本页|确认本页)$/).click();
  await expectSaved(page);
  await button(page, /^第 1 页，/).click();
  await page.locator('.paper[data-ready="true"]').waitFor();
  await button(page, '导出作业').click();
  await page.getByText(/原纸尺寸未知/).waitFor();
  const redDownload = page.waitForEvent('download');
  await button(page, '仅导出红笔').click();
  const red = await PDFDocument.load(await readFile(await (await redDownload).path()));
  assert.deepEqual(red.getPages().map(p => p.getSize()), sizes);
  const photoInk = red.getPage(0).node.Resources().lookup(PDFName.of('XObject')).entries();
  assert.equal(photoInk.length,1);
  const redMask = red.context.lookup(photoInk[0][1]).dict.lookup(PDFName.of('SMask'));
  await button(page, '导出作业').click();
  const downloaded = page.waitForEvent('download');
  await button(page, '下载 PDF').click();
  const annotated = await PDFDocument.load(await readFile(await (await downloaded).path()));
  assert.deepEqual(annotated.getPages().map(p => p.getSize()), sizes);
  const images = annotated.getPage(0).node.Resources().lookup(PDFName.of('XObject')).entries()
    .map(([,ref]) => annotated.context.lookup(ref));
  const mask = images.find(img => img.dict.has(PDFName.of('SMask'))).dict.lookup(PDFName.of('SMask'));
  assert.deepEqual(redMask.contents,mask.contents);
  const w = mask.dict.lookup(PDFName.of('Width')).asNumber(), h = mask.dict.lookup(PDFName.of('Height')).asNumber();
  const alpha = inflateSync(mask.contents);
  assert.equal(alpha.length,w*h);
  const x = Math.round(anchor.x*w), y = Math.round(anchor.y*h);
  const pdfAlpha = Math.max(...Array.from({length:7},(_,i) => alpha[(y-3+i)*w+x]));
  assert.ok(pdfAlpha > 100,'Exported PDF is missing the insertion caret at the same word gap');
  const from = Math.ceil(praiseMark.x*w), to = Math.floor(praiseMark.x2*w);
  const baseline = Math.round(praiseMark.y*h);
  let waveColumns = 0;
  for (let column=from;column<to;column++) {
    if (Array.from({length:15},(_,i) => alpha[(baseline-7+i)*w+column]).some(value => value>80)) waveColumns++;
  }
  assert.ok(waveColumns/(to-from)>.95,'Both PDF layers should underline the identical phrase');
  // A teacher can remove their adopted mark. Revisiting the completed run never restores it.
  await button(page, '重新打开').click();
  await button(page, '编辑插入号批注').click();
  await button(page, '删除标记').click();
  await expectSaved(page);
  assert.deepEqual((await inspectLocal(page)).batches.find(b => b.kind === 'photo').pages[0].marks.map(m=>m.kind), ['praise']);
  await showSuggestions(page);
  assert.equal(await button(page, '采用所选建议').count(), 0);
  await close(page);
  const reopened = (await inspectLocal(page)).batches.find(b => b.kind === 'photo');
  assert.deepEqual(reopened.pages[0].marks.map(m=>m.kind), ['praise']);
  assert.equal(reopened.pages[0].approvedRevision, null);
  assert.equal(reopened.runs.length, 1);
  assert.equal(reopened.runs[0].decision.status, 'adopted');
  photoReview = false;
  await slot(page, '试批样卷').click();
  await selected(page, '试批样卷');
  assert.equal(await page.getByLabel('本页得分').inputValue(), '8.5');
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
    buffer: await readFile('public/demo/mixed.pdf'),
  });
  await selected(page, 'private-upload');
  await checkDirectory(page);
  assert.equal(await page.getByLabel('本页得分').inputValue(), '');
  await button(page, '题目与批阅要求').click();
  await page.getByLabel('作业标题', {exact:true}).fill('Practice');
  await button(page,'按每页题目批阅').click();
  assert.match(await page.getByLabel('题目原文').inputValue(),/科目可以不同/);
  await button(page,'使用跨学科细则').click();
  assert.equal(await page.getByLabel('作业满分').inputValue(),'25');
  assert.equal(await page.getByLabel('维度 1 名称').inputValue(),'审题与条件');
  await button(page, '确认批阅要求').click();
  assert.equal(await button(page,'载入样例建议').count(),0);
  await send();
  await finished();
  await close(page);
  const beforeSelection = requests.length;
  await rerun();
  await pickPage(1).uncheck();
  await pickPage(5).check();
  await viewPage(5);
  const previewImage = page.getByAltText('将发送的整页 JPEG');
  await previewImage.evaluate(image => image.decode());
  await verifyOptionalMask(page, previewImage);
  await pickPage(2).check();
  await page.getByText('已预览 1 / 2 页',{exact:true}).waitFor();
  const fifth = await previewImage.getAttribute('src');
  await button(page, '下一页预览').click();
  await page.getByText('已预览 2 / 2 页',{exact:true}).waitFor();
  assert.equal(await previewNumber.inputValue(), '2');
  const secondImage = await previewImage.getAttribute('src');
  selectedImages.push({index:1, image:secondImage}, {index:4, image:fifth});
  // Start fresh with neither selected page visited. The queue must generate the
  // same whole-page JPEGs, including the redaction previously saved on page 5.
  await close(page);
  await rerun();
  await pickPage(1).uncheck();
  for (const n of [5,2]) await pickPage(n).check();
  await page.getByText('已预览 0 / 2 页',{exact:true}).waitFor();
  assert.equal(await button(page,'批阅 2 页').isEnabled(), true);
  await page.getByRole('slider', {name:/同时批阅的页数/}).press('Home');
  assert.equal(requests.length, beforeSelection);
  const received = page.waitForResponse(r => r.url().endsWith('/v1/responses') && requests.length === beforeSelection + 2);
  await button(page,'批阅 2 页').click();
  await received;
  await finished(selectedPractice[1].transcript);
  await page.getByRole('button',{name:'采用所选建议', exact:true}).waitFor();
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
  await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
  assert.equal(await id.inputValue(), 'mock-vision-c');
  assert.equal(await page.getByLabel('Api Key', { exact: true }).inputValue(), '');
  await close(page);
  await slot(page, '试批样卷').click();
  await selected(page, '试批样卷');
  await button(page, '重置试批样卷').click();
  await button(page, '取消').click();
  assert.equal(await page.getByLabel('本页得分').inputValue(), '8.5');
  await button(page, '重置试批样卷').click();
  await button(page, '确认重置样卷').click();
  await page.waitForFunction(() => document.querySelector('#teacher-score')?.value === '');
  await checkDirectory(page);
  local = await inspectLocal(page);
  assert.equal(local.batches.find((b) => b.kind === 'photo').runs.length, 1);
  await slot(page, 'Practice').click();
  await selected(page, 'Practice');
  assert.equal(await page.getByLabel('本页得分').inputValue(), '8');
  await button(page, '删除Practice').click();
  await button(page, '确认删除作业').click();
  await page.locator('.start-example').waitFor();
  await page.reload();
  await page.locator('.start-example').click();
  await selected(page, '试批样卷');
  await checkDirectory(page);
  assert.equal(await slot(page, 'Practice').count(), 0);
  // A stale tab with the same numerical revision cannot resurrect a reset copy.
  const second = await ctx.newPage();
  await second.goto(root);
  await selected(second, '试批样卷');
  const generation = (await inspectLocal(page)).batches.find((b) => b.kind === 'demo').instance;
  await button(page, '重置试批样卷').click();
  await button(page, '确认重置样卷').click();
  await page.locator('.busybar').waitFor({ state: 'detached' });
  assert.notEqual(
    (await inspectLocal(page)).batches.find((b) => b.kind === 'demo').instance,
    generation,
  );
  await second.getByLabel('本页得分').fill('7');
  await expectErrorNotification(second,'其他标签页');
  assert.equal((await inspectLocal(page)).batches.find((b) => b.kind === 'demo').pages[0].score, null);
  await second.close();
  assert.deepEqual(unexpected, []);
  assert.deepEqual(issues, []);
  assert.equal(requests.length, 8);
  await writeFile(
    resolve(output, 'mock-audit.json'),
    JSON.stringify({
      network:'intercepted locally', metadata, requests, unexpected,
      photoCase:{scope:photo.runs[0].inputScope, masks:photo.runs[0].maskCount,
        target:photoQuote.quote, anchor, screenAlpha, pdfAlpha, pdfOverlayPixels:[w,h]},
    }, null, 2),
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
  const practice = await readFile('public/demo/mixed.pdf');
  let demo = newBatch(
    createHash('sha256').update(practice).digest('hex'),
    '原有合成工作副本.pdf',
    'demo',
    Array.from({ length: 5 }, () => ({ width: 595.2756, height: 841.8898, rotate: 0, printSafe: true })),
    12,
  );
  demo = reviseSetup(assistedNew(demo), suggestSetup({ kind: 'demo', batchId: demo.id, maxScore: demo.maxScore }));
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
      quality: 'check',
      proposedRegion: null,
      evidence: [{ title: '检查对比度与页边', detail: '浅字、边缘阴影或过密图案可能影响阅读。检查原页是否裁边、遮挡或曝光不足。', origin: 'local-geometry' }],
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
      tx.objectStore('settings').put(1, 'page:' + items.find(item => item.batch.kind === 'demo').batch.id);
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
    await selected(page, '试批样卷');
    await slot(page, 'v1-progress').click();
  }
  await selected(page, 'v1-progress');
  await checkDirectory(page);
  assert.equal(await page.getByLabel('本页得分').inputValue(), '12');
  await button(page, '重新打开').waitFor();
  assert.equal(await page.getByLabel('给自己看的备注', { exact: true }).inputValue(), '原教师评语');
  await page.getByRole('button', { name: '编辑文字批注' }).click();
  assert.equal(await page.getByLabel('卷面显示的文字').inputValue(), '旧批注');
  // Switching interface language preserves both the original note and paper text.
  await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
  await page.getByLabel('网站语言', {exact:true}).selectOption('en');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByLabel('Private notes', {exact:true}).inputValue(), '原教师评语');
  assert.equal(await page.getByLabel('Text on paper', {exact:true}).inputValue(), '旧批注');
  await button(page, 'Page 1, Confirmed').waitFor();
  await button(page, 'Settings').click();
  await page.getByLabel('Website language', {exact:true}).selectOption('zh');
  await page.keyboard.press('Escape');
  await slot(page, '试批样卷').click();
  await selected(page, '试批样卷');
  assert.equal(await page.locator('.sheet-index').innerText(), '02 / 05');
  assert.equal(await page.getByLabel('本页得分').inputValue(), '9');
  await button(page, /^第 1 页，/).click();
  if (activeDemo) {
    await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
    await page.getByLabel('网站语言', {exact:true}).selectOption('en');
    await page.keyboard.press('Escape');
    assert.equal(await button(page,'Page checks and orientation').count(),0);
    if (!await page.locator('.suggestion-pane').isVisible()) await button(page,'View page suggestions').click();
    await page.getByText(/Scan quality ·/).waitFor();
    await page.getByText(/Pale writing, shadows or dense patterns/).waitFor();
    await page.keyboard.press('Escape');
    await button(page, 'Settings').click();
    await page.getByLabel('Website language', {exact:true}).selectOption('zh');
    await page.keyboard.press('Escape');
  }
  await showSuggestions(page);
  await page.getByText('模型批阅记录 · 1 轮').click();
  await page.getByText(/第 1 轮 · gpt-6.2-sol.*未能估算/).click();
  await page.getByText('未能估算（缺少对应费率或计费明细）', {exact:true}).waitFor();
  await page.getByText('任务版本与发送记录',{exact:true}).click();
  await page.getByText('原答题裁片',{exact:true}).waitFor();
  await close(page);
  await page.getByRole('button', { name: /^第 2 页，/ }).click();
  assert.equal(await page.getByLabel('本页得分').inputValue(), '9');
  await expectSaved(page);
  await page.reload();
  await selected(page, '试批样卷');
  assert.equal(await page.getByLabel('本页得分').inputValue(), '9');
  assert.equal((await inspectLocal(page)).batches.length, 2);
  await ctx.close();
}
