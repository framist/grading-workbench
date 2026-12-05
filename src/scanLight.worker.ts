import initialize from './vendor/leptonica/leptonica.mjs';
import wasmUrl from './vendor/leptonica/leptonica.wasm?url';

const engine = initialize({ locateFile: () => wasmUrl });
self.onmessage = async ({ data }: MessageEvent<ImageData>) => {
  try {
    const module = await engine;
    const address = module._malloc(data.data.byteLength);
    if (!address) throw new Error();
    try {
      module.HEAPU8.set(data.data, address);
      if (!module._normalize_rgba(address, data.width, data.height)) throw new Error();
      data.data.set(module.HEAPU8.subarray(address, address + data.data.byteLength));
    } finally {
      module._free(address);
    }
    self.postMessage(data, { transfer: [data.data.buffer] });
  } catch {
    self.postMessage(null);
  }
};

