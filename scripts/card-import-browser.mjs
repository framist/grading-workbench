import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export async function verifyCardImport({ browser, origin, binary, db, temp }) {
  const invoke = (...args) => execFileSync(binary, ['--db', db, 'cards', ...args], { encoding: 'utf8', windowsHide: true });
  const [id, code, link] = invoke('issue', '--usd', '2.50', '--name', 'private label', '--link',
    '--origin', origin, '--qr-dir', temp).trim().split('\t');
  assert.ok(link === origin + '/#card=' + code);
  const png = await readFile(resolve(temp, id + '.png'));
  const share = input => spawnSync(binary, ['--db', db, 'cards', 'share', '--origin', origin,
    '--qr-dir', resolve(temp, 'existing')], { input, encoding: 'utf8', windowsHide: true });
  const existing = share(code + '\n');
  assert.equal(existing.status, 0);
  assert.ok(existing.stdout.trim() === link);
  assert.ok(png.equals(await readFile(resolve(temp, 'existing', id + '.png'))));
  assert.ok(share(code).status !== 0, 'existing PNG must not be overwritten');
  assert.equal(JSON.parse(invoke('list', '--json')).filter(row => row.name === 'private label').length, 1);
  const page = await browser.newPage({ viewport: { width: 375, height: 780 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(10000);
  const button = name => page.getByRole('button', { name, exact: true });
  const receipt = page.locator('.credit-receipt');
  let logins = 0;
  const errors = [];
  page.on('pageerror', err => errors.push(err.name));
  await page.route('**/*', route => {
    const request = route.request();
    if (request.url() === origin + '/api/session' && request.method() === 'POST') logins++;
    if (request.headers().referer?.includes(code)) errors.push('credential in referrer');
    if (request.url().startsWith(origin + '/') || /^(blob|data):/.test(request.url())) return route.continue();
    return route.abort();
  });

  async function checkBalance(amount) {
    await receipt.getByText(amount, { exact: true }).waitFor();
    const result = await page.request.get(origin + '/api/session');
    assert.equal(result.status(), 200);
    assert.equal((await result.json()).card_id, id);
    assert.ok(!await page.evaluate(() => document.body.innerText.includes('private label')));
    assert.ok(!page.url().includes(code));
  }
  async function logout() {
    await button('设置').click();
    await button('退出卡密').click();
    await button('扫码').waitFor();
    assert.equal(await receipt.count(), 0);
  }

  try {
    await page.goto(link);
    await checkBalance('$2.50');
    assert.equal(logins, 1);
    await page.waitForFunction(() => {
      const canvas = document.querySelector('.credit-celebration canvas');
      return canvas?.clientWidth === innerWidth && canvas.clientHeight === innerHeight &&
        canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(byte => byte);
    });
    if (process.env.CARD_QA_DIR) {
      await page.waitForTimeout(550);
      await page.screenshot({ path: resolve(process.env.CARD_QA_DIR, 'card-success.png') });
    }
    await page.reload();
    await button('设置').click();
    await button('退出卡密').waitFor();
    assert.equal(await receipt.count(), 0);
    assert.equal(logins, 1);
    await button('关闭').click();

    // Same-document hash navigation must also be scrubbed, even when cancelled.
    await page.goto(link);
    await button('取消').click();
    assert.equal(logins, 1);
    assert.ok(!page.url().includes(code));
    await logout();
    await button('关闭').click();
    await page.goto(origin + '/?keep=yes&card=' + code);
    await checkBalance('$2.50');
    assert.equal(page.url(), origin + '/?keep=yes');
    assert.equal(logins, 2);
    await logout();
    invoke('topup', id, '--usd', '0.25', '--reason', 'test');
    const input = page.locator('.card-code input[type=file]');
    await input.setInputFiles({ name: 'empty.png', mimeType: 'image/png', buffer: Buffer.from('empty') });
    await page.locator('.card-code [role=alert]').waitFor();
    assert.equal(logins, 2);
    await input.setInputFiles({ name: 'access.png', mimeType: 'image/png', buffer: png });
    await checkBalance('$2.75');
    await logout();

    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
    });
    await button('扫码').click();
    await page.locator('.card-code [role=alert]').filter({ hasText: '摄像头' }).waitFor();
    assert.equal(logins, 3);
    await page.getByLabel('网站语言').selectOption('en');
    await page.locator('.card-code [role=alert]').filter({ hasText: 'Camera unavailable' }).waitFor();
    await button('Scan QR').scrollIntoViewIfNeeded();
    assert.ok(await page.locator('.card-code').evaluate(el => el.scrollWidth <= el.clientWidth));
    if (process.env.CARD_QA_DIR) await page.screenshot({ path: resolve(process.env.CARD_QA_DIR, 'card-entry.png') });

    // The only fake is the camera. Decode the real CLI PNG from a video frame.
    await page.evaluate(async data => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 720;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 720, 720);
      window.drawCode = () => ctx.drawImage(image, 80, 80, 560, 560);
      navigator.mediaDevices.getUserMedia = async () => {
        const stream = canvas.captureStream(10);
        window.track = stream.getVideoTracks()[0];
        return stream;
      };
    }, png.toString('base64'));
    await button('Scan QR').click();
    await page.waitForFunction(() => window.track?.readyState === 'live');
    await button('Stop').click();
    await page.waitForFunction(() => window.track.readyState === 'ended');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button('Scan QR').click();
    await page.waitForFunction(() => window.track.readyState === 'live');
    await page.evaluate(() => window.drawCode());
    await checkBalance('$2.75');
    await receipt.getByText('Available balance').waitFor();
    assert.equal(await page.evaluate(() => window.track.readyState), 'ended');
    assert.equal(logins, 4);
    assert.equal(await page.locator('.credit-celebration canvas').evaluate(el => el.width), 300);
    await button('Settings').click();
    await button('Sign out of site credits').click();
    await button('Scan QR').waitFor();
    await button('Close').click();
    await button('Settings').click();
    await page.getByLabel('Billing source').selectOption('personal');
    await page.getByLabel('API key', { exact: true }).fill('local-private-key');
    await button('Enable connection').click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.goto(link);
    await button('Switch and use').click();
    await checkBalance('$2.75');
    await page.reload();
    await button('Settings').click();
    await button('Sign out of site credits').waitFor();
    assert.equal(await page.getByLabel('Billing source').inputValue(), 'managed');
    await button('Sign out of site credits').click();
    await button('Scan QR').waitFor();
    await page.getByLabel('Billing source').selectOption('personal');
    assert.equal(await page.getByLabel('API key', { exact: true }).inputValue(), 'local-private-key');
    await button('Close').click();
    invoke('disable', id);
    const disabled = share(code);
    assert.ok(disabled.status !== 0 && !disabled.stdout && !disabled.stderr.includes(code));
    await page.goto(link);
    await page.locator('.toast.error').filter({ hasText: 'disabled' }).first().waitFor();
    assert.equal(logins, 6);
    assert.equal(await receipt.count(), 0);
    assert.deepEqual(errors, []);
    console.log('Verified card links, query cleanup, QR file, live frames, camera cleanup, errors, switching and balance.');
  } finally {
    await page.context().close();
  }
}
