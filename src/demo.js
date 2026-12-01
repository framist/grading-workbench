import {applyProposal,newBatch} from './model.js';
const DEMO_NAME='英语作文练习 · 合成示例.pdf';
export async function demoAsset(){
  const base=import.meta.env.BASE_URL;
  const [pdf,res]=await Promise.all([fetch(base+'demo/practice.pdf'),fetch(base+'demo/results.json')]);
  if(!pdf.ok||!res.ok)throw new Error('未能载入合成示例，仍可导入本地 PDF。');
  return {blob:await pdf.blob(),results:await res.json(),name:DEMO_NAME};
}
export function demoBatch(inspected,name,results){
  let batch=newBatch(inspected.id,name,'demo',inspected.infos);
  if(results.length!==batch.pages.length)throw new Error('演示数据和演示 PDF 页数不匹配。');
  for(const [i,v] of results.entries()){
    const p=batch.pages[i];
    batch=applyProposal(batch,i,{...v,pageId:p.id,baseRevision:p.revision,geometry:p.meta,angle:p.angle});
  }
  return batch;
}
