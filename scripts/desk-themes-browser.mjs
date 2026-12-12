import assert from 'node:assert/strict';
import { resolve } from 'node:path';

export async function verifyDeskThemes({ browser, root, output, verifyDeskContrast }) {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  const button = name => page.getByRole('button', { name, exact: true });
  const themes = page.locator('.settings-theme');
  const selected = () => themes.locator('input:checked').inputValue();
  const current = () => page.locator('html').getAttribute('data-desk-theme');
  const posts = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  try {
    await page.goto(root);
    await button('先试批一份').click();
    await page.locator('.paper[data-ready=true]').waitFor();
    await button('设置').click();
    await page.getByRole('group', { name: '页面配色' }).waitFor();
    assert.equal(await selected(), 'pine');
    await themes.getByRole('radio', { name: '松烟青' }).focus();
    await page.screenshot({ path: resolve(output, 'themes-zh.png') });
    const backgrounds = new Set();
    for (const id of ['pine', 'moon', 'wheat', 'blossom', 'wisteria']) {
      if (id !== 'pine') await page.keyboard.press('ArrowRight');
      assert.equal(await current(), id);
      assert.equal(await selected(), id);
      const colors = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return {
          desk: style.getPropertyValue('--desk').trim(),
          meta: document.querySelector('meta[name=theme-color]').content.toLowerCase(),
          background: getComputedStyle(document.querySelector('.immersive-desk')).backgroundImage,
          paper: getComputedStyle(document.querySelector('.paper')).backgroundColor,
          red: getComputedStyle(document.querySelector('[data-tool=underline] svg')).stroke,
        };
      });
      if (id === 'pine') assert.equal(colors.desk.toLowerCase(), '#edf0eb');
      assert.equal(colors.meta, colors.desk.toLowerCase());
      assert.equal(colors.paper, 'rgb(255, 255, 255)');
      assert.equal(colors.red, 'rgb(171, 50, 59)');
      backgrounds.add(colors.background);
      await verifyDeskContrast(page);
    }
    assert.equal(backgrounds.size, 5, 'Each desk has its own linen tint');
    await page.keyboard.press('Escape');
    await page.reload();
    await page.locator('.paper[data-ready=true]').waitFor();
    assert.equal(await current(), 'wisteria');
    await button('设置').click();
    assert.equal(await selected(), 'wisteria');
    await page.getByLabel('网站语言').selectOption('en');
    await page.setViewportSize({ width: 320, height: 720 });
    await page.getByRole('group', { name: 'Color theme' }).waitFor();
    const fits = await themes.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
      [...el.querySelectorAll('label')].every(label => label.clientHeight >= 44 &&
        label.clientWidth >= 44 && label.scrollWidth <= label.clientWidth + 1));
    assert.ok(fits, 'The five theme choices should fit a narrow phone with accessible touch targets');
    await themes.getByRole('radio', { name: 'Moon' }).check();
    assert.equal(await current(), 'moon');
    await page.screenshot({ path: resolve(output, 'themes-en-320.png') });
    await page.emulateMedia({ forcedColors: 'active' });
    await themes.getByRole('radio', { name: 'Pine' }).check();
    assert.equal(await current(), 'pine');
    assert.ok(await themes.locator('input:checked + .theme-swatch svg').isVisible());
    assert.deepEqual(posts, []);
  } finally {
    await page.close();
  }
}
