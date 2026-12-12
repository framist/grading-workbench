import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { checkToolStrip, switchScreen } from './desk-layout.mjs';

async function checkFit(page, width) {
  const overflow = await page.evaluate(() => {
    const selectors = ['html','.desk-library','.review-scroll','.toolbar','.stage-head','.modal-inner','.decision-footer'];
    return selectors.filter(selector => {
      const node = document.querySelector(selector);
      return node && node.clientWidth && node.scrollWidth > node.clientWidth + 1;
    });
  });
  assert.deepEqual(overflow, [], 'Unexpected horizontal scroll at ' + width);
}

export async function verifyTeacherWorkflow({ browser, root, output }) {
  for (const width of [1024, 1280, 1366, 1440, 1920, 320, 390, 430]) {
    const mobile = width < 781;
    const page = await browser.newPage({ viewport: {width, height: width === 320 ? 680 : 844},
      reducedMotion:'reduce', isMobile:mobile, hasTouch:mobile, serviceWorkers:'block' });
    page.setDefaultTimeout(10000);
    const button = name => page.getByRole('button', { name, exact:true });
    const capture = async stage => {
      await page.evaluate(() => document.fonts.ready);
      await checkFit(page, width);
      await page.screenshot({path:resolve(output, stage + '-' + width + '.png')});
    };
    const saved = () => page.locator('.local-indicator[data-state=saved]').waitFor({state:'attached'});
    const current = n => page.locator('.sheet-index').filter({hasText:'0' + n + ' / 05'}).waitFor({state:'attached'});
    const posts = [];
    page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    try {
      await page.goto(root);
      assert.equal(await page.getByRole('heading',{level:1}).textContent(),'今天要批哪份作业？');
      await button('导入作业').waitFor();
      await button('拍照批阅').waitFor();
      await capture('welcome');
      if (width === 320 || width === 1024) {
        await button('设置').click();
        await page.getByLabel('网站语言').selectOption('en');
        await page.keyboard.press('Escape');
        await capture('welcome-en');
        await button('Try an example').click();
        await page.locator('.paper[data-ready=true]').waitFor();
        if (mobile) await button('My assignments').click();
        await capture('library-en');
        await page.locator('.desk-connection').click();
        await page.getByLabel('Website language').selectOption('zh');
        await page.keyboard.press('Escape');
        if (mobile) await switchScreen(page,'卷面');
      } else {
        await button('先试批一份').click();
      }
      await page.locator('.paper[data-ready=true]').waitFor();
      await capture('paper');
      if (mobile) await button('批注工具').tap();
      if (mobile) await capture('tools');
      await checkToolStrip(page, mobile);
      if (mobile) await button('批注工具').tap();
      await button('查看样卷的批阅要求').click();
      await button('确认批阅要求').waitFor();
      await capture('requirements');
      await button('确认批阅要求').click();
      const score = page.locator('#teacher-score');
      if (!mobile && width === 1366) {
        // Pre-confirm the second page so continuing from the first must skip it.
        await button('下一页').click();
        await current(2);
        await button('我自己批').click();
        await score.fill('17');
        await button('仅确认本页').click();
        await saved();
        await current(2);
        await button('重新打开').waitFor();
        await button('上一页').click();
        await current(1);
      }
      await button('载入样例建议').click();
      const first = page.locator('.annotation-option').first();
      const checkbox = first.getByRole('checkbox');
      await page.locator('.proposal-ink').waitFor();
      assert.equal(await page.getByRole('dialog').count(), 0);
      if (mobile) await button('展开').click();
      await first.locator('.locate-mark').click();
      await page.locator('.proposal-location').waitFor();
      await page.waitForFunction(() => {
        const location = document.querySelector('.proposal-location').getBoundingClientRect();
        const paper = document.querySelector('.paper-scroll').getBoundingClientRect();
        const option = document.querySelector('.locate-mark[aria-pressed=true]').getBoundingClientRect();
        const review = document.querySelector('.review-scroll').getBoundingClientRect();
        return location.top >= paper.top && location.bottom <= paper.bottom + 1 &&
          option.top >= review.top - 1 && option.bottom <= review.bottom + 1;
      });
      assert.equal(await checkbox.isChecked(),true);
      await capture('suggestions');
      await checkbox.uncheck();
      assert.equal(await first.getAttribute('data-focused'), 'true');
      await checkbox.check();
      await button('采用所选建议').click();
      assert.equal(await page.locator('.proposal-ink,.proposal-location').count(),0);
      const mark = page.locator('.mark-active');
      await mark.waitFor();
      const correction = mark.locator('textarea').first();
      await correction.fill('taught!');
      await score.fill('20.5');
      await capture('marking');
      await button('确认并批下一页').click();
      const next = width === 1366 ? 3 : 2;
      await current(next);
      await saved();
      await page.reload();
      await current(next);
      await page.locator('.paper[data-ready=true]').waitFor();
      await button('上一页').click();
      if (next === 3) await button('上一页').click();
      await current(1);
      if (mobile) await switchScreen(page,'批阅');
      assert.equal(await score.inputValue(),'20.5');
      assert.ok((await page.locator('.mark-stack').innerText()).includes('taught!'));
      await button('重新打开').waitFor();
      if (mobile || width === 1366) {
        await button('下一待批页').click();
        for (let n = next; n <= 5; n++) {
          await current(n);
          if (mobile) await switchScreen(page,'批阅');
          await button('我自己批').click();
          await score.fill('18');
          await button(n === 5 ? '确认本页' : '确认并批下一页').click();
        }
        await saved();
        await button('导出整份作业').click();
        await capture('export');
        assert.ok(await button('仅导出红笔').isEnabled());
        const download = page.waitForEvent('download');
        await button('下载 PDF').click();
        assert.equal(await (await download).failure(), null);
      }
      assert.deepEqual(posts, []);
      assert.deepEqual(errors, []);
    } finally { await page.close(); }
  }
}

// An older tab must not advance, claim approval or overwrite the newer score.
export async function verifyApprovalConflict({ browser, root, output }) {
  const context = await browser.newContext({ reducedMotion:'reduce' });
  const button = (page, name) => page.getByRole('button',{name,exact:true});
  const saved = page => page.locator('.local-indicator[data-state=saved]').waitFor();
  try {
    const older = await context.newPage();
    await older.goto(root);
    await button(older, '先试批一份').click();
    await button(older, '查看样卷的批阅要求').click();
    await button(older, '确认批阅要求').click();
    await button(older, '我自己批').click();
    await older.locator('#teacher-score').fill('17');
    await saved(older);
    const newer = await context.newPage();
    await newer.goto(root);
    await newer.locator('#teacher-score').fill('19');
    await saved(newer);
    await button(older, '确认并批下一页').click();
    await older.locator('.local-indicator[data-state=conflict]').waitFor();
    await older.locator('#approval-hint').filter({hasText:'作业未保存'}).waitFor();
    assert.equal(await older.locator('.sheet-index').innerText(), '01 / 05');
    assert.equal(await older.locator('progress').getAttribute('value'), '0');
    assert.equal(await older.locator('#teacher-score').inputValue(), '17');
    assert.equal(await button(older, '确认并批下一页').isDisabled(), true);
    await older.screenshot({path:resolve(output,'approval-conflict.png')});
    await older.reload();
    assert.equal(await older.locator('#teacher-score').inputValue(),'19');
    assert.equal(await older.locator('progress').getAttribute('value'),'0');
  } finally { await context.close(); }
}
