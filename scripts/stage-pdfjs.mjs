import {cp,mkdir} from 'node:fs/promises';
const source=new URL('../node_modules/pdfjs-dist/',import.meta.url);
const target=new URL('../public/pdfjs/',import.meta.url);
await mkdir(target,{recursive:true});
for(const n of ['cmaps','standard_fonts','wasm'])
  await cp(new URL(n,source),new URL(n,target),{recursive:true,force:true});
