import {assistedNew,suggestSetup} from './assistance.js';
import {newBatch} from './model.js';
const DEMO_NAME='英语读后续写 · 合成示例.pdf',base=import.meta.env.BASE_URL;
export async function demoAsset(){
  const [pdf,results]=await Promise.all([fetch(base+'demo/practice.pdf'),demoFixtures()]);
  if(!pdf.ok)throw new Error('未能载入合成示例，仍可导入本地 PDF。');
  return {blob:await pdf.blob(),results,name:DEMO_NAME};
}
export async function demoFixtures(){
  const res=await fetch(base+'demo/results.json');
  if(!res.ok)throw new Error('未能载入合成预置建议。');
  return res.json();
}
export function boundFixtures(inspected,fixture){
  if(fixture?.version!==1||fixture.sha256!==inspected.id||fixture.pages?.length!==inspected.infos.length||
    !fixture.pages.every((p,i)=>p.sourceIndex===i))throw new Error('合成材料与此 PDF 不一致，未加载建议。');
  return fixture.pages;
}
export function demoBatch(inspected,name,fixture){
  const pages=boundFixtures(inspected,fixture);
  const b=assistedNew(newBatch(inspected.id,name,'demo',inspected.infos));
  return {...b,setup:{...b.setup,...suggestSetup({kind:'demo',maxScore:b.maxScore})},pages:b.pages.map((p,i)=>({...p,reference:pages[i].reference,time:pages[i].time}))};
}
