import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { activeBatch, placeInk } from './desk-layout.mjs';

export async function verifyProofreadingTools({ browser, root, output }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(root).origin
    ? route.continue() : route.abort());
  try {
    await page.goto(root + 'demo/early-cases.html');
    await activeBatch(page, '手写作文');
    const paper = page.locator('.paper[data-ready="true"]');
    await paper.waitFor();
    const tool = name => page.getByRole('group', { name: '选取批注工具' }).getByRole('button', { name, exact: true });

    // A single pointer tap between "choose" and "keep" is enough to place a caret.
    await tool('插入号').click();
    // The caret needs a fresh writing surface. Measure after switching tools
    // and waiting for the updated page to be ready for a real pointer tap.
    await page.locator('[data-tool="caret"][aria-pressed="true"]').waitFor({state:'attached'});
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const box = await page.locator('.paper.paper-draw[data-ready="true"]').boundingBox();
    await page.mouse.click(box.x + box.width * .536, box.y + box.height * .547);
    await page.getByLabel('卷面显示的文字').fill('to');
    await button('编辑插入号批注').waitFor();

    const place = (...args) => placeInk(page, ...args);
    await place('下划线', [50.5, 57], [58.5, 57], 'finished');
    await place('虚线', [35, 59.5], [42.5, 59.5], 'across');
    // Exercise the deletion gesture in the blank margin without changing a student's word.
    await place('删除号', [70, 95.5], [74, 95.5]);
    const row = button('编辑删除号批注');
    assert.equal(await row.getAttribute('aria-expanded'), 'true');
    await button('删除标记').click();
    assert.equal(await row.count(), 0);
    await page.keyboard.press('Control+z');
    await row.waitFor();
    await page.keyboard.press('Control+z');
    assert.equal(await row.count(), 0);
    await place('插入号', [70, 95.5], null, 'test');
    await button('删除标记').click();
    await place('波浪线', [45, 70], [55, 70]);
    await page.getByText('已保存到本机',{exact:true}).waitFor();
    await page.reload();
    await paper.waitFor();
    for (const name of ['插入号', '下划线', '虚线', '波浪线']) await button('编辑' + name + '批注').waitFor();
    assert.equal(await page.locator('.mark-card').count(), 4);
    await tool('选择').click();
    // On the flattened page "to" fits above its caret. Both longer corrections need
    // the margin. Click real painted letters and verify the corresponding edit card.
    for (const [row, kind, margin] of [[.529, '插入号', false], [.564, '下划线', true], [.589, '虚线', true]]) {
      const inkPoint = await paper.locator('.paper-ink').evaluate((canvas, {row, margin}) => {
        const { width, height } = canvas;
        const top = Math.floor((row-.008)*height), bottom = Math.ceil((row+.008)*height);
        const bytes = canvas.getContext('2d').getImageData(0,top,width,bottom-top).data;
        for (let y=top; y<bottom; y++) {
          for (let x=1; x<width; x++) {
            if (margin ? x>width*.10 && x<width*.90 : x<width*.50 || x>width*.56) continue;
            const i = ((y-top)*width+x)*4;
            if (bytes[i+3] > 180) return {x:(x+.5)/width,y:(y+.5)/height};
          }
        }
        return null;
      },{row, margin});
      assert.ok(inkPoint, 'A readable correction is missing for ' + kind);
      const size = await paper.boundingBox();
      await page.mouse.click(size.x+inkPoint.x*size.width, size.y+inkPoint.y*size.height);
      assert.equal(await button('编辑'+kind+'批注').getAttribute('aria-expanded'), 'true');
    }
    await paper.screenshot({ path: resolve(output, 'manual-proofreading-photo.png') });
  } finally {
    await page.close();
  }
}
