import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {canvasLabelInk} from './label-pixels.mjs';
import {expectErrorNotification} from './notifications-browser.mjs';

export async function verifyDragTouch({browser,origin,root,output}) {
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    deviceScaleFactor:2,reducedMotion:'reduce',serviceWorkers:'block'});
  const page=await ctx.newPage(), cdp=await ctx.newCDPSession(page);
  page.setDefaultTimeout(10000);
  const button=name=>page.getByRole('button',{name,exact:true});
  const sheet=page.locator('.paper[data-ready="true"]');
  const target=page.locator('.ink-move-target[data-kind="mark"]');
  const painted=()=>canvasLabelInk(sheet.locator('.paper-ink'));
  const errorLog=[], foreign=[];
  page.on('pageerror',e=>errorLog.push(e.message));
  await ctx.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin===origin || ['data:','blob:'].includes(url.protocol)) return route.continue();
    foreign.push(url.origin);
    return route.abort();
  });
  let contactId=0;
  function touch(type,point) {
    if(type==='touchStart') contactId++;
    return cdp.send('Input.dispatchTouchEvent',{type,touchPoints:point?[{...point,id:contactId,radiusX:5,radiusY:5}]:[]});
  }
  const contactPause=ms=>new Promise(done=>setTimeout(done,ms));
  async function tapButton(name) {
    const control=button(name);
    await control.scrollIntoViewIfNeeded();
    // Let any horizontal toolbar scroll finish before starting the next gesture.
    await contactPause(400);
    const box=await control.boundingBox();
    await touch('touchStart',{x:box.x+box.width/2,y:box.y+box.height/2});
    // Give Chromium a realistic contact duration before it synthesizes a click.
    await contactPause(75);
    await touch('touchEnd');
  }
  async function savedPages() {
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    await page.getByText('已保存到本机',{exact:true}).waitFor({state:'attached'});
    return page.evaluate(async()=>{
      const read=req=>new Promise((ok,fail)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);});
      const db=await read(indexedDB.open('essay-grader-v1'));
      try {
        const active=await read(db.transaction('settings').objectStore('settings').get('active'));
        const batch=await read(db.transaction('batches').objectStore('batches').get(active));
        if (batch.kind !== 'demo') throw new Error('Expected the practice assignment');
        return batch.pages.slice(0,2).map(({angle,revision,marks})=>({angle,revision,marks}));
      } finally {db.close();}
    });
  }
  async function tools() {
    const toggle=button('批注工具');
    if(await toggle.getAttribute('aria-expanded')!=='true') await tapButton('批注工具');
  }
  async function drawCircle() {
    await tools();
    await tapButton('圈画');
    await sheet.and(page.locator('.paper-draw')).waitFor();
    const box=await sheet.boundingBox();
    const point=(x,y)=>({x:box.x+x*box.width,y:box.y+y*box.height});
    await touch('touchStart',point(.28,.29));
    await contactPause(65);
    await touch('touchMove',point(.37,.35));
    await contactPause(65);
    await touch('touchEnd');
    await tools();
    await tapButton('选择');
    await target.waitFor();
    return box;
  }
  async function beginDrag(dx,dy) {
    const sheetBox=await sheet.boundingBox(), handle=await target.boundingBox();
    const from={x:handle.x+handle.width/2,y:handle.y+handle.height/2};
    await touch('touchStart',from);
    await contactPause(65);
    await touch('touchMove',{x:from.x+dx*sheetBox.width,y:from.y+dy*sheetBox.height});
    await contactPause(65);
  }
  function geometry(mark,expected,box) {
    for(const k of ['x','x2','y','y2']) {
      const dimension=k.startsWith('x') ? box.width : box.height;
      assert.ok(Math.abs(mark[k]-expected[k])*dimension<=2,`Wrong ${k} on oriented paper: ${mark[k]} vs ${expected[k]}`);
    }
  }
  const initial={x:.28,y:.29,x2:.37,y2:.35};
  try {
    await page.goto(root); await page.locator(".start-example").click();
    await sheet.waitFor();
    const firstBox=await drawCircle();
    const first=(await savedPages())[0];
    assert.equal(first.marks.length,1); geometry(first.marks[0],initial,firstBox);
    const originalInk=(await painted()).bounds;
    await beginDrag(.10,.06);
    await sheet.and(page.locator('[data-drag="moving"]')).waitFor();
    const previewInk=(await painted()).bounds;
    assert.ok(Math.abs((previewInk.left+previewInk.right-originalInk.left-originalInk.right)/2-.10)<.006);
    assert.ok(Math.abs((previewInk.top+previewInk.bottom-originalInk.top-originalInk.bottom)/2-.06)<.006);
    assert.deepEqual((await savedPages())[0],first,'Moving a finger should update only the preview');
    await touch('touchEnd');
    const moved=(await savedPages())[0];
    assert.equal(moved.revision,first.revision+1);
    assert.equal(moved.marks.length,1); assert.equal(moved.marks[0].id,first.marks[0].id);
    geometry(moved.marks[0],{x:.38,y:.35,x2:.47,y2:.41},firstBox);
    const committedInk=(await painted()).redHash;
    await beginDrag(-.07,.05);
    await touch('touchCancel');
    assert.deepEqual((await savedPages())[0],moved,'Touch cancellation must preserve the saved mark and revision');
    const afterCancelInk=(await painted()).redHash;
    assert.equal(afterCancelInk,committedInk,'Touch cancellation must restore the original painted pixels');
    await tapButton('顺时针旋转 90 度');
    await expectErrorNotification(page,'请先移除本页的卷面批注和分数标记');
    await button('关闭提示').tap();
    assert.deepEqual((await savedPages())[0],moved);

    await beginDrag(.04,.03);
    // Activate navigation with a keyboard while the touch contact remains down.
    await button('下一页').press('Enter');
    await sheet.and(page.getByLabel('第 2 页扫描件，纸面批注预览',{exact:true})).waitFor();
    await touch('touchEnd');
    const next=await savedPages();
    assert.deepEqual(next[0],moved); assert.equal(next[1].marks.length,0);
    await tools();
    await tapButton('顺时针旋转 90 度');
    await page.waitForFunction(()=>{const b=document.querySelector('.paper[data-ready="true"]')?.getBoundingClientRect();return b && b.width>b.height;});
    await tapButton('放大');
    await page.locator('.zoom').filter({hasText:/^125%$/}).waitFor();
    const wideBox=await drawCircle();
    const second=(await savedPages())[1];
    assert.equal(second.angle,90); assert.equal(second.marks.length,1);
    geometry(second.marks[0],initial,wideBox);
    await beginDrag(.08,-.05); await touch('touchEnd');
    const rotated=(await savedPages())[1];
    assert.equal(rotated.revision,second.revision+1);
    geometry(rotated.marks[0],{x:.36,y:.24,x2:.45,y2:.30},wideBox);
    await tapButton('缩小');
    await page.locator('.zoom').filter({hasText:/^100%$/}).waitFor();
    await sheet.waitFor();
    const smallBox=await sheet.boundingBox();
    assert.ok(smallBox.width<wideBox.width-5,'Zooming out must change the displayed geometry');
    await beginDrag(-.04,.04); await touch('touchEnd');
    const final=(await savedPages())[1];
    geometry(final.marks[0],{x:.32,y:.28,x2:.41,y2:.34},smallBox);
    await page.reload(); await sheet.waitFor();
    assert.deepEqual(await savedPages(),[moved,final]);
    assert.deepEqual(foreign,[]); assert.deepEqual(errorLog,[]);
    await writeFile(resolve(output,'drag-touch.json'),JSON.stringify({viewport:page.viewportSize(),
      firstPage:moved,rotatedPage:final,zoomWidths:{at125:wideBox.width,at100:smallBox.width},
      ink:{original:originalInk,duringDrag:previewInk,beforeCancel:committedInk,afterCancel:afterCancelInk}},null,2));
  } finally {await ctx.close();}
}
