import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { activeBatch } from './desk-layout.mjs';

export async function verifyProofreadingTools({ browser, root, output }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(root).origin
    ? route.continue() : route.abort());
  try {
    await page.goto(root + 'demo/early-cases.html');
    await activeBatch(page, '早期实卷案例');
    const paper = page.locator('.paper[data-ready="true"]');
    await paper.waitFor();
    const tool = name => page.getByRole('group', { name: '选取批注工具' }).getByRole('button', { name, exact: true });

    // A single pointer tap between "choose" and "keep" is enough to place a caret.
    await tool('插入号').click();
    const box = await paper.boundingBox();
    await page.mouse.click(box.x + box.width * .526, box.y + box.height * .547);
    await page.getByLabel('落在纸上的文字').fill('to');
    await button('编辑插入号批注').waitFor();

    // The coordinate dialog is the keyboard alternative to dragging on the paper.
    async function place(kind, start, end, label) {
      await button('按纸面坐标落笔').click();
      const form = page.getByRole('dialog');
      await form.getByLabel('坐标批注工具').selectOption(kind);
      await form.getByLabel('起点横向 %').fill(String(start[0]));
      await form.getByLabel('起点纵向 %').fill(String(start[1]));
      if (end) {
        await form.getByLabel('终点横向 %').fill(String(end[0]));
        await form.getByLabel('终点纵向 %').fill(String(end[1]));
      } else {
        assert.equal(await form.getByLabel('终点横向 %').count(), 0);
      }
      if (label) await form.getByLabel('坐标批注文字').fill(label);
      await form.getByRole('button', { name: '添加到当前页' }).click();
    }
    await place('underline', [50.5, 57], [58.5, 57], 'finished');
    await place('refine', [35, 59.5], [42.5, 59.5], 'across');
    // Exercise the deletion gesture in the blank margin without changing a student's word.
    await place('strike', [70, 95.5], [74, 95.5]);
    const row = button('编辑删除号批注');
    assert.equal(await row.getAttribute('aria-expanded'), 'true');
    await button('删除标记').click();
    assert.equal(await row.count(), 0);
    await page.keyboard.press('Control+z');
    await row.waitFor();
    await page.keyboard.press('Control+z');
    assert.equal(await row.count(), 0);
    await place('caret', [70, 95.5], null, 'test');
    await button('删除标记').click();
    await page.getByText('已保存到本机',{exact:true}).waitFor();
    await page.reload();
    await paper.waitFor();
    for (const name of ['插入号', '下划线', '润色虚线']) await button('编辑' + name + '批注').waitFor();
    assert.equal(await page.locator('.mark-card').count(), 3);
    await tool('选择').click();
    // These three dense lines place their words in the margin. Click real painted pixels,
    // not a guessed CSS label position, and verify the corresponding edit card opens.
    for (const [row, kind] of [[.541, '插入号'], [.564, '下划线'], [.589, '润色虚线']]) {
      const inkPoint = await paper.locator('.paper-ink').evaluate((canvas, row) => {
        const { width, height } = canvas;
        const top = Math.floor((row-.008)*height), bottom = Math.ceil((row+.008)*height);
        const bytes = canvas.getContext('2d').getImageData(0,top,width,bottom-top).data;
        for (let y=top; y<bottom; y++) {
          for (let x=1; x<width; x++) {
            if (x>width*.10 && x<width*.90) continue;
            const i = ((y-top)*width+x)*4;
            if (bytes[i+3] > 180) return {x:(x+.5)/width,y:(y+.5)/height};
          }
        }
        return null;
      },row);
      assert.ok(inkPoint, 'A readable margin correction is missing for ' + kind);
      const size = await paper.boundingBox();
      await page.mouse.click(size.x+inkPoint.x*size.width, size.y+inkPoint.y*size.height);
      assert.equal(await button('编辑'+kind+'批注').getAttribute('aria-expanded'), 'true');
    }
    await paper.screenshot({ path: resolve(output, 'manual-proofreading-photo.png') });
  } finally {
    await page.close();
  }
}
