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
      await page.goto(root); await page.locator(".start-example").click();
      await activeBatch(page, '试批样卷');
      if (mobile) await switchScreen(page, '批阅');
      const approve = button('仅确认本页');
      const score = page.getByLabel('本页得分');
      await activateByKeyboard(page, button('查看样卷的批阅要求'));
      await page.getByRole('dialog',{name:'题目与批阅要求'}).waitFor();
      if (await page.getByLabel('作业满分').inputValue() === '') await button('使用练习用 25 分细则').click();
      await button('确认批阅要求').click();

      // A teacher's zero must remain separate from the offered score.
      assert.equal(await approve.count(), 0);
      await score.fill('0');
      await button('载入样例建议').click();
      await button('退回本页建议').waitFor();
      // Open both sections so a tall desktop also exercises actual scrolling.
      await page.locator('.score-breakdown summary').click();
      await page.locator('details.assist-section:has(.transcript-box) summary').click();
      const anchored = await page.locator('.desk-review').evaluate(dialog => {
        const content=dialog.querySelector('.review-scroll'), bar=dialog.querySelector('.assistant-apply');
        content.scrollTop=0;
        const top=bar.getBoundingClientRect().top;
        content.scrollTop=content.scrollHeight;
        return [content.scrollTop,top,bar.getBoundingClientRect().top,content.getBoundingClientRect().bottom,bar.getBoundingClientRect().bottom,innerHeight, content.scrollTop>0 && bar.getBoundingClientRect().top===top &&
          content.getBoundingClientRect().bottom<=top+1 && bar.getBoundingClientRect().bottom<=innerHeight];
      });
      assert.ok(anchored.at(-1),'Decision buttons stay visible below the scrolling suggestions '+anchored);
      await button('退回本页建议').click();
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '备注或退回理由');
      const transcript = page.getByLabel('识别出的作答文字');
      await transcript.fill('');
      assert.match(await page.locator('#adoption-hint').innerText(), /补全作答文字/);
      assert.equal(await button('采用所选建议').isDisabled(), true);
      await button('保留我的批阅').click();
      assert.equal(await score.inputValue(), '0');
      await score.fill('');
      await activateByKeyboard(page,approve);
      await page.waitForFunction(() => document.activeElement?.id === 'teacher-score');
      assert.match(await page.locator('#teacher-score-hint').innerText(), /填写本页得分/);
      assert.equal(await score.getAttribute('aria-invalid'), 'true');
      if (mobile) await page.screenshot({path:resolve(output,'review-missing-score-mobile.png')});
      await score.fill('25.2');
      await approve.click();
      assert.match(await page.locator('#teacher-score-hint').innerText(), /0–25.*0\.5/);
      assert.ok(await score.evaluate(el => el === document.activeElement));
      await score.fill('0');
      await approve.click();
      await button('重新打开').waitFor();

      await score.fill('30');
      await approve.waitFor();
      assert.match(await page.locator('#teacher-score-hint').innerText(), /0–25/);
      if (mobile) await switchScreen(page, '我的作业');
      await button('导出作业').click();
      assert.equal(await button('下载 PDF').isDisabled(), true);
      await activateByKeyboard(page,button('去复核第 1 页'));
      await page.waitForFunction(() => document.activeElement?.id === 'teacher-score');
      await score.fill('20.5');
      await approve.click();
      await button('重新打开').waitFor();

      if (mobile) await switchScreen(page, '我的作业');
      await button('导出作业').click();
      await button('去复核第 2 页').click();
      await page.waitForFunction(() => document.activeElement?.id === 'teacher-score');
      assert.equal(await score.inputValue(), '');
      assert.equal(await page.locator('main').getAttribute('data-screen'), 'review');

      if (mobile) await switchScreen(page, '我的作业');
      await button('题目与批阅要求').click();
      await page.getByRole('checkbox',{name:'启用评分'}).uncheck();
      await button('确认批阅要求').click();
      if (mobile) await switchScreen(page, '批阅');
      assert.equal(await score.count(), 0);
      await button('我自己批').click();
      await approve.click();
      await button('重新打开').waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.deepEqual(external, []);
    } finally { await page.close(); }
  }
}
