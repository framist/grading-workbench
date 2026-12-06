import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { activateByKeyboard, activeBatch } from './desk-layout.mjs';

export async function verifySiteSettings({browser,origin,root,output}) {
  const page = await browser.newPage({viewport:{width:1280,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(9000);
  const external = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:','blob:'].includes(url.protocol)) return route.continue();
    external.push(url.origin);
    return route.abort();
  });
  const button = name => page.getByRole('button',{name,exact:true});
  const field = name => page.getByLabel(name,{exact:true});
  const testKey = 'local-settings-fixture';
  try {
    await page.goto(root);
    await activeBatch(page,'合成演示批次');
    await activateByKeyboard(page,button('网站设置'));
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
    assert.equal(await field('默认并行页数').inputValue(),'1');
    const values = select => select.locator('option').evaluateAll(options=>options.map(option=>option.value));
    assert.deepEqual(await values(field('推理强度')),['low','medium','high','xhigh','max']);
    assert.deepEqual(await values(field('服务速度')),['default','fast','ultrafast']);
    assert.equal(await field('推理强度').inputValue(),'medium');
    assert.equal(await field('服务速度').inputValue(),'default');
    assert.equal(await button('测试连接').isDisabled(),true);
    assert.equal(await page.getByRole('link',{name:'framist'}).getAttribute('href'),'https://github.com/framist');
    assert.equal(await page.getByRole('link',{name:'GitHub 仓库'}).getAttribute('href'),'https://github.com/framist/grading-workbench');

    const dialog = page.getByRole('dialog',{name:'网站设置'});
    const tutorial = dialog.locator('.project-tutorial');
    const guide = dialog.getByRole('button',{name:'新手视频',exact:true});
    assert.equal(await guide.getAttribute('aria-expanded'),'false');
    assert.equal(await guide.getAttribute('aria-controls'),await tutorial.getAttribute('id'));
    assert.equal(await tutorial.locator('video').count(),0);
    await guide.press('Enter');
    assert.equal(await guide.getAttribute('aria-expanded'),'true');
    assert.equal(await dialog.getByRole('button',{name:'电脑版',exact:true}).getAttribute('aria-pressed'),'true');
    assert.match(await tutorial.locator('video').getAttribute('src'),/\/desktop\.mp4$/);
    await dialog.getByRole('button',{name:'手机版',exact:true}).click();
    assert.match(await tutorial.locator('video').getAttribute('src'),/\/mobile\.mp4$/);
    await guide.click();
    await tutorial.locator('video').waitFor({state:'detached'});
    assert.equal(await guide.getAttribute('aria-expanded'),'false');

    // Language and queue preferences apply immediately. A partially edited model and key stay in the form.
    await field('OpenAI 模型 ID').fill('unfinished-local-model');
    await field('个人项目 Key').fill(testKey);
    const parallel = page.getByRole('slider',{name:'默认并行页数'});
    await parallel.press('End');
    assert.equal(await parallel.inputValue(),'8');
    await parallel.press('Home');
    for (let i=0;i<3;i++) await parallel.press('ArrowRight');
    const minimum = page.getByRole('slider',{name:'最小字号'});
    const maximum = page.getByRole('slider',{name:'最大字号'});
    assert.equal(await minimum.inputValue(),'8');
    assert.equal(await maximum.inputValue(),'18');
    await maximum.fill('24');
    await minimum.fill('16');
    assert.equal(await maximum.getAttribute('min'),'16');
    const rounds = page.getByRole('slider',{name:'AI 批注复核轮数'});
    assert.equal(await rounds.inputValue(),'1');
    await rounds.press('End');
    assert.equal(await rounds.inputValue(),'3');
    await rounds.press('Home');
    assert.equal(await rounds.inputValue(),'0');
    await language.focus();
    await page.keyboard.press('End');
    await page.getByRole('dialog',{name:'Site settings'}).waitFor();
    assert.equal(await field('OpenAI model ID').inputValue(),'unfinished-local-model');
    assert.equal(await field('Project API key').inputValue(),testKey);
    assert.equal(await field('Website language').evaluate(el=>el===document.activeElement),true);
    await page.keyboard.press('Escape');
    await page.reload();
    await button('Site settings').click();
    assert.equal(await field('Default parallel pages').inputValue(),'4');
    assert.equal(await field('Minimum size').inputValue(),'16');
    assert.equal(await field('Maximum size').inputValue(),'24');
    assert.equal(await field('AI annotation review rounds').inputValue(),'0');
    assert.equal(await field('Correction layout').inputValue(),'ai');
    assert.equal(await field('Project API key').inputValue(),'');
    assert.equal(await field('OpenAI model ID').inputValue(),'gpt-6.2-sol');
    await page.setViewportSize({width:820,height:800});
    const brandFits = await page.locator('.desk-brand').evaluate(el =>
      el.getBoundingClientRect().right <= el.closest('.desk-library').getBoundingClientRect().right);
    assert.ok(brandFits,'The translated brand should fit in the narrow desktop sidebar');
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
    const fits = await page.locator('.site-settings').evaluate(el => el.scrollWidth <= el.clientWidth + 1);
    assert.ok(fits,'The expanded guide should fit in 320px English site settings');
    await englishGuide.click();
    for (const select of ['Website language','Default parallel pages','AI annotation review rounds','Correction layout','Reasoning effort','Service speed'])
      assert.ok((await field(select).boundingBox()).height >= 44);
    await field('Correction layout').selectOption('frontend');
    await page.screenshot({path:resolve(output,'site-settings-en-320.png')});
    await page.setViewportSize({width:1280,height:900});
    await field('Reasoning effort').selectOption('max');
    await field('Service speed').selectOption('ultrafast');
    await button('Save model settings').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.reload();
    await button('Site settings').click();
    assert.equal(await field('Reasoning effort').inputValue(),'max');
    assert.equal(await field('Service speed').inputValue(),'ultrafast');
    await page.screenshot({path:resolve(output,'model-effort-and-speed.png')});
    await field('OpenAI model ID').fill('school-local-model');
    await button('Save model settings').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.reload();
    await button('Site settings').click();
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
    await button('Site settings').click();
    assert.equal(await field('OpenAI model ID').inputValue(),'gpt-6.2-sol');
    assert.equal(await field('Reasoning effort').inputValue(),'max');
    assert.equal(await field('Service speed').inputValue(),'ultrafast');
    await field('OpenAI model ID').fill('school-local-model');

    // A saved key survives reload by default. Disconnection removes it from the browser.
    assert.ok(await field('Remember key in this browser').isChecked());
    await field('Project API key').fill(testKey);
    await button('Enable connection').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.reload();
    await button('Site settings').click();
    assert.equal(await field('Project API key').inputValue(),testKey);
    await field('Project API key').fill('');
    assert.equal(await button('Enable connection').isDisabled(),true);
    await button('Disconnect and clear key').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.reload();
    await button('Site settings').click();
    assert.equal(await field('Project API key').inputValue(),'');
    assert.equal(await button('Disconnect and clear key').count(),0);
    await field('Project API key').fill(testKey);
    await button('Enable connection').click();
    await button('Site settings').click();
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
    await button('Site settings').click();
    assert.equal(await field('Project API key').inputValue(),'');
    assert.equal(await field('Remember key in this browser').isChecked(),false);
    assert.equal(await field('OpenAI model ID').inputValue(),'school-local-model');
    assert.ok(!await page.evaluate(key=>JSON.stringify(localStorage).includes(key)||JSON.stringify(sessionStorage).includes(key),testKey));
    await field('Website language').selectOption('zh');
    await page.keyboard.press('Escape');

    await button('任务与模板').click();
    if (await field('批次满分').inputValue()==='') await button('使用练习用 25 分细则').click();
    await button('确认任务、细则与模板').click();
    await button('开始 AI 批阅').click();
    await page.getByRole('dialog',{name:'配置 AI 助手'}).waitFor();
    assert.equal(await field('网站语言').count(),0);
    assert.equal(await button('启用连接').isDisabled(),true);
    assert.deepEqual(external,[]);
  } finally { await page.close(); }
}
