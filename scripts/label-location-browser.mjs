import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {PDFDocument} from 'pdf-lib';
import {batchData, configure, mockTransport, practicePages, upload} from './template-browser.mjs';
import {assertLabelInk, assertSameLabelInk, canvasLabelInk, labelFixture, pdfLabelInk} from './label-pixels.mjs';

const model = 'gpt-6.2-sol';
const prompt = 'Continue A Place to Learn using the printed openings “On Friday, the rain finally stopped.” and “When I came back on Monday, the small things looked different.”';
const button = (page, name) => page.getByRole('button', {name, exact:true});
const field = (page, name) => page.getByLabel(name, {exact:true});
const saved = page => page.getByText('本机工作台', {exact:true}).waitFor();

async function legacyCopy(page, batchId) {
  // A pre-placement saved annotation has a source box, but no labelLocation property.
  await page.evaluate(async id => {
    const db = await new Promise((resolve,reject) => {
      const open = indexedDB.open('essay-grader-v1');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      await new Promise((resolve,reject) => {
        const tx = db.transaction('batches', 'readwrite');
        const store = tx.objectStore('batches');
        const req = store.get(id);
        req.onsuccess = () => {
          const batch = req.result;
          delete batch.pages[0].marks[0].labelLocation;
          store.put(batch, id);
        };
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  },batchId);
}

async function setLayout(page, expected, next) {
  await button(page, '网站设置').click();
  const select = page.getByRole('combobox',{name:'改词排版',exact:true});
  assert.equal(await select.inputValue(),expected);
  if (next !== expected) await select.selectOption(next);
  await button(page,'关闭').click();
}

async function assertHistoryMode(page,mode) {
  const history = page.locator('.run-history');
  const summary = history.getByText('模型批阅记录 · 1 轮',{exact:true});
  await summary.click();
  const row = history.locator('summary').filter({hasText:/第 1 轮/});
  if (!await row.evaluate(el => el.parentElement.open)) await row.click();
  await history.getByText(mode === 'ai' ? 'AI 排版（位置和字号）' : '前端排版',{exact:true}).waitFor();
  await summary.click();
}

// Render through the real viewer and writer. Expected positions are measured on the public
// synthetic page independently of the application layout, including both outer margins.
export async function verifyLabelLocations({browser,origin,root,output}) {
  const imageHashes = new Set();
  const measurements = {};
  const sample = await practicePages([1]);
  const sides = {above:'原词上方',below:'原词下方','left-margin':'同一行左页边','right-margin':'同一行右页边'};
  for (const scenario of [...Object.keys(sides),'small','tooBig','invalid','null','missing','frontend']) {
    const ctx = await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:960}});
    const transport = await mockTransport(ctx, origin);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    try {
      const title = 'Pen placement';
      const fileName = title + '.pdf';
      await page.goto(root);
      await button(page, '查看固定任务草案').waitFor();
      await configure(page, model);
      const layoutMode = scenario === 'frontend' ? 'frontend' : 'ai';
      await setLayout(page,'frontend',layoutMode);
      await upload(page, title, sample);
      await button(page, '设置任务与模板').click();
      await page.getByRole('checkbox', {name:'启用评分'}).uncheck();
      await field(page, '题名').fill('A Place to Learn');
      await field(page, '完整题干').fill(prompt);
      await button(page, '确认任务与模板').click();
      await button(page, '查看待发送整页').click();
      const image = page.getByAltText('将发送的整页 JPEG');
      await image.evaluate(el => el.decode());
      const correction = {
        line:1, source:'student', certain:true, edit:labelFixture.edit ?? 'replace', gapX:null,
        quote:labelFixture.quote, substitution:labelFixture.substitution, context:labelFixture.context,
        reason:labelFixture.reason, ...labelFixture.source,
      };
      if (scenario !== 'missing') {
        correction.labelLocation = scenario === 'frontend' ? labelFixture.below :
          scenario === 'small' ? {...labelFixture.above,fontSize:labelFixture.fontSizes.small} :
          scenario === 'above' ? {...labelFixture.above,fontSize:labelFixture.fontSizes.large} :
          scenario === 'tooBig' ? {...labelFixture.above,fontSize:labelFixture.fontSizes.tooBig} : labelFixture[scenario] ?? null;
      }
      const pending = transport.expect({
        format:'essay_feedback', model, layoutMode, image:await image.getAttribute('src'), result:{
          legible:true, taskMatch:'match', taskEvidence:'School garden continuation and both printed openings.',
          transcript:labelFixture.transcript, corrections:[correction], uncertainties:[],
        },
      });
      await button(page, '批阅 1 页').click();
      await pending.arrived;
      const preview = page.getByLabel('原位批注预览', {exact:true});
      const option = page.locator('.annotation-option');
      const apply = button(page, '采用所选项');
      await apply.click({trial:true});
      assert.ok((await option.innerText()).includes(labelFixture.quote));
      assert.ok((await option.innerText()).includes(labelFixture.reason));
      const before = await batchData(page,fileName);
      assert.equal(before.pages[0].marks.length, 0);
      const run = before.runs.at(-1);
      assert.equal(run.proofLayout,layoutMode);
      const suggested = run.result.ink[0].mark;
      if (scenario === 'above' || scenario === 'frontend') {
        await assertHistoryMode(page,layoutMode);
      }
      assert.equal(suggested.label, labelFixture.substitution);
      const where = scenario === 'frontend' ? 'legacy' : scenario === 'small' ? 'above' :
        Object.hasOwn(sides,scenario) ? scenario : 'symbol';
      assert.equal(Object.hasOwn(suggested,'labelLocation'),layoutMode === 'ai');
      if (Object.hasOwn(sides,where)) {
        assert.equal(suggested.labelLocation.side,where);
        assert.equal(suggested.labelLocation.fontSize,correction.labelLocation.fontSize);
      } else if (scenario === 'null' || scenario === 'missing') {
        assert.equal(suggested.labelLocation,null);
      }
      const previewInk = await canvasLabelInk(preview);
      assertLabelInk(previewInk,where,'Proposal preview · '+scenario);
      const hint = await option.locator('.placement-hint').innerText();
      if (where === 'symbol') assert.match(hint,/纸面仅画记号/);
      else if (where !== 'legacy') assert.ok(hint.includes(sides[where]));
      if (scenario === 'above') {
        const choice = option.getByRole('checkbox');
        await choice.uncheck();
        await page.waitForFunction(() => {
          const c = document.querySelector('.assist-proposal-preview canvas');
          if (!c) return false;
          const pixels = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
          for (let i=0; i<pixels.length; i+=4)
            if (pixels[i] > pixels[i+1]+50 && pixels[i] > pixels[i+2]+35) return false;
          return true;
        });
        assertLabelInk(await canvasLabelInk(preview),'empty','Deselected word');
        assert.match(await option.locator('.placement-hint').innerText(),/模型建议.*未在当前预览中核对/);
        await choice.check();
        await apply.click({trial:true});
      }
      await preview.screenshot({path:resolve(output,'correction-'+scenario+'-preview.png')});
      if (scenario === 'invalid')
        await option.screenshot({path:resolve(output,'correction-unsafe-side-note.png')});
      await apply.click();
      await button(page,'关闭').click();
      await saved(page);
      const adopted = await batchData(page,fileName);
      assert.equal(adopted.pages[0].marks.length,1);
      assert.deepEqual(adopted.pages[0].marks[0],suggested);
      const paper = page.locator('.paper[data-ready="true"] .paper-ink');
      await page.locator('.mark-card').getByText(hint, {exact:true}).waitFor();
      const screenInk = await canvasLabelInk(paper);
      assertLabelInk(screenInk,where,'Adopted page · '+scenario);
      await button(page,'确认本页').last().click();
      await button(page,'导出已确认批次').click();
      const download = page.waitForEvent('download');
      await button(page,'下载 PDF').click();
      const file = await download;
      const pdf = await PDFDocument.load(await readFile(await file.path()));
      assert.equal(pdf.getPageCount(),1);
      const exportedInk = pdfLabelInk(pdf);
      assertLabelInk(exportedInk,where,'Exported PDF · '+scenario);
      assertSameLabelInk(previewInk,screenInk,'Preview vs. paper · '+scenario);
      assertSameLabelInk(screenInk,exportedInk,'Paper vs. PDF · '+scenario);
      measurements[scenario] = {hint,previewInk,screenInk,exportedInk};
      if (scenario === 'above' || scenario === 'below' || scenario === 'frontend' || scenario === 'small') {
        await file.saveAs(resolve(output,'correction-'+scenario+'.pdf'));
        // A future preference change cannot reflow this page's saved teacher decision.
        await setLayout(page,layoutMode,layoutMode === 'ai' ? 'frontend' : 'ai');
        await page.reload();
        assertSameLabelInk(screenInk,await canvasLabelInk(paper),'Reloaded page · '+scenario);
        await page.locator('.mark-card').getByText(hint,{exact:true}).waitFor();
        if (scenario === 'above' || scenario === 'frontend') {
          await button(page, 'AI 助手').click();
          await assertHistoryMode(page,layoutMode);
          await button(page, '关闭').click();
        }
      }
      if (scenario === 'above') {
        await legacyCopy(page,adopted.id);
        await page.reload();
        const legacy = (await batchData(page,fileName)).pages[0].marks[0];
        assert.equal(Object.hasOwn(legacy,'labelLocation'),false);
        measurements.legacy = await canvasLabelInk(paper);
        assertLabelInk(measurements.legacy,'legacy','Pre-placement saved word');
      }
      assert.equal(transport.audit.length,1);
      imageHashes.add(transport.audit[0].imageSHA256);
      transport.assertClean();
    } finally { await ctx.close(); }
  }
  for (const surface of ['previewInk','screenInk','exportedInk']) {
    const small = measurements.small[surface].lettering, large = measurements.above[surface].lettering;
    const factor = (large.bottom-large.top)/(small.bottom-small.top);
    assert.ok(factor > 1.35 && factor < 2.3, surface+' must respect the 14 vs. 8 pt size on the same word and rectangle (observed height ratio '+factor+')');
  }
  assert.equal(imageHashes.size,1,'Every proposal must see the same approved public synthetic page');
  await writeFile(resolve(output,'correction-location-pixels.json'),
    JSON.stringify({imageSHA256:[...imageHashes][0],measurements},null,2));
}
