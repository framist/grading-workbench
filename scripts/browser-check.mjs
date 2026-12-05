import {activateByKeyboard,activeBatch,inspectDesk,switchScreen} from './desk-layout.mjs';
import {verifyAssistant,verifyMigration} from './v2-browser.mjs';
import {verifyBatchAdoption,verifyConcurrentQueue,verifyStreamQueue} from './queue-browser.mjs';
import {verifyBlockerHints} from './blockers-browser.mjs';
import {verifyProofreadingTools} from './proofreading-browser.mjs';
import {expectErrorNotification,verifyNotifications} from './notifications-browser.mjs';
import {verifyRangeGestures} from './range-browser.mjs';
import {verifyMotion} from './motion-browser.mjs';
import {verifySiteSettings} from './settings-browser.mjs';
import {verifyTemplateFlow,verifyFeedbackFlow} from './template-browser.mjs';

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
  '.json':'application/json','.pdf':'application/pdf','.jpg':'image/jpeg','.svg':'image/svg+xml','.webp':'image/webp','.wasm':'application/wasm'};
const prefix='/grading-workbench/';
let streamRoute;
const server=createServer(async(req,res)=>{
  try{
    const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if (streamRoute && path === '/test/stream-responses') return streamRoute(req,res);
    if(!path.startsWith(prefix))throw new Error();
    const file=resolve(dist,path.slice(prefix.length)||'index.html');
    if(!file.startsWith(dist+sep))throw new Error();
    res.setHeader('Content-Type',type[extname(file)]||'application/octet-stream');
    res.end(await readFile(file));
  }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
async function verifyTitleGlyphs(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await page.evaluate(() => document.fonts.ready.then(() => {}));
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const {root:{nodeId:doc}} = await cdp.send('DOM.getDocument');
    for (const selector of ['.stage-title h2','.directory h1','.rail-head h2','.desk-assistant-heading h2','.review-head h2','.modal header h2','.tpl-intro h3']) {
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
      return number.fontSize === status.fontSize && number.fontWeight === status.fontWeight;
    }), 'Page number should have the same type size and weight as its status');
    for (const selector of ['.page-number','.page-line small','.page-line .state','.rail-priority','.progress-row strong','.stage-title small','.catalog-groups h2','.sheet-index']) {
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

async function verifySidebarWidths(browser, root) {
  const ctx = await browser.newContext({viewport:{width:1325,height:881}});
  try {
    const page = await ctx.newPage();
    await page.goto(root);
    await activeBatch(page,'合成演示批次');
    const left = page.getByRole('separator',{name:'批次目录宽度'});
    const right = page.getByRole('separator',{name:'教师复核栏宽度'});
    const measured = () => page.evaluate(() => ['desk-library','desk-paper','desk-review']
      .map(id => Math.round(document.getElementById(id).getBoundingClientRect().width)));
    const initial = await measured();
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
    await page.reload();
    await activeBatch(page,'合成演示批次');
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
    assert.equal(await left.getAttribute('aria-valuenow'),String(narrow[0]));
    assert.equal(await right.getAttribute('aria-valuenow'),String(narrow[2]));
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.getByRole('separator').count(),0);
    await page.setViewportSize({width:1325,height:881});
    await right.press('Enter'); await left.dblclick();
    assert.deepEqual(await measured(),initial);
    await page.reload();
    await activeBatch(page,'合成演示批次');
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
      ['--deep','--sidebar-paper',4.5],['--muted','--sidebar-paper',4.5],
      ['--muted','--panel',4.5],['--accent','--accent-soft',4.5],['--field','--accent',4.5],
      ['--warn','--warn-soft',4.5],['--rose','--tint',4.5],['--divider-grip','--sidebar-paper',3],
      ['--control-edge','--field',3],['--focus','--sidebar-paper',3],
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
    await page.goto(root);
    await activeBatch(page,'合成演示批次');
    await page.locator('.paper[data-ready="true"]').waitFor();
    await inspectDesk(page,false);
    await verifyDeskContrast(page);
    await verifyTitleGlyphs(page);
    await verifyScoreFit(page,'23.5');
    await page.getByRole('button',{name:'任务与模板',exact:true}).click();
    await verifyTitleGlyphs(page);
    await page.getByLabel('批次满分').fill('150');
    const criterion = page.getByLabel('维度 1 分值',{exact:true});
    await criterion.fill(String(Number(await criterion.inputValue()) + 125));
    await page.getByRole('button',{name:'确认任务、细则与模板',exact:true}).click();
    await verifyScoreFit(page,'149.5');
    assert.equal(await page.getByRole('button',{name:'开始 AI 批阅',exact:true}).count(),1);
    assert.equal(await page.getByRole('button',{name:/查看待发送整页|验页与方向/}).count(),0);
    await page.screenshot({path:resolve(output,'wax-desktop.png')});
    const settings=page.getByRole('button',{name:'网站设置',exact:true});
    await activateByKeyboard(page,settings);
    await page.keyboard.press('Tab');
    const dialog=page.getByRole('dialog',{name:'网站设置',exact:true});
    assert.ok(await dialog.evaluate(el=>{
      const focused=document.activeElement, style=getComputedStyle(focused);
      return el.contains(focused) && focused.matches(':focus-visible') &&
        ((style.outlineStyle!=='none' && parseFloat(style.outlineWidth)>0) || style.boxShadow!=='none');
    }),'Keyboard focus must remain visible on the settings sheet');
    await page.screenshot({path:resolve(output,'wax-settings-focus.png')});
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.equal(await settings.evaluate(el=>el===document.activeElement),true);
    await page.emulateMedia({contrast:'more'});
    await inspectDesk(page,false);
    await page.emulateMedia({contrast:'no-preference'});
    await page.setViewportSize({width:810,height:844});
    await verifyScoreFit(page,'149.5');
    await page.setViewportSize({width:320,height:844});
    await inspectDesk(page,true);
    await verifyTitleGlyphs(page);
    for (const [view,selector] of [['批次目录','.desk-library'],['页序','.desk-library'],['复核表单','.desk-review']]) {
      await switchScreen(page,view);
      await page.locator(selector).waitFor();
      assert.equal(await page.locator(selector).evaluate(el=>getComputedStyle(el).backgroundImage),'none');
    }
    await verifyScoreFit(page,'149.5');
    await page.locator('#teacher-score').blur();
    await page.screenshot({path:resolve(output,'wax-phone-review.png')});
    await switchScreen(page,'扫描页');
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
    await page.waitForURL(new URL('?batch=early',root).href);
    await activeBatch(page,'早期实卷案例');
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
  const approve=page.getByRole('button',{name:'确认本页',exact:true});
  const exporter=page.getByRole('button',{name:'导出批次',exact:true});
  const saved=()=>page.getByText('已保存到本机',{exact:true}).waitFor();
  const waitPaper=()=>page.locator('.paper-loading').waitFor({state:'detached'});
  const confirm=async()=>{assert.equal(await box.count(),0);await approve.click();await saved();};
  const select=async(n)=>{await page.getByRole('button',{name:new RegExp('^第 '+n+' 页，')}).click();await waitPaper();};
  const text=async(locator,includes)=>assert.ok((await locator.textContent()).includes(includes));
  await page.goto(root);
  await activeBatch(page,'合成演示批次');
  await page.locator('.paper canvas').first().waitFor();
  await waitPaper();
  const square = async(target,selector)=>{
    const corners=await target.locator(selector).evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).borderRadius));
    assert.ok(corners.length>0);
    assert.ok(corners.every(v=>v==='0px'), JSON.stringify(corners));
  };
  await square(page,'.panel,.flow-chip,.page-card,.paper,button,input[type=checkbox],textarea');
  const original=await page.request.get(root+'demo/practice.pdf');
  assert.equal(original.status(),200);
  assert.equal((await PDFDocument.load(await original.body())).getPageCount(),5);
  assert.equal(await page.getByRole('button',{name:'预设结果与原卷'}).count(),0);
  const archive=await browser.newPage();
  await listen(archive);await archive.goto(root+'demo/early-cases.html');
  await activeBatch(archive,'早期实卷案例');
  await archive.locator('.paper[data-ready="true"]').waitFor();
  assert.equal(await archive.locator('.sheet-index').innerText(),'01 / 01');
  assert.deepEqual(await archive.getByRole('navigation',{name:'批次操作'}).getByRole('button').allTextContents(),['任务与模板','导出批次']);
  await archive.close();
  assert.equal(await score.inputValue(),'');
  const btn=(name)=>page.getByRole('button',{name,exact:true});
  await page.getByRole('button',{name:'任务与模板',exact:true}).click();
  if (await page.getByLabel('批次满分').inputValue() === '') await page.getByRole('button',{name:'使用练习用 25 分细则',exact:true}).click();
  await btn('确认任务、细则与模板').click();
  assert.equal(await page.getByRole('button',{name:/验页与方向/}).count(),0);
  assert.equal(await btn('开始 AI 批阅').count(),1);
  for(let i=1;i<=5;i++){
    await select(i);await btn('处理本页').click();await btn('载入样例建议').click();
    await page.getByRole('checkbox',{name:'采用分数',exact:true}).check();await page.getByLabel(/在样张的分数格/).check();
    const marks=page.locator('.annotation-option input');for(let j=0;j<await marks.count();j++)await marks.nth(j).check();
    await btn('采用所选项').click();await btn('关闭').click();
  }
  await select(1);assert.equal(await score.inputValue(),'19');
  if(await btn('关闭提示').count())await btn('关闭提示').click();
  await page.screenshot({path:resolve(output,'desktop.png'),fullPage:true});
  await exporter.click();
  await square(page,'dialog[open],dialog[open] button');
  await text(page.getByRole('dialog'),'还有 5 页待确认');
  assert.equal(await page.getByRole('button',{name:'下载 PDF'}).isEnabled(),false);
  assert.equal(await page.getByRole('button',{name:'下载套印'}).isEnabled(),false);
  await page.getByRole('button',{name:'关闭',exact:true}).click();

  // Changing an existing mark and score must persist, and revision changes
  // after confirmation must revoke that page's confirmation.
  await page.getByRole('button',{name:'编辑文字批注'}).click();
  await page.getByLabel('落在纸上的文字').fill('Good ending! Revised.');
  await score.fill('21');
  await confirm();
  await page.getByRole('button',{name:'重新打开'}).waitFor();
  await score.fill('22.5');
  await saved();
  await approve.waitFor();
  assert.equal(await page.locator('.progress-row strong').innerText(),'0 / 5 页');
  await page.reload();
  await page.locator('.paper canvas').first().waitFor();
  await waitPaper();
  assert.equal(await score.inputValue(),'22.5');
  await page.getByRole('button',{name:'编辑文字批注'}).click();
  assert.equal(await page.getByLabel('落在纸上的文字').inputValue(),'Good ending! Revised.');
  await page.getByRole('button',{name:'顺时针旋转 90 度'}).click();
  await expectErrorNotification(page,'先移除');
  await page.getByRole('button',{name:'关闭提示'}).click();

  // Draw a separate mark using actual browser pointer gestures.
  await page.getByRole('button',{name:'下划线',exact:true}).click();
  const paper=await page.locator('.paper').boundingBox();
  await page.mouse.move(paper.x+paper.width*.35,paper.y+paper.height*.47);
  await page.mouse.down();await page.mouse.move(paper.x+paper.width*.57,paper.y+paper.height*.47,{steps:7});await page.mouse.up();
  await page.getByRole('button',{name:'编辑下划线批注'}).last().waitFor();
  assert.equal(await page.getByRole('button',{name:'编辑下划线批注'}).count(),2);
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
  assert.equal(await page.getByRole('button',{name:'下载套印'}).isEnabled(),true);
  const red=await download('下载套印','red.pdf');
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
  await text(page.locator('.stage-foot'),'246.9 × 176.4 mm · 90°');
  await page.getByRole('button',{name:'顺时针旋转 90 度'}).click();
  await waitPaper();
  await text(page.locator('.stage-foot'),'176.4 × 246.9 mm · 180°');
  assert.equal(await box.count(),0);
  await page.getByRole('button',{name:'任务与模板',exact:true}).click();
  await page.getByLabel('题名',{exact:true}).fill('Test');await page.getByLabel('完整题干').fill('Write an essay about studying.');
  if (await page.getByLabel('批次满分').inputValue() === '') await page.getByRole('button',{name:'使用练习用 25 分细则',exact:true}).click();
  await btn('确认任务、细则与模板').click();
  const manual=async()=>{
    await btn(/^(处理本页|查看本页建议)$/).click();
    await page.getByLabel('备注或处理理由').fill('Manual verification.');
    await btn('保留人工批阅').click();
    await btn('关闭').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
  };
  await manual();
  await score.fill('9');
  await confirm();
  await select(2);
  await manual();await score.fill('17');
  await page.getByRole('button',{name:'落分',exact:true}).click();
  const other=await page.locator('.paper').boundingBox();
  await page.mouse.click(other.x+other.width*.64,other.y+other.height*.18);
  await confirm();
  await exporter.click();
  for (const note of ['第 2 页的纸面规格','本批纸型或方向不一','尚未指定落分位置'])
    await text(page.getByRole('dialog'),note);
  const mixedRed=await download('下载套印','mixed-red.pdf');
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
  await page.getByText('批次已导入。',{exact:true}).waitFor();
  assert.equal(await score.inputValue(),'17');

  const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  await listen(mobile);
  await mobile.goto(root);await activeBatch(mobile,'合成演示批次');
  await mobile.locator('.paper-loading').waitFor({state:'detached'});
  for (const width of [320,390]) {
    await mobile.setViewportSize({width,height:844});
    assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
  }
  await square(mobile,'nav[aria-label="工作区视图"] button,.panel,.paper');
  await mobile.screenshot({path:resolve(output,'mobile.png'),fullPage:true});
  await switchScreen(mobile, '复核表单');
  assert.equal(await mobile.getByLabel('本页得分').inputValue(),'');
  await mobile.screenshot({path:resolve(output,'mobile-review.png'),fullPage:true});
  assert.deepEqual(errors,[]);assert.deepEqual(failed,[]);assert.deepEqual(outgoing,[]);
}
async function verifyDirectoryDisclosure(browser, root) {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? {width:320,height:760} : {width:1440,height:960},
      isMobile:mobile, hasTouch:mobile, reducedMotion:'reduce',
    });
    const directory = page.getByRole('navigation', {name:'批次目录',exact:true});
    const group = directory.getByRole('region', {name:'内置批次'});
    const toggle = group.locator('h2 button');
    const list = group.locator('.fixed-catalog');
    async function assertDisclosure(expanded) {
      assert.equal(await toggle.getAttribute('aria-expanded'), String(expanded));
      assert.equal(await toggle.getAttribute('aria-label'), expanded ? '收起内置批次' : '展开内置批次');
      assert.equal(await toggle.getAttribute('aria-controls'), await list.getAttribute('id'));
      assert.equal(await list.isVisible(), expanded);
      assert.equal(await group.getByRole('button', {name:/合成演示批次|早期实卷案例/}).count() > 0, expanded);
      assert.equal(await directory.getByRole('region', {name:'我的批次'}).isVisible(), true);
      assert.equal(await directory.getByRole('button', {name:'上传新批次'}).isEnabled(), true);
    }
    await page.goto(root);
    await activeBatch(page, '合成演示批次');
    if (mobile) await switchScreen(page, '批次目录');
    await assertDisclosure(true);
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
      assert.equal(await page.locator('.page-list button[aria-current="page"]').getAttribute('aria-label'), '第 2 页，待复核');
    }
    await assertDisclosure(false);
    await page.reload();
    await activeBatch(page, '合成演示批次');
    if (mobile) await switchScreen(page, '批次目录');
    await assertDisclosure(false);
    await toggle.press('Space');
    await assertDisclosure(true);
    await list.getByRole('button', {name:/早期实卷案例/}).click();
    await activeBatch(page, '早期实卷案例');
    if (mobile) await switchScreen(page, '批次目录');
    await toggle.click();
    await assertDisclosure(false);
    assert.equal(await page.locator('.sheet-index').textContent(), '01 / 01');
    const pdf = await PDFDocument.create();
    pdf.addPage([300,400]);
    await page.locator('input[type=file]').setInputFiles({
      name:'示例上传.pdf', mimeType:'application/pdf', buffer:Buffer.from(await pdf.save()),
    });
    await activeBatch(page, '示例上传');
    if (mobile) await switchScreen(page, '批次目录');
    await assertDisclosure(false);
    assert.equal(await directory.getByRole('button', {name:/示例上传.*本机 PDF/}).isVisible(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({path:resolve(output, mobile ? 'folded-builtins-320.png' : 'folded-builtins-desktop.png')});
    await page.close();
  }
}
let browser;
try {
  browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const root=origin+prefix;
  const cases = {
    photo: async () => (await import('./photo-browser.mjs')).verifyPhotoImport({browser,root,output}),
    appearance: () => verifyAppearance(browser,root),
    sidebars: () => verifySidebarWidths(browser,root),
    notifications: () => verifyNotifications({browser,root}),
    settings: () => verifySiteSettings({browser,origin,root,output}),
    blockers: () => verifyBlockerHints({browser,origin,root,output}),
    motion: () => verifyMotion({browser,origin,root}),
    desk: () => verifyDesk(browser,root),
    directory: () => verifyDirectoryDisclosure(browser,root),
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
    await cases[name]();
  }
  if (!names.length) {
    const files=['wax-desktop.png','wax-settings-focus.png','wax-phone-review.png','home-desktop.png','home-320.png','home-390.png','batch-directory-390.png','assistant-390.png',
      'site-settings-en-320.png','correction-location-pixels.json','approved-whole-page-390.png','whole-page-adopted-mark.png','teacher-review-390.png','layout-geometry.json',
      'annotated.pdf','red.pdf','calibration.pdf','mixed.pdf','mixed-red.pdf','mock-audit.json','template-mock-audit.json',
      'queue-stream-desktop.png','queue-stream-mobile.png','queue-paper-mobile.png','queue-wire-check.json'];
    const artifacts=Object.fromEntries(await Promise.all(files.map(async name => [
      name, createHash('sha256').update(await readFile(resolve(output,name))).digest('hex'),
    ])));
    await writeFile(resolve(output,'browser-receipt.json'),JSON.stringify({
      completedAt:new Date().toISOString(), chromium:browser.version(), route:prefix, passed:Object.keys(cases),
      network:'local Pages-subpath server, intercepted model metadata and Responses, external DNS blocked', artifacts,
    },null,2));
  }
  console.log('Chromium E2E passed. Artifacts: '+output);
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(r=>server.close(r));
}
