import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { checkToolStrip, switchScreen } from './desk-layout.mjs';
import practice from '../public/demo/mixed-results.json' with { type: 'json' };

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

async function checkDeskScroll(page) {
  const { height, viewport, offset } = await page.evaluate(() => ({
    height: document.documentElement.scrollHeight,
    viewport: document.documentElement.clientHeight,
    offset: window.scrollY,
  }));
  assert.equal(height, viewport, 'Only the paper and sidebars should scroll');
  assert.equal(offset, 0, 'Locating a suggestion must not move the whole desk');
}

async function verifyLongSuggestionList(browser, root) {
  const page = await browser.newPage({ viewport: { width: 1316, height: 889 }, reducedMotion: 'reduce' });
  const button = name => page.getByRole('button', { name, exact: true });
  try {
    await page.route('**/demo/mixed-results.json', async route => {
      const response = await route.fetch();
      const sample = await response.json();
      const marks = sample.pages[0].marks.filter(mark => mark.kind !== 'comment');
      // Keep the last suggestion near the bottom of the paper as the sample grows.
      const length = Math.ceil(21 / marks.length) * marks.length;
      sample.pages[0].marks = Array.from({ length }, (_, i) => ({
        ...marks[i % marks.length], id: 'long-list-' + i,
      }));
      await route.fulfill({ response, json: sample });
    });
    await page.goto(root);
    await button(/^试批样卷/).click();
    await button('查看样卷的批阅要求').click();
    await button('确认批阅要求').click();
    await button('载入样例建议').click();
    await page.locator('.proposal-ink').waitFor();
    await checkDeskScroll(page);
    const paper = page.locator('.paper');
    const viewport = page.locator('.paper-scroll');
    const header = page.locator('.stage-head');
    const toolbar = page.locator('#paper-tools');
    const top = await header.boundingBox();
    assert.ok((await paper.boundingBox()).y >= top.y + top.height, 'First line clears the page header');
    assert.equal(await toolbar.evaluate(el => getComputedStyle(el).borderTopWidth), '0px');
    await viewport.evaluate(el => el.scrollTop = (el.scrollHeight - el.clientHeight) / 2);
    await page.waitForFunction(() => ['.stage-head', '#paper-tools'].every(selector =>
      getComputedStyle(document.querySelector(selector)).backdropFilter.includes('blur(')));
    await viewport.evaluate(el => el.scrollTop = el.scrollHeight);
    const bottom = await paper.boundingBox();
    assert.ok(bottom.y + bottom.height <= (await toolbar.boundingBox()).y, 'Last line clears the toolbar');
    await viewport.evaluate(el => el.scrollTop = 0);
    await page.locator('.locate-mark').last().click();
    await page.locator('.proposal-location').waitFor();
    await page.waitForFunction(() => document.querySelector('.review-scroll').scrollTop > 0 &&
      document.querySelector('.paper-scroll').scrollTop > 0);
    await checkDeskScroll(page);
  } finally { await page.close(); }
}

async function checkSampleMarkIcons(rows) {
  const kinds = practice.pages[0].marks.map(mark => mark.kind);
  assert.ok(['underline', 'circle', 'note'].every(kind => kinds.includes(kind)));
  assert.equal(await rows.count(), kinds.length);
  const icons = await rows.evaluateAll((buttons, expected) => buttons.map((button, i) => {
    const kind = expected[i];
    const icon = button.querySelector('svg.mark-icon');
    const tool = document.querySelector(`#paper-tools [data-tool="${kind}"] svg`);
    const divider = getComputedStyle(button.parentElement);
    return {
      matchesTool: icon.innerHTML === tool.innerHTML,
      beforeCaption: icon.getBoundingClientRect().right < button.querySelector('strong').getBoundingClientRect().left,
      strokes: [getComputedStyle(icon).stroke, getComputedStyle(tool).stroke],
      rowRule: [divider.borderTopStyle, divider.borderBottomStyle].includes('dashed'),
    };
  }), kinds);
  for (const icon of icons) {
    assert.ok(icon.matchesTool && icon.beforeCaption && icon.rowRule, JSON.stringify(icon));
    assert.deepEqual(icon.strokes, ['rgb(171, 50, 59)', 'rgb(171, 50, 59)']);
  }
}

export async function verifyTeacherWorkflow({ browser, root, output }) {
  await verifyLongSuggestionList(browser, root);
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
      assert.equal((await page.locator('.start-real strong').innerText()).trim(), '免费试批');
      if (width === 320 || width === 1024) {
        await button('设置').click();
        await page.getByLabel('网站语言').selectOption('en');
        await page.keyboard.press('Escape');
        await capture('welcome-en');
        await button(/^Sample assignment/).click();
        await page.locator('.paper[data-ready=true]').waitFor();
        if (mobile) await button('My assignments').click();
        await capture('library-en');
        await button('Back to welcome page').click();
        await button(/^Resume.*Sample assignment.*Page 1/).waitFor();
        await capture('resume-en');
        await button(/^Resume.*Sample assignment.*Page 1/).click();
        await page.locator('.paper[data-ready=true]').waitFor();
        if (mobile) await button('My assignments').click();
        await page.locator('.desk-connection').click();
        await page.getByLabel('Website language').selectOption('zh');
        await page.keyboard.press('Escape');
        if (mobile) await switchScreen(page,'卷面');
      } else {
        await button(/^试批样卷/).click();
      }
      await page.locator('.paper[data-ready=true]').waitFor();
      await checkDeskScroll(page);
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
        await score.fill('7');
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
      assert.equal(await page.locator('.page-heading').evaluate(el => getComputedStyle(el).borderBottomStyle), 'solid');
      assert.equal(await page.locator('.page-card').first().evaluate(el => getComputedStyle(el).borderBottomStyle), 'dashed');
      await checkSampleMarkIcons(page.locator('.locate-mark'));
      const original = practice.pages[0].marks[0];
      assert.equal(original.kind, 'underline');
      const caption = original.excerpt + ' → ' + original.label;
      assert.equal(await first.locator('strong').innerText(), caption);
      await first.getByRole('button', {name:/^下划线/}).filter({hasText:caption}).locator('.mark-icon').click();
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
      await checkDeskScroll(page);
      await capture('suggestions');
      await checkbox.uncheck();
      assert.equal(await first.getAttribute('data-focused'), 'true');
      await checkbox.check();
      await button('采用所选建议').click();
      assert.equal(await page.locator('.proposal-ink,.proposal-location').count(),0);
      const mark = page.locator('.mark-active');
      await mark.waitFor();
      await checkSampleMarkIcons(page.locator('.mark-title'));
      const correction = mark.locator('textarea').first();
      const edited = original.label + '（复核）';
      await correction.fill(edited);
      await score.fill('10.5');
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
      assert.equal(await score.inputValue(),'10.5');
      assert.ok((await page.locator('.mark-stack').innerText()).includes(edited));
      await button('重新打开').waitFor();
      if (mobile || width === 1366) {
        await button('下一待批页').click();
        for (let n = next; n <= 5; n++) {
          await current(n);
          if (mobile) await switchScreen(page,'批阅');
          await button('我自己批').click();
          await score.fill('8');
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
    await button(older, /^试批样卷/).click();
    await button(older, '查看样卷的批阅要求').click();
    await button(older, '确认批阅要求').click();
    await button(older, '我自己批').click();
    await older.locator('#teacher-score').fill('7');
    await saved(older);
    const newer = await context.newPage();
    await newer.goto(root);
    await newer.locator('#teacher-score').fill('9');
    await saved(newer);
    await button(older, '确认并批下一页').click();
    await older.locator('.local-indicator[data-state=conflict]').waitFor();
    await older.locator('#approval-hint').filter({hasText:'作业未保存'}).waitFor();
    assert.equal(await older.locator('.sheet-index').innerText(), '01 / 05');
    assert.equal(await older.locator('progress').getAttribute('value'), '0');
    assert.equal(await older.locator('#teacher-score').inputValue(), '7');
    assert.equal(await button(older, '确认并批下一页').isDisabled(), true);
    assert.equal(await button(older, '返回欢迎页').isDisabled(), true);
    await older.goBack();
    await older.waitForURL(root + 'sample/');
    assert.equal(await older.locator('#teacher-score').inputValue(), '7');
    await older.screenshot({path:resolve(output,'approval-conflict.png')});
    await older.reload();
    assert.equal(await older.locator('#teacher-score').inputValue(),'9');
    assert.equal(await older.locator('progress').getAttribute('value'),'0');
  } finally { await context.close(); }
}
