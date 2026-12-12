import {activateByKeyboard,activeBatch,checkToolStrip,inspectDesk,switchScreen} from './desk-layout.mjs';
import {verifyAssistant,verifyFreePapers,verifyMigration} from './v2-browser.mjs';
import {verifyBatchAdoption,verifyConcurrentQueue,verifyStreamQueue} from './queue-browser.mjs';
import {verifyBlockerHints} from './blockers-browser.mjs';
import {verifyProofreadingTools} from './proofreading-browser.mjs';
import {expectErrorNotification,verifyNotifications} from './notifications-browser.mjs';
import {verifyRangeGestures} from './range-browser.mjs';
import {verifyMotion} from './motion-browser.mjs';
import {verifySiteSettings} from './settings-browser.mjs';
import {verifyTemplateFlow,verifyFeedbackFlow} from './template-browser.mjs';
import {changePage,newBatch} from '../src/model.ts';
import practice from '../public/demo/mixed-results.json' with { type: 'json' };
import garden from '../public/demo/results.json' with { type: 'json' };

import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,extname,sep} from 'node:path';
import {PDFDocument,PDFName,PDFDict,rgb,degrees} from 'pdf-lib';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist=resolve(process.env.QA_DIST || 'dist');
const output=process.env.QA_DIR || resolve(tmpdir(),'essay-browser-qa');
await mkdir(output,{recursive:true});
const type={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
  '.json':'application/json','.pdf':'application/pdf','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.wasm':'application/wasm'};
const prefix='/grading-workbench/';
let streamRoute;
// Keep the two roots on separate origins so a missing Pages prefix cannot silently work.
async function staticSite(base) {
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (streamRoute && path === '/test/stream-responses') return streamRoute(req,res);
      if (!path.startsWith(base)) throw new Error();
      const file = resolve(dist, path.slice(base.length), path.endsWith('/') ? 'index.html' : '');
      if (!file.startsWith(dist + sep)) throw new Error();
      res.setHeader('Content-Type', type[extname(file)] || 'application/octet-stream');
      res.end(await readFile(file));
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    close() {
      server.closeAllConnections();
      return new Promise(r => server.close(r));
    },
  };
}
const site = await staticSite(prefix);
const { origin } = site;
async function verifyTitleGlyphs(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const {root:{nodeId:doc}} = await cdp.send('DOM.getDocument');
    for (const selector of ['.modal header h2','.tpl-intro h3']) {
      const title = page.locator(selector);
      if (!await title.isVisible()) continue;
      const {nodeId} = await cdp.send('DOM.querySelector',{nodeId:doc,selector});
      const {fonts} = await cdp.send('CSS.getPlatformFontsForNode',{nodeId});
      const text = await title.innerText();
      const hanCount = [...text].filter(c => /\p{Script=Han}/u.test(c)).length;
      if (hanCount) {
        const kai = fonts.find(face => face.isCustomFont && face.familyName === 'Workbench Kai');
        assert.ok(kai?.glyphCount >= hanCount,
          'Expected the bundled Kai face to paint the Chinese title: '+JSON.stringify({selector,text,fonts}));
      } else {
        assert.match(text,/[a-z]/i);
        assert.ok(fonts.some(face => !face.isCustomFont && face.glyphCount > 0),'English title must paint the serif fallback');
      }
    }
    const pageNumber = page.locator('.page-number').first();
    if (await pageNumber.isVisible()) assert.ok(await pageNumber.evaluate(el => {
      const number = getComputedStyle(el), status = getComputedStyle(el.parentElement.querySelector('.state'));
      return parseFloat(number.fontSize) >= 14 && parseFloat(status.fontSize) >= 13;
    }), 'Page status and number must be legible');
    for (const selector of ['.page-number','.page-line small','.page-line .state','.rail-priority','.progress-row strong','.sheet-size','.catalog-groups h2','.sheet-index']) {
      const label = page.locator(selector).first();
      if (!await label.isVisible()) continue;
      assert.equal(await label.evaluate(el => getComputedStyle(el).fontFamily === getComputedStyle(document.documentElement).fontFamily),true,
        'Small UI text should use the system interface font: '+selector);
    }
  } finally { await cdp.detach(); }
}

async function verifyScoreFit(page, value) {
  const field = page.locator('#teacher-score');
  await field.fill(value);
  await field.press('End');
  const fit = await field.evaluate(el => {
    const style = getComputedStyle(el), ctx = document.createElement('canvas').getContext('2d');
    ctx.font = [style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ');
    const ink = ctx.measureText(el.value), card = el.closest('.score-card').getBoundingClientRect();
    const row = el.parentElement.getBoundingClientRect();
    return {valid:el.validity.valid, available:el.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),
      needed:Math.max(ink.width,ink.actualBoundingBoxLeft+ink.actualBoundingBoxRight),
      fits:row.left >= card.left-1 && row.right <= card.right+1 && el.scrollLeft === 0, height:el.clientHeight};
  });
  assert.ok(fit.valid && fit.fits && fit.height >= 42 && fit.available >= fit.needed,
    'Score must be legible without scrolling: '+JSON.stringify({value,...fit}));
}

async function verifyMobilePdf(browser, root) {
  for (const source of ['sample', 'upload']) {
    const page = await browser.newPage({viewport:{width:390,height:844}, isMobile:true, hasTouch:true});
    try {
      // The PDF worker has its own globals, outside the scope of addInitScript.
      await page.addInitScript(() => { delete Uint8Array.prototype.toHex; });
      let workerLoaded = false;
      await page.route('**/pdf.worker*.mjs', async route => {
        const response = await route.fetch();
        await route.fulfill({response, body:'delete Uint8Array.prototype.toHex;\n' + await response.text()});
        workerLoaded = true;
      });
      await page.goto(root);
      if (source === 'sample') {
        await page.getByRole('button', {name:/^试批样卷/}).tap();
      } else {
        const chooser = page.waitForEvent('filechooser');
        await page.getByRole('button', {name:'导入作业', exact:true}).tap();
        await (await chooser).setFiles(resolve(dist, 'demo/mixed.pdf'));
      }
      const paper = page.locator('.paper[data-ready=true]');
      await paper.or(page.getByText(/toHex is not a function/)).first().waitFor();
      assert.ok(workerLoaded, 'Expected to intercept the PDF worker');
      assert.ok(await paper.isVisible(), source + ' failed without native Uint8Array.toHex');
      await page.getByRole('button', {name:'下一页', exact:true}).tap();
      await page.locator('.sheet-index').filter({hasText:'02 / 05'}).waitFor();
      await paper.waitFor();
      if (source === 'upload') {
        const tap = name => page.getByRole('button',{name,exact:true}).tap();
        await tap('我的作业');
        await tap('设置');
        await page.getByLabel('网站语言').selectOption('en');
        await page.keyboard.press('Escape');
        await tap('Task and grading instructions');
        await tap('Use each page’s question');
        assert.match(await page.getByLabel('Full prompt').inputValue(), /subjects may differ/);
        await page.getByLabel('Maximum score',{exact:true}).fill('10');
        await tap('Use cross-subject rubric');
        assert.equal(await page.getByLabel('Criterion 1 name').inputValue(),'Requirements');
        assert.equal(await page.getByLabel('Criterion 2 points').inputValue(),'4');
        await page.screenshot({path:resolve(output,'mixed-task-en.png')});
        assert.ok(await page.locator('.template-panel').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      }
    } finally { await page.close(); }
  }
}

async function verifySidebarWidths(browser, root) {
  const ctx = await browser.newContext({viewport:{width:1325,height:881}});
  try {
    const page = await ctx.newPage();
    await page.goto(root); await page.locator(".start-example").click();
    await activeBatch(page,'试批样卷');
    const left = page.getByRole('separator',{name:'我的作业宽度'});
    const right = page.getByRole('separator',{name:'批阅栏宽度'});
    const measured = () => page.evaluate(() => ['desk-library','desk-paper','desk-review']
      .map(id => Math.round(document.getElementById(id).getBoundingClientRect().width)));
    const initial = await measured();
    async function checkDividers() {
      const column = await page.locator('.desk-paper').boundingBox();
      const scroll = await page.locator('.paper-scroll').boundingBox();
      for (const [handle, edge] of [[left, column.x], [right, column.x + column.width]]) {
        const box = await handle.boundingBox();
        assert.ok(Math.abs(box.x + box.width / 2 - edge) < 1, 'Resize grips must sit on the column boundaries');
        assert.equal(await handle.evaluate(el => getComputedStyle(el, '::after').borderRadius), '0px');
      }
      assert.ok(scroll.x + scroll.width <= (await right.boundingBox()).x, 'The resize handle must leave the scrollbar usable');
    }
    await checkDividers();
    async function drag(handle, dx) {
      const box = await handle.boundingBox();
      const x = box.x + box.width/2, y = box.y + box.height/2;
      await page.mouse.move(x,y); await page.mouse.down();
      await page.mouse.move(x+dx,y,{steps:5}); await page.mouse.up();
    }
    await drag(left,65);
    await drag(right,-71);
    const changed = [initial[0]+65, initial[1]-136, initial[2]+71];
    assert.deepEqual(await measured(),changed);
    await checkDividers();
    await page.reload();
    await activeBatch(page,'试批样卷');
    assert.deepEqual(await measured(),changed);
    await right.press('ArrowRight');
    assert.equal((await measured())[2],changed[2]-8);
    const grip = await left.boundingBox();
    await page.mouse.move(grip.x+6,grip.y+60); await page.mouse.down();
    await page.mouse.move(grip.x+22,grip.y+60);
    await page.keyboard.press('Escape'); await page.mouse.up();
    assert.equal((await measured())[0],changed[0]);
    await page.setViewportSize({width:790,height:800});
    await left.press('End'); await right.press('End');
    const narrow = await measured();
    assert.ok(narrow[1]>=350 && narrow.reduce((sum,v)=>sum+v,0)===790);
    await checkDividers();
    await checkToolStrip(page);
    const caret = page.getByRole('button',{name:'插入号',exact:true});
    await caret.focus();
    await page.getByRole('tooltip').filter({hasText:'插入号'}).waitFor({timeout:5000});
    await page.keyboard.press('Escape');
    assert.equal(await left.getAttribute('aria-valuenow'),String(narrow[0]));
    assert.equal(await right.getAttribute('aria-valuenow'),String(narrow[2]));
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.getByRole('separator').count(),0);
    await page.setViewportSize({width:1325,height:881});
    await right.press('Enter'); await left.dblclick();
    assert.deepEqual(await measured(),initial);
    await page.reload();
    await activeBatch(page,'试批样卷');
    assert.deepEqual(await measured(),initial);
  } finally { await ctx.close(); }
}

async function verifyDeskContrast(page) {
  const checks = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector('.immersive-desk'));
    const rgb = token => style.getPropertyValue(token).trim();
    function luminance(hex) {
      const linear = hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255)
        .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
      return linear[0]*.2126 + linear[1]*.7152 + linear[2]*.0722;
    }
    return [
      ['--deep','--field',4.5],['--muted','--field',4.5],
      ['--muted','--panel',4.5],['--accent','--accent-soft',4.5],['--field','--accent',4.5],
      ['--warn','--warn-soft',4.5],['--rose','--tint',4.5],['--divider-grip','--field',3],
      ['--control-edge','--field',3],['--focus','--field',3],
    ].map(([fg,bg,min])=>{
      const values = [rgb(fg),rgb(bg)].map(luminance).sort((a,b)=>b-a);
      return {fg,bg,min,ratio:(values[0]+.05)/(values[1]+.05)};
    });
  });
  for (const check of checks) assert.ok(check.ratio >= check.min,JSON.stringify(check));
}

async function verifyAppearance(browser,root) {
  const page=await browser.newPage({viewport:{width:1440,height:960},hasTouch:true,reducedMotion:'reduce'});
  try {
    await page.goto(root); await page.locator(".start-example").click();
    await activeBatch(page,'试批样卷');
    await page.locator('.paper[data-ready="true"]').waitFor();
    await inspectDesk(page,false);
    await verifyDeskContrast(page);
    await verifyTitleGlyphs(page);
    await verifyScoreFit(page,'11.5');
    await page.getByRole('button',{name:'题目与批阅要求',exact:true}).click();
    await verifyTitleGlyphs(page);
    const maximum = page.getByLabel('作业满分');
    const previousMaximum = Number(await maximum.inputValue());
    assert.equal(previousMaximum,12);
    await maximum.fill('150');
    const criterion = page.getByLabel('维度 1 分值',{exact:true});
    await criterion.fill(String(Number(await criterion.inputValue()) + 150 - previousMaximum));
    await page.getByRole('button',{name:'确认批阅要求',exact:true}).click();
    await verifyScoreFit(page,'149.5');
    assert.equal(await page.getByRole('button',{name:'请 AI 先批',exact:true}).count(),1);
    assert.equal(await page.getByRole('button',{name:/查看待发送整页|验页与方向/}).count(),0);
    await page.screenshot({path:resolve(output,'ink-desktop.png')});
    const settings=page.getByRole('button',{name:'设置',exact:true});
    await activateByKeyboard(page,settings);
    await page.keyboard.press('Tab');
    const dialog=page.getByRole('dialog',{name:'设置',exact:true});
    assert.ok(await dialog.evaluate(el=>{
      const focused=document.activeElement, style=getComputedStyle(focused);
      return el.contains(focused) && focused.matches(':focus-visible') &&
        ((style.outlineStyle!=='none' && parseFloat(style.outlineWidth)>0) || style.boxShadow!=='none');
    }),'Keyboard focus must remain visible on the settings sheet');
    await page.screenshot({path:resolve(output,'ink-settings-focus.png')});
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(await settings.evaluate(el=>el===document.activeElement),true);
    await page.emulateMedia({contrast:'more'});
    await inspectDesk(page,false);
    await page.emulateMedia({contrast:'no-preference'});
    await page.setViewportSize({width:810,height:844});
    await verifyScoreFit(page,'149.5');
    await page.setViewportSize({width:320,height:844});
    await switchScreen(page,'卷面');
    await inspectDesk(page,true);
    await verifyTitleGlyphs(page);
    for (const [view,selector] of [['我的作业','.desk-library'],['页码','.desk-library'],['批阅','.desk-review']]) {
      await switchScreen(page,view);
      await page.locator(selector).waitFor();
      assert.equal(await page.locator(selector).evaluate(el=>getComputedStyle(el).backgroundImage),'none');
    }
    await verifyScoreFit(page,'149.5');
    await page.locator('#teacher-score').blur();
    await page.screenshot({path:resolve(output,'ink-phone-review.png')});
    await switchScreen(page,'卷面');
    await page.emulateMedia({forcedColors:'active'});
    await inspectDesk(page,true);

    const legacy=new URL('demo/early-cases.html',root).href;
    const icon=await page.locator('head link[rel~="icon"]').evaluate(el=>el.href);
    assert.ok(icon.startsWith(root),'The tab icon must resolve under the Pages project path');
    const html=await (await page.request.get(legacy)).text();
    const legacyHref=await page.evaluate(text=>new DOMParser().parseFromString(text,'text/html')
      .querySelector('link[rel~="icon"]').getAttribute('href'),html);
    assert.equal(new URL(legacyHref,legacy).href,icon);
    const response=await page.request.get(icon);
    assert.equal(response.status(),200);
    assert.match(response.headers()['content-type'],/^image\//);
    assert.ok(await page.evaluate(async href=>{
      const img=new Image(); img.src=href; await img.decode();
      return [16,32].every(size=>{
        const c=document.createElement('canvas'); c.width=c.height=size;
        const ctx=c.getContext('2d'); ctx.drawImage(img,0,0,size,size);
        const pixels=new Uint32Array(ctx.getImageData(0,0,size,size).data.buffer);
        return new Set(pixels).size>2 && pixels.some(pixel=>pixel>>>24>128);
      });
    },icon),'The tab icon needs visible detail at 16 and 32 pixels');
    await page.goto(legacy);
    await page.waitForURL(new URL('try/',root).href);
    await activeBatch(page,'手写作文');
    await verifyTitleGlyphs(page);
    await page.setViewportSize({width:1440,height:960});
    await verifyTitleGlyphs(page);
    await settings.click();
    await page.getByLabel('网站语言').selectOption('en');
    await page.keyboard.press('Escape');
    await verifyTitleGlyphs(page);
    await page.setViewportSize({width:320,height:844});
    await verifyTitleGlyphs(page);
  } finally { await page.close(); }
}

async function verifyDesk(browser, root) {
  const errors=[], outgoing=[],failed=[];
  async function listen(page){
    await page.route('**/*',route=>{const url=new URL(route.request().url());return url.origin===origin||['blob:','data:'].includes(url.protocol)?route.continue():route.abort();});
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('request',req=>{if(!req.url().startsWith(origin+'/')&&!req.url().startsWith('blob:')&&!req.url().startsWith('data:'))outgoing.push(req.url());});
    page.on('response', response => {
      const status = response.status();
      const optionalCredits = status === 404 && response.request().method() === 'GET' &&
        response.url() === origin + '/api/session';
      if (status >= 400 && !optionalCredits) failed.push([status, response.url()]);
    });
  }
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  await listen(page);
  const score=page.getByLabel('本页得分');
  const box=page.getByLabel('已核对页码与正向');
  const approve=page.getByRole('button',{name:/^(仅确认本页|确认本页)$/});
  const exporter=page.getByRole('button',{name:'导出作业',exact:true});
  const saved=()=>page.getByText('已保存到本机',{exact:true}).waitFor();
  const waitPaper=()=>page.locator('.paper-loading').waitFor({state:'detached'});
  const confirm=async()=>{assert.equal(await box.count(),0);await approve.click();await saved();};
  const select=async(n)=>{await page.getByRole('button',{name:new RegExp('^第 '+n+' 页，')}).click();await waitPaper();};
  const text=async(locator,includes)=>assert.ok((await locator.textContent()).includes(includes));
  await page.goto(root); await page.locator(".start-example").click();
  await activeBatch(page,'试批样卷');
  await page.locator('.paper canvas').first().waitFor();
  await waitPaper();
  const square = async(target,selector)=>{
    const corners=await target.locator(selector).evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).borderRadius));
    assert.ok(corners.length>0);
    assert.ok(corners.every(v=>v==='0px'), JSON.stringify(corners));
  };
  await square(page,'.paper, .toolbar, .tool, .page-card, .primary, .score-card, .status-pill');
  const original=await page.request.get(root+'demo/mixed.pdf');
  assert.equal(original.status(),200);
  assert.equal(createHash('sha256').update(await original.body()).digest('hex'),practice.sha256);
  assert.equal((await PDFDocument.load(await original.body())).getPageCount(),5);
  assert.equal(await page.getByRole('button',{name:'预设结果与原卷'}).count(),0);
  const archive=await browser.newPage();
  await listen(archive);await archive.goto(root+'demo/early-cases.html');
  await activeBatch(archive,'手写作文');
  await archive.locator('.paper[data-ready="true"]').waitFor();
  assert.equal(await archive.locator('.sheet-index').innerText(),'01 / 02');
  await archive.getByRole('button', {name:'下一页',exact:true}).click();
  await archive.locator('.sheet-index').filter({hasText:'02 / 02'}).waitFor();
  await archive.locator('.paper[data-ready="true"]').waitFor();
  await archive.getByText('已保存到本机',{exact:true}).waitFor();
  await archive.reload();
  await activeBatch(archive,'手写作文');
  assert.equal(await archive.locator('.sheet-index').innerText(),'02 / 02');
  assert.deepEqual(await archive.getByRole('navigation',{name:'作业操作'}).getByRole('button').allTextContents(),['题目与批阅要求','导出作业']);
  await archive.close();
  assert.equal(await score.inputValue(),'');
  const btn=(name)=>page.getByRole('button',{name,exact:true});
  await page.getByRole('button',{name:'题目与批阅要求',exact:true}).click();
  assert.equal(await page.getByLabel('作业满分').inputValue(),'12');
  assert.equal(await page.locator('.tpl-criterion').count(),3);
  for (const part of [1,2,3]) {
    assert.equal(await page.getByLabel('维度 '+part+' 名称').inputValue(),'第（'+part+'）问');
    assert.equal(await page.getByLabel('维度 '+part+' 分值').inputValue(),'4');
  }
  await btn('确认批阅要求').click();
  assert.equal(await page.getByRole('button',{name:/验页与方向/}).count(),0);
  assert.equal(await btn('请 AI 先批').count(),1);
  for(let i=1;i<=5;i++){
    await select(i);await btn('载入样例建议').click();
    await page.getByRole('checkbox',{name:'采用分数',exact:true}).check();
    await page.getByLabel(/在样卷的分数格|把分数标在建议位置/).check();
    assert.equal(await page.locator('.transcript-box').inputValue(),practice.pages[i-1].transcript);
    const marks=page.locator('.annotation-option input');
    const expected=practice.pages[i-1].marks.length;
    assert.equal(await marks.count(),expected);
    for(let j=0;j<expected;j++)await marks.nth(j).check();
    await btn('采用所选建议').click();
    assert.equal(await score.inputValue(),String(practice.pages[i-1].score));
  }
  await select(1);assert.equal(await score.inputValue(),String(practice.pages[0].score));
  if(await btn('关闭提示').count())await btn('关闭提示').click();
  await page.screenshot({path:resolve(output,'desktop.png'),fullPage:true});
  await exporter.click();
  await square(page,'dialog[open], dialog[open] button');
  await text(page.getByRole('dialog'),'还有 5 页待确认');
  assert.equal(await page.getByRole('button',{name:'下载 PDF'}).isEnabled(),false);
  assert.equal(await page.getByRole('button',{name:'仅导出红笔'}).isEnabled(),false);
  await page.getByRole('button',{name:'关闭',exact:true}).click();

  // Changing an existing mark and score must persist, and revision changes
  // after confirmation must revoke that page's confirmation.
  const editComment=page.getByRole('button',{name:/^编辑(总评|文字)批注$/}).first();
  const commentText=page.getByLabel(/^卷面(显示的文字|总评)$/);
  await editComment.click();
  await commentText.fill('请补充推理依据。');
  await score.fill('9');
  await confirm();
  await page.getByRole('button',{name:'重新打开'}).waitFor();
  await score.fill('11.5');
  await saved();
  await approve.waitFor();
  assert.equal(await page.locator('.progress-row strong').innerText(),'0 / 5 页');
  await page.reload();
  await page.locator('.paper canvas').first().waitFor();
  await waitPaper();
  assert.equal(await score.inputValue(),'11.5');
  await editComment.click();
  assert.equal(await commentText.inputValue(),'请补充推理依据。');
  await page.getByRole('button',{name:'顺时针旋转 90 度'}).click();
  await expectErrorNotification(page,'先移除');
  await page.getByRole('button',{name:'关闭提示'}).click();

  // Draw a separate mark using actual browser pointer gestures.
  const underlines=page.getByRole('button',{name:'编辑下划线批注'});
  const originalCount=practice.pages[0].marks.filter(mark=>mark.kind==='underline').length;
  assert.equal(await underlines.count(),originalCount);
  await page.getByRole('button',{name:'下划线',exact:true}).click();
  const paper=await page.locator('.paper').boundingBox();
  await page.mouse.move(paper.x+paper.width*.35,paper.y+paper.height*.47);
  await page.mouse.down();await page.mouse.move(paper.x+paper.width*.57,paper.y+paper.height*.47,{steps:7});await page.mouse.up();
  await underlines.nth(originalCount).waitFor();
  assert.equal(await underlines.count(),originalCount+1);
  await confirm();
  for(let i=2;i<=5;i++){await select(i);await confirm();}
  await exporter.click();
  await text(page.getByRole('dialog'),'5 页均已确认');

  async function download(name,file) {
    const result=page.waitForEvent('download',{timeout:45000});
    await page.getByRole('button',{name,exact:true}).click();
    const dl=await result;
    await dl.saveAs(resolve(output,file));
    assert.equal(await dl.failure(),null);
    return PDFDocument.load(await readFile(resolve(output,file)),{updateMetadata:false});
  }
  const annotated=await download('下载 PDF','annotated.pdf');
  await exporter.click();
  assert.equal(await page.getByRole('dialog').getByRole('checkbox').count(),0);
  assert.equal(await page.getByRole('button',{name:'仅导出红笔'}).isEnabled(),true);
  const red=await download('仅导出红笔','red.pdf');
  await exporter.click();
  await page.getByText('套印校准', {exact:true}).click();
  const calibration=await download('下载校准页','calibration.pdf');
  assert.equal(calibration.getPageCount(),1);
  assert.deepEqual(calibration.getPage(0).getSize(),red.getPage(0).getSize());
  for(const pdf of [red,calibration]) assert.equal(pdf.catalog.getViewerPreferences()?.getPrintScaling(),'None');
  await btn('关闭').click();
  await exporter.waitFor();
  assert.equal(annotated.getPages().length,5);assert.equal(red.getPages().length,5);
  function xobjects(doc,p){
    const x=p.node.Resources().lookup(PDFName.of('XObject'), PDFDict);
    return x.entries().map(([_,ref])=>doc.context.lookup(ref));
  }
  for(let k=0;k<5;k++){
    const a=annotated.getPage(k),r=red.getPage(k),boxesA=a.getSize();
    assert.deepEqual(boxesA,r.getSize());
    assert.ok(Math.abs(boxesA.width-595.2756)<.01 && Math.abs(boxesA.height-841.8898)<.01);
    assert.equal(a.getRotation().angle,r.getRotation().angle);
    const overlays=xobjects(red,r), combined=xobjects(annotated,a);
    assert.equal(overlays.length,1);assert.equal(combined.length,2);
    assert.ok(overlays[0].dict.has(PDFName.of('SMask')));
    // The transparent PNG in the review PDF is byte-for-byte the one in the red-only export.
    assert.deepEqual(combined[1].contents,overlays[0].contents);
    assert.deepEqual(annotated.context.lookup(combined[1].dict.get(PDFName.of('SMask'))).contents,red.context.lookup(overlays[0].dict.get(PDFName.of('SMask'))).contents);
  }

  // Make a second document in memory. Same review origin; different bytes,
  // mixed paper geometry, one with a PDF rotation flag and one cropped.
  const doc=await PDFDocument.create();
  const first=doc.addPage([500,700]);first.setRotation(degrees(90));first.drawRectangle({x:40,y:40,width:80,height:85,color:rgb(0,.25,.5)});
  const second=doc.addPage([420,620]);second.setCropBox(10,20,400,600);second.drawRectangle({x:230,y:450,width:75,height:115,color:rgb(.2,.4,.3)});
  const synthetic=new Uint8Array(await doc.save());
  await page.locator('input[type=file]').setInputFiles({name:'check-order.pdf',mimeType:'application/pdf',buffer:Buffer.from(synthetic)});
  await activeBatch(page,'check-order');
  await waitPaper();
  assert.equal(await score.inputValue(),'');
  await text(page.locator('.sheet-size'),'246.9 × 176.4 mm · 90°');
  await page.getByRole('button',{name:'顺时针旋转 90 度'}).click();
  await waitPaper();
  await text(page.locator('.sheet-size'),'176.4 × 246.9 mm · 180°');
  assert.equal(await box.count(),0);
  await page.getByRole('button',{name:'题目与批阅要求',exact:true}).click();
  await page.getByLabel('作业标题',{exact:true}).fill('Test');await page.getByLabel('题目原文').fill('Write an essay about studying.');
  if (await page.getByLabel('作业满分').inputValue() === '') await page.getByRole('button',{name:'使用练习用 25 分细则',exact:true}).click();
  await btn('确认批阅要求').click();
  const manual=async()=>{
    await btn('我自己批').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
  };
  await manual();
  await score.fill('9');
  await confirm();
  await select(2);
  await manual();await score.fill('17');
  await page.getByRole('button',{name:'标分',exact:true}).click();
  const other=await page.locator('.paper').boundingBox();
  await page.mouse.click(other.x+other.width*.64,other.y+other.height*.18);
  await confirm();
  await exporter.click();
  for (const note of ['第 2 页的纸面规格','各页的纸张尺寸或方向不同','尚未标在卷面上'])
    await text(page.getByRole('dialog'),note);
  const mixedRed=await download('仅导出红笔','mixed-red.pdf');
  await exporter.click();
  const mixed=await download('下载 PDF','mixed.pdf');
  assert.deepEqual(mixed.getPages().map(r=>r.getSize()),[{width:500,height:700},{width:400,height:600}]);
  assert.deepEqual(mixedRed.getPages().map(r=>r.getSize()),mixed.getPages().map(r=>r.getSize()));
  for (let i=0;i<2;i++) {
    const [ink]=xobjects(mixedRed,mixedRed.getPage(i));
    const alpha=ink.dict.lookup(PDFName.of('SMask'));
    assert.equal(inflateSync(alpha.contents).some(pixel=>pixel>0),i===1,'Only the placed score should leave ink');
  }
  // Reimporting identical bytes under another filename preserves the same reviews.
  await exporter.waitFor();
  await page.locator('input[type=file]').setInputFiles({name:'duplicate-different-name.pdf',mimeType:'application/pdf',buffer:Buffer.from(synthetic)});
  await activeBatch(page,'Test');
  await page.getByText('作业已导入。',{exact:true}).waitFor();
  assert.equal(await score.inputValue(),'17');

  const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await listen(mobile);
  await mobile.goto(root); await mobile.locator(".start-example").click();await activeBatch(mobile,'试批样卷');
  await mobile.locator('.paper-loading').waitFor({state:'detached'});
  for (const width of [320,390]) {
    await mobile.setViewportSize({width,height:844});
    assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
  }
  await square(mobile,'.paper');
  await mobile.screenshot({path:resolve(output,'mobile.png'),fullPage:true});
  await switchScreen(mobile, '批阅');
  assert.equal(await mobile.getByLabel('本页得分').inputValue(),'');
  await mobile.screenshot({path:resolve(output,'mobile-review.png'),fullPage:true});
  assert.deepEqual(errors,[]);assert.deepEqual(failed,[]);assert.deepEqual(outgoing,[]);
}
async function verifyArchivedPractice(browser, root) {
  const page = await browser.newPage({viewport:{width:1440,height:960}});
  const title = '旧版试批样卷 · 英语续写';
  const button = name => page.getByRole('button',{name,exact:true});
  const score = page.getByLabel('本页得分');
  const checkArchive = async () => {
    await activeBatch(page,title);
    assert.equal(await page.locator('.sheet-index').innerText(),'02 / 05');
    assert.equal(await score.inputValue(),'13.5');
    await button('编辑文字批注').click();
    assert.equal(await page.getByLabel('卷面显示的文字').inputValue(),'保留教师批注');
  };
  try {
    // The original IndexedDB format used the PDF hash before samples had named slots.
    const batch = newBatch(garden.sha256,'practice.pdf','demo',garden.pages.map(() =>
      ({width:595.2756,height:841.8898,rotate:0,printSafe:true})));
    const note = {id:'teacher',kind:'note',x:.2,y:.3,x2:.5,y2:.4,label:'保留教师批注',note:'',excerpt:''};
    await page.route(root+'seed.html',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
    await page.goto(root+'seed.html');
    await page.evaluate(async batch => {
      const blob = await (await fetch('demo/practice.pdf')).blob();
      const db = await new Promise((resolve,reject) => {
        const request = indexedDB.open('essay-grader-v1',1);
        request.onupgradeneeded = () => ['batches','sources','settings'].forEach(name=>request.result.createObjectStore(name));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = db.transaction(['batches','sources','settings'],'readwrite');
      tx.objectStore('batches').put(batch,batch.id);
      tx.objectStore('sources').put(blob,batch.id);
      tx.objectStore('settings').put(batch.id,'active');
      tx.objectStore('settings').put(1,'page:'+batch.id);
      await new Promise((resolve,reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    },changePage(batch,1,{score:13.5,marks:[note]}));
    await page.goto(root);
    await checkArchive();
    await button('题目与批阅要求').click();
    assert.equal(await page.getByLabel('作业标题',{exact:true}).inputValue(),'A Place to Learn');
    assert.equal(await page.getByLabel('作业满分').inputValue(),'25');
    await button('确认批阅要求').click();
    await button('上一页').click();
    await button('载入样例建议').click();
    assert.equal(await page.locator('.transcript-box').inputValue(),garden.pages[0].transcript);
    await button('下一页').click();
    await page.getByText('已保存到本机',{exact:true}).waitFor();
    await page.goto(root+'sample/');
    await activeBatch(page,'试批样卷');
    assert.equal(await page.locator('.sheet-index').innerText(),'01 / 05');
    assert.equal(await score.inputValue(),'');
    await button('重置试批样卷').click();
    await button('确认重置样卷').click();
    await page.locator('.catalog-open').getByText(title,{exact:true}).click();
    await checkArchive();
    await page.reload();
    await checkArchive();
    await button('上一页').click();
    assert.equal(await page.locator('.transcript-box').inputValue(),garden.pages[0].transcript);
  } finally { await page.close(); }
}

async function verifyDirectoryDisclosure(browser, root) {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? {width:320,height:760} : {width:1440,height:960},
      isMobile:mobile, hasTouch:mobile, reducedMotion:'reduce',
    });
    const directory = page.getByRole('navigation', {name:'我的作业',exact:true});
    const group = directory.getByRole('region', {name:'示例作业'});
    const toggle = group.locator('h2 button');
    const list = group.locator('.fixed-catalog');
    async function assertDisclosure(expanded) {
      assert.equal(await toggle.getAttribute('aria-expanded'), String(expanded));
      assert.equal(await toggle.getAttribute('aria-label'), expanded ? '收起示例作业' : '展开示例作业');
      assert.equal(await toggle.getAttribute('aria-controls'), await list.getAttribute('id'));
      assert.equal(await list.isVisible(), expanded);
      assert.equal(await group.getByRole('button', {name:/试批样卷|手写作文/}).count() > 0, expanded);
      assert.equal(await directory.getByRole('region', {name:'本机作业'}).isVisible(), true);
      assert.equal(await directory.getByRole('button', {name:'导入作业'}).isEnabled(), true);
    }
    await page.goto(root); await page.locator(".start-example").click();
    await activeBatch(page, '试批样卷');
    if (mobile) await switchScreen(page, '我的作业');
    await assertDisclosure(true);
    assert.deepEqual(await list.locator('.catalog-open strong').allTextContents(), ['手写作文', '试批样卷']);
    if (mobile) {
      const bounds = await toggle.boundingBox();
      assert.ok(bounds.height >= 44 && bounds.width >= 44);
      assert.equal(await toggle.locator('svg').evaluate(svg => getComputedStyle(svg).transitionDuration), '0s');
      await toggle.tap();
    } else {
      await page.getByRole('button', {name:/^第 2 页，/}).click();
      await page.getByText('已保存到本机', {exact:true}).waitFor();
      await activateByKeyboard(page, toggle);
      assert.equal(await toggle.evaluate(el => el === document.activeElement), true);
      assert.match(await page.locator('.sheet-index').textContent(), /02/);
      assert.equal(await page.locator('.page-list button[aria-current="page"]').getAttribute('aria-label'), '第 2 页，待批阅');
    }
    await assertDisclosure(false);
    await page.reload();
    await activeBatch(page, '试批样卷');
    if (mobile) await switchScreen(page, '我的作业');
    await assertDisclosure(false);
    await toggle.press('Space');
    await assertDisclosure(true);
    await list.getByRole('button', {name:/手写作文/}).click();
    await activeBatch(page, '手写作文');
    if (mobile) await switchScreen(page, '我的作业');
    await toggle.click();
    await assertDisclosure(false);
    assert.equal(await page.locator('.sheet-index').textContent(), '01 / 02');
    const pdf = await PDFDocument.create();
    pdf.addPage([300,400]);
    await page.locator('input[type=file]').setInputFiles({
      name:'示例上传.pdf', mimeType:'application/pdf', buffer:Buffer.from(await pdf.save()),
    });
    await activeBatch(page, '示例上传');
    if (mobile) await switchScreen(page, '我的作业');
    await assertDisclosure(false);
    assert.equal(await directory.getByRole('button', {name:/示例上传.*本机 PDF/}).isVisible(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({path:resolve(output, mobile ? 'folded-builtins-320.png' : 'folded-builtins-desktop.png')});
    const home = page.getByRole('button', {name:'返回欢迎页'});
    if (mobile) await home.tap();
    else await activateByKeyboard(page, home);
    const resume = page.getByRole('button', {name:/^继续批阅.*示例上传.*第 1 页/});
    await resume.waitFor();
    await page.reload();
    await resume.waitFor();
    const uploads = page.locator('.start-list');
    const summary = uploads.locator('summary');
    const item = uploads.locator('button');
    assert.match(await summary.innerText(), /我的作业.*1/s);
    assert.equal(await item.count(), 1);
    assert.equal(await item.isVisible(), false);
    if (mobile) await summary.tap();
    else await summary.press('Enter');
    assert.equal(await item.isVisible(), true);
    assert.match(await item.innerText(), /示例上传/);
    await summary.press('Space');
    assert.equal(await item.isVisible(), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (mobile) await resume.tap();
    else await activateByKeyboard(page, resume);
    await activeBatch(page, '示例上传');
    await page.locator('.paper[data-ready=true]').waitFor();
    if (mobile) await switchScreen(page, '我的作业');
    await assertDisclosure(false);
    await page.close();
  }
}
let browser;
try {
  browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const root=origin+prefix;
  const cases = {
    welcome: async () => {
      const { verifyWelcome } = await import('./welcome-browser.mjs');
      const standalone = await staticSite('/');
      try {
        await verifyWelcome({browser, root, standalone:standalone.origin + '/', output});
      } finally { await standalone.close(); }
    },
    'mobile-pdf': () => verifyMobilePdf(browser,root),
    conflict: async () => (await import('./teacher-browser.mjs')).verifyApprovalConflict({browser,root,output}),
    teacher: async () => (await import('./teacher-browser.mjs')).verifyTeacherWorkflow({browser,root,output}),
    photo: async () => (await import('./photo-browser.mjs')).verifyPhotoImport({browser,root,output}),
    appearance: () => verifyAppearance(browser,root),
    sidebars: () => verifySidebarWidths(browser,root),
    notifications: () => verifyNotifications({browser,root}),
    settings: () => verifySiteSettings({browser,origin,root,output}),
    themes: async () => (await import('./desk-themes-browser.mjs')).verifyDeskThemes({browser,root,output,verifyDeskContrast}),
    blockers: () => verifyBlockerHints({browser,origin,root,output}),
    motion: () => verifyMotion({browser,origin,root}),
    desk: () => verifyDesk(browser,root),
    'archived-practice': () => verifyArchivedPractice(browser,root),
    directory: () => verifyDirectoryDisclosure(browser,root),
    'real-samples': () => verifyFreePapers({browser,origin,root,output}),
    grading: () => verifyAssistant({browser,origin,root,output}),
    labels: async () => (await import('./label-location-browser.mjs')).verifyLabelLocations({browser,origin,root,output}),
    drag: async () => (await import('./drag-browser.mjs')).verifyDrag({browser,origin,root,output}),
    revisions: async () => (await import('./revision-browser.mjs')).verifyRevisions({browser,origin,root}),
    'drag-touch': async () => (await import('./drag-touch.mjs')).verifyDragTouch({browser,origin,root,output}),
    proofreading: () => verifyProofreadingTools({browser,root,output}),
    range: () => verifyRangeGestures({browser,origin,root,output}),
    adoption: () => verifyBatchAdoption({browser,origin,root,setStreamRoute(handler) { streamRoute = handler; }}),
    parallel: () => verifyConcurrentQueue({browser,origin,root,output,setStreamRoute(handler) { streamRoute = handler; }}),
    queue: () => verifyStreamQueue({browser,origin,root,output, setStreamRoute(handler) { streamRoute = handler; }}),
    migration: async () => {
      for(const activeDemo of [false,true]) await verifyMigration({browser,root,activeDemo});
    },
    feedback: () => verifyFeedbackFlow({browser,origin,root,output}),
    templates: () => verifyTemplateFlow({browser,origin,root,output}),
  };
  const names = process.argv.slice(2);
  for (const name of names.length ? names : Object.keys(cases)) {
    assert.ok(Object.hasOwn(cases, name), 'Unknown browser suite: ' + name);
    console.log('Checking ' + name);
    await cases[name]();
  }
  if (!names.length) {
    const files=['welcome-full-zh-1440.png','welcome-full-en-390.png',
      'welcome-1440.png','suggestions-1440.png','marking-320.png','export-390.png','ink-desktop.png','ink-settings-focus.png','ink-phone-review.png','home-desktop.png','home-320.png','home-390.png','batch-directory-390.png','assistant-390.png',
      'site-settings-en-320.png','correction-location-pixels.json','approved-whole-page-390.png','whole-page-adopted-mark.png','teacher-review-390.png','layout-geometry.json',
      'annotated.pdf','red.pdf','calibration.pdf','mixed.pdf','mixed-red.pdf','mock-audit.json','template-mock-audit.json',
      'queue-stream-desktop.png','queue-stream-mobile.png','queue-paper-mobile.png','queue-wire-check.json'];
    const artifacts=Object.fromEntries(await Promise.all(files.map(async name => [
      name, createHash('sha256').update(await readFile(resolve(output,name))).digest('hex'),
    ])));
    await writeFile(resolve(output,'browser-receipt.json'),JSON.stringify({
      completedAt:new Date().toISOString(), chromium:browser.version(), route:prefix, passed:Object.keys(cases),
      network:'local root and Pages-subpath servers, intercepted tutorial covers, model metadata and Responses, external DNS blocked', artifacts,
    },null,2));
  }
  console.log('Chromium E2E passed. Artifacts: '+output);
} finally {
  await browser?.close();
  await site.close();
}
