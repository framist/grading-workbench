import './stage-pdfjs.mjs';
import { cp } from 'node:fs/promises';
import scanModel from 'scanic-ml/package.json' with { type: 'json' };

// ONNX Runtime resolves its loader and WASM by their upstream filenames.
await cp(new URL('../node_modules/scanic-ml/dist/', import.meta.url),
  new URL(`../public/assets/scanic-ml/${scanModel.version}/`, import.meta.url), {
    recursive: true,
  });
