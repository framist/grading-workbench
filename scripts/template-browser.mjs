import assert from 'node:assert/strict';
import {activateByKeyboard,activeBatch,inspectDesk,switchScreen} from './desk-layout.mjs';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PDFDocument, PDFDict, PDFName, StandardFonts, rgb } from 'pdf-lib';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const close = (page) => button(page, '关闭').click();
const draftFormat = 'batch_template_draft';
const gradeFormat = 'essay_review';
const mockKey = 'offline-test-credential';
const materials = 'Source: Describe a garden. Full score: 20 points.';
const draft = {
  title: 'Garden writing',
  prompt: 'Describe a garden.',
  maximum: 20,
  maximumEvidence: 'Full score: 20 points',
  criteria: [
    { label: '内容', weight: 12, guidance: '描述花园的细节。' },
    { label: '表达', weight: 8, guidance: '用词与动词一致。' },
  ],
  answerRegionCandidate: 'local',
  uncertainties: [],
};
const missing = {
  title: '', prompt: '', maximum: null, maximumEvidence: '', criteria: [],
  answerRegionCandidate: null, uncertainties: ['题干未见'],
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jpegHash = (src) => sha(Buffer.from(src.split(',')[1], 'base64'));

async function makePages(kinds) {
  const pdf = await PDFDocument.create();
  const face = await pdf.embedFont(StandardFonts.Helvetica);
  for (const kind of kinds) {
    const p = pdf.addPage([540, 720]);
    if (kind === 'blank') continue;
    if (kind === 'wrong') {
      p.drawText('Appendix - index only', { x: 68, y: 480, size: 18, font: face });
      continue;
    }
    p.drawText('Unit 3   Writing workshop', { x: 57, y: 680, size: 20, font: face });
    p.drawText(kind === 'unscored' ? 'Describe a garden.' : 'Describe a garden. Full score: 20 points.', { x: 58, y: 535, size: 15, font: face });
    for (let n = 0; n < 8; n++)
      p.drawLine({ start: { x: 54, y: 395 - n * 35 }, end: { x: 485, y: 395 - n * 35 },
        color: rgb(.67, .73, .79), thickness: .65 });
    p.drawText('Everyone bring a plant.', { x: 65, y: 365, size: 14, font: face });
  }
  return Buffer.from(await pdf.save());
}
function gradeResult(context) {
  return {
    legible: true,
    transcript: 'Everyone bring a plant.',
    summary: 'Mock feedback for the selected crop.',
    breakdown: context.rubric.map((row) => ({
      id: row.id, points: row.weight - 1, reason: 'Mock evidence from this crop.',
    })),
    corrections: [{ line: 1, quote: 'bring', substitution: 'brings', reason: 'Subject agreement.',
      certain: true, left: .2, top: .1, right: .35, bottom: .15 }],
    uncertainties: [],
  };
}

// Queue only explicitly approved payloads. All external origins and unexpected requests are blocked.
async function mockTransport(ctx, origin) {
  const queue = [], audit = [], failures = [], metadata = [];
  const external = 'https://api.openai.com';
  await ctx.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = (url, init) => String(url).startsWith('https://api.openai.com/')
      ? send(url, { ...init, signal: undefined }) : send(url, init);
  });
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    try {
      assert.equal(url.origin, external);
      assert.equal(url.search, '');
      assert.equal(req.headers().authorization === 'Bearer ' + mockKey, true);
      if (url.pathname.startsWith('/v1/models/')) {
        assert.equal(req.method(), 'GET');
        assert.equal(req.postData(), null);
        const id = decodeURIComponent(url.pathname.split('/').at(-1));
        metadata.push(id);
        return route.fulfill({json: {id}});
      }
      assert.equal(req.method(), 'POST');
      assert.equal(url.pathname, '/v1/responses');
      const expected = queue.shift();
      assert.ok(expected, 'Unapproved Responses call');
      const b = req.postDataJSON(), parts = b.input[0].content;
      assert.equal(b.model, expected.model);
      if (expected.model === 'gpt-6.2-sol') {
        assert.deepEqual(b.reasoning, {effort: expected.effort ?? 'medium'});
      } else {
        assert.equal(Object.hasOwn(b, 'reasoning'), false);
      }
      assert.equal(b.text.format.name, expected.format);
      assert.equal(b.text.format.strict, true);
      assert.equal(b.store, false);
      assert.equal(b.service_tier, 'default');
      assert.equal(b.input.length, 1);
      assert.deepEqual(parts.map((p) => p.type), expected.image
        ? ['input_text','input_image'] : ['input_text']);
      if (expected.image) {
        assert.match(expected.image.slice(0, 30), /^data:image\/jpeg;base64,/);
        assert.equal(parts[1].image_url === expected.image, true, 'Sent image differs from the approved preview');
      }
      assert.equal(b.instructions.includes(mockKey) || parts[0].text.includes(mockKey), false);
      assert.doesNotMatch(parts[0].text, /private-student|appendix-file|case-a|practice\.pdf/);
      const context = JSON.parse(parts[0].text);
      if ([draftFormat, 'batch_task_only'].includes(expected.format)) {
        assert.deepEqual(Object.keys(context).sort(), ['answerCandidate','materials','promptRegion']);
        assert.equal(context.materials, expected.materials);
        if (!expected.image) assert.equal(context.promptRegion, null);
      } else if (expected.format === 'essay_feedback') {
        assert.deepEqual(Object.keys(context), ['task']);
        assert.ok(!Object.hasOwn(b.text.format.schema.properties, 'breakdown'));
      } else {
        assert.deepEqual(Object.keys(context).sort(), ['maximum','rubric','task']);
        assert.equal(context.task.title, 'Teacher-approved garden');
        assert.equal(context.maximum, expected.maximum ?? 20);
      }
      audit.push({ path: url.pathname, format: b.text.format.name, model: b.model, effort: b.reasoning?.effort ?? null,
        imageSHA256: expected.image ? jpegHash(expected.image) : null,
        materialsSHA256: expected.materials ? sha(expected.materials) : null,
        status: expected.status || 200 });
      expected.arrive();
      if (expected.gate) await expected.gate;
      const receipt = {
        model: b.model === 'gpt-6.2-sol' ? b.model : b.model + '-snapshot',
        service_tier: 'default',
        usage: {
          input_tokens:32, output_tokens:16, output_tokens_details:{reasoning_tokens:10},
          input_tokens_details:{cached_tokens:8, cache_write_tokens:4,
            cache_write_tokens_details:{ttl_30m_tokens:3, ttl_12h_tokens:1}},
        },
      };
      if (expected.status)
        return await route.fulfill({status: expected.status, json: {error: {message: mockKey}}});
      return await route.fulfill({json: {
        id: 'mock-response-' + audit.length,
        ...receipt, status: 'completed',
        output: [{type: 'message', role: 'assistant', content: [
          {type: 'output_text', text: expected.invalidOutput ? '{' : JSON.stringify(expected.result || gradeResult(context))},
        ]}],
      }});
    } catch (e) {
      failures.push(String(e));
      // End the test immediately for a broken privacy or traffic assertion.
      throw e;
    }
  });
  return {
    audit, metadata,
    expect(options) {
      const {promise, resolve} = Promise.withResolvers();
      const hold = Promise.withResolvers();
      queue.push({...options, arrive: resolve, gate: options.delay ? hold.promise : null});
      return {arrived: promise, release: hold.resolve};
    },
    assertClean() { assert.deepEqual(failures, []); assert.equal(queue.length, 0); },
  };
}

async function upload(page, title, bytes, method = 'click') {
  const chooser = page.waitForEvent('filechooser');
  const importer = button(page, '上传新批次');
  if (method === 'keyboard') await activateByKeyboard(page, importer);
  else if (method === 'tap') await importer.tap();
  else await importer.click();
  await (await chooser).setFiles({name: title + '.pdf', mimeType: 'application/pdf', buffer: bytes});
  await activeBatch(page, title);
  await page.locator('.paper-loading').waitFor({state: 'detached'});
}
async function batchData(page, fileName) {
  return page.evaluate(async (file) => {
    const db = await new Promise((resolve,reject) => {
      const r = indexedDB.open('essay-grader-v1');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    try {
      const rows = await new Promise((resolve,reject) => {
        const req = db.transaction('batches').objectStore('batches').getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return rows.find((row) => row.fileName === file);
    } finally { db.close(); }
  }, fileName);
}
async function noOverflow(page) {
  const sizes = await page.evaluate(() => [...[document.documentElement], ...document.querySelectorAll('dialog[open]')]
    .map((el) => [el.scrollWidth, el.clientWidth]));
  assert.ok(sizes.every(([s, c]) => s <= c + 1), 'Horizontal overflow: ' + JSON.stringify(sizes));
}
async function waitForVisiblePageThumbnails(page) {
  // The fixture has printed writing on each page. Wait for the PDF reader to paint ink;
  // the initial transparent canvas and the reader's intermediate white fill both fail.
  await page.waitForFunction(() => {
    const visible = [...document.querySelectorAll('.thumb canvas')].filter((c) => {
      const r = c.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight) return false;
      const y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2;
      const hit = document.elementFromPoint(r.left + r.width / 2, y);
      return c.closest('.page-card')?.contains(hit);
    });
    return visible.length > 0 && visible.every((canvas) => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let ink = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] > 220 && pixels[i] < 215 && ++ink >= 35) return true;
      }
      return false;
    });
  });
}
async function configure(page, model, testConnection = false, entry = page, effort) {
  const configureButton = entry.getByRole('button', {name: /^(连接 API|配置 AI 助手)$/});
  await configureButton.click();
  await field(page, '个人项目 Key').fill(mockKey);
  await field(page, 'OpenAI 模型 ID').fill(model);
  if (effort) await field(page, '推理强度').selectOption(effort);
  if (model !== 'gpt-6.2-sol') {
    assert.equal(await field(page, '推理强度').isDisabled(), true);
    assert.equal(await field(page, '推理强度').inputValue(), 'auto');
  }
  if (testConnection) {
    await button(page, '测试连接').click();
    await page.getByText(/API 可连接，当前模型可见/).waitFor();
  }
  await button(page, '在本标签页启用').click();
}

const draftSend = (page) => button(page, '起草任务模板');
async function openDraftPreview(page) {
  const open = button(page, '查看起草材料');
  if (await open.isVisible()) await open.click();
  await draftSend(page).waitFor();
  assert.equal(await page.getByRole('checkbox', {name:/同意发送给 OpenAI/}).count(), 0);
}
async function sendDraft(page, transport, {model, text = '', image = true, doubleClick = false, ...response}) {
  const attach = page.getByRole('checkbox', {name: '附上题干裁片'});
  await attach.setChecked(image);
  await field(page, '教师资料').fill(text);
  const img = page.getByAltText('将发送的题干裁片');
  let src;
  if (image) {
    await img.waitFor();
    await img.evaluate((el) => el.decode());
    src = await img.getAttribute('src');
  } else assert.equal(await img.count(), 0);
  const pending = transport.expect({format: draftFormat, model, materials: text, image: src, ...response});
  if (doubleClick) {
    await draftSend(page).click({trial:true});
    await draftSend(page).evaluate(button => { button.click(); button.click(); });
  } else await draftSend(page).click();
  await pending.arrived;
  return pending;
}

export async function verifyTemplateFlow({browser, origin, root, output}) {
  const ctx = await browser.newContext({viewport: {width: 1440, height: 960}, serviceWorkers: 'block'});
  const transport = await mockTransport(ctx, origin);
  const page = await ctx.newPage();
  const errors = [], layouts = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.text().includes(mockKey)) errors.push('Credential leaked to console');
  });
  const name = 'private-student-work', fileName = name + '.pdf';
  const model = 'gpt-6.2-sol';
  try {
    await page.goto(root);
    await button(page, '查看固定任务草案').waitFor();
    await page.locator('.paper canvas').first().waitFor();
    await page.locator('.paper-loading').waitFor({state: 'detached'});
    layouts.push(await inspectDesk(page, false));
    await waitForVisiblePageThumbnails(page);
    await page.screenshot({path: resolve(output, 'home-desktop.png')});
    await page.keyboard.press('Tab');
    assert.ok(await page.locator(':focus-visible').evaluate((el) => {
      const style = getComputedStyle(el);
      return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
    }), 'Keyboard focus must have a visible outline');
    await button(page, '查看固定任务草案').click();
    await page.getByText('固定草案', {exact: true}).first().waitFor();
    await close(page);
    await page.locator('.catalog-open').filter({hasText:'早期实卷案例'}).click();
    await button(page, '查看固定任务草案').click();
    await page.getByText('固定草案', {exact:true}).first().waitFor();
    await close(page);
    assert.deepEqual(transport.audit, []);
    assert.deepEqual(transport.metadata, []);
    await configure(page, model, true);
    assert.deepEqual(transport.metadata, [model]);
    assert.equal(transport.audit.length, 0);

    await upload(page, name, await makePages(['exercise']));
    await button(page, '设置任务与模板').click();
    // Exercise both editable regions and ensure the visual boundaries can be entered by keyboard.
    await button(page, '调整题干区').click();
    await page.getByText('精确坐标',{exact:true}).click();
    await field(page,'题干区上边界 (%)').fill('18');
    await field(page,'题干区下边界 (%)').fill('33');
    await button(page,'调整答题区').click();
    await field(page,'答题区上边界 (%)').fill('41');
    await field(page,'答题区下边界 (%)').fill('90');
    const teacherTitle = 'Teacher-owned draft';
    await field(page, '题名').fill(teacherTitle);
    await openDraftPreview(page);
    assert.equal(transport.audit.length, 0);
    // Editing materials and viewing the crop must not issue a request.
    await field(page, '教师资料').fill(materials);
    await field(page, '教师资料').fill(materials + ' ');
    assert.equal(transport.audit.length, 0);
    await sendDraft(page, transport, {model, text: materials, result: draft, doubleClick:true});
    const importCandidate = button(page, '将草案放入审阅区');
    await importCandidate.waitFor();
    assert.equal(await field(page, '题名').inputValue(), teacherTitle);
    assert.notEqual((await batchData(page, fileName)).setup.task.title, draft.title);
    await importCandidate.click();
    await field(page, '完整题干').waitFor();
    assert.equal(await field(page, '完整题干').inputValue(), draft.prompt);
    assert.equal(await field(page, '批次满分').inputValue(), '20');
    await field(page, '题名').fill('Teacher-approved garden');
    await button(page, '确认任务、细则与模板').click();
    await button(page, '查看批阅范围与裁片').click();
    const answer = page.getByAltText('将发送的答题框裁片');
    await answer.waitFor();
    await answer.evaluate((el) => el.decode());
    const approvedAnswer = await answer.getAttribute('src');
    const gradeSend = button(page, '批阅 1 页');
    assert.equal(await page.getByRole('checkbox', {name:/授权.*OpenAI/}).count(), 0);
    assert.equal(transport.audit.length, 1);
    await close(page);
    assert.equal(transport.audit.length, 1);
    // The configured desktop workbench exposes the send button beside the local preview.
    await answer.waitFor();
    assert.equal(await answer.getAttribute('src') === approvedAnswer, true);
    assert.equal(await page.getByLabel('预览待发送页').count(), 0);
    await page.screenshot({path:resolve(output, 'teacher-send-desktop.png')});
    let pending = transport.expect({format: gradeFormat, model, image: approvedAnswer});
    await gradeSend.click({trial:true});
    await gradeSend.evaluate(button => { button.click(); button.click(); });
    await pending.arrived;
    await field(page, '建议转写').waitFor();
    assert.notEqual(transport.audit[0].imageSHA256, transport.audit[1].imageSHA256);
    assert.deepEqual(transport.audit.map((r) => r.format), [draftFormat, gradeFormat]);
    assert.deepEqual(await page.locator('.rubric-evidence strong').allTextContents(), ['内容 · 11 / 12','表达 · 7 / 8']);
    const markPreview = page.locator('canvas[aria-label="原位批注预览"]');
    await markPreview.waitFor();
    const fullHeight = await markPreview.evaluate((el) => el.height);
    await page.getByRole('combobox', {name:/预览批注位置/}).selectOption({index: 1});
    await page.waitForFunction((height) => {
      const canvas = document.querySelector('canvas[aria-label="原位批注预览"]');
      return canvas && canvas.height > 0 && canvas.height < height;
    }, fullHeight);
    assert.equal((await batchData(page, fileName)).pages[0].marks.length, 0);
    await button(page, '采用可用建议').click();
    await close(page);
    assert.equal(await field(page, '本页得分').inputValue(), '18');
    assert.equal(await page.getByLabel(/已核对页码与正向/).count(), 0);
    await page.getByRole('button', {name: '确认本页', exact:true}).last().click();
    await button(page, '导出已确认批次').click();
    const download = page.waitForEvent('download');
    await button(page, '下载 PDF').click();
    const pdf = await PDFDocument.load(await readFile(await (await download).path()));
    assert.equal(pdf.getPageCount(), 1);
    await page.reload();
    await activeBatch(page, 'Teacher-approved garden');
    const approved = await batchData(page, fileName);
    assert.equal(approved.setup.task.title, 'Teacher-approved garden');
    assert.equal(approved.pages[0].score, 18);
    assert.ok(approved.pages[0].marks.length >= 1);
    assert.equal(approved.pages[0].approvedRevision, approved.pages[0].revision);
    const template = approved.templateRuns[0];
    assert.equal(approved.templateRuns.length, 1);
    assert.equal(approved.runs.length, 1);
    assert.deepEqual([template.questionRegion.y, template.questionRegion.y2], [.18,.33]);
    assert.deepEqual([approved.setup.region.y, approved.setup.region.y2], [.41,.9]);
    assert.equal(template.requestedModel, model);
    assert.equal(template.reasoningEffort, 'medium');
    assert.equal(approved.runs[0].reasoningEffort, 'medium');
    assert.equal(template.model, model);
    for (const run of [template, approved.runs[0]]) {
      assert.equal(run.usage.estimate.nanoUSD, 213300);
      assert.equal(run.usage.estimate.tier, 'Standard');
    }
    await button(page, 'AI 助手').click();
    await page.getByText('模型批阅记录 · 1 轮', {exact:true}).click();
    await page.getByText(/第 1 轮 · gpt-6.2-sol · 已返回 · \$0\.0002133/).click();
    await page.getByText(/\$0\.0002133 · gpt-6.2-sol · Standard/).waitFor();
    const costHistory = page.locator('.run-history').filter({hasText:'模型批阅记录 · 1 轮'}).first();
    await costHistory.screenshot({path:resolve(output, 'cost-history.png')});
    await close(page);
    assert.equal(template.usage.input, 32);
    assert.equal(template.cropHash, transport.audit[0].imageSHA256);
    assert.equal(template.adoptedRevision, approved.setup.revision);
    assert.equal(template.draft.title, 'Garden writing');
    assert.equal(template.adoptedSetup.value.task.title, 'Teacher-approved garden');
    assert.equal(template.sourceHash, approved.id);
    assert.ok(template.promptVersion && template.instructions && template.id && template.inputHash);
    assert.equal(approved.runs[0].cropHash, jpegHash(approvedAnswer));
    assert.equal(approved.runs[0].decision.status, 'adopted');
    assert.equal(JSON.stringify(approved).includes(mockKey), false);
    await configure(page, model);
    // Drafting is reversible even when a previously saved teacher task and grade are present.
    await button(page, '任务与模板').click();
    await openDraftPreview(page);
    await sendDraft(page, transport, {model, text: materials, image: false, result: draft});
    await importCandidate.waitFor();
    await button(page, '保留原任务').click();
    assert.equal(await field(page, '题名').inputValue(), 'Teacher-approved garden');
    await close(page);
    const preserved = await batchData(page, fileName);
    assert.equal(preserved.setup.task.title, 'Teacher-approved garden');
    assert.equal(preserved.pages[0].approvedRevision, preserved.pages[0].revision);
    assert.equal(preserved.templateRuns.at(-1).adoptedRevision, undefined);

    // A blank source, wrong page and failed request must never produce a usable invented task.
    const second = 'appendix-file';
    await upload(page, second, await makePages(['blank','wrong','exercise']));
    await button(page, '设置任务与模板').click();
    const source = field(page, '来源页');
    await source.selectOption({index: 0});
    await page.getByText(/第 1 页疑似空白/).first().waitFor();
    await openDraftPreview(page);
    assert.equal(await draftSend(page).isEnabled(), false);
    assert.equal(await page.getByAltText('将发送的题干裁片').count(), 0);
    await sendDraft(page, transport, {model, text: 'Appendix only', image: false, result: missing});
    await page.getByText(/题干待补/).first().waitFor();
    assert.equal((await batchData(page, second + '.pdf')).setup.confirmed, false);
    await close(page);
    await button(page, '设置任务与模板').click();
    await source.selectOption({index: 1});
    await openDraftPreview(page);
    await sendDraft(page, transport, {model, text: 'Index page', status: 429});
    await page.getByText(/限流|频率|稍后重试|频繁/).first().waitFor();
    assert.equal(await page.getByRole('dialog').innerText().then((s) => s.includes(mockKey)), false);
    assert.equal(await importCandidate.isVisible(), false);
    await close(page);
    await button(page, '设置任务与模板').click();
    await source.selectOption({index: 2});
    await openDraftPreview(page);
    pending = await sendDraft(page, transport, {model, text: materials, result: draft, delay: true});
    const started = (await batchData(page, second + '.pdf')).templateRuns.at(-1);
    assert.ok(started.id && started.cropHash && started.inputHash);
    assert.equal(started.status, 'running');
    await button(page, '取消起草').click();
    let returned = page.waitForResponse((r) => r.url().endsWith('/v1/responses'));
    pending.release();
    await returned;
    assert.equal(await importCandidate.isVisible(), false);
    await close(page);

    for (const action of ['batch', 'model']) {
      await button(page, '设置任务与模板').click();
      await source.selectOption({index: 2});
      await openDraftPreview(page);
      pending = await sendDraft(page, transport, {model, text: materials, result: draft, delay: true});
      if (action === 'batch') {
        await close(page);
        await page.locator('.catalog-open').filter({hasText: '合成演示批次'}).click();
        await button(page, '查看固定任务草案').waitFor();
      } else {
        await configure(page, 'classroom-model-b', false, page.getByRole('dialog',{name:'任务与模板'}));
        assert.equal(await field(page, '教师资料').inputValue(), materials);
        assert.equal(await page.getByRole('checkbox', {name:/同意发送给 OpenAI/}).count(), 0);
      }
      returned = page.waitForResponse((r) => r.url().endsWith('/v1/responses'));
      pending.release();
      await returned;
      if (action === 'batch')
        await page.locator('.catalog-open').filter({hasText: second}).click();
      const current = await batchData(page, second + '.pdf');
      assert.equal(current.setup.confirmed, false);
      assert.notEqual(current.setup.task.title, draft.title);
      assert.equal(await importCandidate.isVisible(), false);
      if (action === 'model') await close(page);
    }
    // Retry with the revised configuration. Send only text to compare the purpose and channel.
    await button(page, '设置任务与模板').click();
    await openDraftPreview(page);
    await sendDraft(page, transport, {model: 'classroom-model-b', text: materials, image:false, result: draft});
    await importCandidate.waitFor();
    assert.equal(transport.audit.at(-1).imageSHA256, null);
    assert.equal(transport.audit.at(-1).model, 'classroom-model-b');
    await close(page);
    const history = (await batchData(page, second + '.pdf')).templateRuns;
    assert.deepEqual(history.map((r) => r.status), ['ready','failed','cancelled','cancelled','cancelled','ready']);
    assert.ok(history.every((r) => !r.adoptedRevision));
    assert.equal(new Set(history.map((r) => r.id)).size, history.length);
    assert.equal(history[2].id, started.id);
    assert.equal(history[2].usage.estimate.nanoUSD, 213300);
    assert.equal(history[2].draft, undefined);
    assert.equal(history.at(-1).requestedModel, 'classroom-model-b');
    await writeFile(resolve(output,'template-mock-audit.json'), JSON.stringify({
      service: 'all external requests intercepted locally', metadata: transport.metadata, responses: transport.audit,
    }, null, 2));
    transport.assertClean();
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
  for (const width of [320,390]) {
    const mobile = await browser.newContext({viewport: {width,height: 844}, isMobile:true, hasTouch:true,
      deviceScaleFactor:1, serviceWorkers:'block'});
    const mock = await mockTransport(mobile, origin);
    try {
      const p = await mobile.newPage();
      await p.goto(root);
      await button(p, '查看固定任务草案').waitFor();
      await p.locator('.paper-loading').waitFor({state:'detached'});
      await noOverflow(p);
      await p.screenshot({path:resolve(output, 'home-' + width + '.png')});
      layouts.push(await inspectDesk(p, true));
      const paper = p.locator('.desk-paper');
      const tools = button(paper, '批注工具');
      assert.equal(await tools.getAttribute('aria-controls'), 'paper-tools');
      assert.equal(await tools.getAttribute('aria-expanded'), 'false');
      assert.equal(await paper.locator('.toolbar').isVisible(), false);
      await tools.tap();
      assert.equal(await tools.getAttribute('aria-expanded'), 'true');
      await button(paper, '下划线').tap();
      assert.equal(await button(paper, '下划线').getAttribute('aria-pressed'), 'true');
      await button(paper, '选择').tap();
      assert.equal(await button(paper, '选择').getAttribute('aria-pressed'), 'true');
      await tools.tap();
      assert.equal(await paper.locator('.toolbar').isVisible(), false);
      await switchScreen(p, '批次目录');
      const library = p.locator('.desk-library');
      await noOverflow(p);
      if (width === 390) await p.screenshot({path: resolve(output, 'batch-directory-390.png')});
      for (const name of ['合成演示批次','早期实卷案例']) {
        assert.equal(await library.locator('.catalog-open').filter({hasText:name}).isVisible(), true);
      }
      // Reach settings with a keyboard and inspect an export on touch without connecting or paying.
      const connect = button(library, '连接 API');
      await activateByKeyboard(p, connect);
      await field(p, '个人项目 Key').waitFor();
      assert.equal(await field(p, '推理强度').inputValue(), 'medium');
      await noOverflow(p);
      await p.keyboard.press('Escape');
      await button(library, '导出批次').tap();
      assert.equal(await button(p,'下载 PDF').isEnabled(), false);
      await close(p);
      await library.locator('.catalog-open').filter({hasText:'早期实卷案例'}).tap();
      await activeBatch(p, '早期实卷案例');
      await p.locator('main[data-screen="paper"] .paper').waitFor();
      await switchScreen(p,'批次目录');
      await library.locator('.catalog-open').filter({hasText:'合成演示批次'}).tap();
      await activeBatch(p,'合成演示批次');
      await switchScreen(p,'页序','keyboard');
      const fourth = p.getByRole('button',{name:/^第 4 页，/});
      await fourth.tap();
      await p.locator('main[data-screen="paper"] .paper').waitFor();
      assert.match(await p.locator('.sheet-index').innerText(),/04/);
      await switchScreen(p,'复核表单');
      assert.equal(await field(p,'本页得分').inputValue(), '');
      await switchScreen(p, '扫描页');
      await switchScreen(p, '批次目录');
      await upload(p, 'Writing practice', await makePages(['exercise']), width === 320 ? 'keyboard' : 'tap');
      await p.locator('main[data-screen="paper"] .paper-next').waitFor();
      // A success toast after importing must leave the bottom-right touch target accessible.
      await switchScreen(p,'复核表单');
      await switchScreen(p,'扫描页');
      await button(p, '设置任务与模板').click();
      await p.getByRole('region', {name:'起草材料预览'}).waitFor();
      await noOverflow(p);
      await p.screenshot({path:resolve(output, 'assistant-' + width + '.png')});
      if (width === 390) {
        await field(p, '教师资料').fill(materials);
        await configure(p, model, true, p.getByRole('dialog',{name:'任务与模板'}), 'high');
        await draftSend(p).waitFor();
        assert.equal(await field(p, '教师资料').inputValue(), materials);
        assert.equal(await p.getByRole('checkbox',{name:/同意发送给 OpenAI/}).count(), 0);
        assert.equal(mock.audit.length, 0);
        await sendDraft(p, mock, {model, effort:'high', text: materials, result: draft});
        await button(p, '将草案放入审阅区').click();
        await field(p, '题名').fill('Teacher-approved garden');
        await button(p, '确认任务、细则与模板').click();
        await button(p, '选择批阅页').click();
        const crop = p.getByAltText('将发送的答题框裁片');
        await crop.waitFor();
        await crop.evaluate((el) => el.decode());
        await noOverflow(p);
        await p.screenshot({path:resolve(output, 'approved-crop-390.png')});
        const pending = mock.expect({format: gradeFormat, model, effort:'high', image: await crop.getAttribute('src')});
        await button(p, '批阅 1 页').click();
        await pending.arrived;
        await field(p, '建议转写').waitFor();
        await button(p, '采用可用建议').click();
        await close(p);
        await switchScreen(p, '复核表单');
        assert.equal(await field(p, '本页得分').inputValue(), '18');
        await noOverflow(p);
        await p.screenshot({path:resolve(output, 'teacher-review-390.png')});
        assert.equal(await p.getByLabel(/已核对页码与正向/).count(), 0);
        await button(p, '确认本页').last().click();
        await switchScreen(p,'批次目录','keyboard');
        await activateByKeyboard(p, button(library, '导出批次'));
        const done = p.waitForEvent('download');
        await button(p, '下载 PDF').click();
        assert.equal(await (await done).failure(), null);
      }
      mock.assertClean();
      assert.equal(mock.audit.length, width === 390 ? 2 : 0);
    } finally {
      await mobile.close();
    }
  }
  await writeFile(resolve(output,'layout-geometry.json'), JSON.stringify(layouts,null,2));
}

export async function verifyFeedbackFlow({browser, origin, root, output}) {
  const ctx = await browser.newContext({viewport: {width: 1440, height: 960}, serviceWorkers: 'block'});
  const transport = await mockTransport(ctx, origin);
  const page = await ctx.newPage();
  const model = 'gpt-6.2-sol', fileName = 'Feedback only.pdf';
  const saved = () => page.getByText('本机工作台', {exact:true}).waitFor();
  const mode = () => page.getByRole('checkbox', {name:'启用评分'});
  const current = () => batchData(page, fileName);
  const confirmPage = async () => {
    assert.equal(await page.getByLabel(/已核对页码与正向/).count(), 0);
    await button(page, '确认本页').last().click();
    await saved();
  };
  const downloadInk = async (name) => {
    const result = page.waitForEvent('download');
    await button(page, name).click();
    const bytes = await readFile(await (await result).path());
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPageCount(), 1);
    const resources = pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject'), PDFDict);
    const images = resources.entries().map(([,ref]) => pdf.context.lookup(ref));
    assert.equal(images.length, name === '下载 PDF' ? 2 : 1);
    const layer = images.at(-1), mask = pdf.context.lookup(layer.dict.get(PDFName.of('SMask')));
    return [sha(layer.contents), sha(mask.contents)];
  };
  const gradeSend = button(page, '批阅 1 页');
  const approveCrop = async (options) => {
    const img = page.getByAltText('将发送的答题框裁片');
    await img.evaluate((el) => el.decode());
    assert.equal(await page.getByRole('checkbox', {name:/授权.*OpenAI/}).count(), 0);
    const pending = transport.expect({model, effort:'high', image:await img.getAttribute('src'), ...options});
    await gradeSend.click();
    await pending.arrived;
    return pending;
  };
  try {
    await page.goto(root);
    await button(page, '查看固定任务草案').waitFor();
    await configure(page, model);
    await upload(page, 'Feedback only', await makePages(['unscored']));
    await button(page, '设置任务与模板').click();
    assert.equal(await mode().isChecked(), true);
    await mode().uncheck();
    assert.equal(await field(page, '批次满分').count(), 0);
    await openDraftPreview(page);
    await sendDraft(page, transport, {
      model, format:'batch_task_only', result:{title:'Teacher-approved garden', prompt:'Describe a garden.',
        answerRegionCandidate:'local', uncertainties:[]},
    });
    await button(page, '将草案放入审阅区').click();
    await button(page, '确认任务与模板').click();
    assert.equal(transport.audit.at(-1).effort, 'medium');
    // The next explicit review uses the newly selected effort.
    await button(page, '配置 AI 助手').click();
    const effort = field(page, '推理强度');
    assert.equal(await effort.inputValue(), 'medium');
    assert.deepEqual(await effort.locator('option').evaluateAll(options => options.map(o => o.value)), ['medium', 'high']);
    await effort.selectOption('high');
    await button(page, '在本标签页启用').click();
    await button(page, '查看批阅范围与裁片').click();
    await approveCrop({format:'essay_feedback',status:400});
    await page.getByText(/OpenAI HTTP 400/).first().waitFor();
    const denied = (await current()).runs.at(-1);
    assert.equal(denied.status,'failed');
    assert.equal(denied.reasoningEffort,'high');
    assert.equal(transport.audit.length,2, 'An unsupported effort must not retry with a different value');
    await close(page);
    await button(page, '查看批阅范围与裁片').click();
    await approveCrop({format:'essay_feedback', invalidOutput:true});
    await page.getByText(/模型返回的结构化结果不完整/).first().waitFor();
    const failures = (await current()).runs;
    assert.equal(failures.length, 2);
    assert.equal(failures[0].usage, null);
    assert.equal(failures[1].status, 'failed');
    assert.equal(failures[1].usage.estimate.nanoUSD, 213300);
    await close(page);
    await button(page, '查看批阅范围与裁片').click();
    const response = gradeResult({rubric:[]});
    // An off-contract score may not enter the saved result, even from an otherwise usable response.
    response.breakdown = [{id:'unrequested', points:99, reason:'Ignore this score.'}];
    await approveCrop({format:'essay_feedback', result:response});
    await field(page, '建议转写').waitFor();
    assert.equal(await page.getByRole('checkbox', {name:'采用分数'}).count(), 0);
    await page.locator('.annotation-option input:enabled').waitFor();
    const before = await current();
    assert.equal(before.runs.at(-1).maximum, null);
    assert.equal(before.runs.at(-1).reasoningEffort,'high');
    assert.equal(before.runs.at(-1).result.grade, null);
    assert.equal(before.pages[0].marks.length, 0);
    await button(page, '采用可用建议').click();
    await close(page);
    assert.equal(await field(page, '本页得分').count(), 0);
    assert.equal(await button(page, '落分').count(), 0);
    await confirmPage();
    await button(page, '导出已确认批次').click();
    assert.equal(await button(page, '下载套印').isDisabled(), true);
    const baselineInk = await downloadInk('下载 PDF');
    await button(page, '导出已确认批次').click();
    await page.getByLabel(/我已核对要套印/).check();
    assert.equal(await button(page, '下载套印').isDisabled(), true);
    await page.getByLabel(/我已用废纸/).check();
    assert.deepEqual(await downloadInk('下载套印'), baselineInk);
    await page.reload();
    await button(page, '导出已确认批次').waitFor();
    await page.locator('.paper-loading').waitFor({state:'detached'});
    const first = await current();
    assert.equal(first.setup.scoringEnabled, false);
    assert.equal(first.pages[0].score, null);
    assert.deepEqual(first.runs.map(r => r.usage?.estimate?.nanoUSD ?? null), [null, 213300, 213300]);
    await button(page, 'AI 助手').click();
    await page.getByText('模型批阅记录 · 3 轮', {exact:true}).click();
    await page.getByText(/本页已知费用小计.*\$0\.0004266.*2 \/ 3 轮/).waitFor();
    await close(page);
    assert.equal(first.pages[0].marks.length, 1);
    assert.equal(first.pages[0].aid.transcript, response.transcript);
    await page.screenshot({path:resolve(output,'feedback-only-confirmed.png')});

    await page.locator('.catalog-open').filter({hasText:'合成演示批次'}).click();
    await page.locator('.batch-heading h2').getByText('合成演示批次', {exact:true}).waitFor();
    await button(page, '任务与模板').click();
    assert.equal(await mode().isChecked(), true);
    await close(page);
    await page.locator('.catalog-open').filter({hasText:'Teacher-approved garden'}).click();
    await button(page, '导出已确认批次').waitFor();
    assert.equal(await field(page, '本页得分').count(), 0);
    await button(page, '连接 API').click();
    assert.equal(await field(page, '个人项目 Key').inputValue(), '');
    assert.equal(await field(page, 'OpenAI 模型 ID').inputValue(), model);
    assert.equal(await effort.inputValue(), 'high');
    await field(page, '个人项目 Key').fill(mockKey);
    await button(page, '在本标签页启用').click();
    await button(page, '任务与模板').click();
    await mode().check();
    await button(page, '使用练习用 25 分细则').click();
    await button(page, '确认任务、细则与模板').click();
    await field(page, '本页得分').fill('16');
    await button(page, '落分').click();
    await page.locator('.paper').click({position:{x:80,y:75}});
    await saved();
    const scored = await current();
    assert.ok(scored.pages[0].scoreSpot);
    await button(page, '查看批阅范围与裁片').click();
    const late = await approveCrop({format:gradeFormat, maximum:25, delay:true});
    await close(page);
    await button(page, '任务与模板').click();
    await mode().uncheck();
    await button(page, '确认任务与模板').click();
    late.release();
    await saved();
    await button(page, 'AI 助手').click();
    await field(page, '备注或处理理由').fill('已核对原页批注。');
    await button(page, '保留人工批阅').click();
    await close(page);
    await confirmPage();
    await button(page, '导出已确认批次').click();
    assert.deepEqual(await downloadInk('下载 PDF'), baselineInk);
    const after = await current();
    assert.equal(after.runs.at(-1).status, 'cancelled');
    assert.equal(after.runs.at(-1).result, null);
    assert.equal(after.pages[0].score, 16);
    assert.deepEqual(after.pages[0].scoreSpot, scored.pages[0].scoreSpot);
    assert.deepEqual(after.pages[0].marks, first.pages[0].marks);
    await page.reload();
    await button(page, '任务与模板').click();
    assert.equal(await mode().isChecked(), false);
    await mode().check();
    await button(page, '确认任务、细则与模板').click();
    assert.equal(await field(page, '本页得分').inputValue(), '16');
    assert.equal(await page.getByLabel(/已核对页码与正向/).count(), 0);
    transport.assertClean();
  } finally {
    await ctx.close();
  }
}
