import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { activateByKeyboard, activeBatch } from './desk-layout.mjs';

export async function verifySiteSettings({browser,origin,root,output}) {
  const page = await browser.newPage({viewport:{width:1280,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(9000);
  const external = [];
  const tutorials = 'https://framist-bucket-openread.oss-cn-shanghai.aliyuncs.com/grading-workbench/tutorials/real-paper-v2/';
  const covers = ['desktop','mobile'].map(device => tutorials + device + '-cover.png?v=3');
  const requestedCovers = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:','blob:'].includes(url.protocol)) return route.continue();
    if (covers.includes(url.href) && route.request().resourceType() === 'image') {
      requestedCovers.push(url.href);
      return route.fulfill({path:resolve(process.env.QA_DIST || 'dist', 'favicon.svg'),contentType:'image/svg+xml'});
    }
    external.push(url.origin);
    return route.abort();
  });
  const button = name => page.getByRole('button',{name,exact:true});
  const field = name => page.getByLabel(name,{exact:true});
  const testKey = 'local-settings-fixture';
  try {
    const help = page.locator('.settings-help');
    await page.goto(root);
    await button('设置').click();
    await help.getByRole('button',{name:'操作演示',exact:true}).waitFor();
    assert.equal(await help.evaluate(el => el.open),true);
    await help.locator('summary').click();
    assert.equal(await help.evaluate(el => el.open),false);
    await page.keyboard.press('Escape');
    await page.locator(".start-example").click();
    await activeBatch(page,'试批样卷');
    await activateByKeyboard(page,button('设置'));
    await page.locator('.advanced-settings > summary').click();
    assert.equal(await help.evaluate(el => el.open),true);
    const language = field('网站语言');
    assert.equal(await language.inputValue(),'zh');
    const layout = field('改词排版');
    assert.equal(await layout.inputValue(),'ai');
    assert.deepEqual(await layout.getByRole('option').allTextContents(),['就近自动排版','由 AI 指定位置和字号']);
    await layout.focus();
    await page.keyboard.press('Home');
    assert.equal(await layout.inputValue(),'frontend');
    await page.keyboard.press('End');
    assert.equal(await layout.inputValue(),'ai');
    assert.equal(await field('同时批阅的页数').inputValue(),'1');
    const values = select => select.locator('option').evaluateAll(options=>options.map(option=>option.value));
    assert.deepEqual(await values(field('推理强度')),['low','medium','high','xhigh','max']);
    assert.deepEqual(await values(field('服务速度')),['default','fast','ultrafast']);
    assert.equal(await field('推理强度').inputValue(),'medium');
    assert.equal(await field('服务速度').inputValue(),'default');
    assert.equal(await button('测试连接').isDisabled(),true);
    assert.equal(await page.getByRole('link',{name:'framist'}).getAttribute('href'),'https://github.com/framist');
    assert.equal(await page.getByRole('link',{name:'GitHub 仓库'}).getAttribute('href'),'https://github.com/framist/grading-workbench');

    const dialog = page.getByRole('dialog',{name:'设置'});
    const tutorial = help.locator('.project-tutorial');
    const guide = dialog.getByRole('button',{name:'操作演示',exact:true});
    assert.equal(await guide.getAttribute('aria-expanded'),'false');
    assert.equal(await guide.getAttribute('aria-controls'),await tutorial.getAttribute('id'));
    assert.equal(await tutorial.locator('video').count(),0);
    assert.deepEqual(requestedCovers,[]);
    const checkVideo = async device => {
      const video = tutorial.locator('video');
      await video.scrollIntoViewIfNeeded();
      await tutorial.locator('video[poster]').waitFor();
      assert.equal(await video.getAttribute('src'),tutorials + device + '.mp4?v=3');
      assert.equal(await video.getAttribute('poster'),tutorials + device + '-cover.png?v=3');
      assert.equal(await video.getAttribute('preload'),'none');
      assert.equal(await tutorial.locator('.assist-hint').count(),0);
    };
    const desktopCover = page.waitForResponse(covers[0]);
    await guide.press('Enter');
    assert.equal(await guide.getAttribute('aria-expanded'),'true');
    assert.equal(await dialog.getByRole('button',{name:'电脑版',exact:true}).getAttribute('aria-pressed'),'true');
    await checkVideo('desktop');
    assert.ok((await desktopCover).ok());
    const mobileCover = page.waitForResponse(covers[1]);
    await dialog.getByRole('button',{name:'手机版',exact:true}).click();
    await checkVideo('mobile');
    assert.ok((await mobileCover).ok());
    assert.deepEqual(requestedCovers,covers);
    await help.locator('summary').click();
    await tutorial.locator('video').waitFor({state:'detached'});
    await help.locator('summary').click();
    assert.equal(await guide.getAttribute('aria-expanded'),'false');
    await guide.click();
    await guide.click();
    await tutorial.locator('video').waitFor({state:'detached'});
    assert.equal(await guide.getAttribute('aria-expanded'),'false');

    // Language and queue preferences apply immediately. A partially edited model and key stay in the form.
    await field('OpenAI 模型 ID').fill('unfinished-local-model');
    await field('Api Key').fill(testKey);
    const parallel = page.getByRole('slider',{name:'同时批阅的页数'});
    await parallel.press('End');
    assert.equal(await parallel.inputValue(),'8');
    await parallel.press('Home');
    for (let i=0;i<3;i++) await parallel.press('ArrowRight');
    const minimum = page.getByRole('slider',{name:'最小字号'});
    const maximum = page.getByRole('slider',{name:'最大字号'});
    assert.equal(await minimum.inputValue(),'8');
    assert.equal(await maximum.inputValue(),'18');
    // A change to either bound must leave the other value and thumb position alone.
    const readThumb = slider => slider.evaluate(el => [el.value, el.style.getPropertyValue('--slider-fill')]);
    const checkTicks = async (slider, count) => {
      const scale = slider.locator('..').locator('.slider-scale');
      const ticks = await scale.locator('span').evaluateAll(els => els.map(el => {
        const r = el.getBoundingClientRect();
        return {x:r.x + r.width / 2, y:r.y + r.height / 2, text:el.textContent};
      }));
      const track = await slider.boundingBox();
      assert.equal(ticks.length, count);
      assert.equal(await scale.getAttribute('aria-hidden'), 'true');
      for (const [i,tick] of ticks.entries()) {
        assert.equal(tick.text, '');
        assert.ok(Math.abs(tick.y - track.y - track.height / 2) < 1, 'Ticks must be centered on the track');
        assert.ok(Math.abs(tick.x - track.x - 5 - i * (track.width - 10) / (count - 1)) < 1);
      }
    };
    const maxBefore = await readThumb(maximum);
    await minimum.fill('16');
    assert.deepEqual(await readThumb(maximum), maxBefore);
    const minBefore = await readThumb(minimum);
    await maximum.fill('24');
    assert.deepEqual(await readThumb(minimum), minBefore);
    for (const slider of [minimum, maximum]) {
      assert.equal(await slider.getAttribute('min'), '6');
      assert.equal(await slider.getAttribute('max'), '36');
      await checkTicks(slider, 31);
    }
    assert.equal(await maximum.getAttribute('aria-valuemin'),'16');
    assert.equal(await minimum.getAttribute('aria-valuemax'),'24');
    await minimum.press('End');
    assert.deepEqual(await readThumb(minimum), await readThumb(maximum));
    await minimum.press('ArrowRight');
    assert.deepEqual(await readThumb(minimum), await readThumb(maximum));
    await minimum.fill('16');
    await maximum.press('Home');
    assert.deepEqual(await readThumb(maximum), await readThumb(minimum));
    await maximum.press('ArrowLeft');
    assert.deepEqual(await readThumb(maximum), await readThumb(minimum));
    await maximum.fill('24');
    await checkTicks(parallel, 8);
    const rounds = page.getByRole('slider',{name:'AI 批注复核轮数'});
    assert.equal(await rounds.inputValue(),'1');
    await checkTicks(rounds, 4);
    const headingStyles = await page.locator('.settings-font-range legend, .settings-review-rounds label')
      .evaluateAll(els => els.map(el => {
        const css = getComputedStyle(el);
        return [css.fontSize, css.fontWeight, css.color, el.getBoundingClientRect().left];
      }));
    assert.equal(headingStyles.length, 2);
    assert.deepEqual(headingStyles[0], headingStyles[1]);
    await rounds.press('End');
    assert.equal(await rounds.inputValue(),'3');
    await rounds.press('Home');
    assert.equal(await rounds.inputValue(),'0');
    await language.focus();
    await page.keyboard.press('End');
    await page.getByRole('dialog',{name:'Settings'}).waitFor();
    assert.equal(await field('OpenAI model ID').inputValue(),'unfinished-local-model');
    assert.equal(await field('API key').inputValue(),testKey);
    assert.equal(await field('Website language').evaluate(el=>el===document.activeElement),true);
    await page.keyboard.press('Escape');
    await page.reload();
    await button('Settings').click();
  await page.locator('.advanced-settings > summary').click();
    assert.equal(await field('Pages graded at once').inputValue(),'4');
    assert.equal(await field('Minimum size').inputValue(),'16');
    assert.equal(await field('Maximum size').inputValue(),'24');
    assert.equal(await field('AI annotation review rounds').inputValue(),'0');
    assert.equal(await field('Correction layout').inputValue(),'ai');
    assert.equal(await field('API key').inputValue(),'');
    assert.equal(await field('OpenAI model ID').inputValue(),'gpt-6.2-sol');
    await page.setViewportSize({width:820,height:800});
    const brandFits = await page.locator('.desk-brand').evaluate(el =>
      el.getBoundingClientRect().right <= el.closest('.desk-library').getBoundingClientRect().right);
    assert.ok(brandFits,'The translated brand should fit in the narrow desktop sidebar');
    assert.equal(await help.evaluate(el => el.open),true);
    const englishGuide = button('Video guide');
    await page.setViewportSize({width:480,height:720});
    const imprint = await page.locator('.project-imprint').boundingBox();
    const guideBox = await englishGuide.boundingBox();
    assert.ok(imprint && guideBox && guideBox.y >= imprint.y + imprint.height,
      'Project actions should sit below the imprint when English labels need another row');
    await page.setViewportSize({width:320,height:720});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    assert.ok(await page.getByRole('link',{name:'GitHub repository'}).isVisible());
    await englishGuide.click();
    assert.equal(await button('Mobile').getAttribute('aria-pressed'),'true');
    await checkVideo('mobile');
    const fits = await page.locator('.site-settings').evaluate(el => el.scrollWidth <= el.clientWidth + 1);
    assert.ok(fits,'The expanded guide should fit in 320px English site settings');
    await englishGuide.click();
    for (const select of ['Website language','Pages graded at once','AI annotation review rounds','Correction layout','Reasoning effort','Service speed'])
      assert.ok((await field(select).boundingBox()).height >= 44);
    await field('Correction layout').selectOption('frontend');
    await page.screenshot({path:resolve(output,'site-settings-en-320.png')});
    await page.setViewportSize({width:1280,height:900});
    await field('Reasoning effort').selectOption('max');
    await field('Service speed').selectOption('ultrafast');
    await button('Save model settings').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.reload();
    await button('Settings').click();
  await page.locator('.advanced-settings > summary').click();
    assert.equal(await field('Reasoning effort').inputValue(),'max');
    assert.equal(await field('Service speed').inputValue(),'ultrafast');
    await page.screenshot({path:resolve(output,'model-effort-and-speed.png')});
    await field('OpenAI model ID').fill('school-local-model');
    await button('Save model settings').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.reload();
    await button('Settings').click();
  await page.locator('.advanced-settings > summary').click();
    assert.equal(await field('OpenAI model ID').inputValue(),'school-local-model');
    assert.equal(await field('Correction layout').inputValue(),'frontend');
    assert.equal(await field('Reasoning effort').isDisabled(),true);
    assert.equal(await field('Reasoning effort').inputValue(),'auto');
    assert.equal(await field('Service speed').isDisabled(),true);
    assert.equal(await field('Service speed').inputValue(),'default');
    assert.equal(await button('Test connection').isDisabled(),true);
    await field('OpenAI model ID').fill('gpt-6.2-sol');
    await button('Save model settings').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.reload();
    await button('Settings').click();
  await page.locator('.advanced-settings > summary').click();
    assert.equal(await field('OpenAI model ID').inputValue(),'gpt-6.2-sol');
    assert.equal(await field('Reasoning effort').inputValue(),'max');
    assert.equal(await field('Service speed').inputValue(),'ultrafast');
    await field('OpenAI model ID').fill('school-local-model');

    // A saved key survives reload by default. Disconnection removes it from the browser.
    assert.ok(await field('Remember key in this browser').isChecked());
    await field('API key').fill(testKey);
    await button('Enable connection').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.reload();
    await button('Settings').click();
  await page.locator('.advanced-settings > summary').click();
    assert.equal(await field('API key').inputValue(),testKey);
    await field('API key').fill('');
    assert.equal(await button('Enable connection').isDisabled(),true);
    await button('Disconnect and clear key').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.reload();
    await button('Settings').click();
  await page.locator('.advanced-settings > summary').click();
    assert.equal(await field('API key').inputValue(),'');
    assert.equal(await button('Disconnect and clear key').count(),0);
    await field('API key').fill(testKey);
    await button('Enable connection').click();
    await button('Settings').click();
  await page.locator('.advanced-settings > summary').click();
    await field('Remember key in this browser').uncheck();
    await button('Enable connection').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    const savedSettings = await page.evaluate(async () => {
      const db = await new Promise((resolve,reject) => {
        const open = indexedDB.open('essay-grader-v1');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      try {
        return await new Promise((resolve,reject) => {
          const req = db.transaction('settings').objectStore('settings').getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      } finally { db.close(); }
    });
    assert.equal(JSON.stringify(savedSettings).includes(testKey),false);
    await page.reload();
    await button('Settings').click();
  await page.locator('.advanced-settings > summary').click();
    assert.equal(await field('API key').inputValue(),'');
    assert.equal(await field('Remember key in this browser').isChecked(),false);
    assert.equal(await field('OpenAI model ID').inputValue(),'school-local-model');
    assert.ok(!await page.evaluate(key=>JSON.stringify(localStorage).includes(key)||JSON.stringify(sessionStorage).includes(key),testKey));
    await field('Website language').selectOption('zh');
    await page.keyboard.press('Escape');

    await button('题目与批阅要求').click();
    if (await field('作业满分').inputValue()==='') await button('使用练习用 25 分细则').click();
    await button('确认批阅要求').click();
    await button('请 AI 先批').click();
    await page.getByRole('dialog',{name:'设置 AI 连接'}).waitFor();
    assert.equal(await field('网站语言').count(),0);
    assert.equal(await button('启用连接').isDisabled(),true);
    assert.deepEqual(external,[]);
  } finally { await page.close(); }
}
