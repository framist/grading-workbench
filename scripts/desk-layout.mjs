import assert from 'node:assert/strict';

const button = (scope, name) => scope.getByRole('button', {name, exact: true});
const screens = {我的作业:'library', 页码:'queue', 卷面:'paper', 批阅:'review'};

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

export async function placeInk(page, name, start, end, label) {
  const tool = page.getByRole('group', {name:'选取批注工具'}).getByRole('button', {name,exact:true});
  await tool.click();
  const paper = page.locator('.paper[data-ready="true"]');
  await paper.evaluate((el, [x,y]) => {
    const rect = el.getBoundingClientRect(), scroller = el.closest('.paper-scroll');
    const viewport = scroller.getBoundingClientRect();
    scroller.scrollBy({top:rect.top+y*rect.height/100-viewport.top-viewport.height/2,
      left:rect.left+x*rect.width/100-viewport.left-viewport.width/2,behavior:'instant'});
  }, start);
  const rect = await paper.boundingBox();
  const point = ([x,y]) => [rect.x+x*rect.width/100, rect.y+y*rect.height/100];
  await page.mouse.move(...point(start));
  await page.mouse.down();
  if (end) await page.mouse.move(...point(end), {steps:6});
  await page.mouse.up();
  if (label) await page.getByLabel('卷面显示的文字', {exact:true}).fill(label);
}

export async function checkToolStrip(page, mobile = false) {
  const strip = await page.locator('#paper-tools').evaluate(bar => {
    const bounds = bar.getBoundingClientRect();
    const tools = [...bar.querySelectorAll('button[data-tool]')];
    const rects = tools.map(tool => tool.getBoundingClientRect());
    return {
      count: tools.length,
      names: tools.every(tool => tool.getAttribute('aria-label')),
      rows: new Set(rects.map(rect => Math.round(rect.top))).size,
      height: bounds.height,
      width: bounds.width,
      minTarget: Math.min(...rects.map(rect => Math.min(rect.width, rect.height))),
      visible: rects.every(rect => rect.left >= bounds.left && rect.right <= bounds.right &&
        rect.top >= bounds.top && rect.bottom <= bounds.bottom),
    };
  });
  assert.equal(strip.count, 10);
  assert.ok(strip.names && strip.visible, JSON.stringify(strip));
  assert.equal(strip.rows, mobile ? 2 : 1);
  assert.ok(strip.minTarget >= (mobile ? 44 : 30), JSON.stringify(strip));
  assert.ok(strip.height <= (mobile ? 146 : 44), JSON.stringify(strip));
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
    const style = selector => getComputedStyle(document.querySelector(selector));
    const sideStyles = ['.desk-library', '.desk-review'].map(selector => {
      const s = style(selector);
      return {paint:s.backgroundColor, image:s.backgroundImage, opacity:s.opacity,
        left:s.borderLeftStyle, right:s.borderRightStyle, animation:s.animationName};
    });
    return {
      library: rect('.desk-library'), paperColumn: rect('.desk-paper'), review: rect('.desk-review'),
      sheet: rect('.paper'), chrome, overflow: document.documentElement.scrollWidth > innerWidth + 1,
      sideStyles, deskImage:style('main').backgroundImage,
      center:{image:style('.desk-paper').backgroundImage, paint:style('.desk-paper').backgroundColor},
      sheetPaint:style('.paper').backgroundColor, paperImage:style('.paper').backgroundImage,
      scanFilter:style('.paper-image').filter, scanOpacity:style('.paper-image').opacity,
      plainSurface:matchMedia('(prefers-contrast: more), (forced-colors: active)').matches,
      reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
  });
  assert.deepEqual(geometry.chrome, [], 'A full-width header or navigation precedes the paper');
  assert.equal(geometry.overflow, false);
  if (geometry.plainSurface) {
    assert.equal(geometry.deskImage,'none','High contrast keeps the desk background plain');
    for (const side of geometry.sideStyles)
      assert.equal(side.image,'none','Contrast preferences must remove the panel decoration');
  } else {
    if (mobile) assert.equal(geometry.deskImage, 'none');
    else assert.match(geometry.deskImage, /desk-linen/, 'Desktop texture belongs on the desk only');
    for (const side of geometry.sideStyles) {
      assert.equal(side.paint,'rgb(253, 253, 249)');
      assert.equal(side.image,'none');
      assert.equal(side.opacity,'1');
    }
    assert.equal(geometry.center.paint,'rgba(0, 0, 0, 0)','The workspace between the two sheets must expose the desk');
    assert.equal(geometry.sheetPaint,'rgb(255, 255, 255)','The original page should stay opaque white');
  }
  if (geometry.reducedMotion)
    for (const side of geometry.sideStyles) assert.equal(side.animation,'none','Reduced-motion side panels must stay still');
  assert.deepEqual([geometry.scanFilter,geometry.scanOpacity],['none','1'],'Source pixels must stay unfiltered and opaque');
  assert.equal(geometry.center.image,'none','Keep the annotation stage free of the side-panel material');
  assert.equal(geometry.paperImage,'none','Desk texture must stay off the source page');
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
    assert.equal(await button(page.locator('.desk-library'), '导入作业').isVisible(), true);
    assert.equal(await button(page.locator('.desk-library'), '设置').isVisible(), true);
    assert.ok(await page.locator('.page-heading h2').isVisible());
    assert.equal(await page.locator('.desk-review').getByLabel('本页得分').isVisible(), true);
  }
  return {width, height, sheet, paperColumn, library, review};
}

// Compare the JPEG with the independently displayed original at page scale. The
// two render at different resolutions, so compare averaged luminance as well as aspect.
export async function verifyWholePagePreview(page) {
  const sample = await page.getByAltText('将发送的整页 JPEG').evaluate(async image => {
    await image.decode();
    const paper = document.querySelector('canvas.paper-image');
    function samples(source) {
      const canvas = document.createElement('canvas');
      // Average all pixels in each cell. A single large browser downscale can
      // skip thin pen strokes and rules at different offsets in the two rasters.
      const w = canvas.width = source.naturalWidth || source.width;
      const h = canvas.height = source.naturalHeight || source.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(source, 0, 0);
      const pixels = ctx.getImageData(0, 0, w, h).data;
      const totals = new Float64Array(36 * 48);
      const counts = new Uint32Array(totals.length);
      for (let y = 0; y < h; y++) {
        const row = Math.floor(y * 48 / h) * 36;
        for (let x = 0; x < w; x++) {
          const cell = row + Math.floor(x * 36 / w);
          totals[cell] += pixels[(y * w + x) * 4 + 1];
          counts[cell]++;
        }
      }
      return totals.map((sum, i) => sum / counts[i]);
    }
    const original = samples(paper), preview = samples(image);
    const mean = values => values.reduce((a,b) => a+b,0)/values.length;
    return {
      originalRatio:paper.width/paper.height, previewRatio:image.naturalWidth/image.naturalHeight,
      error:mean(original.map((p,i) => Math.abs(p - preview[i]))),
      contrast:mean(original.map(p => 255-p)),
    };
  });
  assert.ok(Math.abs(sample.originalRatio - sample.previewRatio) < .004, 'The full paper aspect must survive rendering');
  assert.ok(sample.contrast > 3 && sample.error < 2 + .2*sample.contrast, 'Whole-page contents differ from displayed original: '+JSON.stringify(sample));
}

export async function verifyOptionalMask(page, image) {
  const original = await image.getAttribute('src');
  const send = button(page,'批阅 1 页');
  await page.getByText('遮挡身份信息（可选）',{exact:true}).click();
  async function add() {
    for (const [edge,value] of [['左',10],['上',5],['右',60],['下',15]]) {
      await page.getByLabel('遮挡'+edge+'边界 (%)',{exact:true}).fill(String(value));
    }
    assert.equal(await send.isDisabled(),true,'Uncommitted redaction must block sending');
    await button(page,'添加遮挡').click();
    await page.waitForFunction(data => {
      const img = document.querySelector('.page-mask-surface img');
      return img?.complete && img.naturalWidth > 0 && img.src !== data;
    }, original);
    return image.getAttribute('src');
  }
  const masked = await add();
  const stats = await image.evaluate(async (img,data) => {
    const original = new Image();
    original.src = data;
    await Promise.all([original.decode(),img.decode()]);
    function luminance(source) {
      const s = document.createElement('canvas'); s.width=100;s.height=100;
      const c=s.getContext('2d'); c.imageSmoothingQuality='high'; c.drawImage(source,0,0,100,100);
      return c.getImageData(0,0,100,100).data.filter((_,i) => i%4 === 1);
    }
    const raw=luminance(original), redacted=luminance(img);
    let insideMax=0, sourceMax=0, outsideDiff=0, pixels=0;
    for(let y=0;y<100;y++) for(let x=0;x<100;x++) {
      const i=y*100+x;
      if(x>=12 && x<58 && y>=7 && y<13) {
        insideMax=Math.max(insideMax,redacted[i]); sourceMax=Math.max(sourceMax,raw[i]);
      } else if(x<8 || x>62 || y<3 || y>17) {
        outsideDiff+=Math.abs(raw[i]-redacted[i]); pixels++;
      }
    }
    return {insideMax,sourceMax, outsideMean:outsideDiff/pixels};
  },original);
  assert.ok(stats.insideMax < 8 && stats.sourceMax > 128 && stats.outsideMean < 1,
    'Redaction must burn opaque black into just the selected image area: '+JSON.stringify(stats));
  await button(page,'撤销上一个遮挡').click();
  await page.waitForFunction(data => document.querySelector('.page-mask-surface img')?.src === data,original);
  assert.ok(await add() === masked,'Reapplying the same rectangle must reproduce the same preview');
  await send.click({trial:true});
}

export async function showTranscript(page) {
  const section = page.locator('details.assist-section').filter({has:page.locator('.transcript-box')});
  await section.waitFor();
  if (!await section.evaluate(el => el.open)) await section.locator('summary').click();
  await page.getByLabel('识别出的作答文字', {exact:true}).waitFor();
}

export async function showSuggestions(page) {
  const pane = page.locator('.suggestion-pane');
  if (!await pane.isVisible()) await button(page, /^(查看本页建议|核对建议|查看批阅记录)$/).click();
  await pane.waitFor();
}

export async function showEditor(page) {
  const back = button(page, '返回我的批阅');
  if (await back.isVisible()) await back.click();
  await page.locator('#review-panel').waitFor({state:'attached'});
}
