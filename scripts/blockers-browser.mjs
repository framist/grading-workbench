import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { activateByKeyboard, activeBatch, switchScreen } from './desk-layout.mjs';

export async function verifyBlockerHints({ browser, origin, root, output }) {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({viewport:mobile ? {width:390,height:844} : {width:1440,height:960},
      hasTouch:mobile, reducedMotion:'reduce',serviceWorkers:'block'});
    const button = name => page.getByRole('button', {name,exact:true});
    const external = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin || ['data:','blob:'].includes(url.protocol)) return route.continue();
      external.push(url.origin);
      return route.abort();
    });
    try {
      await page.goto(root);
      await activeBatch(page, '合成演示批次');
      if (mobile) await switchScreen(page, '复核表单');
      const approve = button('确认本页');
      const score = page.getByLabel('本页得分');
      await activateByKeyboard(page, approve);
      await page.getByRole('dialog',{name:'任务与模板'}).waitFor();
      if (await page.getByLabel('批次满分').inputValue() === '') await button('使用练习用 25 分细则').click();
      await button('确认任务、细则与模板').click();

      await activateByKeyboard(page,approve);
      await page.waitForFunction(() => document.activeElement?.id === 'teacher-score');
      assert.match(await page.locator('#teacher-score-hint').innerText(), /填写本页得分/);
      assert.equal(await score.getAttribute('aria-invalid'), 'true');
      if (mobile) await page.screenshot({path:resolve(output,'review-missing-score-mobile.png')});
      await score.fill('25.2');
      await approve.click();
      assert.match(await page.locator('#teacher-score-hint').innerText(), /0–25.*0\.5/);
      assert.ok(await score.evaluate(el => el === document.activeElement));
      // Zero is a valid teacher grade. Disposition is a separate prerequisite.
      await score.fill('0');
      await approve.click();
      await page.getByRole('dialog',{name:'AI 助手'}).waitFor();
      await button('生成本页离线建议').click();
      await button('退回本页建议').waitFor();
      const anchored = await page.locator('dialog[open]').evaluate(dialog => {
        const content=dialog.querySelector('.modal-inner'), bar=dialog.querySelector('.assistant-apply');
        content.scrollTop=0;
        const top=bar.getBoundingClientRect().top;
        content.scrollTop=content.scrollHeight;
        return content.scrollTop>0 && bar.getBoundingClientRect().top===top &&
          content.getBoundingClientRect().bottom<=top+1 && bar.getBoundingClientRect().bottom<=innerHeight;
      });
      assert.ok(anchored,'Decision buttons stay visible below the scrolling suggestions');
      await button('退回本页建议').click();
      assert.ok(await page.getByLabel('备注或处理理由').evaluate(el => el === document.activeElement));
      const transcript = page.getByLabel('建议转写');
      await transcript.fill('');
      assert.match(await page.locator('#adoption-hint').innerText(), /补全所选转写/);
      assert.equal(await button('采用所选项').isDisabled(), true);
      await button('保留人工批阅').click();
      await button('回到教师复核').click();
      await approve.click();
      await button('重新打开').waitFor();

      await score.fill('30');
      await approve.waitFor();
      assert.match(await page.locator('#teacher-score-hint').innerText(), /0–25/);
      if (mobile) await switchScreen(page, '批次目录');
      await button('导出批次').click();
      assert.equal(await button('下载 PDF').isDisabled(), true);
      await activateByKeyboard(page,button('去复核第 1 页'));
      await page.waitForFunction(() => document.activeElement?.id === 'teacher-score');
      await score.fill('20.5');
      await approve.click();
      await button('重新打开').waitFor();

      if (mobile) await switchScreen(page, '批次目录');
      await button('导出批次').click();
      await button('去复核第 2 页').click();
      await page.waitForFunction(() => document.activeElement?.id === 'teacher-score');
      assert.equal(await score.inputValue(), '');
      assert.equal(await page.locator('main').getAttribute('data-screen'), 'review');

      if (mobile) await switchScreen(page, '批次目录');
      await button('任务与模板').click();
      await page.getByRole('checkbox',{name:'启用评分'}).uncheck();
      await button('确认任务与模板').click();
      if (mobile) await switchScreen(page, '复核表单');
      assert.equal(await score.count(), 0);
      await approve.click();
      await button('保留人工批阅').click();
      await button('回到教师复核').click();
      await approve.click();
      await button('重新打开').waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.deepEqual(external, []);
    } finally { await page.close(); }
  }
}
