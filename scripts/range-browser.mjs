import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { activeBatch } from './desk-layout.mjs';

export async function verifyRangeGestures({ browser, origin, root, output }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, hasTouch: true });
  const unexpected = [];
  const button = name => page.getByRole('button', { name, exact: true });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    unexpected.push(url.origin);
    return route.abort();
  });
  try {
    await page.goto(root); await page.locator(".start-example").click();
    await activeBatch(page, '试批样卷');
    await button('题目与批阅要求').click();
    if (await page.getByLabel('作业满分').inputValue() === '') await button('使用练习用 25 分细则').click();
    await button('确认批阅要求').click();
    await button('设置').click();
  await page.locator('.advanced-settings > summary').click();
    await page.getByLabel('Api Key', { exact: true }).fill('local-ui-test');
    await button('启用连接').click();
    await button('请 AI 先批').click();
    const picker = page.getByRole('group', { name: '批阅页码' });
    const check = n => picker.getByRole('checkbox', { name: '选择第 ' + n + ' 页', exact: true });
    const preview = picker.getByRole('spinbutton', {name:'预览页码'});
    const chosen = () => picker.getByRole('checkbox', { checked: true }).evaluateAll(nodes =>
      nodes.map(node => Number(node.getAttribute('aria-label').match(/\d+/)[0])));
    assert.equal(await picker.getByRole('checkbox').count(), 5);
    assert.deepEqual(await chosen(), [1]);
    async function drag(from, to) {
      const a = await check(from).boundingBox(), b = await check(to).boundingBox();
      await page.mouse.move(a.x + a.width/2, a.y + a.height/2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width/2, b.y + b.height/2, { steps: 14 });
      await page.mouse.up();
    }
    await button('清空').click();
    await drag(2, 4);
    assert.deepEqual(await chosen(), [2, 3, 4]);
    await drag(3, 2);
    assert.deepEqual(await chosen(), [4]);
    await check(5).focus();
    await page.keyboard.press('Space');
    assert.deepEqual(await chosen(), [4, 5]);
    await preview.fill('5');
    await page.getByAltText('将发送的整页 JPEG').waitFor();
    assert.deepEqual(await chosen(), [4, 5]);
    await picker.screenshot({ path: resolve(output, 'page-range-desktop.png') });
    await page.setViewportSize({ width: 320, height: 740 });
    await check(2).tap();
    assert.deepEqual(await chosen(), [2, 4, 5]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await picker.screenshot({ path: resolve(output, 'page-range-mobile.png') });
    assert.deepEqual(unexpected, []);
  } finally {
    await page.close();
  }
}
