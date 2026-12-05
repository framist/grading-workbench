import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import initialize from '../src/vendor/leptonica/leptonica.mjs';

const wasmUrl = new URL('../src/vendor/leptonica/leptonica.wasm', import.meta.url);

test('scan correction cleans a sharp shadow while retaining pencil and blue ink', async () => {
  const width = 1024;
  const height = 768;
  const pencilY = 305;
  const blueY = 510;
  const pixels = new Uint8Array(width * height * 4);
  const shadowEdge = (x, y) => x + .42 * y - .64 * width;
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      const shadow = Math.min(1, Math.max(0, .5 + shadowEdge(x, y) / 4));
      const paper = [244 - 106 * shadow, 239 - 112 * shadow, 234 - 115 * shadow];
      const grain = (29 * x + 17 * y) % 7 - 3;
      const pencil = y >= pencilY && y < pencilY + 3;
      const blue = y >= blueY && y < blueY + 4;
      const reflectance = pencil ? [.93, .93, .92] : blue ? [.35, .55, .85] : [1, 1, 1];
      const i = 4 * (y * width + x);
      for (let c = 0; c < 3; ++c)
        pixels[i + c] = Math.round(8 + (paper[c] - 8) * reflectance[c] + grain);
      pixels[i + 3] = 255;
    }
  }

  const module = await initialize({ wasmBinary: await readFile(wasmUrl) });
  const address = module._malloc(pixels.byteLength);
  assert.ok(address);
  try {
    module.HEAPU8.set(pixels, address);
    assert.equal(module._normalize_rgba(address, width, height), 1);
    pixels.set(module.HEAPU8.subarray(address, address + pixels.byteLength));
  } finally {
    module._free(address);
  }

  let paperCount = 0, whiteCount = 0, edgeCount = 0, darkEdgeCount = 0;
  for (let y = 30; y < height - 30; ++y) {
    if (Math.abs(y - pencilY) < 12 || Math.abs(y - blueY) < 12) continue;
    for (let x = 30; x < width - 30; ++x) {
      const i = 4 * (y * width + x);
      const [red, green, blue, alpha] = pixels.subarray(i, i + 4);
      assert.equal(alpha, 255);
      paperCount++;
      if (red === 255 && green === 255 && blue === 255) whiteCount++;
      if (Math.abs(shadowEdge(x, y)) < 16) {
        edgeCount++;
        if (.2126 * red + .7152 * green + .0722 * blue < 240) darkEdgeCount++;
      }
    }
  }
  assert.ok(whiteCount / paperCount > .95, 'Blank paper should be predominantly pure white');
  assert.ok(darkEdgeCount / edgeCount < .02, 'The hard shadow should not leave a gray band');

  for (const x of [125, 875]) {
    const pencil = 4 * ((pencilY + 1) * width + x);
    const nearbyPaper = 4 * ((pencilY - 10) * width + x);
    assert.ok(pixels[nearbyPaper + 1] - pixels[pencil + 1] >= 8,
      'The pale pencil stroke should survive in both lighting regions');

    const blue = 4 * ((blueY + 1) * width + x);
    assert.ok(pixels[blue + 2] - pixels[blue] >= 60, 'Blue ink should keep its color');
  }
});
