import assert from 'node:assert/strict';

const button = (scope, name) => scope.getByRole('button', {name, exact: true});
const screens = {批次目录:'library', 页序:'queue', 扫描页:'paper', 复核表单:'review'};

export const activeBatch = (page, title) =>
  page.locator('.catalog-open[aria-current="true"]').getByText(title, {exact: true}).waitFor({state:'attached'});

export async function activateByKeyboard(page, locator) {
  const focused = () => locator.evaluate((el) => document.activeElement === el);
  for (let i = 0; i < 100 && !await focused(); i++) await page.keyboard.press('Tab');
  assert.equal(await focused(), true, 'Action is missing from the keyboard tab order');
  await page.keyboard.press('Enter');
}

export async function switchScreen(page, title, method = 'tap') {
  const nav = page.getByRole('navigation',{name:'工作区视图'});
  const tab = button(nav, title);
  if (method === 'keyboard') {
    await activateByKeyboard(page,tab);
  } else {
    await tab.tap();
  }
  await page.locator('main[data-screen="' + screens[title] + '"]').waitFor();
  assert.equal(await tab.getAttribute('aria-pressed'), 'true');
  assert.equal(await nav.locator('[aria-pressed="true"]').count(), 1);
}

export async function inspectDesk(page, mobile) {
  const {width,height} = page.viewportSize();
  const geometry = await page.evaluate(() => {
    const rect = (selector) => {
      const r = document.querySelector(selector)?.getBoundingClientRect();
      if (!r) return null;
      return {x: r.x, y: r.y, width: r.width, height: r.height, right: r.right};
    };
    const chrome = [...document.querySelectorAll('header,nav,[role="banner"],[role="navigation"]')]
      .filter(el => !el.closest('.desk-library,.desk-paper,.desk-review,nav[aria-label="工作区视图"]'))
      .filter(el => {
        const r = el.getBoundingClientRect();
        return r.width >= innerWidth * .9 && r.height > 0 && r.y >= 0 && r.y < innerHeight * .25;
      }).map(el => el.getAttribute('aria-label') || el.tagName);
    return {
      library: rect('.desk-library'), paperColumn: rect('.desk-paper'), review: rect('.desk-review'),
      sheet: rect('.paper'), chrome, overflow: document.documentElement.scrollWidth > innerWidth + 1,
    };
  });
  assert.deepEqual(geometry.chrome, [], 'A full-width header or navigation precedes the paper');
  assert.equal(geometry.overflow, false);
  const {sheet,library,paperColumn,review} = geometry;
  assert.ok(sheet && sheet.y >= 0 && sheet.y <= height * .15, 'Paper begins at y=' + sheet?.y);
  if (mobile) {
    assert.ok(sheet.width >= width * .85, 'Phone paper width: ' + sheet.width);
    assert.equal(await page.locator('main').getAttribute('data-screen'), 'paper');
    const nav = page.getByRole('navigation',{name:'工作区视图'});
    assert.deepEqual(await nav.getByRole('button').evaluateAll(nodes =>
      nodes.map(el => el.getAttribute('aria-label') || el.textContent.trim())), Object.keys(screens));
    for (const name of Object.keys(screens)) {
      const bounds = await button(nav,name).boundingBox();
      assert.ok(bounds.width >= 44 && bounds.height >= 44 && bounds.y + bounds.height <= height + 1,
        'Screen switch is outside the viewport or too small: ' + name);
    }
  } else {
    assert.ok(library.width > 0 && paperColumn.width > library.width && paperColumn.width > review.width);
    assert.ok(library.right <= paperColumn.x + 2 && paperColumn.right <= review.x + 2, 'Columns are out of order');
    assert.ok([library,paperColumn,review].every(r => r.y < height * .08), 'Workspace columns start too low');
    assert.equal(await button(page.locator('.desk-library'), '上传新批次').isVisible(), true);
    assert.equal(await button(page.locator('.desk-library'), '连接 API').isVisible(), true);
    assert.equal(await button(page.locator('.desk-review'), 'AI 助手').isVisible(), true);
    assert.equal(await page.locator('.desk-review').getByLabel('本页得分').isVisible(), true);
  }
  return {width, height, sheet, paperColumn, library, review};
}
