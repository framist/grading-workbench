import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { activeBatch, switchScreen } from './desk-layout.mjs';

export async function verifyPhotoImport({ browser, root, output }) {
  for (const width of [320,390,430]) await checkScan({browser,root,output,width});
  await checkSamplePhotos({browser,root,output});
}

async function checkScan({browser,root,output,width}) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
  const button = name => page.getByRole('button', { name, exact: true });
  const foreign = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', req => {
    if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== new URL(root).origin) foreign.push(req.url());
  });
  try {
    await page.goto(root);
    // Simulate a camera pointed at the repository's paper case, under uneven lighting.
    await page.evaluate(async () => {
      const create = URL.createObjectURL.bind(URL);
      const revoke = URL.revokeObjectURL.bind(URL);
      window.testBlobs = new Map();
      URL.createObjectURL = blob => { const url = create(blob); window.testBlobs.set(url, blob); return url; };
      URL.revokeObjectURL = url => { window.testBlobs.delete(url); revoke(url); };
      const image = new Image();
      image.src = new URL('demo/case-a-source.jpg', location.href).href;
      await image.decode();
      const surface = document.createElement('canvas');
      surface.width = 720; surface.height = 840;
      const ctx = surface.getContext('2d');
      ctx.fillStyle = '#272b28'; ctx.fillRect(0, 0, 720, 840);
      ctx.fillStyle = '#fff'; ctx.fillRect(45, 30, 630, 780);
      ctx.drawImage(image, 60, 50, 600, 740);
      const shade = ctx.createLinearGradient(45, 0, 675, 0);
      shade.addColorStop(0, 'rgba(65,32,4,0.42)'); shade.addColorStop(1, 'rgba(65,32,4,0)');
      ctx.fillStyle = shade; ctx.fillRect(45, 30, 630, 780);
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
        if (window.testCameraTrack) throw new DOMException('Permission denied', 'NotAllowedError');
        const stream = surface.captureStream(10);
        window.testCameraTrack = stream.getVideoTracks()[0];
        const tick = setInterval(() => {
          if (window.testCameraTrack.readyState === 'ended') clearInterval(tick);
          else ctx.fillRect(0, 0, 1, 1);
        }, 80);
        return stream;
      } });
    });
    if (width === 390) {
      await button(/^试批样卷/).tap();
      await activeBatch(page, '试批样卷');
      await switchScreen(page, '我的作业');
      await button('导入作业').tap();
      await button('拍照扫描').tap();
    } else await button('拍照批阅').tap();
    await page.locator('.scan-view polygon').waitFor({ timeout: 20000 });
    await page.screenshot({path:join(output,'camera-'+width+'.png')});
    const outline = await page.locator('.scan-view polygon').evaluate(el => [...el.points].map(p => [p.x, p.y]));
    const expected = [[45,30],[675,30],[675,810],[45,810]];
    assert.ok(outline.every(([x,y], i) => Math.hypot(x-expected[i][0], y-expected[i][1]) < 16));
    const modelLoaded = page.waitForResponse(response =>
      response.url().startsWith(root + 'assets/scanic-ml/') &&
      response.url().endsWith('/doccornernet_lean.ort') && response.ok());
    await Promise.all([modelLoaded, button('拍摄').click()]);
    await page.waitForFunction(() => window.testCameraTrack.readyState === 'ended');
    await button('预览校正效果').click({trial:true});
    const handles = await page.locator('.scan-crop button').evaluateAll(nodes => nodes.map(node => {
      const hit = getComputedStyle(node, '::after');
      return { width: node.offsetWidth, height: node.offsetHeight, radius: getComputedStyle(node).borderRadius,
        hit: Math.min(parseFloat(hit.width), parseFloat(hit.height)) };
    }));
    assert.equal(handles.length, 4);
    assert.ok(handles.every(h => h.width === h.height && h.radius === '50%' && h.hit >= 44),
      'Round crop handles must retain their touch targets: ' + JSON.stringify(handles));
    await page.screenshot({path:join(output,'corners-'+width+'.png')});
    await button('预览校正效果').click();
    await page.locator('.scan-preview').waitFor();
    // A missing model or incorrectly checking ML's null isValid would use the full 720 × 840 frame.
    await page.screenshot({path:join(output,'crop-'+width+'.png')});
    const previewSize = await page.locator('.scan-preview').evaluate(async image => {
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    assert.ok(Math.abs(previewSize[0] - 630) < 30 && Math.abs(previewSize[1] - 780) < 30,
      'The captured scan should use the detected paper bounds: ' + previewSize);
    if (width === 390) {
      await button('返回裁边').tap();
      const corner = button('左上角');
      const box = await corner.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      const cdp = await page.context().newCDPSession(page);
      // Start outside the visible knob but inside its touch target.
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 17, y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 44, y: y + 8 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
      await page.waitForFunction(x => {
        const rect = document.querySelector('.scan-crop [data-corner=topLeft]').getBoundingClientRect();
        return rect.x + rect.width / 2 > x + 5;
      }, x);
      await corner.press('Enter');
      await button('返回裁边').tap();
      const restored = await corner.boundingBox();
      assert.ok(restored.x + restored.width / 2 > x + 5, 'Returning from preview lost the edited crop');
      await button('预览校正效果').tap();
      await page.locator('.scan-preview').waitFor();
    }
    const digestPreview = async () => {
      const pixels = await page.locator('.scan-preview').evaluate(async img => {
        await img.decode();
        const bytes = await window.testBlobs.get(img.src).arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('');
      });
      return pixels;
    };
    assert.equal(await button('自动校正').getAttribute('aria-pressed'), 'true');
    const correctedHash = await digestPreview();
    await page.locator('.scan-preview').evaluate(img => { window.testCorrected = window.testBlobs.get(img.src); });
    await button('原色').click();
    assert.notEqual(await digestPreview(), correctedHash);
    const comparison = await page.locator('.scan-preview').evaluate(async img => {
      await img.decode();
      const enhanced = await createImageBitmap(window.testCorrected);
      const canvas = document.createElement('canvas');
      const w = 480, h = Math.round(w * img.naturalHeight / img.naturalWidth);
      canvas.width = 2 * w; canvas.height = h + 36;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 36, w, h); ctx.drawImage(enhanced, w, 36, w, h);
      enhanced.close();
      ctx.fillStyle = '#202020'; ctx.font = '16px sans-serif';
      ctx.fillText('原色', 12, 24); ctx.fillText('自动校正', w + 12, 24);
      function paperLevels(offset) {
        const data = ctx.getImageData(offset, 36, w, h).data;
        function quantile(left, right, q) {
          const values = [];
          for (let y = Math.floor(h*.1); y < h*.9; y+=3) {
            for (let x = Math.floor(w*left); x < w*right; x+=3) {
              const i = 4*(y*w+x);
              values.push(.2126*data[i] + .7152*data[i+1] + .0722*data[i+2]);
            }
          }
          values.sort((a,b) => a-b);
          return values[Math.floor(q*values.length)];
        }
        const paper = quantile(.05,.22,.85);
        let redMinusBlue = 0, samples = 0;
        for (let y = Math.floor(h*.1); y < h*.9; y+=3) {
          for (let x = Math.floor(w*.05); x < w*.22; x+=3) {
            const i = 4*(y*w+x);
            if (.2126*data[i] + .7152*data[i+1] + .0722*data[i+2] >= paper) {
              redMinusBlue += data[i] - data[i+2]; samples++;
            }
          }
        }
        return { paper, difference: Math.abs(quantile(.05,.22,.9) - quantile(.78,.95,.9)), cast: Math.abs(redMinusBlue/samples),
          inkContrast: quantile(.05,.95,.9) - quantile(.05,.95,.03) };
      }
      return { original: paperLevels(0), corrected: paperLevels(w), jpeg: canvas.toDataURL('image/jpeg', .92).split(',')[1] };
    });
    await writeFile(join(output, 'photo-light-comparison.jpg'), Buffer.from(comparison.jpeg, 'base64'));
    assert.ok(comparison.corrected.difference < comparison.original.difference, 'The light difference across the page should decrease.');
    assert.ok(comparison.corrected.cast < comparison.original.cast, 'The warm tint on the paper should decrease.');
    assert.ok(comparison.corrected.paper >= 250, 'Shadowed paper in the saved JPEG should be near white.');
    assert.ok(comparison.corrected.inkContrast > 35, 'Handwriting should remain distinct from the background.');
    await button('自动校正').click();
    assert.equal(await digestPreview(), correctedHash);
    if (width === 390) {
      await button('收下此页').click();
      await button('继续拍摄').click();
    } else await button('收下并拍下一页').click();
    await page.getByText('摄像头不可用。', { exact: false }).waitFor();
    assert.equal(await button('样例 1 · 阴影').isEnabled(), true);
    assert.equal(await button('样例 2 · 斜拍').isEnabled(), true);
    await page.getByLabel('选择试卷照片').setInputFiles(fileURLToPath(new URL('../public/demo/case-a-source.jpg', import.meta.url)));
    await button('预览校正效果').click(); await button('原色').click();
    const originalHash = await digestPreview();
    await button('收下此页').click(); await button('编辑第 2 页').click();
    await button('前移一页').click(); await button('旋转').click(); await button('完成调整').click();
    await page.locator('.scan-thumbnail').evaluateAll(nodes => Promise.all(nodes.map(image => image.decode())));
    await page.screenshot({path:join(output,'reorder-'+width+'.png')});
    await button('导入 2 页').click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.reload();
    await page.locator('.sheet-size').getByText('照片原始比例 · 90°', { exact: true }).waitFor({ state: 'attached' });
    const bytes = await page.evaluate(async () => {
      const req = indexedDB.open('essay-grader-v1');
      const db = await new Promise(resolve => { req.onsuccess = () => resolve(req.result); });
      const get = (store, key) => new Promise(resolve => {
        const r = db.transaction(store).objectStore(store).get(key); r.onsuccess = () => resolve(r.result);
      });
      try {
        const key = await get('settings', 'active');
        return Array.from(new Uint8Array(await (await get('sources', key)).arrayBuffer()));
      } finally { db.close(); }
    });
    const pdf = await PDFDocument.load(Uint8Array.from(bytes));
    assert.equal(pdf.getPageCount(), 2);
    assert.equal(pdf.getPage(0).getRotation().angle, 90);
    const hashes = pdf.getPages().map(sheet => {
      const resources = sheet.node.Resources().lookup(PDFName.of('XObject'));
      const image = resources.lookup(resources.keys()[0], PDFRawStream);
      return createHash('sha256').update(image.getContents()).digest('hex');
    });
    assert.deepEqual(hashes, [originalHash, correctedHash]);
    assert.deepEqual(errors, []); assert.deepEqual(foreign, []);
    console.log('Case A lighting (0–255):', comparison.original, '=>', comparison.corrected);
  } finally { await page.close(); }
}

async function checkSamplePhotos({browser,root,output}) {
  const page = await browser.newPage({ viewport: { width: 320, height: 680 }, isMobile: true, hasTouch: true });
  const button = name => page.getByRole('button', { name, exact: true });
  const requests = [];
  page.on('request', req => { if (req.url().endsWith('-source.jpg')) requests.push(req.url()); });
  try {
    await page.addInitScript(() => {
      localStorage.setItem('grading-workbench.language', 'en');
      navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Permission denied', 'NotAllowedError'); };
    });
    await page.goto(root);
    await button('Scan pages').tap();
    await page.getByText('Camera unavailable.', { exact: false }).waitFor();
    assert.deepEqual(requests, [], 'Opening the camera must not load sample photos.');
    assert.equal(await page.locator('.scan-view').isVisible(), false);
    assert.ok(await page.getByRole('dialog').evaluate(el => el.scrollWidth === el.clientWidth));
    await page.screenshot({path:join(output,'photo-samples-en.png')});

    const first = root + 'demo/case-a-source.jpg', second = root + 'demo/case-b-source.jpg';
    await page.route(first, route => route.abort(), { times: 1 });
    await button('Sample 1 · Shadow').tap();
    await page.getByText('Could not load the sample.', { exact: false }).waitFor();
    assert.equal(await button('Choose a photo').isEnabled(), true);
    for (const [name, action] of [['Sample 1 · Shadow', 'Keep and scan next'], ['Sample 2 · Tilt', 'Keep page']]) {
      await button(name).tap();
      await button('Preview correction').tap();
      const ratio = await page.locator('.scan-preview').evaluate(async img => {
        await img.decode();
        return img.naturalWidth / img.naturalHeight;
      });
      assert.ok(ratio > .6 && ratio < .8, 'The crop should keep the full portrait sheet, including the printed prompt.');
      assert.equal(await button('Auto correction').getAttribute('aria-pressed'), 'true');
      await button(action).tap();
    }
    assert.deepEqual(requests, [first, first, second]);
    await button('Import 2 pages').waitFor();
  } finally { await page.close(); }
}

