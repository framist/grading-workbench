import { showSuggestions, showEditor } from './desk-layout.mjs';
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {PDFDocument} from 'pdf-lib';
import {batchData, configure, mockTransport, practicePages, upload} from './template-browser.mjs';
import {assertLabelInk, assertSameLabelInk, canvasInkOverDark, canvasLabelInk, labelFixture, pdfLabelInk, verifyCenteredGlyph} from './label-pixels.mjs';

const model = 'gpt-6.2-sol';
const prompt = 'Continue A Place to Learn using the printed openings “On Friday, the rain finally stopped.” and “When I came back on Monday, the small things looked different.”';
const button = (page, name) => page.getByRole('button', {name, exact:true});
const field = (page, name) => page.getByLabel(name, {exact:true});
const saved = page => page.getByText('已保存到本机', {exact:true}).waitFor();
// A synthetic privacy redaction covers the offered label rectangle, while leaving its source word visible.
const labelMask = {left:.74,top:.66,right:.82,bottom:.68};
async function maskLabel(page,image) {
  const original=await image.getAttribute('src');
  await page.getByText('遮挡身份信息（可选）',{exact:true}).click();
  for (const [i,side] of ['左','上','右','下'].entries())
    await field(page,'遮挡'+side+'边界 (%)').fill(String(Math.round(Object.values(labelMask)[i]*100)));
  await button(page,'添加遮挡').click();
  await page.waitForFunction(src => [...document.images].some(img => img.alt==='将发送的整页 JPEG' && img.complete && img.src!==src),original);
  await image.evaluate(el=>el.decode());
}

// The model chose the same text centre for two different original words.
// Check each word separately and together, including the complete persisted and exported result.
async function verifyOverlappingLabels(page,fileName,output) {
  const preview=page.getByLabel('卷面批注预览',{exact:true}), apply=button(page,'采用所选建议');
  const option=word=>page.locator('.annotation-option').filter({hasText:word});
  await apply.click({trial:true});
  const together=await canvasLabelInk(preview), bothGlyphs=(await canvasLabelInk(preview,'lower')).lettering;
  assert.ok(bothGlyphs?.count>40);
  const inks=[];
  for (const word of ['bring','three']) {
    const box=option(word).getByRole('checkbox');
    await box.uncheck();
    await apply.click({trial:true});
    const single=(await canvasLabelInk(preview,'lower')).lettering;
    assert.ok(single && single.count<bothGlyphs.count,'Both suggestions must supply distinct ink at the nominated centre');
    inks.push(single);
    await box.check();
    await apply.click({trial:true});
  }
  for (const box of inks) {
    const cx=(box.left+box.right)/2, cy=(box.top+box.bottom)/2, dest=labelFixture.above;
    assert.ok(Math.abs(cx-(dest.left+dest.right)/2)<2/together.width && Math.abs(cy-(dest.top+dest.bottom)/2)<2/together.height,
      'A neighbouring model label must not relocate this word');
  }
  const before=await batchData(page,fileName);
  assert.equal(before.runs.length,1);
  assert.equal(before.pages[0].marks.length,0);
  await apply.click();
  await showEditor(page);
  await saved(page);
  const adopted=await batchData(page,fileName);
  assert.deepEqual(adopted.runs[0].result,before.runs[0].result);
  assert.equal(adopted.runs[0].decision.status,'adopted');
  assert.equal(adopted.pages[0].score,before.pages[0].score);
  assert.deepEqual(adopted.pages[0].marks,before.runs[0].result.ink.map(s=>s.mark));
  assert.deepEqual(adopted.pages[1],before.pages[1]);
  const paper=page.locator('.paper[data-ready="true"] .paper-ink');
  assertSameLabelInk(together,await canvasLabelInk(paper),'Two approved overlapping words');
  const screen=await canvasLabelInk(paper);
  await setLayout(page,'ai','frontend');
  await page.reload();
  const bring = page.locator('.mark-card').filter({hasText:'bring'});
  await bring.locator('.mark-title').click();
  await bring.getByText(/8 磅/).waitFor();
  await bring.locator('.mark-title').click();
  assert.equal((await canvasLabelInk(paper)).redHash,screen.redHash,'A new preference cannot change saved AI positions');
  assert.deepEqual((await batchData(page,fileName)).runs,adopted.runs);
  await paper.screenshot({path:resolve(output,'correction-overlap-ink.png')});
  await button(page,/^(仅确认本页|确认本页)$/).last().click();
  await page.getByRole('button',{name:/^第 2 页，/}).click();
  await page.locator('.paper[data-ready="true"]').waitFor();
  await button(page,'我自己批').click();
  await button(page,/^(仅确认本页|确认本页)$/).last().click();
  let annotated;
  for (const [action,name] of [['下载 PDF','annotated'],['仅导出红笔','ink-only']]) {
    await button(page,'导出整份作业').click();
    const download=page.waitForEvent('download');
    await button(page,action).click();
    const file=await download;
    await file.saveAs(resolve(output,'correction-overlap-'+name+'.pdf'));
    const pdf=await PDFDocument.load(await readFile(await file.path()));
    assert.equal(pdf.getPageCount(),2);
    assert.equal(pdfLabelInk(pdf,1).total,0,'Ink from the selected page must not carry over to the next sheet');
    const rendered=pdfLabelInk(pdf);
    assertSameLabelInk(screen,rendered,action+' retains the overlapping labels');
    if (annotated) assert.equal(rendered.redHash,annotated,'Both PDFs must contain the identical ink layer');
    annotated=rendered.redHash;
  }
  return {sourcePage:1,labels:inks,pdfInkSHA256:annotated};
}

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
  await button(page, '设置').click();
  await page.locator('.advanced-settings > summary').click();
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
  await history.getByText((mode === 'ai' ? '由 AI 指定位置和字号' : '就近自动排版') + ' · 8–18 pt',{exact:true}).waitFor();
  await summary.click();
}

// Render through the real viewer and writer. Expected positions are measured on the public
// synthetic page independently of the application layout, including both outer margins.
export async function verifyLabelLocations({browser,origin,root,output}) {
  const imageHashes = new Set();
  const measurements = {};
  const sample = await practicePages([1]);
  const sides = {inline:'原词所在行',above:'原词上方',below:'原词下方','left-margin':'左页边','right-margin':'右页边'};
  for (const scenario of ['mixed',...Object.keys(sides),'small','tooBig','invalid','null','missing','unanchored','masked','outside','frontend']) {
    const ctx = await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:960}});
    const transport = await mockTransport(ctx, origin);
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    try {
      const title = 'Pen placement';
      const fileName = title + '.pdf';
      await page.goto(root); await page.locator(".start-example").click();
      await button(page, '查看样卷的批阅要求').waitFor();
      await configure(page, model);
      const layoutMode = scenario === 'frontend' ? 'frontend' : 'ai';
      await setLayout(page,'ai',layoutMode);
      await upload(page, title, scenario==='mixed' ? await practicePages([1,2]) : sample);
      await button(page, '填写题目与批阅要求').click();
      await page.getByRole('checkbox', {name:'启用评分'}).uncheck();
      await field(page, '作业标题').fill('A Place to Learn');
      await field(page, '题目原文').fill(prompt);
      await button(page, '确认批阅要求').click();
      await button(page, '请 AI 先批').click();
      const image = page.getByAltText('将发送的整页 JPEG');
      await image.evaluate(el => el.decode());
      if (scenario==='masked') await maskLabel(page,image);
      const correction = {
        line:scenario==='mixed'?2:1, source:'student', certain:true, edit:labelFixture.edit ?? 'replace', gapX:null,
        quote:labelFixture.quote, substitution:labelFixture.substitution, context:labelFixture.context,
        reason:labelFixture.reason, ...(scenario==='unanchored' ? {left:.026,top:.685,right:.062,bottom:.697} : labelFixture.source),
      };
      if (scenario !== 'missing') {
        correction.labelLocation = scenario === 'frontend' ? labelFixture.below :
          scenario==='outside' ? {...labelFixture.above,left:-.01} :
          scenario === 'small' ? {...labelFixture.above,fontSize:labelFixture.fontSizes.small} :
          scenario === 'above' || scenario === 'mixed' || scenario==='masked' || scenario==='unanchored' ? {...labelFixture.above,fontSize:labelFixture.fontSizes.large} :
          scenario === 'tooBig' ? {...labelFixture.above,fontSize:labelFixture.fontSizes.tooBig} : labelFixture[scenario] ?? null;
      }
      const bring = {line:1,source:'student',certain:true,edit:'replace',gapX:null,quote:'bring',substitution:'brought',
        context:'Everyone bring a bottle',reason:'Match the surrounding narrative tense.',
        left:.32,top:.465,right:.402,bottom:.489,labelLocation:labelFixture.above};
      const mixed=scenario==='mixed';
      const pending = transport.expect({
        format:'essay_feedback', model, layoutMode, image:await image.getAttribute('src'), result:{
          legible:true, taskMatch:'match', taskEvidence:'School garden continuation and both printed openings.',
          transcript:(mixed?'dry. Everyone bring a bottle to water them. I kept\n':'')+labelFixture.transcript,
          corrections:mixed?[bring,correction]:[correction], uncertainties:[],
        },
      });
      await button(page, '批阅 1 页').click();
      await pending.arrived;
      if (mixed) {
        measurements.overlap=await verifyOverlappingLabels(page,fileName,output);
        assert.equal(transport.audit.length,1,'Rendering, refresh and export send no additional requests');
        transport.assertClean();
        continue;
      }
      const preview = page.getByLabel('卷面批注预览', {exact:true});
      const option = page.locator('.annotation-option');
      const apply = button(page, '采用所选建议');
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
        Object.hasOwn(sides,scenario) ? scenario : ['tooBig','invalid'].includes(scenario) ? 'direct' : 'empty';
      assert.equal(Object.hasOwn(suggested,'labelLocation'),layoutMode === 'ai');
      if (Object.hasOwn(sides,where)) {
        assert.equal(suggested.labelLocation.side,where);
        assert.equal(suggested.labelLocation.fontSize,correction.labelLocation.fontSize);
      } else if (scenario === 'null' || scenario === 'missing') {
        assert.equal(suggested.labelLocation,null);
      }
      const previewInk = await canvasLabelInk(preview);
      assertLabelInk(previewInk,where,'Proposal preview · '+scenario);
      const picker = option.locator('.locate-mark');
      assert.equal(await option.locator('.placement-hint').count(), where === 'empty' ? 1 : 0);
      await picker.click();
      await page.locator('.proposal-location').waitFor();
      const hint = await option.locator('.placement-hint').innerText();
      await picker.click();
      if (where === 'direct') assert.match(hint,/磅/);
      else if (where === 'empty') assert.match(hint,/仅在复核|仅在工作台|仅复核|不落纸/);
      else if (where !== 'legacy') assert.ok(hint.includes(sides[where]));
      if (scenario === 'above') {
        const choice = option.getByRole('checkbox');
        await choice.uncheck();
        await page.waitForFunction(() => {
          const c = document.querySelector('.proposal-ink');
          if (!c) return false;
          const pixels = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
          for (let i=0; i<pixels.length; i+=4)
            if (pixels[i] > pixels[i+1]+50 && pixels[i] > pixels[i+2]+35) return false;
          return true;
        });
        assertLabelInk(await canvasLabelInk(preview),'empty','Deselected word');
        assert.equal(await option.locator('.placement-hint').count(), 0);
        assert.equal(await picker.getAttribute('aria-pressed'), 'false');
        await choice.check();
        await apply.click({trial:true});
      }
      await preview.screenshot({path:resolve(output,'correction-'+scenario+'-preview.png')});
      if (scenario === 'invalid' || scenario === 'unanchored')
        await option.screenshot({path:resolve(output,'correction-'+scenario+'-placement-note.png')});
      await apply.click();
      await showEditor(page);
      await saved(page);
      const adopted = await batchData(page,fileName);
      assert.equal(adopted.pages[0].marks.length,1);
      assert.deepEqual(adopted.pages[0].marks[0],suggested);
      const paper = page.locator('.paper[data-ready="true"] .paper-ink');
      const card = page.locator('.mark-card').first();
      assert.equal(await card.locator('.placement-hint').count(), where === 'empty' ? 1 : 0);
      await card.locator('.mark-title').click();
      await card.getByText(hint, {exact:true}).waitFor();
      await card.locator('.mark-title').click();
      const screenInk = await canvasLabelInk(paper);
      assertLabelInk(screenInk,where,'Adopted page · '+scenario);
      if (scenario==='masked') assert.equal((await canvasLabelInk(paper,labelMask)).total,0);
      if (scenario==='invalid' || scenario==='inline') {
        const collision=await canvasInkOverDark(paper,screenInk.lettering);
        assert.ok(collision.collisions>0,'The nominated lettering should visibly overlap source ink on this synthetic page');
        if (scenario==='inline') measurements.inlineSourceOverlap=collision;
        else measurements.sourceInkOverlap=collision;
      }
      await button(page,/^(仅确认本页|确认本页)$/).last().click();
      await button(page,'导出整份作业').click();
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
      if (scenario==='inline') await file.saveAs(resolve(output,'correction-inline.pdf'));
      if (scenario === 'above' || scenario === 'below' || scenario === 'frontend' || scenario === 'small') {
        await file.saveAs(resolve(output,'correction-'+scenario+'.pdf'));
        // A future preference change cannot reflow this page's saved teacher decision.
        await setLayout(page,layoutMode,layoutMode === 'ai' ? 'frontend' : 'ai');
        await page.reload();
        assertSameLabelInk(screenInk,await canvasLabelInk(paper),'Reloaded page · '+scenario);
        await card.locator('.mark-title').click();
        await card.getByText(hint,{exact:true}).waitFor();
        await card.locator('.mark-title').click();
        if (scenario === 'above' || scenario === 'frontend') {
          await showSuggestions(page);
          await assertHistoryMode(page,layoutMode);
          await showEditor(page);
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
      if (scenario!=='masked') imageHashes.add(transport.audit[0].imageSHA256);
      transport.assertClean();
    } finally { await ctx.close(); }
  }
  for (const surface of ['previewInk','screenInk','exportedInk']) {
    verifyCenteredGlyph(measurements.inline[surface],labelFixture.inline,measurements.small[surface],8,surface+' inline lettering over source word');
    verifyCenteredGlyph(measurements.tooBig[surface],{...labelFixture.above,fontSize:18},measurements.above[surface],14,surface+' small box, 18 pt');
    verifyCenteredGlyph(measurements.invalid[surface],labelFixture.invalid,measurements.below[surface],labelFixture.below.fontSize,surface+' lettering on original ink');
    const small = measurements.small[surface].lettering, large = measurements.above[surface].lettering;
    const factor = (large.bottom-large.top)/(small.bottom-small.top);
    assert.ok(factor > 1.35 && factor < 2.3, surface+' must respect the 14 vs. 8 pt size on the same word and rectangle (observed height ratio '+factor+')');
  }
  assert.equal(imageHashes.size,1,'Every proposal must see the same approved public synthetic page');
  await writeFile(resolve(output,'correction-location-pixels.json'),
    JSON.stringify({imageSHA256:[...imageHashes][0],measurements},null,2));
}
