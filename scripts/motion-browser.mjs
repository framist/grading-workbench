import assert from 'node:assert/strict';
import { activeBatch, switchScreen } from './desk-layout.mjs';

export async function verifyMotion({browser, origin, root}) {
  for (const [mobile, reduced] of [[false, false], [true, false], [true, true]]) {
    const page = await browser.newPage({
      reducedMotion: reduced ? 'reduce' : 'no-preference',
      viewport: mobile ? {width: 360, height: 780} : {width: 1280, height: 850},
      hasTouch: mobile,
    });
    const external = [];
    try {
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue();
        external.push(url.origin);
        return route.abort();
      });
      await page.addInitScript(() => {
        window.motionEvents = [];
        document.addEventListener('animationstart', e => window.motionEvents.push(e.animationName));
        new MutationObserver(changes => {
          for (const change of changes) for (const edge of change.addedNodes) {
            if (edge instanceof HTMLElement && edge.classList.contains('desk-dialog-edge')) {
              const style = getComputedStyle(edge);
              window.exitInert = edge.inert && edge.getAttribute('aria-hidden') === 'true' &&
                style.pointerEvents === 'none' && style.animationName === 'desk-sheet-out' && !edge.firstChild;
            }
          }
        }).observe(document, {childList: true, subtree: true});
      });
      await page.goto(root);
      await activeBatch(page, '合成演示批次');
      if (mobile) await switchScreen(page, '批次目录', 'keyboard');

      const opener = page.locator('.desk-connection');
      await opener.focus();
      await page.keyboard.press('Enter');
      const modal = page.locator('dialog[open]');
      await modal.waitFor();
      assert.equal(await modal.evaluate(el => el.contains(document.activeElement)), true);
      assert.equal(await modal.evaluate(el => getComputedStyle(el).animationName), reduced ? 'none' : 'desk-sheet-in');
      if (!reduced) await page.waitForFunction(() => window.motionEvents.includes('desk-sheet-in'));
      await page.keyboard.press('Escape');
      await modal.waitFor({state: 'detached'});
      assert.equal(await opener.evaluate(el => el === document.activeElement), true, 'Escape should return keyboard focus');
      if (reduced) {
        assert.deepEqual(await page.evaluate(() => window.motionEvents.filter(name => name.startsWith('desk-'))), []);
      } else {
        await page.waitForFunction(() => window.exitInert);
        await page.locator('.desk-dialog-edge').waitFor({state: 'detached'});
      }

      if (mobile) await switchScreen(page, '扫描页');
      await page.getByRole('button', {name: '下一页', exact: true}).click();
      const paper = page.locator('.paper[data-ready="true"]');
      await paper.waitFor();
      const {animation, transform, registered} = await paper.evaluate(el => {
        const style = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        const registered = [...el.querySelectorAll('canvas')].every(canvas => {
          const layer = canvas.getBoundingClientRect();
          return ['x', 'y', 'width', 'height'].every(k => Math.abs(box[k] - layer[k]) < 1);
        });
        return {animation: style.animationName, transform: style.transform, registered};
      });
      assert.equal(animation, reduced ? 'none' : 'desk-paper-settle');
      assert.equal(transform, 'none');
      assert.equal(registered, true, 'Ink and scan must retain the same bounds while turning pages');
      if (mobile) {
        await switchScreen(page, '复核表单', 'keyboard');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (!reduced) await page.waitForFunction(() => {
          const indicator = getComputedStyle(document.querySelector('.mobile-desk-nav'), '::before');
          const x = new DOMMatrixReadOnly(indicator.transform).m41;
          return Math.abs(x - parseFloat(indicator.width) * 3) < 1;
        });
      }
      assert.deepEqual(external, []);
    } finally {
      await page.close();
    }
  }
}
