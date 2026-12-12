import { showTranscript, showSuggestions, showEditor } from './desk-layout.mjs';
import assert from 'node:assert/strict';
import {activateByKeyboard,activeBatch,inspectDesk,switchScreen} from './desk-layout.mjs';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PDFDocument, PDFDict, PDFName } from 'pdf-lib';
import {practiceScoreField, canvasScoreInk, pdfScoreInk, assertFitsScoreField} from './score-pixels.mjs';
import {practiceWords} from './label-pixels.mjs';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
async function close(page) {
  if (!await page.getByRole('dialog').count()) return showEditor(page);
  const dialog = page.getByRole('dialog');
  await button(dialog, '关闭').click();
  await dialog.waitFor({state:'hidden'});
}
const draftFormat = 'batch_template_draft';
const gradeFormat = 'essay_review';
const mockKey = 'offline-test-credential';
const scorePosition = page => page.getByRole('checkbox', {name:'把分数标在建议位置',exact:true});
const materials = 'A Place to Learn. Continue the story using the two printed paragraph starters. Full score: 25 points.';
const draft = {
  title: 'A Place to Learn',
  prompt: 'Continue the garden story, keeping the two given openings.',
  reviewGuidance: 'Separate the printed opening from the handwritten continuation.',
  maximum: 25,
  maximumEvidence: 'Full score: 25 points',
  criteria: [
    { label: '内容', weight: 15, guidance: '保留给定段首并写完整故事。' },
    { label: '表达', weight: 10, guidance: '注意句子时态和主谓一致。' },
  ],
  uncertainties: [],
};
const missing = {
  title: '', prompt: '', reviewGuidance: '', maximum: null, maximumEvidence: '', criteria: [],
  uncertainties: ['题干未见'],
};
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jpegHash = (src) => sha(Buffer.from(src.split(',')[1], 'base64'));

// Upload copies of the published fixture pages. A separate upload exercises AI drafting.
async function practicePages(indices) {
  const original = await PDFDocument.load(await readFile('public/demo/practice.pdf'));
  const sample = await PDFDocument.create();
  const pages = await sample.copyPages(original, indices);
  pages.forEach(page => sample.addPage(page));
  return Buffer.from(await sample.save());
}

function gradeResult(context) {
  return {
    taskMatch: 'match', taskEvidence: 'A Place to Learn and both printed paragraph openings correspond.',
    legible: true,
    transcript: 'Everyone bring a bottle to water them.',
    summary: 'Mock feedback on the student’s writing.',
    scoreLocation: null,
    breakdown: context.rubric.map((row) => ({
      id: row.id, points: row.weight - 1, reason: 'Mock evidence from this page.',
    })),
    corrections: [{ source: 'student', line: 1, quote: 'bring', substitution: 'brought', edit:'replace', context:'Everyone bring a bottle', gapX:null, reason: 'Past narrative tense.',
      certain: true, ...practiceWords.bring }],
    uncertainties: [],
  };
}

// Queue only explicitly approved payloads. All external origins and unexpected requests are blocked.
async function mockTransport(ctx, origin, {singlePass = true} = {}) {
  // These fixtures model a single grading response per page.
  if (singlePass) await ctx.addInitScript(() => {
    if (localStorage.getItem('grading-workbench.review-rounds') === null) localStorage.setItem('grading-workbench.review-rounds','0');
  });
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
      assert.equal(b.service_tier, expected.speed ?? 'default');
      assert.equal(b.input.length, 1);
      assert.deepEqual(parts.map((p) => p.type), expected.image
        ? ['input_text','input_image'] : ['input_text']);
      if (expected.image) {
        assert.match(expected.image.slice(0, 30), /^data:image\/jpeg;base64,/);
        assert.equal(parts[1].image_url === expected.image, true, 'Sent image differs from the approved preview');
      }
      assert.equal(b.instructions.includes(mockKey) || parts[0].text.includes(mockKey), false);
      assert.doesNotMatch(parts[0].text, /synthetic-fixture|appendix-file|case-a|practice\.pdf/);
      const context = JSON.parse(parts[0].text);
      if ([draftFormat, 'batch_task_only'].includes(expected.format)) {
        assert.deepEqual(Object.keys(context), ['materials']);
        assert.equal(context.materials, expected.materials);
        assert.equal(Object.hasOwn(b.text.format.schema.properties, 'answerRegionCandidate'), false);
      } else if (expected.format === 'essay_feedback') {
        assert.deepEqual(Object.keys(context), ['task']);
        assert.ok(!Object.hasOwn(b.text.format.schema.properties, 'breakdown'));
        assert.ok(!Object.hasOwn(b.text.format.schema.properties, 'scoreLocation'));
      } else {
        assert.deepEqual(Object.keys(context).sort(), ['maximum','rubric','task']);
        assert.ok(b.text.format.schema.required.includes('scoreLocation'));
        assert.equal(context.task.title, expected.setup?.task.title ?? 'Teacher-approved garden');
        assert.equal(context.maximum, expected.maximum ?? 25);
        if (expected.setup) {
          assert.deepEqual(context.task, expected.setup.task);
          assert.deepEqual(context.rubric, expected.setup.rubric);
        }
      }
      if (expected.format === 'essay_feedback' || expected.format === gradeFormat) {
        const correction = b.text.format.schema.properties.corrections.items;
        if (expected.layoutMode !== 'frontend') {
          assert.match(b.instructions,/Prefer inline placement on the same line/);
          const [writing,symbol] = correction.anyOf;
          assert.ok(writing.required.includes('labelLocation'));
          assert.ok(symbol.required.includes('labelLocation'));
          assert.equal(symbol.properties.labelLocation.type,'null');
          assert.deepEqual(symbol.properties.substitution.enum,['']);
          const location = writing.properties.labelLocation;
          assert.equal(location.type,'object');
          assert.deepEqual([location.properties.fontSize.minimum,location.properties.fontSize.maximum],[8,18]);
          assert.ok(location.required.includes('fontSize'));
          assert.deepEqual(new Set(location.properties.side.enum),new Set(['inline','above','below','left-margin','right-margin']));
        } else {
          assert.equal(Object.hasOwn(correction.properties,'labelLocation'),false,'Local layout does not need model layout coordinates');
        }
      }
      audit.push({ path: url.pathname, format: b.text.format.name, model: b.model, effort: b.reasoning?.effort ?? null, speed:b.service_tier,
        imageSHA256: expected.image ? jpegHash(expected.image) : null,
        materialsSHA256: expected.materials ? sha(expected.materials) : null,
        status: expected.status || 200 });
      expected.arrive();
      if (expected.gate) await expected.gate;
      const receipt = {
        model: b.model === 'gpt-6.2-sol' ? b.model : b.model + '-snapshot',
        service_tier: expected.servedTier ?? 'default',
        usage: {
          input_tokens:32, output_tokens:16, output_tokens_details:{reasoning_tokens:10},
          input_tokens_details:{cached_tokens:8, cache_write_tokens:4,
            cache_write_tokens_details:{ttl_30m_tokens:3, ttl_12h_tokens:1}},
        },
      };
      if (expected.status)
        return await route.fulfill({status: expected.status, json: {error: {message: mockKey, param:expected.rejectedParam}}});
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
  const importer = button(page, '导入作业');
  if (method === 'keyboard') await activateByKeyboard(page, importer);
  else if (method === 'tap') await importer.tap();
  else await importer.click();
  const choosePdf = button(page.getByRole('dialog'), '选择 PDF');
  if (method === 'keyboard') await activateByKeyboard(page, choosePdf);
  else if (method === 'tap') await choosePdf.tap();
  else await choosePdf.click();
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
async function configure(page, model, testConnection = false, entry = page, effort, speed) {
  const configureButton = button(entry, entry === page ? '设置' : '设置 AI 连接');
  await configureButton.click();
  await page.locator('.advanced-settings > summary').click();
  await field(page, 'Api Key').fill(mockKey);
  await field(page,'在此浏览器记住 Api Key').uncheck();
  await field(page, 'OpenAI 模型 ID').fill(model);
  if (effort) await field(page, '推理强度').selectOption(effort);
  if (speed) await field(page, '服务速度').selectOption(speed);
  if (model !== 'gpt-6.2-sol') {
    assert.equal(await field(page, '推理强度').isDisabled(), true);
    assert.equal(await field(page, '推理强度').inputValue(), 'auto');
    assert.equal(await field(page, '服务速度').isDisabled(), true);
    assert.equal(await field(page, '服务速度').inputValue(), 'default');
  }
  if (testConnection) {
    await button(page, '测试连接').click();
    await page.getByText(/已连接，可访问此模型/).waitFor();
  }
  await button(page, '启用连接').click();
}

const draftSend = (page) => button(page, '发送并起草');
async function openDraftPreview(page) {
  const open = button(page, '让 AI 帮我填写');
  if (await open.isVisible()) await open.click();
  await draftSend(page).waitFor();
  assert.equal(await page.getByRole('checkbox', {name:/同意发送给 OpenAI/}).count(), 0);
}
async function inspectTemplateMask(page) {
  const panel = page.getByRole('region', {name:'模板来源'});
  const preview = panel.getByAltText('将发送的整页 JPEG');
  await preview.evaluate(image => image.decode());
  const raw = await preview.getAttribute('src');
  const portrait = await preview.evaluate(image => image.naturalWidth / image.naturalHeight);
  assert.ok(Math.abs(portrait - 595 / 842) < .002, 'The preview must retain the whole A4 page');
  await page.getByText('遮挡身份信息（可选）', {exact:true}).click();
  const edges = [8, 4, 45, 12];
  for (const [i, name] of ['左','上','右','下'].entries()) {
    await field(page, '遮挡' + name + '边界 (%)').fill(String(edges[i]));
  }
  assert.equal(await draftSend(page).isDisabled(), true, 'Finish the mask before sending');
  await button(page, '添加遮挡').click();
  await page.waitForFunction(raw => [...document.images].some(img =>
    img.alt === '将发送的整页 JPEG' && img.complete && img.naturalWidth > 0 && img.src !== raw), raw);
  await preview.evaluate(image => image.decode());
  const masked = await preview.getAttribute('src');
  const pixels = await page.evaluate(async ({raw, masked}) => {
    async function read(src) {
      const img = new Image(); img.src=src; await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width=img.width; canvas.height=img.height;
      const ctx=canvas.getContext('2d'); ctx.drawImage(img,0,0);
      return {data:ctx.getImageData(0,0,canvas.width,canvas.height).data, width:img.width, height:img.height};
    }
    const a=await read(raw), b=await read(masked);
    if (a.width!==b.width || a.height!==b.height) throw Error('Mask changed page dimensions');
    let modified=0, min=255, max=0, exterior=0;
    for (let y=0; y<a.height; y+=3) for(let x=0; x<a.width; x+=3) {
      const dx=x/a.width, dy=y/a.height, at=4*(y*a.width+x);
      if(dx>.09&&dx<.44&&dy>.05&&dy<.11) {
        min=Math.min(min,b.data[at]); max=Math.max(max,b.data[at]);
        if(Math.abs(a.data[at]-b.data[at])>24) modified++;
      }
      if(dy>.2 && Math.abs(a.data[at]-b.data[at])>12) exterior++;
    }
    return {modified, range:max-min, exterior};
  },{raw,masked});
  assert.ok(pixels.modified>10,'The applied mask must erase actual image content');
  assert.ok(pixels.range<15,'The interior of the privacy mask must be opaque');
  assert.equal(pixels.exterior,0,'The answer outside the mask must be preserved');
  return {raw,masked};
}

async function sendDraft(page, transport, {model, text = '', image = true, doubleClick = false, ...response}) {
  const attach = page.getByRole('checkbox', {name: '附上参考页整图'});
  await attach.setChecked(image);
  await field(page, '教师资料').fill(text);
  const img = page.getByAltText('将发送的整页 JPEG');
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

// Repeat the confirmed rules across two distinct original pages after a reload.
async function verifyWrongTaskOnTwoPages(page, transport, model) {
  const file = 'Two garden pages.pdf';
  const title = 'Confirmed rules for both pages';
  await upload(page, 'Two garden pages', await practicePages([1,2]));
  await configure(page, model);
  await button(page, '填写题目与批阅要求').click();
  await openDraftPreview(page);
  await sendDraft(page, transport, {model, result:draft});
  await button(page, '使用这份草案').click();
  await field(page, '作业标题').fill(title);
  await field(page, '批阅重点与例外').fill('Keep the printed opening unchanged in both paragraphs.');
  await field(page, '维度 2 说明').fill('Evaluate only the student contribution.');
  await button(page, '确认批阅要求').click();
  const setup = (await batchData(page, file)).setup;
  assert.equal(setup.confirmed, true);
  await page.reload();
  await activeBatch(page, title);
  await configure(page, model);
  await button(page, '请 AI 先批').click();
  const strip = page.getByRole('group', {name:'批阅页码',exact:true});
  await button(page,'全部待处理页').click();
  assert.equal(await strip.getByRole('checkbox', {name:'选择第 2 页',exact:true}).isChecked(), true);
  const preview = page.getByRole('dialog').getByAltText('将发送的整页 JPEG');
  const images = [];
  const outcomes = ['mismatch','uncertain'];
  const evidence = ['The printed task differs from the confirmed continuation.', 'The page alone contains insufficient task evidence.'];
  for (const [index, status] of outcomes.entries()) {
    if (index) await strip.getByLabel('预览页码').fill('2');
    await preview.evaluate(image => image.decode());
    const src = await preview.getAttribute('src');
    images.push(src);
    const result = {...gradeResult(setup), scoreLocation:practiceScoreField, taskMatch:status, taskEvidence:evidence[index]};
    transport.expect({format:gradeFormat, model, image:src, setup, result});
  }
  assert.notEqual(jpegHash(images[0]), jpegHash(images[1]));
  await page.getByRole('slider', {name:/同时批阅的页数/}).press('Home');
  await button(page, '批阅 2 页').click();
  await page.getByText(evidence[0], {exact:true}).first().waitFor();
  await button(page, '下页').click();
  await page.getByText(evidence[1], {exact:true}).first().waitFor();
  const batch = await batchData(page, file);
  assert.equal(batch.templateRuns.length, 1);
  assert.equal(batch.runs.length, 2);
  for (const [index,status] of outcomes.entries()) {
    const run = batch.runs.find(r => r.basis.sourceIndex === index);
    assert.equal(run.basis.contextRevision, setup.revision);
    assert.deepEqual(run.setup.task, setup.task);
    assert.deepEqual(run.setup.rubric, setup.rubric);
    assert.equal(run.cropHash, jpegHash(images[index]));
    assert.equal(run.maskCount, 0);
    assert.equal(run.inputScope, 'whole-page');
    assert.equal(run.result.taskMatch, status);
    assert.equal(run.result.taskEvidence, evidence[index]);
    assert.equal(run.result.priority, 'urgent');
    assert.equal(run.result.grade, null);
    assert.equal(run.result.transcript, null);
    assert.equal(run.result.scoreSpot, null);
    assert.deepEqual(run.result.ink, []);
    assert.deepEqual(batch.pages[index].marks, []);
    assert.equal(batch.pages[index].score, null);
    assert.ok(!batch.pages[index].aid.decision);
  }
  await close(page);
}

// Restore the historical fields a crop-era browser would have persisted.
async function verifyLegacyHistory(page, batch, transport, model, originalHash) {
  const oldRegion = {x:.13, y:.41, x2:.9, y2:.81};
  batch.setup.region = oldRegion;
  const template = batch.templateRuns[0], run = batch.runs[0];
  for (const entry of [template, run]) {
    delete entry.inputScope;
    delete entry.maskCount;
  }
  template.questionRegion = {x:.1, y:.08, x2:.9, y2:.35};
  template.answerRegion = oldRegion;
  run.setup.region = oldRegion;
  delete batch.setup.task.reviewGuidance;
  delete run.setup.task.reviewGuidance;
  delete template.adoptedSetup.value.task.reviewGuidance;
  delete template.draft.reviewGuidance;
  delete batch.pages[0].privacyMasks;
  for (const result of [run.result, batch.pages[0].aid.job?.result].filter(Boolean)) {
    delete result.taskMatch;
    delete result.taskEvidence;
    result.scoreSpot = null;
    if (result.transcript) result.transcript.origin = 'model-crop';
  }
  await page.evaluate(async row => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('essay-grader-v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('batches','readwrite');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        const cursor = tx.objectStore('batches').openCursor();
        cursor.onsuccess = () => {
          const current = cursor.result;
          if (!current) tx.abort();
          else if (current.value.instance === row.instance) current.update(row);
          else current.continue();
        };
      });
    } finally { db.close(); }
  }, batch);
  await page.reload();
  await page.locator('.catalog-open').filter({hasText:batch.setup.task.title}).click();
  await activeBatch(page, batch.setup.task.title);
  await button(page, '题目与批阅要求').click();
  await page.getByText('模板起草记录 · 1 轮', {exact:true}).click();
  await page.getByText(/第 1 轮 · .*教师已采纳/).click();
  await page.getByText(/第 1 页题干裁片/).waitFor();
  await close(page);
  await showSuggestions(page);
  await page.getByText('模型批阅记录 · 1 轮', {exact:true}).click();
  await page.getByText(/第 1 轮 · .*已返回/).click();
  await page.getByText('任务版本与发送记录', {exact:true}).click();
  await page.getByText('原答题裁片', {exact:true}).waitFor();
  await page.getByText(/左 13% · 上 41% · 右 90% · 下 81%/).waitFor();
  const restored = await batchData(page, batch.fileName);
  assert.deepEqual(restored.pages[0].marks, batch.pages[0].marks);
  assert.equal(restored.pages[0].score, batch.pages[0].score);
  assert.equal(restored.pages[0].approvedRevision, batch.pages[0].approvedRevision);
  assert.equal(restored.setup.task.title, batch.setup.task.title);
  assert.deepEqual(restored.setup.rubric, batch.setup.rubric);
  await close(page);

  // The older confirmed task is usable for a new whole-page request without a new draft.
  await button(page, '重新打开').click();
  await configure(page, model);
  await button(page, '请 AI 先批').click();
  const image = page.getByRole('dialog').getByAltText('将发送的整页 JPEG');
  await image.evaluate(el => el.decode());
  const source = await image.getAttribute('src');
  assert.equal(jpegHash(source), originalHash, 'The historical crop must not trim a new whole-page request');
  const request = transport.expect({format:gradeFormat, model, image:source, setup:restored.setup});
  await button(page, '批阅 1 页').click();
  await request.arrived;
  await showTranscript(page);
  const revisited = await batchData(page, batch.fileName);
  const latest = revisited.runs.at(-1);
  assert.equal(revisited.templateRuns.length, 1);
  assert.equal(latest.inputScope, 'whole-page');
  assert.equal(latest.basis.contextRevision, restored.setup.revision);
  assert.deepEqual(latest.setup.task, restored.setup.task);
  assert.deepEqual(latest.setup.rubric, restored.setup.rubric);
  assert.deepEqual(revisited.pages[0].marks, restored.pages[0].marks);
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
  const name = 'synthetic-fixture-work', fileName = name + '.pdf';
  const model = 'gpt-6.2-sol';
  try {
    await page.goto(root); await page.locator(".start-example").click();
    await button(page, '查看样卷的批阅要求').waitFor();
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
    await button(page, '查看样卷的批阅要求').click();
    await page.getByText('样卷要求', {exact: true}).first().waitFor();
    await close(page);
    await page.locator('.catalog-open').filter({hasText:'手写作文'}).click();
    await button(page, '查看批阅要求').click();
    await page.getByText('样卷要求', {exact:true}).first().waitFor();
    await close(page);
    assert.deepEqual(transport.audit, []);
    assert.deepEqual(transport.metadata, []);
    await configure(page, model, true);
    assert.deepEqual(transport.metadata, [model]);
    assert.equal(transport.audit.length, 0);

    await upload(page, name, await practicePages([1]));
    await button(page, '填写题目与批阅要求').click();
    assert.equal(await button(page, '调整题干区').count(), 0);
    assert.equal(await button(page, '调整答题区').count(), 0);
    const teacherTitle = 'Teacher-owned draft';
    await field(page, '作业标题').fill(teacherTitle);
    await openDraftPreview(page);
    assert.equal(transport.audit.length, 0);
    // Preview and edit locally before sending the approved reference page.
    await field(page, '教师资料').fill(materials);
    await field(page, '教师资料').fill(materials + ' ');
    assert.equal(transport.audit.length, 0);
    const referencePreview = await inspectTemplateMask(page);
    await page.getByRole('region',{name:'模板来源'}).screenshot({path:resolve(output,'template-masked-reference.png')});
    await sendDraft(page, transport, {model, text: materials, result: draft, doubleClick:true});
    assert.equal(transport.audit[0].imageSHA256, jpegHash(referencePreview.masked));
    const importCandidate = button(page, '使用这份草案');
    await importCandidate.waitFor();
    assert.equal(await field(page, '作业标题').inputValue(), teacherTitle);
    assert.notEqual((await batchData(page, fileName)).setup.task.title, draft.title);
    await importCandidate.click();
    await field(page, '题目原文').waitFor();
    assert.equal(await field(page, '题目原文').inputValue(), draft.prompt);
    assert.equal(await field(page, '作业满分').inputValue(), '25');
    await field(page, '作业标题').fill('Teacher-approved garden');
    assert.equal(await field(page, '批阅重点与例外').inputValue(), draft.reviewGuidance);
    await field(page, '批阅重点与例外').fill('只评学生续写；给定段首的措辞保持原样。');
    await field(page, '维度 1 说明').fill('教师确认的任务要求：保留两段给定首句。');
    await button(page, '确认批阅要求').click();
    const confirmed = (await batchData(page, fileName)).setup;
    await button(page, '请 AI 先批').click();
    const answer = page.getByAltText('将发送的整页 JPEG');
    await answer.waitFor();
    await answer.evaluate((el) => el.decode());
    const approvedAnswer = await answer.getAttribute('src');
    const gradeSend = button(page, '批阅 1 页');
    assert.equal(await page.getByRole('checkbox', {name:/授权.*OpenAI/}).count(), 0);
    assert.equal(transport.audit.length, 1);
    await close(page);
    assert.equal(transport.audit.length, 1);
    // Reopen the dedicated preview; dismissing it must not dispatch the request.
    await button(page, '请 AI 先批').click();
    await answer.waitFor();
    assert.equal(await answer.getAttribute('src') === approvedAnswer, true);
    const singleStrip = page.getByRole('group', {name:'批阅页码',exact:true});
    assert.equal(await singleStrip.getByRole('checkbox').count(), 1);
    assert.equal(await singleStrip.getByRole('checkbox',{name:'选择第 1 页',exact:true}).isChecked(), true);
    assert.equal(await singleStrip.getByLabel('预览页码').count(), 0);
    assert.equal(await singleStrip.getByRole('button').count(), 0);
    await gradeSend.click({trial:true});
    await page.screenshot({path:resolve(output, 'teacher-send-desktop.png')});
    const review = {...gradeResult(confirmed), scoreLocation:practiceScoreField};
    review.corrections.push({
      source:'student', line:1, quote:'water', substitution:'irrigate', edit:'optional',
      context:'to water them', gapX:null, reason:'可选词汇润色，原用词正确。',
      certain:true, ...practiceWords.water,
    });
    let pending = transport.expect({format: gradeFormat, model, image: approvedAnswer, setup:confirmed, result:review});
    await gradeSend.click({trial:true});
    await gradeSend.evaluate(button => { button.click(); button.click(); });
    await pending.arrived;
    await showTranscript(page);
    // The template and the later review share this page’s saved mask.
    assert.equal(transport.audit[0].imageSHA256, jpegHash(referencePreview.masked));
    assert.equal(transport.audit[1].imageSHA256, jpegHash(approvedAnswer));
    assert.deepEqual(transport.audit.map((r) => r.format), [draftFormat, gradeFormat]);
    assert.deepEqual(await page.locator('.rubric-evidence strong').allTextContents(), ['内容 · 14 / 15','表达 · 9 / 10']);
    const markPreview = page.locator('canvas[aria-label="卷面批注预览"]');
    await markPreview.waitFor();
    await button(page,'采用所选建议').click({trial:true});
    const fullHeight = await markPreview.evaluate((el) => el.height);
    assert.equal(await scorePosition(page).isChecked(), true);
    const offered = await batchData(page, fileName);
    assert.equal(offered.pages[0].score, null);
    assert.equal(offered.pages[0].scoreSpot, null);
    assert.equal(offered.pages[0].approvedRevision, null);
    const suggestedPoint = offered.runs.at(-1).result.scoreSpot;
    assert.ok(suggestedPoint && suggestedPoint.x > practiceScoreField.left && suggestedPoint.x < practiceScoreField.right);
    assert.ok(suggestedPoint.y > practiceScoreField.top && suggestedPoint.y < practiceScoreField.bottom);
    await field(page,'要采用的分数').fill('22.5');
    await button(page,'采用所选建议').click({trial:true});
    const previewScore = await canvasScoreInk(markPreview);
    assertFitsScoreField(previewScore,'AI preview');
    await page.locator('.locate-mark').first().click();
    await page.locator('.proposal-location').waitFor();
    assert.equal(await markPreview.evaluate(canvas => canvas.height),fullHeight);
    assert.equal((await batchData(page, fileName)).pages[0].marks.length, 0);
    const choices = page.locator('.annotation-option');
    assert.equal(await choices.count(), 2);
    assert.equal(await choices.first().getByRole('checkbox').isChecked(), true);
    const optional = choices.filter({hasText:'可选词汇润色'}).getByRole('checkbox');
    assert.equal(await optional.isChecked(), true);
    await page.locator('.suggestion-pane').screenshot({path:resolve(output,'suggestions-preselected.png')});
    await optional.uncheck();
    await button(page, '采用所选建议').click();
    await close(page);
    assert.equal(await field(page, '本页得分').inputValue(), '22.5');
    const acceptedPage = (await batchData(page, fileName)).pages[0];
    assert.equal(acceptedPage.aid.scoreOrigin, 'teacher');
    assert.deepEqual(acceptedPage.scoreSpot, suggestedPoint);
    assert.equal(acceptedPage.approvedRevision, null);
    const screenScore = await canvasScoreInk(page.locator('canvas.paper-ink'));
    assertFitsScoreField(screenScore,'Adopted paper');
    assert.equal(await page.getByLabel(/已核对页码与正向/).count(), 0);
    await page.getByRole('button', {name: /^(仅确认本页|确认本页)$/}).last().click();
    await button(page, '导出整份作业').click();
    const download = page.waitForEvent('download');
    await button(page, '下载 PDF').click();
    const downloaded = await download;
    await downloaded.saveAs(resolve(output,'score-placement-synthetic.pdf'));
    const pdf = await PDFDocument.load(await readFile(await downloaded.path()));
    assert.equal(pdf.getPageCount(), 1);
    const exportedScore = pdfScoreInk(pdf);
    assertFitsScoreField(exportedScore,'Exported PDF');
    for (const edge of ['left','top','right','bottom']) {
      assert.ok(Math.abs(screenScore[edge]-exportedScore[edge]) < .004,'Screen/PDF score edge differs: '+edge);
      assert.ok(Math.abs(previewScore[edge]-exportedScore[edge]) < .004,'Preview/PDF score edge differs: '+edge);
    }
    await writeFile(resolve(output,'score-placement-pixels.json'),JSON.stringify({
      modelScore:23, teacherScore:22.5, suggestedPoint, previewScore, screenScore, exportedScore,
    },null,2));
    await page.reload();
    await activeBatch(page, 'Teacher-approved garden');
    const approved = await batchData(page, fileName);
    assert.equal(approved.setup.task.title, 'Teacher-approved garden');
    assert.equal(approved.pages[0].score, 22.5);
    assert.deepEqual(approved.pages[0].scoreSpot, suggestedPoint);
    assert.deepEqual(approved.pages[0].marks.map(mark => mark.excerpt), ['bring']);
    assert.equal(approved.pages[0].approvedRevision, approved.pages[0].revision);
    const template = approved.templateRuns[0];
    assert.equal(approved.templateRuns.length, 1);
    assert.equal(approved.runs.length, 1);
    assert.equal(template.inputScope, 'whole-page');
    assert.equal(template.maskCount, 1);
    assert.equal(approved.runs[0].inputScope, 'whole-page');
    assert.equal(approved.runs[0].maskCount, 1);
    assert.equal(approved.runs[0].setup.task.reviewGuidance, '只评学生续写；给定段首的措辞保持原样。');
    assert.equal(approved.runs[0].basis.contextRevision, confirmed.revision);
    assert.equal(approvedAnswer, referencePreview.masked);
    assert.equal(template.requestedModel, model);
    assert.equal(template.reasoningEffort, 'medium');
    assert.equal(approved.runs[0].reasoningEffort, 'medium');
    assert.equal(template.model, model);
    for (const run of [template, approved.runs[0]]) {
      assert.equal(run.usage.estimate.nanoUSD, 213300);
      assert.equal(run.usage.estimate.tier, 'Standard');
    }
    await showSuggestions(page);
    await page.getByText('模型批阅记录 · 1 轮', {exact:true}).click();
    await page.getByText(/第 1 轮 · gpt-6.2-sol · 已返回 · \$0\.0002133/).click();
    await page.getByText(/\$0\.0002133 · gpt-6.2-sol · Standard/).waitFor();
    const costHistory = page.locator('.run-history').filter({hasText:'模型批阅记录 · 1 轮'}).first();
    await costHistory.screenshot({path:resolve(output, 'cost-history.png')});
    await close(page);
    assert.equal(template.usage.input, 32);
    assert.equal(template.cropHash, transport.audit[0].imageSHA256);
    assert.equal(template.adoptedRevision, approved.setup.revision);
    assert.equal(template.draft.title, draft.title);
    assert.equal(template.adoptedSetup.value.task.title, 'Teacher-approved garden');
    assert.equal(template.draft.reviewGuidance, draft.reviewGuidance);
    assert.equal(template.adoptedSetup.value.task.reviewGuidance, confirmed.task.reviewGuidance);
    assert.equal(template.sourceHash, approved.id);
    assert.deepEqual(approved.setup.rubric, confirmed.rubric);
    assert.ok(template.promptVersion && template.instructions && template.id && template.inputHash);
    assert.equal(approved.runs[0].cropHash, jpegHash(approvedAnswer));
    assert.equal(approved.runs[0].decision.status, 'adopted');
    assert.equal(JSON.stringify(approved).includes(mockKey), false);
    await configure(page, model);
    // Drafting is reversible even when a previously saved teacher task and grade are present.
    await button(page, '题目与批阅要求').click();
    await openDraftPreview(page);
    await sendDraft(page, transport, {model, text: materials, image: false, result: draft});
    await importCandidate.waitFor();
    await button(page, '保留原来的要求').click();
    assert.equal(await field(page, '作业标题').inputValue(), 'Teacher-approved garden');
    await close(page);
    const preserved = await batchData(page, fileName);
    assert.equal(preserved.setup.task.title, 'Teacher-approved garden');
    assert.equal(preserved.pages[0].approvedRevision, preserved.pages[0].revision);
    assert.equal(preserved.templateRuns.at(-1).adoptedRevision, undefined);

    // A missing task, teacher-only prompt and failed request must leave the batch unconfirmed.
    const second = 'appendix-file';
    await upload(page, second, await practicePages([4,0,1]));
    await button(page, '填写题目与批阅要求').click();
    const source = field(page, '来源页');
    await openDraftPreview(page);
    await source.press('Home');
    await sendDraft(page, transport, {model, text: '原题待核', image: false, result: missing});
    await page.getByText(/题干待补/).first().waitFor();
    assert.equal((await batchData(page, second + '.pdf')).setup.confirmed, false);
    await close(page);
    await button(page, '填写题目与批阅要求').click();
    await openDraftPreview(page);
    await source.press('Home');
    await source.press('ArrowRight');
    await sendDraft(page, transport, {model, text: 'Index page', status: 429});
    await page.getByText(/限流|频率|稍后重试|频繁/).first().waitFor();
    assert.equal(await page.getByRole('dialog').innerText().then((s) => s.includes(mockKey)), false);
    assert.equal(await importCandidate.isVisible(), false);
    await close(page);
    await button(page, '填写题目与批阅要求').click();
    await openDraftPreview(page);
    await source.press('End');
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
      await button(page, '填写题目与批阅要求').click();
      await openDraftPreview(page);
      await source.press('End');
      pending = await sendDraft(page, transport, {model, text: materials, result: draft, delay: true});
      if (action === 'batch') {
        await close(page);
        await page.locator('.catalog-open').filter({hasText: '试批样卷'}).click();
        await button(page, '查看样卷的批阅要求').waitFor();
      } else {
        await configure(page, 'classroom-model-b', false, page.getByRole('dialog',{name:'题目与批阅要求'}));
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
    await button(page, '填写题目与批阅要求').click();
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
    await verifyWrongTaskOnTwoPages(page, transport, model);
    await verifyLegacyHistory(page, approved, transport, model, jpegHash(referencePreview.raw));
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
      await p.goto(root); await p.locator(".start-example").click();
      await button(p, '查看样卷的批阅要求').waitFor();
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
      await tools.tap();
      assert.equal(await button(paper, '下划线').getAttribute('aria-pressed'), 'true');
      await button(paper, '选择').tap();
      await tools.tap();
      assert.equal(await button(paper, '选择').getAttribute('aria-pressed'), 'true');
      await tools.tap();
      assert.equal(await paper.locator('.toolbar').isVisible(), false);
      await switchScreen(p, '我的作业');
      const library = p.locator('.desk-library');
      await noOverflow(p);
      if (width === 390) await p.screenshot({path: resolve(output, 'batch-directory-390.png')});
      for (const name of ['试批样卷','手写作文']) {
        assert.equal(await library.locator('.catalog-open').filter({hasText:name}).isVisible(), true);
      }
      // Reach settings with a keyboard and inspect an export on touch without connecting or paying.
      const connect = button(library, '设置');
      await activateByKeyboard(p, connect);
      await p.locator(".advanced-settings > summary").click();
      await field(p, 'Api Key').waitFor();
      assert.equal(await field(p, '推理强度').inputValue(), 'medium');
      await noOverflow(p);
      await p.keyboard.press('Escape');
      await button(library, '导出作业').tap();
      assert.equal(await button(p,'下载 PDF').isEnabled(), false);
      await close(p);
      await library.locator('.catalog-open').filter({hasText:'手写作文'}).tap();
      await activeBatch(p, '手写作文');
      await p.locator('main[data-screen="paper"] .paper').waitFor();
      await switchScreen(p,'我的作业');
      await library.locator('.catalog-open').filter({hasText:'试批样卷'}).tap();
      await activeBatch(p,'试批样卷');
      await switchScreen(p,'页码','keyboard');
      const fourth = p.getByRole('button',{name:/^第 4 页，/});
      await fourth.tap();
      await p.locator('main[data-screen="paper"] .paper').waitFor();
      assert.match(await p.locator('.sheet-index').innerText(),/04/);
      await switchScreen(p,'批阅');
      assert.equal(await field(p,'本页得分').inputValue(), '');
      await switchScreen(p, '卷面');
      await switchScreen(p, '我的作业');
      await upload(p, 'Writing practice', await practicePages([1]), width === 320 ? 'keyboard' : 'tap');
      await p.locator('main[data-screen="paper"] .paper-next').waitFor();
      // A success toast after importing must leave the bottom-right touch target accessible.
      await switchScreen(p,'批阅');
      await switchScreen(p,'卷面');
      await button(p, '填写题目与批阅要求').click();
      await button(p,'让 AI 帮我填写').click();
      await p.getByRole('region', {name:'起草材料预览'}).waitFor();
      await noOverflow(p);
      await p.screenshot({path:resolve(output, 'assistant-' + width + '.png')});
      if (width === 390) {
        await field(p, '教师资料').fill(materials);
        await configure(p, model, true, p.getByRole('dialog',{name:'题目与批阅要求'}), 'xhigh','fast');
        await draftSend(p).waitFor();
        assert.equal(await field(p, '教师资料').inputValue(), materials);
        assert.equal(await p.getByRole('checkbox',{name:/同意发送给 OpenAI/}).count(), 0);
        assert.equal(mock.audit.length, 0);
        await p.locator('.request-settings > summary').click();
        await p.locator('.request-settings > span').filter({hasText:/模型 .* · 推理强度 .* · 服务速度 快速/}).waitFor();
        await sendDraft(p, mock, {model, effort:'xhigh', speed:'fast', servedTier:'fast', text: materials, result: draft});
        await button(p, '使用这份草案').click();
        await field(p, '作业标题').fill('Teacher-approved garden');
        await button(p, '确认批阅要求').click();
        await button(p, '请 AI 先批').click();
        const pageImage = p.getByAltText('将发送的整页 JPEG');
        await pageImage.waitFor();
        await pageImage.evaluate((el) => el.decode());
        await noOverflow(p);
        await p.screenshot({path:resolve(output, 'approved-whole-page-390.png')});
        await p.locator('.request-settings > summary').click();
        await p.locator('.request-settings > span').filter({hasText:/模型 .* · 推理强度 .* · 服务速度 快速/}).waitFor();
        const drafted = await batchData(p,'Writing practice.pdf');
        const template = drafted.templateRuns.at(-1);
        assert.equal(template.reasoningEffort,'xhigh');
        assert.equal(template.serviceSpeed,'fast');
        assert.equal(template.usage.serviceTier,'fast');
        assert.equal(template.usage.estimate.nanoUSD,426600);
        const setup = drafted.setup;
        const onlyScore = {...gradeResult(setup), corrections:[], scoreLocation:practiceScoreField};
        const pending = mock.expect({format:gradeFormat, model, effort:'xhigh', speed:'fast', servedTier:'default', image:await pageImage.getAttribute('src'), result:onlyScore});
        await button(p, '批阅 1 页').click();
        await pending.arrived;
        await showTranscript(p);
        const run = (await batchData(p,'Writing practice.pdf')).runs.at(-1);
        assert.equal(run.reasoningEffort,'xhigh');
        assert.equal(run.serviceSpeed,'fast');
        assert.equal(run.usage.serviceTier,'default');
        assert.equal(run.usage.estimate.nanoUSD,213300,'The receipt supplies the price tier even when the request asked for Fast');
        const summary = p.getByText('模型批阅记录 · 1 轮',{exact:true});
        const history = p.locator('.run-history').filter({has:summary});
        await summary.click();
        await history.locator('summary').filter({hasText:/第 1 轮/}).click();
        for (const [label,value] of [['请求速度档','快速'],['回包服务档','Standard']]) {
          const row = history.getByText(label,{exact:true}).locator('xpath=following-sibling::dd[1]');
          await row.waitFor();
          assert.equal(await row.textContent(),value);
        }
        await summary.click();
        assert.equal(await p.locator('.annotation-option').count(),0);
        const scoreOnlyPreview = p.locator('canvas[aria-label="卷面批注预览"]');
        await scoreOnlyPreview.waitFor();
        await button(p,'采用所选建议').click({trial:true});
        assertFitsScoreField(await canvasScoreInk(scoreOnlyPreview),'Score-only preview');
        await scorePosition(p).uncheck();
        await button(p, '采用所选建议').click();
        await close(p);
        await switchScreen(p, '批阅');
        assert.equal(await field(p, '本页得分').inputValue(), '23');
        assert.equal((await batchData(p,'Writing practice.pdf')).pages[0].scoreSpot,null);
        await noOverflow(p);
        await p.screenshot({path:resolve(output, 'teacher-review-390.png')});
        assert.equal(await p.getByLabel(/已核对页码与正向/).count(), 0);
        await button(p, /^(仅确认本页|确认本页)$/).last().click();
        await switchScreen(p,'我的作业','keyboard');
        await activateByKeyboard(p, button(library, '导出作业'));
        const done = p.waitForEvent('download');
        await button(p, '下载 PDF').click();
        const download = await done;
        assert.equal(await download.failure(), null);
        assert.equal(pdfScoreInk(await PDFDocument.load(await readFile(await download.path()))),null);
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
  const saved = () => page.getByText('已保存到本机', {exact:true}).waitFor();
  const mode = () => page.getByRole('checkbox', {name:'启用评分'});
  const current = () => batchData(page, fileName);
  const confirmPage = async () => {
    assert.equal(await page.getByLabel(/已核对页码与正向/).count(), 0);
    await button(page, /^(仅确认本页|确认本页)$/).last().click();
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
  const approvePage = async (options) => {
    const img = page.getByAltText('将发送的整页 JPEG');
    await img.evaluate((el) => el.decode());
    assert.equal(await page.getByRole('checkbox', {name:/授权.*OpenAI/}).count(), 0);
    const pending = transport.expect({model, effort:'max', speed:'ultrafast', image:await img.getAttribute('src'), ...options});
    await gradeSend.click();
    await pending.arrived;
    return pending;
  };
  try {
    await page.goto(root); await page.locator(".start-example").click();
    await button(page, '查看样卷的批阅要求').waitFor();
    await configure(page, model);
    await upload(page, 'Feedback only', await practicePages([1]));
    await button(page, '填写题目与批阅要求').click();
    assert.equal(await mode().isChecked(), true);
    await mode().uncheck();
    assert.equal(await field(page, '作业满分').count(), 0);
    await openDraftPreview(page);
    await sendDraft(page, transport, {
      model, format:'batch_task_only', result:{title:'Teacher-approved garden', prompt:'Describe a garden.', reviewGuidance:'Comment on student writing.',
        uncertainties:[]},
    });
    await button(page, '使用这份草案').click();
    await button(page, '确认批阅要求').click();
    assert.equal(transport.audit.at(-1).effort, 'medium');
    // The next explicit review uses the newly selected effort.
    await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
    const effort = field(page, '推理强度');
    assert.equal(await effort.inputValue(), 'medium');
    assert.deepEqual(await effort.locator('option').evaluateAll(options => options.map(o => o.value)), ['low','medium','high','xhigh','max']);
    await effort.selectOption('max');
    await field(page,'服务速度').selectOption('ultrafast');
    await button(page, '启用连接').click();
    await button(page, '请 AI 先批').click();
    await approvePage({format:'essay_feedback',status:400,rejectedParam:'service_tier'});
    await page.getByText(/OpenAI HTTP 400.*超快/).first().waitFor();
    const denied = (await current()).runs.at(-1);
    assert.equal(denied.status,'failed');
    assert.equal(denied.reasoningEffort,'max');
    assert.equal(denied.serviceSpeed,'ultrafast');
    assert.equal(denied.usage,null);
    assert.equal(transport.audit.length,2, 'A rejected speed must not retry at a different tier or effort');
    await close(page);
    await button(page, '请 AI 先批').click();
    await approvePage({format:'essay_feedback', invalidOutput:true});
    await page.getByText(/模型返回的结构化结果不完整/).first().waitFor();
    const failures = (await current()).runs;
    assert.equal(failures.length, 2);
    assert.equal(failures[0].usage, null);
    assert.equal(failures[1].status, 'failed');
    assert.equal(failures[1].usage.estimate.nanoUSD, 213300);
    await close(page);
    await button(page, '请 AI 先批').click();
    const response = gradeResult({rubric:[]});
    // An off-contract score may not enter the saved result, even from an otherwise usable response.
    response.breakdown = [{id:'unrequested', points:99, reason:'Ignore this score.'}];
    response.scoreLocation = practiceScoreField;
    await approvePage({format:'essay_feedback', result:response});
    await showTranscript(page);
    assert.equal(await page.getByRole('checkbox', {name:'采用分数'}).count(), 0);
    const markChoice = page.locator('.annotation-option input');
    await markChoice.waitFor();
    assert.equal(await markChoice.isChecked(), true);
    assert.equal(await page.getByLabel('采用这段作答文字', {exact:true}).isChecked(), true);
    const before = await current();
    assert.equal(before.runs.at(-1).maximum, null);
    assert.equal(before.runs.at(-1).reasoningEffort,'max');
    assert.equal(before.runs.at(-1).result.grade, null);
    assert.equal(before.runs.at(-1).result.scoreSpot, null);
    assert.equal(before.pages[0].scoreSpot,null);
    assert.equal(await scorePosition(page).count(),0);
    assert.equal(before.pages[0].marks.length, 0);
    await button(page, '采用所选建议').click();
    await close(page);
    assert.equal(await field(page, '本页得分').count(), 0);
    assert.equal(await button(page, '标分').count(), 0);
    await confirmPage();
    await button(page, '导出整份作业').click();
    assert.equal(await button(page, '仅导出红笔').isEnabled(), true);
    const baselineInk = await downloadInk('下载 PDF');
    await button(page, '导出整份作业').click();
    assert.equal(await page.getByRole('dialog').getByRole('checkbox').count(), 0);
    assert.deepEqual(await downloadInk('仅导出红笔'), baselineInk);
    await page.reload();
    await button(page, '导出整份作业').waitFor();
    await page.locator('.paper-loading').waitFor({state:'detached'});
    const first = await current();
    assert.equal(first.setup.scoringEnabled, false);
    assert.equal(first.pages[0].score, null);
    assert.deepEqual(first.runs.map(r => r.usage?.estimate?.nanoUSD ?? null), [null, 213300, 213300]);
    await showSuggestions(page);
    await page.getByText('模型批阅记录 · 3 轮', {exact:true}).click();
    await page.getByText(/本页已知费用小计.*\$0\.0004266.*2 \/ 3 轮/).waitFor();
    await close(page);
    assert.equal(first.pages[0].marks.length, 1);
    assert.equal(first.pages[0].aid.transcript, response.transcript);
    await page.screenshot({path:resolve(output,'feedback-only-confirmed.png')});

    await page.locator('.catalog-open').filter({hasText:'试批样卷'}).click();
    await page.locator('.batch-heading h2').getByText('试批样卷', {exact:true}).waitFor();
    await button(page, '题目与批阅要求').click();
    assert.equal(await mode().isChecked(), true);
    await close(page);
    await page.locator('.catalog-open').filter({hasText:'Teacher-approved garden'}).click();
    await button(page, '导出整份作业').waitFor();
    assert.equal(await field(page, '本页得分').count(), 0);
    await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
    assert.equal(await field(page, 'Api Key').inputValue(), '');
    assert.equal(await field(page, 'OpenAI 模型 ID').inputValue(), model);
    assert.equal(await effort.inputValue(), 'max');
    assert.equal(await field(page,'服务速度').inputValue(), 'ultrafast');
    await field(page, 'Api Key').fill(mockKey);
    await button(page, '启用连接').click();
    await button(page, '题目与批阅要求').click();
    await mode().check();
    await button(page, '使用练习用 25 分细则').click();
    await button(page, '确认批阅要求').click();
    await field(page, '本页得分').fill('16');
    await saved();
    const manual = await current();
    assert.equal(manual.pages[0].score,16);
    assert.equal(manual.pages[0].scoreSpot,null);
    await button(page, '请 AI 先批').click();
    const placementOnly = {...gradeResult(manual.setup), corrections:[], scoreLocation:practiceScoreField};
    await approvePage({format:gradeFormat, maximum:25, result:placementOnly});
    const place = scorePosition(page);
    assert.equal(await place.isChecked(),true);
    assert.equal(await page.getByRole('checkbox',{name:/^采用分数/}).isDisabled(),true);
    await button(page,'采用所选建议').click({trial:true});
    const scorePreview = page.getByLabel('卷面批注预览',{exact:true});
    assertFitsScoreField(await canvasScoreInk(scorePreview),'Existing teacher score preview');
    const previewPNG = await scorePreview.evaluate(canvas => {
      const crop = document.createElement('canvas');
      crop.width = Math.ceil(canvas.width*.24);
      crop.height = Math.ceil(canvas.height*.09);
      crop.getContext('2d').drawImage(canvas,-canvas.width*.73,-canvas.height*.014);
      return crop.toDataURL('image/png').split(',')[1];
    });
    await writeFile(resolve(output,'teacher-score-position-preview.png'),Buffer.from(previewPNG,'base64'));
    assert.equal((await current()).pages[0].scoreSpot,null);
    await place.uncheck();
    assert.equal(await button(page,'采用所选建议').isDisabled(),true);
    await place.check();
    await button(page,'采用所选建议').click();
    await close(page);
    const positioned = (await current()).pages[0];
    assert.equal(positioned.score,manual.pages[0].score);
    assert.equal(positioned.aid.scoreOrigin,manual.pages[0].aid.scoreOrigin);
    assert.deepEqual(positioned.aid.criterionScores,manual.pages[0].aid.criterionScores);
    assert.deepEqual(positioned.marks,manual.pages[0].marks);
    assert.equal(positioned.approvedRevision,null);
    assert.ok(positioned.scoreSpot);
    assertFitsScoreField(await canvasScoreInk(page.locator('.paper-ink')),'Position-only adoption');
    await button(page, '标分').click();
    await page.locator('.paper').click({position:{x:80,y:75}});
    await saved();
    const scored = await current();
    assert.ok(scored.pages[0].scoreSpot);
    assert.notDeepEqual(scored.pages[0].scoreSpot,positioned.scoreSpot);
    await button(page, '请 AI 先批').click();
    await approvePage({format:gradeFormat, maximum:25, result:{...gradeResult(scored.setup),scoreLocation:practiceScoreField}});
    await showTranscript(page);
    assert.equal(await page.getByRole('checkbox',{name:/^采用分数/}).isDisabled(),true);
    assert.equal(await scorePosition(page).count(),0);
    for (const choice of await page.locator('.annotation-option input:checked:enabled').all()) await choice.uncheck();
    assert.equal(await page.locator('.suggestion-pane summary').filter({hasText:'扫描质量'}).count(), 0);
    assert.equal(await page.getByRole('checkbox',{name:/验页提醒/}).count(),0);
    await button(page,'保留我的批阅').click();
    await close(page);
    const rerun = (await current()).pages[0];
    assert.equal(rerun.score,16);
    assert.deepEqual(rerun.scoreSpot,scored.pages[0].scoreSpot);
    await button(page, '请 AI 先批').click();
    const late = await approvePage({format:gradeFormat, maximum:25, delay:true});
    await close(page);
    await button(page, '题目与批阅要求').click();
    await mode().uncheck();
    await button(page, '确认批阅要求').click();
    late.release();
    await saved();
    await showSuggestions(page);
    await page.locator('.decision-note > summary').click();
    await field(page, '备注或退回理由').fill('已核对原页批注。');
    await button(page, '保留我的批阅').click();
    await close(page);
    await confirmPage();
    await button(page, '导出整份作业').click();
    assert.deepEqual(await downloadInk('下载 PDF'), baselineInk);
    const after = await current();
    assert.equal(after.runs.at(-1).status, 'cancelled');
    assert.equal(after.runs.at(-1).result, null);
    assert.equal(after.pages[0].score, 16);
    assert.deepEqual(after.pages[0].scoreSpot, scored.pages[0].scoreSpot);
    assert.deepEqual(after.pages[0].marks, first.pages[0].marks);
    await page.reload();
    await button(page, '题目与批阅要求').click();
    assert.equal(await mode().isChecked(), false);
    await mode().check();
    await button(page, '确认批阅要求').click();
    assert.equal(await field(page, '本页得分').inputValue(), '16');
    assert.equal(await page.getByLabel(/已核对页码与正向/).count(), 0);
    transport.assertClean();
  } finally {
    await ctx.close();
  }
}

export {batchData, configure, draft, gradeResult, inspectTemplateMask, materials, mockTransport, practicePages, upload};
