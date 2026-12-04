import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { activeBatch } from './desk-layout.mjs';

const button = (page, name) => page.getByRole('button', {name, exact:true});
const queue = page => page.getByRole('region', {name:'AI 批阅队列', exact:true});
const phase = (page, value) => page.locator('[aria-label="AI 批阅队列"][data-phase="' + value + '"]').waitFor();
const fakeKey = 'queue-local-test';
const endpoint = 'https://api.openai.com/v1/responses';
const usage = {
  input_tokens:2080, output_tokens:680, total_tokens:2760, output_tokens_details:{reasoning_tokens:450},
  input_tokens_details:{cached_tokens:400, cache_write_tokens:260,
    cache_write_tokens_details:{ttl_30m_tokens:200,ttl_12h_tokens:60}},
};
const privateReasoning = '内部测试哨兵不应显示';
const pendingText = '正在分包的合成回包';
const sse = (type, fields = {}) => Buffer.from('event: ' + type + '\r\ndata: ' +
  JSON.stringify({type, ...fields}) + '\r\n\r\n');
const envelope = (status, text, metered = true) => ({
  id:'resp_offline_queue', model:'gpt-6.2-sol', service_tier:'default', status,
  ...(metered ? {usage} : {}),
  output:text ? [{type:'message',role:'assistant',content:[{type:'output_text',text}]}] : [],
});

async function readDemo(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('essay-grader-v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const all = await new Promise((resolve, reject) => {
        const req = db.transaction('batches').objectStore('batches').getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return all.find(b => b.kind === 'demo');
    } finally { db.close(); }
  });
}

// Real chunked HTTP locally. Only the test's official endpoint is substituted. The key is dropped
// before loopback and external DNS is blocked by the Chromium launcher.
async function mockServer(ctx, origin, setStreamRoute) {
  const expected = [], calls = [], unexpected = [];
  const local = origin + '/test/stream-responses';
  setStreamRoute(async (req, res) => {
    const slot = expected.shift();
    try {
      assert.ok(slot, 'Unexpected POST');
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/test/stream-responses');
      assert.equal(req.headers.authorization, undefined);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      assert.equal(body.stream, true);
      assert.equal(body.store, false);
      assert.equal(body.service_tier, 'default');
      assert.equal(body.model, 'gpt-6.2-sol');
      assert.equal(body.reasoning.effort, 'medium');
      assert.equal(body.text.format.name, 'essay_review');
      assert.equal(body.input.length, 1);
      const [text, image] = body.input[0].content;
      assert.deepEqual(body.input[0].content.map(c => c.type), ['input_text','input_image']);
      assert.equal(image.image_url === slot.image, true, 'Sent crop differs from preview');
      assert.deepEqual(JSON.parse(text.text), slot.context);
      calls.push(slot.index);
      res.writeHead(200, {'Content-Type':'text/event-stream',
        'Cache-Control':'no-store'});
      res.flushHeaders();
      const closed = new Promise(r => res.once('close', r));
      slot.resolve({res, closed});
    } catch (e) {
      unexpected.push(String(e));
      slot?.reject(e);
      res.destroy();
    }
  });
  await ctx.addInitScript(({endpoint, local}) => {
    const fetchPage = window.fetch.bind(window);
    window.fetch = (url, options) => {
      if (String(url) !== endpoint) return fetchPage(url, options);
      return fetchPage(local, {...options, headers:{'Content-Type':'text/plain'}});
    };
  }, {endpoint, local});
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:','blob:'].includes(url.protocol))
      return route.continue();
    unexpected.push(url.origin);
    return route.abort();
  });
  return {
    calls,
    expect(index, image, context) {
      const slot = Promise.withResolvers();
      expected.push({...slot, index, image, context});
      return async () => {
        let timer;
        try {
          return await Promise.race([slot.promise, new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('Selected page did not reach the loopback SSE server')), 9000);
          })]);
        } finally { clearTimeout(timer); }
      };
    },
    assertClean() { assert.deepEqual(unexpected, []); assert.equal(expected.length, 0); },
    close() { setStreamRoute(null); },
  };
}

async function choose(page, indices) {
  const before = await readDemo(page);
  const scope = page.getByLabel('批阅范围');
  await button(page,'查看待发送整页').click();
  await scope.selectOption('custom');
  for (let i=0; i<before.pages.length; i++) {
    await page.getByLabel('选择第 ' + (i+1) + ' 页', {exact:true}).setChecked(indices.includes(i));
  }
  const images = [];
  for (const index of indices) {
    if (indices.length > 1) await page.getByLabel('预览待发送页').selectOption(String(index));
    const image = page.getByAltText('将发送的整页 JPEG');
    await image.evaluate(el => el.decode());
    images.push(await image.getAttribute('src'));
  }
  const send = button(page,'批阅 ' + indices.length + ' 页');
  await send.click({trial:true});
  return {images,send,context:{task:before.setup.task, rubric:before.setup.rubric, maximum:before.maxScore}};
}

function result(context, transcript = 'The work there teach me something I had') {
  return JSON.stringify({
    taskMatch:'match', taskEvidence:context.task.prompt.slice(0,100), legible:true, transcript, summary:pendingText,
    breakdown:context.rubric.map(c => ({id:c.id,points:c.weight,reason:'合成证据。'})),
    corrections:[], uncertainties:[],
  });
}

async function writeSplit(response, packet, marker) {
  const offset = packet.indexOf(Buffer.from(marker));
  assert.ok(offset >= 0);
  response.write(packet.subarray(0,offset+1));
  await delay(35);
  response.write(packet.subarray(offset+1));
}

export async function verifyStreamQueue({browser, root, origin, output, setStreamRoute}) {
  const ctx = await browser.newContext({viewport:{width:1440,height:960}, serviceWorkers:'block'});
  const mock = await mockServer(ctx, origin, setStreamRoute);
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(root);
    await activeBatch(page,'合成演示批次');
    await button(page,'任务与模板').click();
    if (await page.getByLabel('批次满分').inputValue() === '')
      await button(page,'使用练习用 25 分细则').click();
    await button(page,'确认任务、细则与模板').click();
    await button(page,'连接 API').click();
    await page.getByLabel('个人项目 Key').fill(fakeKey);
    await button(page,'在本标签页启用').click();
    assert.equal(await queue(page).count(), 0);

    // On page 1 and then page 3, compare exact approved pixels before allowing each POST.
    const start = await choose(page,[0,2]);
    const text = result(start.context);
    const a = mock.expect(0,start.images[0],start.context);
    const b = mock.expect(2,start.images[1],start.context);
    assert.deepEqual(mock.calls, []);
    await start.send.click();
    const {res:first} = await a();
    await phase(page,'waiting');
    assert.deepEqual(mock.calls,[0]);
    assert.equal(await queue(page).count(), 1);
    assert.doesNotMatch(await queue(page).locator('[data-metric=input]').innerText(), /\d/);
    first.write(sse('response.reasoning_text.delta', {delta:privateReasoning}));
    const cut = text.indexOf(pendingText) + pendingText.length;
    const firstPart = text.slice(0,cut);
    await writeSplit(first, sse('response.output_text.delta',{delta:firstPart}),pendingText);
    await phase(page,'receiving');
    const metric = name => queue(page).locator('[data-metric="' + name + '"]');
    const est = value => Math.ceil(Buffer.byteLength(value)/4);
    await metric('output').filter({hasText:String(est(firstPart))}).waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(), new RegExp(pendingText+'|'+privateReasoning));
    const announcement = page.locator('[data-queue-announcement]');
    assert.equal(await announcement.count(),1);
    const firstAnnouncement = await announcement.innerText();
    const announcementChanges = await announcement.evaluateHandle(node => {
      const changes = {count:0};
      new MutationObserver(() => changes.count++).observe(node, {subtree:true, characterData:true, childList:true});
      return changes;
    });
    const firstEstimate = await metric('output').innerText();
    await delay(650);
    assert.equal(await metric('output').innerText(), firstEstimate, 'Waiting must not generate tokens');
    first.write(sse('response.output_text.delta',{delta:text.slice(cut)}));
    await metric('output').filter({hasText:String(est(text))}).waitFor();
    assert.match(await metric('rate').innerText(), /[1-9]/);
    assert.equal(await announcement.innerText(),firstAnnouncement);
    assert.equal(await announcementChanges.evaluate(changes => changes.count),0);
    await announcementChanges.dispose();
    first.write(sse('response.output_text.done',{text}));
    await delay(160);
    assert.match(await metric('output').innerText(),new RegExp('\\b'+est(text)+'\\b'));
    assert.deepEqual(mock.calls,[0]);
    assert.doesNotMatch(await page.locator('body').innerText(),new RegExp(pendingText+'|'+privateReasoning));

    // View the same live queue on the workbench without opening another request.
    await button(page,'关闭').click();
    await phase(page,'receiving');
    assert.equal(await queue(page).count(),1);
    await button(page,'收起内置批次').click();
    await page.getByRole('button',{name:/^第 2 页，/}).click();
    assert.match(await queue(page).locator('.queue-current').innerText(), /第 1 页/);
    assert.deepEqual(mock.calls,[0]);
    await button(page,'展开内置批次').click();
    await page.screenshot({path:resolve(output,'queue-stream-desktop.png')});
    first.end(sse('response.completed',{response:envelope('completed',text)}));
    const {res:second} = await b();
    await phase(page,'waiting');
    assert.deepEqual(mock.calls,[0,2]);
    // A completed response with missing usage still produces a usable review.
    second.end(sse('response.completed',{response:envelope('completed',result(start.context,'A volunteer helped me measure the boards, but the wet wood was too heavy.'),false)}));
    await queue(page).and(page.locator('[data-active="false"]')).waitFor();
    await page.getByText('本机工作台',{exact:true}).waitFor();
    let runs = (await readDemo(page)).runs;
    assert.deepEqual(runs.map(r=>r.status), ['ready','ready']);
    assert.ok(runs.every(run => run.inputScope === 'whole-page' && run.maskCount === 0));
    assert.equal(runs[0].usage.input,2080);
    assert.equal(runs[0].usage.output,680);
    assert.equal(runs[0].usage.estimate.cached,400);
    assert.equal(runs[0].usage.estimate.nanoUSD,10480000);
    assert.equal(runs[1].usage,null);

    // Incomplete and disconnected replies have different accounting evidence.
    for (const metered of [true,false]) {
      const next = await choose(page,[0]);
      const response = mock.expect(0,next.images[0],next.context);
      await next.send.click();
      const {res} = await response();
      await phase(page,'waiting');
      if (metered) {
        res.end(sse('response.incomplete',{response:{...envelope('incomplete',null),
          incomplete_details:{reason:'max_output_tokens'}}}));
      } else {
        res.write(sse('response.output_text.delta',{delta:pendingText}));
        await phase(page,'receiving');
        res.end(); // EOF before a terminal event
      }
      await phase(page,'failed');
      await page.getByText('本机工作台',{exact:true}).waitFor({state:'attached'});
      runs = (await readDemo(page)).runs;
      assert.equal(runs.at(-1).status,'failed');
      assert.equal(runs.at(-1).usage?.estimate?.nanoUSD ?? null,metered ? 10480000 : null);
      if (metered) {
        assert.equal((await metric('input').innerText()).replaceAll(',',''), '2080');
        assert.equal(await metric('output').innerText(),'680');
        assert.equal(await metric('cached').innerText(),'400');
        assert.equal(await metric('cost').innerText(),'$0.01048');
      } else assert.match(await metric('cost').innerText(), /未能估算|未知|无回执/);
      await button(page,'关闭').click();
    }

    // A terminal cancellation from the service can have a billable receipt.
    const serverCancelled = await choose(page,[0,4]);
    const sent = mock.expect(0,serverCancelled.images[0],serverCancelled.context);
    await serverCancelled.send.click();
    const cancelled = await sent();
    cancelled.res.end(sse('response.cancelled',{response:envelope('cancelled',null)}));
    await phase(page,'cancelled');
    await queue(page).and(page.locator('[data-active="false"]')).waitFor();
    await queue(page).getByText('逐页记录', {exact:true}).click();
    assert.match(await queue(page).locator('[data-source-index="4"]').innerText(),/未发送/);
    assert.equal(await metric('cost').innerText(),'$0.01048');
    await page.getByText('本机工作台',{exact:true}).waitFor({state:'attached'});
    assert.deepEqual((await readDemo(page)).runs.slice(-2).map(r=>r.status), ['cancelled','cancelled']);
    await button(page,'关闭').click();

    // Mobile user stops in flight via keyboard. The selected second page must never be sent.
    await page.setViewportSize({width:390,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    await button(page,'复核表单').click();
    const next = await choose(page,[0,1]);
    const active = mock.expect(0,next.images[0],next.context);
    await next.send.click();
    const {res,closed} = await active();
    res.write(sse('response.output_text.delta',{delta:pendingText}));
    await phase(page,'receiving');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
    await button(page,'关闭').click();
    await button(page,'扫描页').click();
    const mobileProgress = button(page,'查看批阅进度');
    assert.match(await mobileProgress.innerText(),/第 1 页.*完成 0 \/ 2/s);
    await page.screenshot({path:resolve(output,'queue-paper-mobile.png')});
    await mobileProgress.click();
    await phase(page,'receiving');
    await delay(300);
    res.write(sse('response.output_text.delta',{delta:'这也是合成增量，仅用于模拟采样。'}));
    await metric('rate').filter({hasText:/[1-9]/}).waitFor();
    await queue(page).evaluate(section => {
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) throw Error('Reduced motion is inactive');
      if (section.getAnimations({subtree:true}).some(a => a.playState === 'running'))
        throw Error('Queue motion still runs under reduced motion');
    });
    const stop = button(queue(page),'停止队列');
    await page.setViewportSize({width:320,height:720});
    await page.emulateMedia({reducedMotion:'reduce',forcedColors:'active'});
    assert.ok(await page.evaluate(() => matchMedia('(forced-colors: active)').matches));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false);
    assert.equal(await queue(page).locator('.queue-current').isVisible(),true);
    assert.match(await queue(page).locator('.queue-current').innerText(), /第 1 页/);
    assert.match(await metric('output').innerText(), /[1-9]/);
    await stop.click({trial:true});
    await stop.focus();
    assert.ok(await stop.evaluate(el => el === document.activeElement));
    await page.emulateMedia({reducedMotion:'reduce',forcedColors:'none'});
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:resolve(output,'queue-stream-mobile.png')});
    await stop.focus();
    await page.keyboard.press('Enter');
    await closed;
    await phase(page,'cancelled');
    await page.getByText('本机工作台',{exact:true}).waitFor({state:'attached'});
    runs = (await readDemo(page)).runs;
    assert.equal(runs.length,8);
    assert.deepEqual(runs.slice(-2).map(r=>r.status),['cancelled','cancelled']);
    assert.ok(runs.slice(-2).every(r=>!r.usage && !r.result));
    assert.equal(new Set(runs.map(r=>r.basis.attemptId)).size,runs.length);
    assert.deepEqual(mock.calls,[0,2,0,0,0,0]);
    await page.reload();
    await page.locator('.paper canvas').first().waitFor();
    assert.equal(await queue(page).count(),0);
    const restored = (await readDemo(page)).runs;
    assert.deepEqual(restored.map(r=>r.usage?.estimate?.nanoUSD ?? null),
      [10480000,null,10480000,null,10480000,null,null,null]);
    assert.equal(JSON.stringify(restored).includes(privateReasoning),false);
    assert.deepEqual(mock.calls,[0,2,0,0,0,0]);
    mock.assertClean();
    assert.deepEqual(errors,[]);
    await writeFile(resolve(output,'queue-wire-check.json'), JSON.stringify({
      transport:'Chromium streaming fetch with locally substituted loopback endpoint',
      sentPages:mock.calls.map(i=>i+1), statuses:restored.map(r=>r.status),
      costsNanoUSD:restored.map(r=>r.usage?.estimate?.nanoUSD ?? null),
      externalProviderCalls:0,
    },null,2));
  } catch (error) {
    console.log('Queue failure before completion:', mock.calls, await queue(page).getAttribute('data-phase', {timeout:500}).catch(()=>null));
    throw error;
  } finally {
    await ctx.close();
    await mock.close();
  }
}
