import {getDocument,GlobalWorkerOptions} from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {PDFDocument} from 'pdf-lib';
import {displayAngle,displaySize,MAX_MB,MAX_PAGES} from './model.js';
import {drawInk} from './ink.js';

GlobalWorkerOptions.workerSrc=worker;
const absolute=(p)=>new URL(import.meta.env.BASE_URL+p,window.location.href).href;
const eq=(a,b)=>Math.abs(a-b)<.015;
const normalized=n=>Math.round(n*10000)/10000;

export async function inspectPDF(blob){
  if(!(blob?.size>0) || blob.size>MAX_MB*1024*1024) throw new Error(`请选择不超过 ${MAX_MB} MB 的 PDF。`);
  const bytes=await blob.arrayBuffer();
  if(!new TextDecoder().decode(bytes.slice(0,1024)).includes('%PDF-'))throw new Error('这不是有效的 PDF 文件。');
  const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), n=>n.toString(16).padStart(2,'0')).join('');
  const task=getDocument({
    data:new Uint8Array(bytes.slice(0)), isEvalSupported:false, enableXfa:false,
    cMapUrl:absolute('pdfjs/cmaps/'),cMapPacked:true,standardFontDataUrl:absolute('pdfjs/standard_fonts/'),wasmUrl:absolute('pdfjs/wasm/'),
    disableFontFace:false,useSystemFonts:true,maxImageSize:60_000_000,
    stopAtErrors:true
  });
  task.onPassword=()=>{task.destroy().catch(()=>{});};
  try{
    let pdf;
    try {pdf=await task.promise;}catch(e){
      if(/password|destroyed|decrypt/i.test(String(e)))throw new Error('暂不支持加密或有打开密码的 PDF。请导入解密后的扫描件。');
      throw e;
    }
    if(pdf.numPages===0||pdf.numPages>MAX_PAGES)throw new Error(`请导入 1–${MAX_PAGES} 页的 PDF；更大批次建议先拆分。`);
    const geometry=await PDFDocument.load(bytes,{ignoreEncryption:false,updateMetadata:false}).catch(()=>null);
    const raw=geometry?.getPages();
    const infos=[];
    for(let i=0;i<pdf.numPages;i++){
      const p=await pdf.getPage(i+1), view=p.getViewport({scale:1}), box=p.view;
      const media=raw?.[i]?.getMediaBox(), crop=raw?.[i]?.getCropBox();
      if(![view.width,view.height].every(n=>Number.isFinite(n)&&n>=60&&n<=2000))
        throw new Error(`第 ${i+1} 页纸面尺寸异常，无法安全画批注。`);
      const printSafe=!!media&&!!crop&&eq(p.userUnit,1)&&eq(media.x,0)&&eq(media.y,0)&&eq(crop.x,0)&&eq(crop.y,0)&&
        eq(crop.width,media.width)&&eq(crop.height,media.height)&&eq(box[0],0)&&eq(box[1],0)&&eq(box[2],media.width)&&eq(box[3],media.height);
      infos.push({width:normalized(view.width),height:normalized(view.height),rotate:p.rotate,printSafe});
    }
    return {id,pdf,infos,dispose:()=>task.destroy().catch(()=>{})};
  }catch(err){
    task.destroy().catch(()=>{});
    throw err;
  }
}

export function makeRender(page,canvas,p,scale){
  const viewport=page.getViewport({scale,rotation:displayAngle(p)});
  canvas.width=Math.ceil(viewport.width);
  canvas.height=Math.ceil(viewport.height);
  return page.render({canvas,viewport,background:'#ffffff',annotationMode:0});
}
async function renderForExport(pdf,p,width,height){
  const source=await pdf.getPage(p.sourceIndex+1);
  const scale=192/72;
  const viewport=source.getViewport({scale,rotation:displayAngle(p)});
  if(!eq(viewport.width/scale,width)||!eq(viewport.height/scale,height))
    throw new Error(`第 ${p.sourceIndex+1} 页纸面尺寸已不匹配。`);
  const canvas=document.createElement('canvas');
  await makeRender(source,canvas,p,scale).promise;
  return canvas;
}
function canvasBytes(canvas,type,quality){
  return new Promise((resolve,reject)=>canvas.toBlob(b=>b?b.arrayBuffer().then(resolve,reject):reject(new Error('浏览器无法生成纸面图层。')),type,quality));
}
export async function buildPDF(pdf,manifest,onProgress){
  const dst=await PDFDocument.create();
  dst.setTitle(manifest.mode==='red'?'Red-mark overprint':'Reviewed writing batch');
  dst.setProducer('Essay Grader / browser-local');
  for(const [i,p] of manifest.pages.entries()){
    onProgress?.(i+1,manifest.pages.length);
    // A click/render is allowed between pages; independent canvases are promptly released.
    await new Promise(resolve=>setTimeout(resolve,0));
    const {width,height}=displaySize(p);
    const dstPage=dst.addPage([width,height]), stretch={x:0,y:0,width,height};
    const pixelsWidth=Math.ceil(width*192/72),pixelsHeight=Math.ceil(height*192/72);
    if(manifest.mode==='annotated'){
      const original=await renderForExport(pdf,p,width,height);
      const image=await dst.embedJpg(await canvasBytes(original,'image/jpeg',.93));
      dstPage.drawImage(image,stretch);original.width=0;original.height=0;
    }
    const layer=document.createElement('canvas');
    layer.width=pixelsWidth;layer.height=pixelsHeight;
    drawInk(layer.getContext('2d'),pixelsWidth,pixelsHeight,p,manifest.maxScore);
    const overlay=await dst.embedPng(await canvasBytes(layer,'image/png'));
    dstPage.drawImage(overlay,stretch);layer.width=0;layer.height=0;
  }
  return new Blob([await dst.save()],{type:'application/pdf'});
}
export function download(blob,name){
  const url=URL.createObjectURL(blob), anchor=document.createElement('a');
  anchor.href=url;anchor.download=name;document.body.append(anchor);
  anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),15000);
}
