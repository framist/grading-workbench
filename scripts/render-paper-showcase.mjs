// Run manually with node scripts/render-paper-showcase.mjs when the handwritten sample changes.
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({
  appType: 'custom',
  server: { host: '127.0.0.1', watch: null },
  cacheDir: 'node_modules/.vite-showcase',
  logLevel: 'error',
});
let browser;
try {
  // Serve an empty document so the workbench never opens a session.
  server.middlewares.use((req, res, next) => {
    if (req.url !== '/') return next();
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html>');
  });
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.startsWith('/api/')) return route.abort();
    return route.continue();
  });
  await page.goto(origin);
  const assets = await page.evaluate(async () => {
    const { EARLY, builtin, prepare, readAsset } = await import('/src/catalog.ts');
    const { makeRender } = await import('/src/pdf.ts');
    const { ensureInkFont } = await import('/src/inkFontLoader.ts');
    const { getInkSurface } = await import('/src/inkSurface.ts');
    const { drawInk } = await import('/src/ink.ts');
    const sample = builtin(EARLY);
    const { doc, batch } = await prepare(EARLY, await (await readAsset(sample.asset)).blob(), sample.title);
    try {
      const paper = batch.pages[0], example = doc.fixture[0];
      const original = document.createElement('canvas'), ink = document.createElement('canvas');
      await makeRender(await doc.pdf.getPage(1), original, paper, 4).promise;
      ink.width = original.width;
      ink.height = original.height;
      await ensureInkFont(true);
      const surface = await getInkSurface(doc.pdf, paper);
      const placements = drawInk(ink.getContext('2d'), ink.width, ink.height, example, batch.maxScore, { surface });
      const correction = example.marks.find(mark => mark.excerpt === 'gril');
      if (placements.get(correction?.id)?.label?.text !== 'girl') throw Error('Recheck the sample crop and caption.');

      // Use the same rectangle on both layers only after the full page has been laid out.
      const crop = document.createElement('canvas');
      crop.width = 1184;
      crop.height = 576;
      const ctx = crop.getContext('2d');
      function encode(layer, type) {
        ctx.clearRect(0, 0, crop.width, crop.height);
        ctx.drawImage(layer, -258, -1440);
        return crop.toDataURL(type, .94).split(',')[1];
      }
      return { 'original.webp': encode(original, 'image/webp'), 'ink.png': encode(ink, 'image/png') };
    } finally {
      await doc.dispose();
    }
  });
  await mkdir('src/paper-showcase', { recursive: true });
  for (const [file, data] of Object.entries(assets))
    await writeFile('src/paper-showcase/' + file, Buffer.from(data, 'base64'));
} finally {
  await browser?.close();
  await server.close();
}
