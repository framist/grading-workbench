import {clamp,regionOk,round} from './assistance.js';
const percentile=(a,q)=>a[Math.min(a.length-1,Math.floor(q*(a.length-1)))];
function deviation(a){const m=a.reduce((x,y)=>x+y,0)/a.length;return Math.sqrt(a.reduce((x,y)=>x+(y-m)**2,0)/a.length);}
function frameCandidate(rows,mask,w,h){
  const top=Math.floor(h*.16),bottom=Math.ceil(h*.91);
  const level=Math.max(.015,percentile(rows.slice(top,bottom).sort((a,b)=>a-b),.8)*.34);
  let groups=[],group=null;
  for(let y=top;y<bottom;y++){
    if(rows[y]<level)continue;
    if(!group||y-group.last>h*.071){group={start:y,last:y,total:0};groups.push(group);}
    group.last=y;group.total+=rows[y];
  }
  group=groups.filter(g=>g.last-g.start>=h*.2).sort((a,b)=>b.total-a.total)[0];
  if(!group)return null;
  const xs=[];
  for(let y=group.start;y<=group.last;y++)for(let x=Math.floor(w*.045);x<w*.96;x++)if(mask[y*w+x])xs.push(x);
  if(xs.length<w*h*.004)return null;
  xs.sort((a,b)=>a-b);
  const r={x:round(clamp(percentile(xs,.025)/w-.033,.035,.5)),y:round(clamp(group.start/h-.032,.13,.8)),
    x2:round(clamp(percentile(xs,.985)/w+.036,.45,.965)),y2:round(clamp(group.last/h+.031,.42,.94))};
  return regionOk(r)?r:null;
}
export function analyzeScan(image,meta,{baselineSize=null,region=null}={}){
  const {data,width:w,height:h}=image;
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<16||h<16||data.length!==w*h*4)throw new Error('页面采样不足，无法检查扫描质量。');
  const hist=new Uint32Array(256),luma=new Uint8Array(w*h);
  for(let i=0;i<luma.length;i++){
    const p=i*4, alpha=data[p+3]/255;
    const v=Math.round((data[p]*.2126+data[p+1]*.7152+data[p+2]*.0722)*alpha+255*(1-alpha));
    luma[i]=v;hist[v]++;
  }
  const quant=q=>{let s=0;for(let y=0;y<256;y++){s+=hist[y];if(s>=luma.length*q)return y;}return 255;};
  const light=quant(.93),contrast=light-quant(.009),threshold=clamp(light-38,55,172);
  const mask=new Uint8Array(w*h),rows=new Uint32Array(h),cols=new Uint32Array(w);
  let count=0,edges=0,edgePixels=0,answer=0,answerPixels=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const edge=x<w*.036||x>w*.963||y<h*.027||y>h*.972;
    const inAnswer=!!region&&x>=w*region.x&&x<=w*region.x2&&y>=h*region.y&&y<=h*region.y2;
    if(edge)edgePixels++;
    if(inAnswer)answerPixels++;
    if(luma[y*w+x]>=threshold)continue;
    mask[y*w+x]=1;
    if(edge)edges++;
    if(inAnswer)answer++;
    if(x>=w*.045&&x<=w*.955)rows[y]++;
    if(y>=h*.065&&y<=h*.95)cols[x]++;
    count++;
  }
  const inkCoverage=count/luma.length,borderInk=edges/Math.max(1,edgePixels),answerInk=answer/Math.max(1,answerPixels);
  const rowSignal=[...rows].map(v=>v/w),colSignal=[...cols].map(v=>v/h);
  const horizontal=deviation(rowSignal.slice(Math.floor(h*.13),Math.floor(h*.9)));
  const vertical=deviation(colSignal.slice(Math.floor(w*.08),Math.floor(w*.92)));
  const evidence=[],tell=(title,detail)=>evidence.push({title,detail,origin:'local-geometry'});
  const mm=w=>Math.round(w*25.4/72*10)/10;
  tell('纸面规格',mm(meta.width)+' × '+mm(meta.height)+' mm，包含 PDF 显示方向。尺寸不能识别原纸身份。');
  tell('像素采样','深墨覆盖 '+(inkCoverage*100).toFixed(1)+'%，采样明暗差 '+contrast+'/255，外沿深墨 '+(borderInk*100).toFixed(1)+'%。不是 OCR、倾斜角或清晰度认证。');
  let quality='ok';
  if(inkCoverage<.002||light<80){quality='poor';tell('疑似空白或过暗','查看原页，必要时重扫；不能据此判定空白答卷。');}
  else if(contrast<55||borderInk>.20||inkCoverage>.35){quality='check';tell('检查对比度与页边','浅字、边缘阴影或过密图案可能影响阅读。检查原页是否裁边、遮挡或曝光不足。');}
  else tell('未触发质量警报','阈值未发现明显曝光异常，仍需核对可读性和缺页情况。');
  if(!meta.printSafe){quality=quality==='poor'?'poor':'check';tell('套印禁止','存在裁剪、非零纸面原点或非常规尺寸单位。');}
  const mixed=baselineSize&&(Math.abs(meta.width-baselineSize.width)>1.5||Math.abs(meta.height-baselineSize.height)>1.5);
  const swap=baselineSize&&Math.abs(meta.width-baselineSize.height)<2&&Math.abs(meta.height-baselineSize.width)<2&&mixed;
  let rotationHint=inkCoverage<.002?'unknown':'none';
  if(swap||(meta.width>meta.height&&vertical>horizontal*1.44&&vertical>.019)){
    rotationHint='check-quarter-turn';quality=quality==='poor'?'poor':'check';
    tell('可能需要旋转','页面长宽与首张对调，或深墨更像竖列。规则不能分辨 90° 和 270°，也不能检测倒置。');
  }else if(mixed){quality=quality==='poor'?'poor':'check';tell('混合纸面尺寸','与首张显示尺寸不同。不要按同一实体纸型直接套印。');}
  else tell('方向仍由教师核对','未见明显四分之一转提示。倒置、旋转角及扫描顺序不能由此确认。');
  if(region&&answerInk<.003&&inkCoverage>.01){
    quality=quality==='poor'?'poor':'check';tell('答题框内信号稀少','纸面其他位置有墨迹，检查模板是否放错位置。');
  }
  const proposedRegion=quality==='poor'?null:frameCandidate(rowSignal,mask,w,h);
  if(proposedRegion)tell('可用作答题框草稿','区域来自墨迹行密度，可能包含题干、表格或横线，须手工调整。');
  else tell('未找到稳定的答题框','可在任务设置沿纸面百分比调整。');
  return {width:meta.width,height:meta.height,inkCoverage:round(inkCoverage),borderInk:round(borderInk),
    contrast,rotationHint,quality,proposedRegion,evidence};
}
