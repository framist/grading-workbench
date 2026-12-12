import { showTranscript, showSuggestions, showEditor } from './desk-layout.mjs';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { activeBatch } from './desk-layout.mjs';

const button = (page, name) => page.getByRole('button', {name, exact:true});
const queue = page => page.getByRole('region', {name:'AI 批阅进度', exact:true});
const phase = (page, value) => page.locator('[aria-label="AI 批阅进度"][data-phase="' + value + '"]').waitFor();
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
  const expected = [], calls = [], unexpected = [], activity = [];
  const openPages = new Map();
  const local = origin + '/test/stream-responses';
  setStreamRoute(async (req, res) => {
    let slot;
    try {
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/test/stream-responses');
      assert.equal(req.headers.authorization, undefined);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      assert.equal(body.stream, true);
      assert.equal(body.store, false);
      assert.equal(body.model, 'gpt-6.2-sol');
      assert.equal(body.text.format.name, 'essay_review');
      assert.equal(body.input.length, 1);
      const [text, image] = body.input[0].content;
      assert.deepEqual(body.input[0].content.map(c => c.type), ['input_text','input_image']);
      // Parallel requests may reach loopback out of order. Bind the attempt to the exact viewed JPEG.
      const index = expected.findIndex(item => item.image === image.image_url);
      assert.notEqual(index, -1, 'Unexpected POST or page differs from preview');
      [slot] = expected.splice(index, 1);
      assert.equal(body.service_tier,slot.speed);
      assert.equal(body.reasoning.effort,slot.effort);
      assert.deepEqual(JSON.parse(text.text), slot.context);
      calls.push(slot.index);
      openPages.set(res,slot.index + 1);
      activity.push({started:slot.index + 1, effort:body.reasoning.effort, speed:body.service_tier,
        inFlight:[...openPages.values()].sort((a,b)=>a-b)});
      const released = () => openPages.delete(res);
      res.once('finish',released);
      res.once('close',released);
      res.writeHead(200, {'Content-Type':slot.lateJSON ? 'application/json' : 'text/event-stream',
        'Cache-Control':'no-store'});
      res.flushHeaders();
      const closed = new Promise(r => res.once('close', r));
      const correction = body.text.format.schema.properties.corrections.items;
      const hasLabelLayout = correction.anyOf?.some(branch => branch.properties.labelLocation?.type === 'object') ?? false;
      slot.resolve({res, closed, hasLabelLayout, instructions: body.instructions});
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
      // For the explicit late-receipt case only, simulate an already-buffered terminal JSON
      // still reaching the app after cancellation. Its real application AbortSignal stays aborted.
      return fetchPage(local, {...options, ...(window.__lateQueueReceipt ? {signal:undefined} : {}),
        headers:{'Content-Type':'text/plain'}});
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
    calls, activity,
    expect(index, image, context, {effort='medium', speed='default', lateJSON=false}={}) {
      const slot = Promise.withResolvers();
      expected.push({...slot, index, image, context, effort, speed, lateJSON});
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

async function revealUsage(page) {
  const summaries = queue(page).locator('.queue-usage:not([open]) > summary');
  while (await summaries.count()) await summaries.first().press('Enter');
  await queue(page).locator('[data-metric=input]').first().waitFor();
}

async function assertInlineMeter(page) {
  const meter = queue(page).locator('summary.queue-meter');
  assert.equal(await meter.getAttribute('aria-label'), '本页模型 Token 用量');
  const lines = await meter.locator(':scope > span').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().top));
  assert.equal(lines.length,2);
  assert.ok(Math.max(...lines) - Math.min(...lines) < 2, 'The usage link and cost fit on one line');
  const detail = await meter.getAttribute('title');
  assert.match(detail,/输入/); assert.match(detail,/可见输出采样速率/);

}

async function choose(page, indices) {
  await page.getByRole('dialog').waitFor({state:'hidden'});
  const before = await readDemo(page);
  await button(page,'请 AI 先批').click();
  const selector = page.getByRole('group', {name:'批阅页码'});
  await button(page,'清空').click();
  assert.equal(await button(page,'批阅 0 页').isDisabled(), true);
  for (const i of indices) {
    await selector.getByRole('checkbox', {name:`选择第 ${i + 1} 页`, exact:true}).check();
  }
  const images = [];
  for (const index of indices) {
    const preview = selector.getByLabel('预览页码');
    await preview.fill(String(index + 1));
    assert.equal(await preview.inputValue(), String(index + 1));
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

async function openConnectedDemo(page,root,settings) {
  await page.goto(root); await page.locator(".start-example").click();
  await activeBatch(page,'试批样卷');
  await button(page,'题目与批阅要求').click();
  if (await page.getByLabel('作业满分').inputValue() === '')
    await button(page,'使用练习用 25 分细则').click();
  await button(page,'确认批阅要求').click();
  await button(page,'设置').click();
  await page.locator('.advanced-settings > summary').click();
  await page.getByRole('slider',{name:'AI 批注复核轮数'}).press('Home');
  await page.getByLabel('Api Key', { exact: true }).fill(fakeKey);
  if (settings) {
    await page.getByLabel('推理强度',{exact:true}).selectOption(settings.effort);
    await page.getByLabel('服务速度',{exact:true}).selectOption(settings.speed);
  }
  await button(page,'启用连接').click();
}

export async function verifyStreamQueue({browser, root, origin, output, setStreamRoute}) {
  const ctx = await browser.newContext({viewport:{width:1440,height:960}, serviceWorkers:'block'});
  const mock = await mockServer(ctx, origin, setStreamRoute);
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await openConnectedDemo(page,root);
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
    await button(page, '返回欢迎页').click();
    await page.locator('.toast').filter({hasText:'正在批阅，请等待完成'}).waitFor();
    await button(page, '关闭提示').click();
    await page.goBack();
    await page.waitForURL(root + 'sample/');
    await page.locator('.toast').filter({hasText:'正在批阅，请等待完成'}).waitFor();
    await button(page, '关闭提示').click();
    assert.deepEqual(mock.calls,[0]);
    assert.equal(await queue(page).count(), 1);
    await revealUsage(page);
    const metric = name => queue(page).locator('[data-metric="' + name + '"]');
    assert.equal(await metric('input').innerText(), '—');
    assert.match(await queue(page).locator('summary.queue-meter').getAttribute('title'), /已发送/);
    assert.equal(await metric('output').innerText(), '—');
    assert.equal(await metric('rate').innerText(), '— tok/s');
    await assertInlineMeter(page);
    first.write(sse('response.created',{response:{status:'in_progress',usage:{input_tokens:0,output_tokens:0}}}));
    first.write(sse('response.reasoning_text.delta', {delta:privateReasoning}));
    const cut = text.indexOf(pendingText) + pendingText.length;
    const firstPart = text.slice(0,cut);
    await writeSplit(first, sse('response.output_text.delta',{delta:firstPart}),pendingText);
    await phase(page,'receiving');
    assert.equal(await metric('input').innerText(), '—');
    first.write(sse('response.in_progress',{response:{status:'in_progress',usage:{input_tokens:1780,output_tokens:897}}}));
    await metric('input').filter({hasText:'1,780'}).waitFor();
    assert.equal(await queue(page).getAttribute('data-phase'),'receiving');
    assert.equal(await metric('cost').innerText(),'$—');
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
    assert.match(await metric('rate').innerText(), /^≈[\d,.]+ tok\/s$/);
    assert.match(await metric('output').innerText(), /^≈/);
    await assertInlineMeter(page);
    assert.equal(await announcement.innerText(),firstAnnouncement);
    assert.equal(await announcementChanges.evaluate(changes => changes.count),0);
    await announcementChanges.dispose();
    first.write(sse('response.output_text.done',{text}));
    await delay(160);
    assert.match(await metric('output').innerText(),new RegExp('\\b'+est(text)+'\\b'));
    assert.deepEqual(mock.calls,[0]);
    assert.doesNotMatch(await page.locator('body').innerText(),new RegExp(pendingText+'|'+privateReasoning));

    // View the same live queue on the workbench without opening another request.
    await showEditor(page);
    await phase(page,'receiving');
    assert.equal(await queue(page).count(),1);
    await button(page,'收起示例作业').click();
    await page.getByRole('button',{name:/^第 2 页，/}).click();
    assert.match(await queue(page).locator('.queue-current').innerText(), /第 1 页/);
    assert.deepEqual(mock.calls,[0]);
    await button(page,'展开示例作业').click();
    await page.screenshot({path:resolve(output,'queue-stream-desktop.png')});
    first.end(sse('response.completed',{response:envelope('completed',text)}));
    const {res:second} = await b();
    await phase(page,'waiting');
    assert.deepEqual(mock.calls,[0,2]);
    // A completed response with missing usage still produces a usable review.
    await revealUsage(page);
    second.write(sse('response.created',{response:{status:'in_progress',usage:{input_tokens:32}}}));
    await metric('input').filter({hasText:'32'}).waitFor();
    second.end(sse('response.completed',{response:{...envelope('completed',result(start.context,'A volunteer helped me measure the boards, but the wet wood was too heavy.'),false),usage:{input_tokens:0}}}));
    await queue(page).and(page.locator('[data-active="false"]')).waitFor();
    await page.getByText('已保存到本机',{exact:true}).waitFor();
    let runs = (await readDemo(page)).runs;
    assert.deepEqual(runs.map(r=>r.status), ['ready','ready']);
    assert.ok(runs.every(run => run.inputScope === 'whole-page' && run.maskCount === 0));
    assert.equal(runs[0].usage.input,2080);
    assert.equal(runs[0].usage.output,680);
    assert.equal(runs[0].usage.estimate.cached,400);
    assert.equal(runs[0].usage.estimate.nanoUSD,10480000);
    assert.equal(runs[1].usage,null);
    assert.equal(runs[1].reportedInput,0);
    await revealUsage(page);
    assert.equal(await metric('input').innerText(),'0');
    assert.match(await queue(page).locator('summary.queue-meter').getAttribute('title'),/费用未知/);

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
        res.write(sse('response.created',{response:{status:'in_progress',usage:{input_tokens:341}}}));
        res.write(sse('response.output_text.delta',{delta:pendingText}));
        await phase(page,'receiving');
        res.end(); // EOF before a terminal event
      }
      await phase(page,'failed');
      await page.getByText('已保存到本机',{exact:true}).waitFor({state:'attached'});
      runs = (await readDemo(page)).runs;
      assert.equal(runs.at(-1).status,'failed');
      assert.equal(runs.at(-1).usage?.estimate?.nanoUSD ?? null,metered ? 10480000 : null);
      await revealUsage(page);
      if (metered) {
        assert.equal((await metric('input').innerText()).replaceAll(',',''), '2080');
        assert.equal(await metric('output').innerText(),'680');
        const meter = queue(page).locator('summary.queue-meter');
        assert.match(await meter.getAttribute('title'), /缓存读取 400/);
        await queue(page).getByText('缓存读取 400 token',{exact:true}).waitFor();
        await meter.press('Enter');
        await queue(page).getByText('缓存读取 400 token',{exact:true}).waitFor({state:'hidden'});
        await revealUsage(page);
        assert.equal(await metric('cost').innerText(),'$0.01048');
        assert.match(await queue(page).locator('summary.queue-meter').getAttribute('title'), /回执的输出 token，含推理/);
        assert.equal(await metric('rate').innerText(), '— tok/s');
      } else {
        assert.equal(await metric('input').innerText(), '341');
        assert.equal(runs.at(-1).reportedInput,341);
        assert.equal(await metric('output').innerText(), '≈' + est(pendingText));
        assert.match(await queue(page).locator('summary.queue-meter').getAttribute('title'), /费用未知/);
      }
      await showEditor(page);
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
    await queue(page).locator('[data-source-index="4"]').getByText(/未发送/).waitFor();
    assert.equal(await metric('cost').innerText(),'$0.01048');
    await page.getByText('已保存到本机',{exact:true}).waitFor({state:'attached'});
    assert.deepEqual((await readDemo(page)).runs.slice(-2).map(r=>r.status), ['cancelled','cancelled']);
    await showEditor(page);

    // Mobile user stops in flight via keyboard. The selected second page must never be sent.
    await page.setViewportSize({width:390,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    await button(page,'批阅').click();
    const next = await choose(page,[0,1]);
    const active = mock.expect(0,next.images[0],next.context);
    await next.send.click();
    const {res,closed} = await active();
    res.write(sse('response.in_progress',{response:{status:'in_progress',usage:{input_tokens:83}}}));
    res.write(sse('response.output_text.delta',{delta:pendingText}));
    await phase(page,'receiving');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth),false);
    await showEditor(page);
    await button(page,'卷面').click();
    const mobileProgress = button(page,'查看批阅进度');
    assert.match(await mobileProgress.innerText(),/第 1 页.*完成 0 \/ 2/s);
    await page.screenshot({path:resolve(output,'queue-paper-mobile.png')});
    await mobileProgress.click();
    await phase(page,'receiving');
    await revealUsage(page);
    await delay(300);
    res.write(sse('response.output_text.delta',{delta:'这也是合成增量，仅用于模拟采样。'}));
    await metric('rate').filter({hasText:/[1-9]/}).waitFor();
    await queue(page).evaluate(section => {
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) throw Error('Reduced motion is inactive');
      if (section.getAnimations({subtree:true}).some(a => a.playState === 'running'))
        throw Error('Queue motion still runs under reduced motion');
    });
    const stop = button(queue(page),'停止批阅');
    await page.setViewportSize({width:320,height:720});
    await page.emulateMedia({reducedMotion:'reduce',forcedColors:'active'});
    assert.ok(await page.evaluate(() => matchMedia('(forced-colors: active)').matches));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false);
    assert.equal(await queue(page).locator('.queue-current').isVisible(),true);
    assert.match(await queue(page).locator('.queue-current').innerText(), /第 1 页/);
    assert.match(await metric('output').innerText(), /[1-9]/);
    await assertInlineMeter(page);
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
    await page.getByText('已保存到本机',{exact:true}).waitFor({state:'attached'});
    runs = (await readDemo(page)).runs;
    assert.equal(runs.length,8);
    assert.deepEqual(runs.slice(-2).map(r=>r.status),['cancelled','cancelled']);
    assert.ok(runs.slice(-2).every(r=>!r.usage && !r.result));
    assert.equal(runs.at(-2).reportedInput,83);
    assert.equal(await metric('input').innerText(),'83');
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

export async function verifyBatchAdoption({browser, origin, root, setStreamRoute}) {
  const ctx = await browser.newContext({viewport:{width:1332,height:881},serviceWorkers:'block'});
  const mock = await mockServer(ctx,origin,setStreamRoute);
  const page = await ctx.newPage();
  const field = name => page.getByLabel(name,{exact:true});
  const bulk = n => button(page,`批量采用所选建议（${n} 页）`);
  try {
    await openConnectedDemo(page,root);
    const {images,context,send} = await choose(page,[0,1,2,3]);
    const responses = images.map((image,i) => mock.expect(i,image,context));
    const original = i => `I helped the gardener on day ${i+1}.`;
    await send.click();
    for (const [i,receive] of responses.entries()) {
      const {res} = await receive();
      res.end(sse('response.completed',{response:envelope('completed',result(context,original(i)))}));
    }
    await bulk(4).waitFor();
    await page.locator('.decision-note summary').click();
    await field('备注或退回理由').fill('本页由教师另行评阅。');
    await button(page,'退回本页建议').click();
    await button(page,'下一页').click();
    await bulk(3).waitFor();
    await showTranscript(page);
    await field('要采用的分数').fill('17.5');
    await field('采用这段作答文字').uncheck();
    await button(page,'下页').click();
    const edited = 'The teacher checked this transcription against page three.';
    await showTranscript(page);
    await field('识别出的作答文字').fill(edited);
    await field('采用分数').uncheck();
    await button(page,'上页').click();
    await showTranscript(page);
    assert.equal(await field('要采用的分数').inputValue(),'17.5');
    assert.equal(await field('采用这段作答文字').isChecked(),false);
    await bulk(3).click();
    await bulk(3).waitFor({state:'detached'});
    await showEditor(page);
    await page.getByText('已保存到本机',{exact:true}).waitFor();

    await page.reload();
    await activeBatch(page,'试批样卷');
    assert.equal(await field('本页得分').inputValue(),'17.5');
    const {pages,runs} = await readDemo(page);
    assert.deepEqual(runs.map(r=>r.decision.status),['rejected','adopted','adopted','adopted']);
    assert.equal(runs[0].decision.reason,'本页由教师另行评阅。');
    assert.deepEqual(runs.map(r=>r.result.transcript.text),images.map((_,i)=>original(i)));
    for (const [i,run] of runs.entries()) assert.deepEqual(pages[i].aid.decision,run.decision);
    assert.deepEqual(pages.map(p=>p.aid.transcript),['','',edited,original(3),'']);
    assert.deepEqual(pages.map(p=>p.score),[null,17.5,null,context.maximum,null]);
    assert.ok(pages.every(p=>p.approvedRevision===null));
    assert.equal(pages[4].aid.decision,null);
    await showSuggestions(page);
    assert.equal(await page.getByRole('button',{name:/批量采用所选建议/}).count(),0);
    await showEditor(page);
    await button(page,'导出作业').click();
    await page.getByText(/还有 5 页待确认/).waitFor();
    assert.ok(await button(page,'下载 PDF').isDisabled());
    mock.assertClean();
  } finally { await ctx.close(); mock.close(); }
}

export async function verifyConcurrentQueue({browser, origin, root, output, setStreamRoute}) {
  const ctx = await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
  const mock = await mockServer(ctx,origin,setStreamRoute);
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror',error => errors.push(error.message));
  const row = i => queue(page).locator(`.queue-page-row[data-source-index="${i}"]`);
  const log = i => queue(page).locator(`.queue-log li[data-source-index="${i}"]`);
  const limit = () => page.getByRole('slider',{name:'同时批阅的页数',exact:true});
  const firstSettings={effort:'xhigh',speed:'fast'}, nextSettings={effort:'xhigh',speed:'ultrafast'};
  const finish = (response,index,context,actualTier='default') => {
    const completed = envelope('completed',result(context,`I helped the gardener on day ${index + 1}.`));
    completed.service_tier = actualTier;
    completed.usage = {...usage,input_tokens:2080+25*index,output_tokens:680+5*index,total_tokens:2760+30*index};
    response.res.end(sse('response.completed',{response:completed}));
  };
  async function savedRound(start,statuses) {
    await queue(page).and(page.locator('[data-active="false"]')).waitFor();
    await page.getByText('已保存到本机',{exact:true}).waitFor({state:'attached'});
    const runs = (await readDemo(page)).runs.slice(start);
    assert.deepEqual(runs.map(r=>r.status), statuses);
    return runs;
  }
  try {
    await openConnectedDemo(page,root,firstSettings);
    const first = await choose(page,[0,1,2,3,4]);
    assert.equal(await limit().inputValue(),'1');
    await limit().focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await limit().inputValue(),'2');
    const request = first.images.map((image,i) => mock.expect(i,image,first.context,firstSettings));
    await first.send.click();
    const [a,b] = await Promise.all([request[0](),request[1]()]);
    await row(0).and(page.locator('[data-phase="waiting"]')).waitFor();
    await row(1).and(page.locator('[data-phase="waiting"]')).waitFor();
    await revealUsage(page);
    a.res.write(sse('response.created',{response:{status:'in_progress',usage:{input_tokens:176,output_tokens:99}}}));
    await row(0).locator('[data-metric="input"]').filter({hasText:'176'}).waitFor();
    assert.equal(await row(1).locator('[data-metric="input"]').innerText(),'—');
    b.res.write(sse('response.in_progress',{response:{status:'in_progress',usage:{input_tokens:43}}}));
    await row(1).locator('[data-metric="input"]').filter({hasText:'43'}).waitFor();
    assert.equal(await row(0).locator('[data-metric="input"]').innerText(),'176');
    assert.equal(await row(0).locator('[data-metric="output"]').innerText(),'—');
    assert.equal(await row(0).locator('[data-metric="cost"]').innerText(),'$—');
    assert.deepEqual([...mock.calls].sort(),[0,1]);
    // A saved speed change applies on the next authorization. Remaining pages of this
    // five-page dispatch must still use the original speed, effort and proof layout.
    await showEditor(page);
    await button(page,'设置').click();
  await page.locator('.advanced-settings > summary').click();
    await page.getByRole('combobox',{name:'改词排版',exact:true}).selectOption('frontend');
    await page.getByLabel('服务速度',{exact:true}).selectOption(nextSettings.speed);
    await button(page,'启用连接').click();
    assert.equal(await queue(page).count(),1);
    assert.deepEqual([...mock.calls].sort(),[0,1]);
    a.res.write(sse('response.output_text.delta',{delta:'A'.repeat(32)}));
    b.res.write(sse('response.output_text.delta',{delta:'B'.repeat(68)}));
    await row(0).locator('[data-metric="output"]').filter({hasText:'≈8'}).waitFor();
    await row(1).locator('[data-metric="output"]').filter({hasText:'≈17'}).waitFor();
    await limit().press('ArrowRight');
    const c = await request[2]();
    assert.deepEqual([...mock.calls].sort(),[0,1,2]);
    await row(2).and(page.locator('[data-phase="waiting"]')).waitFor();
    await page.screenshot({path:resolve(output,'parallel-three-pages.png')});
    await page.setViewportSize({width:390,height:844});
    await queue(page).locator('.queue-page-row').last().scrollIntoViewIfNeeded();
    assert.equal(await queue(page).locator('.queue-page-row:visible').count(),3);
    await page.screenshot({path:resolve(output,'parallel-three-pages-mobile.png')});
    await page.setViewportSize({width:320,height:720});
    assert.ok(await limit().isVisible());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false);
    await limit().focus();
    await page.keyboard.press('Home');
    assert.equal(await limit().inputValue(),'1');
    await page.setViewportSize({width:1280,height:900});
    assert.ok(![a,b,c].some(x=>x.res.destroyed));
    // Release the last two requests first. Both remain billable and the lower limit holds back page 4.
    finish(c,2,first.context);
    await log(2).and(page.locator('[data-phase="completed"]')).waitFor({state:'attached'});
    finish(b,1,first.context,'fast');
    await log(1).and(page.locator('[data-phase="completed"]')).waitFor({state:'attached'});
    assert.deepEqual([...mock.calls].sort(),[0,1,2]);
    finish(a,0,first.context);
    const d = await request[3]();
    assert.deepEqual([...mock.calls].sort(),[0,1,2,3]);
    finish(d,3,first.context);
    const e = await request[4]();
    finish(e,4,first.context);
    const runs = await savedRound(0,Array(5).fill('ready'));
    runs.forEach((run,i) => {
      assert.equal(run.basis.sourceIndex,i);
      assert.equal(run.proofLayout,'ai');
      assert.equal(run.reasoningEffort,firstSettings.effort);
      assert.equal(run.serviceSpeed,firstSettings.speed);
      assert.equal(run.usage.serviceTier,i===1 ? 'fast' : 'default');
      assert.equal([a,b,c,d,e][i].hasLabelLayout,true);
      assert.equal(run.instructions,[a,b,c,d,e][i].instructions);
      assert.equal(run.sent,true);
      assert.equal(run.usage.input,2080+25*i);
      assert.equal(run.usage.output,680+5*i);
      assert.equal(run.usage.estimate.nanoUSD,(10480000+100000*i)*(i===1 ? 2 : 1));
      assert.equal(run.result.transcript.text,`I helped the gardener on day ${i + 1}.`);
    });

    // A disconnected in-flight page does not dispatch subsequent pages, or discard its peer's billable reply.
    await showEditor(page);
    const second = await choose(page,[0,1,2]);
    await limit().press('ArrowRight');
    const x = mock.expect(0,second.images[0],second.context,nextSettings);
    const y = mock.expect(1,second.images[1],second.context,nextSettings);
    await second.send.click();
    const [good,bad] = await Promise.all([x(),y()]);
    assert.ok(!good.hasLabelLayout && !bad.hasLabelLayout);
    bad.res.end(); // missing terminal receipt
    await log(1).and(page.locator('[data-phase="failed"]')).waitFor({state:'attached'});
    assert.ok(!good.res.destroyed);
    finish(good,0,second.context);
    const failed = await savedRound(5,['ready','failed','cancelled']);
    assert.equal(failed[0].usage.estimate.nanoUSD,10480000);
    assert.deepEqual(failed.map(r=>r.sent),[true,true,false]);
    assert.ok(failed.every(run => run.proofLayout === 'frontend' && run.instructions === good.instructions));
    assert.ok(failed.every(run => run.serviceSpeed===nextSettings.speed && run.reasoningEffort===nextSettings.effort));
    assert.equal(failed[0].usage.serviceTier,'default');
    assert.ok(!failed[1].usage && !failed[2].usage);
    await queue(page).locator('.queue-log summary').click();
    await log(1).getByText(/费用未知/).waitFor();
    await log(2).getByText(/未发送/).waitFor();
    assert.deepEqual(mock.calls.slice(5).sort(),[0,1]);

    // An effort change cancels an existing authorization. Even if the two in-flight
    // responses arrive afterward, only their usage may be retained, never their review.
    await showEditor(page);
    const third = await choose(page,[0,2,4]);
    assert.equal(await limit().inputValue(),'2');
    const late={...nextSettings,lateJSON:true};
    const m = mock.expect(0,third.images[0],third.context,late);
    const n = mock.expect(2,third.images[1],third.context,late);
    await page.evaluate(()=>{ window.__lateQueueReceipt=true; });
    await third.send.click();
    const open = await Promise.all([m(),n()]);
    await showEditor(page);
    await button(page,'设置').click();
  await page.locator('.advanced-settings > summary').click();
    await page.getByLabel('推理强度',{exact:true}).selectOption('max');
    await button(page,'启用连接').click();
    const cancelled = await savedRound(8,['cancelled','cancelled','cancelled']);
    assert.ok(cancelled.every(run => !run.result && !run.usage));
    assert.ok(cancelled.every(run => run.serviceSpeed===nextSettings.speed && run.reasoningEffort===nextSettings.effort));
    assert.deepEqual(cancelled.map(r=>r.sent),[true,true,false]);
    const staleText='This old response arrived after the effort changed.';
    for (const {res} of open) res.end(JSON.stringify({...envelope('completed',result(third.context,staleText)),service_tier:'fast'}));
    await Promise.all(open.map(r=>r.closed));
    await queue(page).locator('.queue-log summary').click();
    await log(4).getByText(/未发送/).waitFor();
    await log(0).getByText(/\$0\.02096/).waitFor();
    await log(2).getByText(/\$0\.02096/).waitFor();
    assert.deepEqual(mock.calls.slice(7).sort(),[0,2]);
    await page.reload();
    await activeBatch(page,'试批样卷');
    const restoredBatch=await readDemo(page);
    const restored = restoredBatch.runs;
    assert.deepEqual(restored.map(r=>r.sent),[true,true,true,true,true,true,true,false,true,true,false]);
    assert.ok(restored.slice(8).every(r=>r.status==='cancelled' && !r.result));
    assert.deepEqual(restored.slice(8).map(r=>r.usage?.serviceTier ?? null),['fast','fast',null]);
    assert.equal(JSON.stringify(restoredBatch).includes(staleText),false);
    assert.ok(restoredBatch.pages.every(p=>p.score===null && p.marks.length===0 && !p.aid.decision));
    await button(page,'设置').click();
  await page.locator('.advanced-settings > summary').click();
    assert.equal(await page.getByLabel('推理强度',{exact:true}).inputValue(),'max');
    assert.equal(await page.getByLabel('服务速度',{exact:true}).inputValue(),nextSettings.speed);
    await page.getByRole('slider',{name:'AI 批注复核轮数'}).press('Home');
  await page.getByLabel('Api Key', { exact: true }).fill(fakeKey);
    await button(page,'启用连接').click();
    await choose(page,[0,1]);
    assert.equal(await limit().inputValue(),'2');
    assert.equal(mock.calls.length,9);
    mock.assertClean();
    assert.deepEqual(errors,[]);
    await writeFile(resolve(output,'parallel-queue-receipt.json'),JSON.stringify({
      observedOpenRequests:mock.activity, firstRoundReleaseOrder:[3,2,1,4,5],selectedLimits:[2,3,1],
      storedStatuses:restored.map(r=>r.status), sent:restored.map(r=>r.sent),
      runs:restored.map(r=>({page:r.basis.sourceIndex+1,effort:r.reasoningEffort,requestedSpeed:r.serviceSpeed,
        actualTier:r.usage?.serviceTier ?? null,estimatedNanoUSD:r.usage?.estimate?.nanoUSD ?? null})),
      storedLayoutModes:restored.map(r=>r.proofLayout), externalProviderCalls:0,loopbackCalls:mock.calls.length,
    },null,2));
  } finally {
    await ctx.close();
    mock.close();
  }
}
