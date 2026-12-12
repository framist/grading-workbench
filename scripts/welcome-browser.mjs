import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { activateByKeyboard, activeBatch } from './desk-layout.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const help = page => page.getByRole('link', { name: '新手帮助', exact: true });

// A short last section may reach the end of the document before reaching the top.
async function atSection(page, root, section) {
  await page.waitForURL(root + section + '/');
  await page.waitForFunction(id => {
    if (id === 'welcome') return document.querySelector('.start-hero') && scrollY === 0;
    const rect = document.getElementById(id)?.getBoundingClientRect();
    return rect && scrollY > 0 && rect.top >= -1 && rect.top < innerHeight &&
      (rect.top < 100 || innerHeight + scrollY >= document.documentElement.scrollHeight - 1);
  }, section);
}

async function checkShowcase(page) {
  const example = page.locator('.paper-showcase');
  const layers = example.locator('.showcase-paper img');
  await example.scrollIntoViewIfNeeded();
  await layers.evaluateAll(images => Promise.all(images.map(image => image.decode())));
  const bounds = await layers.evaluateAll(images => images.map(image => [image.naturalWidth, image.naturalHeight]));
  assert.equal(bounds.length, 2);
  assert.deepEqual(bounds[0], bounds[1]);
  assert.equal(await example.getByRole('button', { pressed: true }).innerText(), '带批注');
  let placement;
  for (const [name, opacity] of [['原卷', [1, 0]], ['仅红笔', [0, 1]], ['带批注', [1, 1]]]) {
    await button(example, name).press('Enter');
    assert.equal(await example.getByRole('button', { pressed: true }).innerText(), name);
    const shown = await layers.evaluateAll(images => images.map(image => {
      const { x, y, width, height } = image.getBoundingClientRect();
      return { opacity: Number(getComputedStyle(image).opacity), rect: [x, y, width, height] };
    }));
    assert.deepEqual(shown.map(layer => layer.opacity), opacity);
    placement ??= shown[0].rect;
    assert.deepEqual(shown[0].rect, placement);
    assert.deepEqual(shown[1].rect, placement);
  }
}

async function checkSavedAssignments(page, root) {
  for (const number of [1, 2, 3]) {
    const pdf = await PDFDocument.create();
    pdf.addPage([300, 400 + number]);
    const name = '本机作业 ' + number;
    await page.locator('input[type=file]').setInputFiles({
      name: name + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()),
    });
    await activeBatch(page, name);
  }
  await button(page, '返回欢迎页').click();
  await atSection(page, root, 'welcome');
  const list = page.locator('.start-list');
  const summary = list.locator('summary');
  assert.match(await summary.innerText(), /我的作业.*3/s);
  assert.equal(await list.getByRole('button').count(), 0);
  assert.ok(await button(page, /^继续批阅.*本机作业 3/).isVisible());
  await summary.press('Enter');
  assert.equal(await list.getByRole('button').count(), 3);
  await button(list, /本机作业 1/).click();
  await activeBatch(page, '本机作业 1');
  await button(page, '返回欢迎页').click();
  await atSection(page, root, 'welcome');
  assert.equal(await list.evaluate(el => el.open), false);
}

async function checkLayout(page, output) {
  const colors = new Set();
  for (const theme of ['pine', 'moon', 'wheat', 'blossom', 'wisteria']) {
    await button(page, '设置').click();
    await page.locator(`.settings-theme input[value="${theme}"]`).check();
    await page.keyboard.press('Escape');
    colors.add(await page.locator('.paper-showcase [aria-pressed=true]').evaluate(el => getComputedStyle(el).color));
  }
  assert.equal(colors.size, 5, 'Paper view controls must follow the desk theme');
  for (const language of ['zh', 'en']) {
    await button(page, '设置').click();
    await page.locator('.settings-theme input[value=pine]').check();
    await page.locator('#site-language').selectOption(language);
    await page.keyboard.press('Escape');
    const paper = page.getByRole('group', { name: language === 'zh' ? '卷面展示' : 'Paper view' });
    assert.deepEqual(await paper.getByRole('button').allTextContents(), language === 'zh'
      ? ['原卷', '带批注', '仅红笔'] : ['Original', 'Annotated', 'Ink only']);
    for (const [width, height] of [[320, 680], [390, 844], [480, 720], [720, 800], [721, 800],
      [1024, 768], [1366, 768], [1440, 844], [1920, 1080]]) {
      await page.setViewportSize({width, height});
      const fit = await page.evaluate(async () => {
        await document.fonts.ready;
        scrollTo(0, 0);
        // Allow responsive layout and the hero's ResizeObserver to finish before measuring.
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const hint = rect('.start-more');
        return {
          width: document.documentElement.scrollWidth, intro: rect('#intro').top,
          hero: rect('.start-hero').height, hintTop: hint.top, hintBottom: hint.bottom,
        };
      });
      const detail = JSON.stringify({language, width, height, fit});
      assert.ok(fit.width <= width && fit.hero >= height - 1 && fit.intro >= height - 1, detail);
      assert.ok(fit.hintTop >= 0 && fit.hintBottom <= height + 1 && fit.hintBottom > fit.hintTop, detail);
      if (width === 390 || width === 1440) {
        await page.screenshot({path: resolve(output, `welcome-full-${language}-${width}.png`), fullPage: true});
      }
    }
  }
}

async function checkEntryPoints(browser, root, mobile, output) {
  const page = await browser.newPage({
    viewport: { width: mobile ? 390 : 1440, height: 844 }, isMobile: mobile, hasTouch: mobile,
    serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(10000);
  const covers = [], samples = [], failures = [];
  const origin = new URL(root).origin;
  const tutorials = 'https://framist-bucket-openread.oss-cn-shanghai.aliyuncs.com/grading-workbench/tutorials/real-paper-v2/';
  const expectedCovers = ['desktop', 'mobile'].map(device => tutorials + device + '-cover.png?v=3');
  page.on('pageerror', error => failures.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400 && response.url() !== origin + '/api/session') failures.push(response.url());
  });
  await page.route('**/*', route => {
    const request = route.request(), url = request.url();
    if (expectedCovers.includes(url) && request.resourceType() === 'image') {
      covers.push(url);
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    }
    if (url.startsWith(root + 'demo/')) samples.push(url);
    if (/^(blob|data):/.test(url) || (request.method() === 'GET' && (url.startsWith(root) || url === origin + '/api/session')))
      return route.continue();
    failures.push(request.method() + ' ' + url);
    return route.abort();
  });
  try {
    await page.goto(root);
    await page.locator('.start-hero').waitFor();
    assert.equal(await page.locator('.start-list').count(), 0);
    assert.deepEqual(covers, [], 'The first screen should not fetch the video posters');
    await page.reload();
    if (mobile) await page.locator('.start-more').tap();
    else await page.locator('.start-more').click();
    await atSection(page, root, 'intro');
    await checkShowcase(page);
    await page.evaluate(() => document.getElementById('guide').scrollIntoView());
    assert.equal(page.url(), root + 'intro/', 'Manual scrolling should not create a history entry');
    await page.locator('.guide-next').click();
    await atSection(page, root, 'guide');
    assert.equal(await page.getByRole('dialog').count(), 0);
    await page.goBack();
    await atSection(page, root, 'intro');
    await page.goForward();
    await atSection(page, root, 'guide');
    await page.locator('.start-top').click();
    await atSection(page, root, 'welcome');
    await activateByKeyboard(page, help(page));
    await atSection(page, root, 'guide');
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(await page.locator('#guide-heading').evaluate(el => el === document.activeElement), true);
    const gallery = page.getByRole('region', {name: '手机和电脑都能批阅'});
    assert.equal(await gallery.locator('video').count(), 2);
    assert.equal(await page.locator('.guide-sheet video, .guide-videos .assist-hint').count(), 0);
    for (const device of ['mobile', 'desktop']) {
      const video = gallery.locator(`video[data-device="${device}"]`);
      await video.scrollIntoViewIfNeeded();
      await gallery.locator(`video[data-device="${device}"][poster]`).waitFor();
      assert.equal(await video.getAttribute('src'), tutorials + device + '.mp4?v=3');
      assert.equal(await video.getAttribute('poster'), tutorials + device + '-cover.png?v=3');
      assert.equal(await video.getAttribute('preload'), 'none');
      assert.equal(await video.evaluate(el => el.paused && el.controls), true);
    }
    const [wide, tall] = await gallery.locator('video').evaluateAll(videos => videos.map(v => v.getBoundingClientRect().toJSON()));
    if (mobile) assert.ok(tall.bottom < wide.top, 'On phones, show the portrait video first');
    else assert.ok(wide.right < tall.left && Math.abs(wide.height - tall.height) < 1, 'Align both players on desktops');
    assert.deepEqual(samples, [], 'Product information must not open or fetch an assignment');
    if (mobile) await page.locator('.guide-try').tap();
    else await page.locator('.guide-try').click();
    await activeBatch(page, '手写作文');
    await page.waitForURL(root + 'try/');
    if (mobile) await page.setViewportSize({width: 1280, height: 844});
    await button(page, /^第 2 页，/).click();
    await page.getByText('已保存到本机', {exact: true}).waitFor();
    await page.goBack();
    await atSection(page, root, 'guide');
    assert.equal(await page.locator('.toast.error').count(), 0);
    await page.goForward();
    await activeBatch(page, '手写作文');
    assert.equal(await page.locator('.sheet-index').innerText(), '02 / 02');
    assert.equal(await page.evaluate(() => scrollY), 0, 'The workbench must not inherit welcome scroll');

    // Leave again before waiting for PDF rendering. Disposing that render should be silent.
    await page.goBack();
    await atSection(page, root, 'guide');
    assert.equal(await page.locator('.toast.error').count(), 0);
    await page.goForward();
    await activeBatch(page, '手写作文');
    await page.locator('.paper[data-ready=true]').waitFor();

    // An explicit link must win over the currently active assignment, including on reload.
    for (const section of ['intro', 'guide', 'welcome']) {
      await page.goto(root + section + '/');
      await atSection(page, root, section);
      await page.reload();
      await atSection(page, root, section);
      assert.ok(await button(page, /^继续批阅.*手写作文.*第 2 页/).isVisible());
      assert.equal(await page.locator('link[rel=icon]').evaluate(el => el.href), root + 'favicon.svg');
    }
    await page.goto(root);
    await activeBatch(page, '手写作文');
    assert.equal(await page.locator('.sheet-index').innerText(), '02 / 02');
    for (const [entry, title] of [['sample/', '试批样卷'], ['try/', '手写作文']]) {
      await page.goto(root + entry);
      await activeBatch(page, title);
      await page.reload();
      await activeBatch(page, title);
      await page.locator('.paper[data-ready=true]').waitFor();
      assert.equal(page.url(), root + entry);
    }
    await button(page, '返回欢迎页').click();
    await atSection(page, root, 'welcome');
    if (output) {
      await checkSavedAssignments(page, root);
      await checkLayout(page, output);
    }
    assert.deepEqual(new Set(covers), new Set(expectedCovers));
    assert.deepEqual(failures, []);
  } finally { await page.close(); }
}

export async function verifyWelcome({ browser, root, standalone, output }) {
  await checkEntryPoints(browser, standalone, true);
  await checkEntryPoints(browser, root, false, output);
}
