
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,extname} from 'node:path';
import {PDFDocument,PDFName,PDFDict,rgb,degrees} from 'pdf-lib';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const dist=resolve('dist');
const output=process.env.QA_DIR || resolve(tmpdir(),'essay-browser-qa');
await mkdir(output,{recursive:true});
const type={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
  '.json':'application/json','.pdf':'application/pdf','.wasm':'application/wasm'};
const prefix='/essay-grader/';
const server=createServer(async(req,res)=>{
  try{
    const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if(!path.startsWith(prefix))throw new Error();
    const file=resolve(dist,path.slice(prefix.length)||'index.html');
    if(!file.startsWith(dist+'/'))throw new Error();
    res.setHeader('Content-Type',type[extname(file)]||'application/octet-stream');
    res.end(await readFile(file));
  }catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try {
  browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const errors=[], outgoing=[],failed=[];
  function listen(page){
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('request',req=>{if(!req.url().startsWith(origin+'/')&&!req.url().startsWith('blob:')&&!req.url().startsWith('data:'))outgoing.push(req.url());});
    page.on('response',r=>{if(r.status()>=400)failed.push([r.status(),r.url()]);});
  }
  const page=await browser.newPage({viewport:{width:1440,height:960}});
  listen(page);
  const root=origin+prefix;
  const score=page.getByLabel('本页得分');
  const box=page.getByLabel('已核对页码与正向');
  const approve=page.getByRole('button',{name:'确认本页',exact:true});
  const exporter=page.getByRole('button',{name:'导出批次',exact:true});
  const saved=()=>page.getByText('已保存在本机',{exact:true}).waitFor();
  const waitPaper=()=>page.locator('.paper-loading').waitFor({state:'detached'});
  const confirm=async()=>{await box.check();await approve.click();await saved();};
  const select=async(n)=>{await page.getByRole('button',{name:new RegExp('^第 '+n+' 页，')}).click();await waitPaper();};
  const text=async(locator,includes)=>assert.ok((await locator.textContent()).includes(includes));
  await page.goto(root);
  await page.getByText('合成演示批次',{exact:true}).waitFor();
  await page.locator('.paper canvas').first().waitFor();
  await waitPaper();
  assert.equal(await score.inputValue(),'19');
  await page.screenshot({path:resolve(output,'desktop.png'),fullPage:true});
  await exporter.click();
  await text(page.getByRole('dialog'),'还有 5 页未确认');
  assert.equal(await page.getByRole('button',{name:'下载 PDF'}).isEnabled(),false);
  assert.equal(await page.getByRole('button',{name:'下载套印'}).isEnabled(),false);
  await page.getByRole('button',{name:'关闭',exact:true}).click();

  // Changing an existing mark and score must persist, and revision changes
  // after confirmation must revoke that page's confirmation.
  await page.getByRole('button',{name:'编辑文字批注'}).click();
  await page.getByLabel('落在纸上的文字').fill('Good ending! Revised.');
  await score.fill('21');
  await confirm();
  await page.getByRole('button',{name:'已确认 · 下一待复核页'}).waitFor();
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
  await text(page.getByRole('alert'),'先移除');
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
  assert.equal(await page.getByRole('button',{name:'下载套印'}).isEnabled(),false);
  await page.getByLabel(/我已核对要套印/).check();
  const red=await download('下载套印','red.pdf');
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
  await page.getByText('check-order',{exact:true}).waitFor();
  await waitPaper();
  assert.equal(await score.inputValue(),'');
  await text(page.locator('.stage-foot'),'246.9 × 176.4 mm · 90°');
  await page.getByRole('button',{name:'顺时针旋转 90 度'}).click();
  await waitPaper();
  await text(page.locator('.stage-foot'),'176.4 × 246.9 mm · 180°');
  assert.equal(await box.isChecked(),false);
  await score.fill('9');
  await page.getByRole('button',{name:'落分',exact:true}).click();
  const sheet=await page.locator('.paper').boundingBox();
  await page.mouse.click(sheet.x+sheet.width*.79,sheet.y+sheet.height*.12);
  await confirm();
  await select(2);
  await score.fill('17');
  await page.getByRole('button',{name:'落分',exact:true}).click();
  const other=await page.locator('.paper').boundingBox();
  await page.mouse.click(other.x+other.width*.64,other.y+other.height*.18);
  await confirm();
  await exporter.click();
  await text(page.getByRole('dialog'),'第 2 页存在裁剪');
  await page.getByLabel(/我已核对要套印/).check();
  assert.equal(await page.getByRole('button',{name:'下载套印'}).isEnabled(),false);
  const mixed=await download('下载 PDF','mixed.pdf');
  assert.deepEqual(mixed.getPages().map(r=>r.getSize()),[{width:500,height:700},{width:400,height:600}]);
  // Reimporting identical bytes under another filename preserves the same reviews.
  await exporter.waitFor();
  await page.locator('input[type=file]').setInputFiles({name:'duplicate-different-name.pdf',mimeType:'application/pdf',buffer:Buffer.from(synthetic)});
  await page.getByText('check-order',{exact:true}).waitFor();
  await page.getByText('已打开：2 页，保留原 PDF 页序。',{exact:true}).waitFor();
  assert.equal(await score.inputValue(),'9');

  const mobile=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
  listen(mobile);
  await mobile.goto(root);await mobile.getByText('合成演示批次',{exact:true}).waitFor();
  await mobile.locator('.paper-loading').waitFor({state:'detached'});
  assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await mobile.screenshot({path:resolve(output,'mobile.png'),fullPage:true});
  await mobile.getByRole('button',{name:'复核表单',exact:true}).click();
  assert.equal(await mobile.getByLabel('本页得分').inputValue(),'19');
  await mobile.screenshot({path:resolve(output,'mobile-review.png'),fullPage:true});
  assert.deepEqual(errors,[]);assert.deepEqual(failed,[]);assert.deepEqual(outgoing,[]);
  console.log('Chromium E2E passed: demo rendering, revision/persistence, pointer mark, exports, overlay equality/transparency, rotation, crop gate, content-bound reimport, mobile, no external requests.');
  console.log('Verification artifacts: '+output);
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(r=>server.close(r));
}
