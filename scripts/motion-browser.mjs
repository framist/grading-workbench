import assert from 'node:assert/strict';
import { activeBatch, switchScreen } from './desk-layout.mjs';

// Record the animation actually started by a control and check for a decorative strip on the next frame.
function observePresses() {
  const animate = Element.prototype.animate;
  window.pressLog = [];
  Element.prototype.animate = function(...args) {
    const motion = animate.apply(this,args);
    if (motion.id !== 'desk-press-release') return motion;
    const entry = {control:this, motion, duration:motion.effect.getTiming().duration, result:'playing'};
    window.pressLog.push(entry);
    motion.ready.then(() => {
      entry.decoration = getComputedStyle(this,'::before').content;
    }, () => {});
    motion.finished.then(() => { entry.result='finished'; }, () => { entry.result='cancelled'; });
    return motion;
  };
}
const presses = control => control.evaluate(el => window.pressLog.filter(r => r.control === el).length);

async function verifyRangePress(page) {
  const button = name => page.getByRole('button',{name,exact:true});
  await button('题目与批阅要求').click();
  if (await page.getByLabel('作业满分').inputValue() === '') await button('使用练习用 25 分细则').click();
  await button('确认批阅要求').click();
  await button('设置').click();
  await page.locator('.advanced-settings > summary').click();
  await page.getByLabel('Api Key', { exact: true }).fill('local-motion-test');
  await button('启用连接').click();
  await button('请 AI 先批').click();
  const plain = button('仅当前页');
  assert.equal(await plain.locator('svg').count(),0);
  await plain.click();
  assert.equal(await presses(plain),1,'A text-only button also paints a release');
  const tile = page.locator('.range-page').first(), check = tile.getByRole('checkbox');
  const initial = await check.isChecked();
  await tile.locator('span').evaluate(el => el.click()); // Label-forwards-click path, as well as the overlaid input.
  assert.equal(await check.isChecked(), !initial);
  assert.equal(await presses(tile),1);
  await check.focus();
  await page.keyboard.press('Enter');
  assert.equal(await check.isChecked(),initial);
  await page.keyboard.press('Space');
  assert.equal(await check.isChecked(),!initial);
  assert.equal(await presses(tile),3, 'One release per implemented or native keyboard activation');

  const bounds = await check.boundingBox(), end = await page.locator('.range-page').nth(2).boundingBox();
  await page.mouse.move(bounds.x + bounds.width/2,bounds.y + bounds.height/2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width/2, end.y + end.height/2, {steps:10});
  await page.mouse.up();
  assert.equal(await page.evaluate(() => window.pressLog.filter(r => r.control.matches('.range-page')).length),3,
    'A captured range drag must not emit an extra page activation');
}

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
      await page.addInitScript(observePresses);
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
      await page.goto(root); await page.locator(".start-example").click();
      await activeBatch(page, '试批样卷');
      if (mobile) await switchScreen(page, '我的作业', 'keyboard');

      const disclosure = page.locator('button[aria-controls=builtin-batch-list]');
      const expanded = () => disclosure.getAttribute('aria-expanded');
      const original = await expanded();
      if (mobile) {
        const session = await page.context().newCDPSession(page);
        try {
          const box = await disclosure.boundingBox();
          await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+box.width/2,y:box.y+box.height/2}]});
          await session.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
        } finally { await session.detach(); }
        assert.equal(await expanded(),original);
        assert.equal(await presses(disclosure),0,'A cancelled touch must not settle or toggle the control');
      }
      if (mobile) await disclosure.tap();
      else await disclosure.locator('svg').click();
      assert.notEqual(await expanded(), original, 'A tap or nested SVG click toggles exactly once');
      assert.equal(await presses(disclosure),reduced ? 0 : 1);
      if (!reduced) {
        await disclosure.evaluate(el => window.pressLog.find(r => r.control === el).motion.finished);
        const sample = await disclosure.evaluate(el => {
          const r = window.pressLog.find(r => r.control === el);
          return {duration:r.duration,decoration:r.decoration,restingDecoration:getComputedStyle(el,'::before').content};
        });
        assert.ok(sample.duration > 0 && sample.duration <= 150);
        assert.equal(sample.decoration,'none', 'A press should not paint a decorative strip');
        assert.equal(sample.restingDecoration,'none');
      }
      await disclosure.focus();
      await page.keyboard.press('Space');
      assert.equal(await expanded(),original);
      assert.equal(await presses(disclosure),reduced ? 0 : 2);
      const opener = page.getByRole('button', {name:'设置', exact:true});
      await opener.focus();
      await page.keyboard.press('Enter');
      const modal = page.locator('dialog[open]');
      await modal.waitFor();
      assert.equal(await modal.evaluate(el => el.contains(document.activeElement)), true);
      assert.equal(await presses(opener),reduced ? 0 : 1,'Native Enter triggers one release');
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

      if (mobile) await switchScreen(page, '卷面');
      const previous = page.getByRole('button', {name:'上一页',exact:true});
      assert.ok(await previous.isDisabled());
      const disabledBox = await previous.boundingBox();
      await page.mouse.click(disabledBox.x+disabledBox.width/2, disabledBox.y+disabledBox.height/2);
      assert.equal(await presses(previous),0);
      const next = page.getByRole('button', {name: '下一页', exact: true});
      await next.click();
      assert.equal(await presses(next),reduced ? 0 : 1);
      assert.match(await page.locator('.page-card.current').getAttribute('aria-label'),/^第 2 页/);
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
        await switchScreen(page, '批阅', 'keyboard');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (!reduced) await page.waitForFunction(() => {
          const indicator = getComputedStyle(document.querySelector('.mobile-desk-nav'), '::before');
          const x = new DOMMatrixReadOnly(indicator.transform).m41;
          return Math.abs(x - parseFloat(indicator.width) * 3) < 1;
        });
      }
      if (mobile) {
        const tab = page.getByRole('button',{name:'批阅',exact:true});
        assert.equal(await presses(tab),reduced ? 0 : 1,'The selected mobile tab supplies the feedback');
      } else {
        const tool = page.getByRole('button',{name:'下划线',exact:true});
        await tool.click();
        assert.equal(await tool.getAttribute('aria-pressed'),'true');
        assert.equal(await presses(tool),1);
        // Hold the real release in flight so this preference-change check is independent of CI latency.
        await tool.evaluate(el => { el.click(); window.pressLog.at(-1).motion.pause(); });
        await page.emulateMedia({reducedMotion:'reduce',forcedColors:'active'});
        await page.waitForFunction(() => window.pressLog.at(-1).motion.playState === 'idle');
        await tool.click();
        assert.equal(await presses(tool),2, 'Turning reduced motion on must stop current and future releases');
        await page.emulateMedia({reducedMotion:'no-preference'});
        const activeReleases = await tool.evaluate(el => {
          el.click();
          el.click();
          return el.getAnimations().filter(a => a.id === 'desk-press-release').length;
        });
        assert.equal(await presses(tool),4);
        assert.equal(activeReleases,1,
          'Successive activations replace the old release');
        await page.emulateMedia({forcedColors:'none'});
        await verifyRangePress(page);
      }
      assert.deepEqual(external, []);
    } finally {
      await page.close();
    }
  }
}
