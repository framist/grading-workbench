import {createRoot} from 'react-dom/client';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {
  ArrowDownToLine,ArrowLeft,ArrowRight,ArrowUpRight,BookOpen,Check,CheckCheck,ChevronDown,ChevronLeft,
  ChevronRight,Circle,ClipboardCheck,Crosshair,FileText,FolderOpen,Layers3,LoaderCircle,LockKeyhole,Minus,MousePointer2,
  PenLine,Plus,RotateCw,ScanLine,Settings2,ShieldCheck,Sparkles,Strikethrough,Trash2,Type,Underline,UploadCloud,X
} from 'lucide-react';
import {activeSource,deleteSource,getSource,listBatches,openOrCreate,save,selectSource} from './store.js';
import {boundFixtures,demoAsset,demoBatch,demoFixtures} from './demo.js';
import {approved, BASE_TOOLS,changePage,correctionBounds,displayAngle,displaySize,exportManifest,MARK_KINDS,
  MAX_MB,MAX_PAGES,newBatch,pageApproval,rotatePage,scoreOk,setMaxScore,sourceTitle,validateBinding} from './model.js';
import {buildPDF,calibrationPDF,download,inspectPDF,makeRender,renderCrop,sampleScan} from './pdf.js';
import {drawInk} from './ink.js';
import {assistedNew,basisCurrent,basisFor,batchReviewSummary,checkStoredAssist,decide,gateMessage,jobDisplay,markedChange,
  onlyUnreviewed,reviseSetup,setJob,withAssist} from './assistance.js';
import {analyzeScan} from './scan.js';
import {offlineProvider,runQueue} from './provider.js';
import {ACTION_LABEL,CoordinatesPanel,FlowBar,IntakePanel,JOB_LABEL,PRIORITY_LABEL,RegionOutline,SetupPanel,SuggestionPanel} from './assistant.jsx';
import {gradeWithSol,draftWithSol} from './openai.js';
import {ConnectionPanel,ConsentPanel} from './sol-panel.jsx';
import './style.css';
import './assist.css';

const ICONS={select:MousePointer2,underline:Underline,circle:Circle,strike:Strikethrough,note:Type,score:PenLine};
const STATUS={approved:'已确认',checked:'已核页',pending:'待复核'};
const rounded=n=>Math.round(n*10)/10;
const bounded=n=>Math.max(0,Math.min(1,n));
const idForMark=()=>crypto.randomUUID();
const interactive=(target)=>target?.closest?.('input,textarea,select,button,[contenteditable="true"]');

function BoardLogo(){return <div className="logo"><span className="logomark"><BookOpen size={19}/><span/></span><span>批阅台</span><b>／</b><span className="logoline">英语作文</span></div>;}
function RailThumb({doc,p}){
  const c=useRef(null),host=useRef(null);
  useEffect(()=>{
    let active=true, task, observer;
    const start=async()=>{
      try{
        const page=await doc.pdf.getPage(p.sourceIndex+1);
        if(active) {task=makeRender(page,c.current,p,99/displaySize(p).width);await task.promise;}
      }catch{}
    };
    if('IntersectionObserver' in window){
      observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){observer.disconnect();start();}},{rootMargin:'100px'});
      observer.observe(host.current);
    }else start();
    return()=>{active=false;observer?.disconnect();task?.cancel();};
  },[doc,p.sourceIndex,p.angle]);
  return <span ref={host} className="thumb"><canvas ref={c} aria-hidden="true"/></span>;
}
function PageRail({doc,batch,index,onSelect,onNext,panelHidden}){
  const n=batch.pages.filter(p=>approved(p,batch.maxScore)).length;
  return <aside className={'rail panel'+(panelHidden?' mobile-hide':'')} aria-label="批次页序">
    <div className="rail-head"><div className="eyebrow">BATCH QUEUE</div><h2>本批次<span className="counter">{String(batch.pages.length).padStart(2,'0')}</span></h2></div>
    <div className="progress-row"><span>复核进度</span><strong>{n}<small> / {batch.pages.length} 页</small></strong></div>
    <progress value={n} max={batch.pages.length} aria-label="复核进度"/>
    <ol className="page-list">{batch.pages.map((p,i)=>{
      const status=approved(p,batch.maxScore)?'approved':p.checked?'checked':'pending';
      const priority=jobDisplay(batch,i)?.result?.priority;
      return <li key={p.id}><button type="button" className={i===index?'page-card current':'page-card'} aria-current={i===index?'page':undefined}
        onClick={()=>onSelect(i)} aria-label={`第 ${i+1} 页，${STATUS[status]}`}>
        <RailThumb doc={doc} p={p}/><span className="page-line"><strong>第 {String(i+1).padStart(2,'0')} 页</strong><small>{p.reference||'原始扫描页'}</small>
          <span className={'state '+status}><i/>{STATUS[status]}{priority&&priority!=='normal'&&<b className="rail-priority" title={PRIORITY_LABEL[priority]}> · 优先</b>}</span></span>{i===index&&<ChevronRight size={16} className="current-arrow"/>}
      </button></li>;
    })}</ol>
    <div className="rail-foot"><button className="subtle wide" type="button" onClick={onNext} disabled={n===batch.pages.length}><ArrowRight size={16}/> 跳到待复核</button></div>
  </aside>;
}

function Paper({doc,p,batch,tool,zoom,selected,onSelect,onMark,onScore,onReady,onError,disabled,showRegion}){
  const original=useRef(null),ink=useRef(null),shell=useRef(null),pointer=useRef(null);
  const previewRef=useRef(null),[preview,setPreview]=useState(null),[hover,setHover]=useState(null),[ready,setReady]=useState(false);
  const {width,height}=displaySize(p);
  useEffect(()=>{
    let active=true,task;
    setReady(false);onReady(false);
    (async()=>{
      try{
        const page=await doc.pdf.getPage(p.sourceIndex+1);
        if(!active)return;
        const scale=Math.min(2.25,1550/width)*Math.max(1,Math.min(1.25,zoom));
        task=makeRender(page,original.current,p,scale);
        await task.promise;
        if(active){setReady(true);onReady(true);}
      }catch(e){if(active && e.name!=='RenderingCancelledException'){onError('本页渲染失败：'+e.message);onReady(false);}}
    })();
    return()=>{active=false;task?.cancel();};
  },[doc,p.sourceIndex,p.angle,zoom,width]);
  useEffect(()=>{pointer.current=null;previewRef.current=null;setPreview(null);setHover(null);},[p.id,tool,p.angle]);
  useLayoutEffect(()=>{
    if(!ink.current)return;
    const c=ink.current,w=Math.ceil(width*2),h=Math.ceil(height*2);
    c.width=w;c.height=h;
    drawInk(c.getContext('2d'),w,h,p,batch.maxScore,{preview,selected,hover});
  },[p,batch.maxScore,width,height,preview,selected,hover]);

  function at(e){const box=e.currentTarget.getBoundingClientRect();return{x:bounded((e.clientX-box.left)/box.width),y:bounded((e.clientY-box.top)/box.height)};}
  function nearest(atPoint){
    return p.marks.slice().reverse().find(m=>{
      const pad=.022, mx1=Math.min(m.x,m.x2)-pad, mx2=Math.max(m.x,m.x2)+pad;
      return atPoint.x>=mx1&&atPoint.x<=mx2&&atPoint.y>=Math.min(m.y,m.y2)-pad&&atPoint.y<=Math.max(m.y,m.y2)+pad;
    })?.id??null;
  }
  function start(e){
    if(disabled || !ready || e.button!==0)return;
    const a=at(e);
    if(tool==='select'){onSelect(nearest(a));return;}
    e.preventDefault();
    if(tool==='score'){onScore(correctionBounds('score',a,a));return;}
    pointer.current={id:e.pointerId,start:a};e.currentTarget.setPointerCapture(e.pointerId);
    const bounds=correctionBounds(tool,a,a);
    setPreview(bounds?{kind:tool,id:'preview',...bounds,label:''}:null);
  }
  function move(e){
    if(disabled || !ready)return;
    const a=at(e);
    if(!pointer.current){if(tool!=='select')setHover(a);return;}
    if(pointer.current.id!==e.pointerId)return;
    const bounds=correctionBounds(tool,pointer.current.start,a);
    const value=bounds?{...bounds,kind:tool,id:'preview',label:''}:null;
    previewRef.current=value;setPreview(value);setHover(null);
  }
  function end(e){
    if(!pointer.current || pointer.current.id!==e.pointerId)return;
    const bounds=correctionBounds(tool,pointer.current.start,at(e));
    pointer.current=null;previewRef.current=null;setPreview(null);
    if(bounds)onMark({id:idForMark(),kind:tool,...bounds,label:'',note:'',excerpt:''});
  }
  return <div className="paper-scroll" ref={shell} tabIndex={0} aria-label="扫描页预览区域">
    <div className="paper-inner" style={{width:`${zoom*100}%`,'--max-paper':`${zoom*576}px`}}>
      <div className={'paper '+(tool==='select'?'paper-select':'paper-draw')} style={{aspectRatio:`${width} / ${height}`}}
        onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerLeave={()=>setHover(null)} onPointerCancel={()=>{pointer.current=null;setPreview(null);setHover(null);}}
        aria-label={`第 ${p.sourceIndex+1} 页扫描件，纸面批注预览`}>
        <canvas ref={original} className="paper-image" aria-hidden="true"/>
        <canvas ref={ink} className="paper-ink" aria-hidden="true" style={{visibility:ready?'visible':'hidden'}}/>
        {showRegion&&ready&&<RegionOutline region={batch.setup.region}/>}
        {!ready&&<div className="paper-loading"><LoaderCircle className="spin" size={22}/> 正在渲染纸面</div>}
      </div>
    </div>
  </div>;
}

function MarkCard({m,selected,onSelect,onUpdate,onDelete,disabled}){
  const Icon=ICONS[m.kind];
  return <div className={'mark-card'+(selected?' mark-active':'')}>
    <button className="mark-title" onClick={onSelect} aria-expanded={selected} type="button" aria-label={`编辑${MARK_KINDS[m.kind]}批注`}>
      <span className="mark-icon"><Icon size={15}/></span><span><strong>{m.excerpt||MARK_KINDS[m.kind]}</strong><small>{m.excerpt?MARK_KINDS[m.kind]:'纸面标记'}</small></span>
      <ChevronDown aria-hidden="true" size={15}/>
    </button>
    {!selected&&m.note&&<p>{m.note}</p>}
    {selected&&<div className="mark-edit">
      {(m.kind==='note'||m.kind==='underline')&&<label>落在纸上的文字<textarea maxLength={120} rows={2} value={m.label} onChange={e=>onUpdate({label:e.target.value})} disabled={disabled}/></label>}
      <label>教师备注（仅在工作台显示）<textarea maxLength={300} rows={2} value={m.note} onChange={e=>onUpdate({note:e.target.value})} disabled={disabled}/></label>
      <button className="del-button" type="button" onClick={onDelete} disabled={disabled}><Trash2 size={14}/> 删除标记</button>
    </div>}
  </div>;
}
function Review({p,batch,selected,onSelect,change,onApprove,onReopen,onAssistant,job,queueActive,next,interact,ready,panelHidden}){
  const isApproved=approved(p,batch.maxScore), scopedId='paper-checkbox';
  const [scoreText,setScoreText]=useState(p.score===null?'':String(p.score));
  useEffect(()=>{setScoreText(p.score===null?'':String(p.score));},[p.id,p.score]);
  const scoreInvalid=scoreText.trim()!==''&&!scoreOk(Number(scoreText),batch.maxScore);
  const markCount=p.marks.length;
  const gate=gateMessage(batch,p,queueActive);
  function updateScore(v){setScoreText(v);const now=v.trim()===''?null:Number(v);if((now===null||scoreOk(now,batch.maxScore))&&now!==p.score)change({score:now});}
  return <aside className={'review panel'+(panelHidden?' mobile-hide':'')} aria-label="复核表单" id="review-panel">
    <div className="review-head"><div className="eyebrow">TEACHER REVIEW</div><div className="title-line"><h2>批阅记录</h2><span className={`status-pill ${isApproved?'confirmed':''}`}>{isApproved?<Check size={13}/>:<span className="status-dot"/>}{isApproved?'已确认':'待复核'}</span></div></div>
    <div className="review-body">
      <div className="score-card"><div><label htmlFor="teacher-score">本页得分</label><small>{p.aid.criterionScores?'已采用拟分；可单独调整':'由教师核对或填写'}</small></div>
        <div className="score-field"><input type="number" min="0" max={batch.maxScore} step=".5" inputMode="decimal" id="teacher-score" value={scoreText}
          placeholder="—" aria-invalid={scoreInvalid} onChange={e=>updateScore(e.target.value)} disabled={!interact}/><span>/ {batch.maxScore}</span></div>
      </div>
      {scoreInvalid&&<p className="field-error">请输入 0–{batch.maxScore} 分，步长 0.5。</p>}
      <div className="assistant-inline">
        <div><strong>助手建议</strong><small>{p.aid.decision?ACTION_LABEL[p.aid.decision.status]:job?JOB_LABEL[job.status]:'未生成'}</small></div>
        <button className="outline compact" type="button" onClick={onAssistant} disabled={!interact}><Sparkles size={14}/> 查看建议</button>
      </div>
      {p.aid.criterionScores&&<details className="score-breakdown"><summary>已采用分项</summary><ul>{p.aid.criterionScores.map(c=>
        <li key={c.id}>{batch.setup.rubric.find(r=>r.id===c.id)?.label}：{c.points} 分</li>)}</ul></details>}
      <div className="papercheck">
        <label htmlFor={scopedId}><input type="checkbox" checked={p.checked} id={scopedId} disabled={!interact||!ready||!!gate} onChange={e=>change({checked:e.target.checked})}/>
          <span><strong>已核对页码与正向</strong><small>{gate||'由教师亲自核对第几张纸和当前显示方向。'}</small></span></label>
      </div>
      <div className="marks-head"><h3>纸面批注 <small>{String(markCount).padStart(2,'0')}</small></h3>
        {p.scoreSpot&&<button className="tiny" type="button" disabled={!interact} onClick={()=>change({scoreSpot:null})} aria-label="取消纸面落分">移除落分</button>}
      </div>
      {markCount===0&&<p className="mark-empty">还没有标记。选择纸面上方的批注工具，即可画线、圈画或写入文字。</p>}
      <div className="mark-stack">{p.marks.map(m=><MarkCard key={m.id} m={m} selected={m.id===selected}
        onSelect={()=>onSelect(m.id===selected?null:m.id)} disabled={!interact}
        onUpdate={patch=>change({marks:p.marks.map(v=>v.id===m.id?{...v,...patch}:v)})}
        onDelete={()=>{change({marks:p.marks.filter(v=>v.id!==m.id)});onSelect(null);}} />)}</div>
      <details className="teacher-transcript"><summary>教师转写 <small>{p.aid.transcript?'已录入，非导出内容':'手工记录，可选'}</small></summary>
        <textarea aria-label="教师转写" rows={5} maxLength={8000} value={p.aid.transcript} disabled={!interact}
          onChange={e=>change({aid:{...p.aid,transcript:e.target.value}})} placeholder="核对纸面后录入。真实扫描件不会被自动转写。"/>
      </details>
      <label className="overall">整页评语 <small>仅工作台</small><textarea rows={2} value={p.comment} maxLength={300} placeholder="记录想留给下一轮复核的话…" disabled={!interact} onChange={e=>change({comment:e.target.value})}/></label>
    </div>
    <div className="review-foot">
      {isApproved?<div className="approval-actions"><button className="outline compact" type="button" disabled={!interact} onClick={onReopen}>重新打开</button>
        <button className="primary" type="button" onClick={next} disabled={batch.pages.every(v=>approved(v,batch.maxScore))}><CheckCheck size={16}/> 下一待复核页</button></div>
      :<button className="primary wide" type="button" onClick={onApprove} disabled={!interact||!ready||!p.checked||p.score===null||scoreInvalid||!!gate}><Check size={19}/> 确认本页</button>}
      <div className="review-note"><ShieldCheck size={14}/> 修改评分或批注后需要重新确认</div>
    </div>
  </aside>;
}

function Modal({name,onClose,children,wide=false}){
  const ref=useRef(null);
  useEffect(()=>{const el=ref.current;el.showModal();return()=>el.close();},[]);
  return <dialog ref={ref} className={wide?'modal modal-wide':'modal'} aria-label={name} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div className="modal-inner"><header><h2>{name}</h2><button type="button" className="icon-button" onClick={onClose} aria-label="关闭"><X size={20}/></button></header>{children}</div>
  </dialog>;
}

function App(){
  const [doc,setDoc]=useState(null),[batch,setBatch]=useState(null),[index,setIndex]=useState(0);
  const [busy,setBusy]=useState('正在准备本地工作台…'),[blocked,setBlocked]=useState(false),[pending,setPending]=useState(0);
  const [tool,setTool]=useState('select'),[zoom,setZoom]=useState(1),[selection,setSelection]=useState(null),[pageReady,setPageReady]=useState(false);
  const [modal,setModal]=useState(null),[saved,setSaved]=useState([]),[physical,setPhysical]=useState(false),[testPrint,setTestPrint]=useState(false);
  const [toast,setToast]=useState(null),[screen,setScreen]=useState('paper'),[showRegion,setShowRegion]=useState(false),[assistQueue,setAssistQueue]=useState(null);
  const work=useRef(null), apiKey=useRef(null);
  const [connected,setConnected]=useState(false);
  const live=useRef(null),opened=useRef(null),queue=useRef(Promise.resolve()),stopped=useRef(false),epoch=useRef(0),notice=useRef(null),file=useRef(null),appAlive=useRef(false);
  function notify(message,error=false){
    clearTimeout(notice.current);setToast({message,error});if(!error)notice.current=setTimeout(()=>setToast(null),5100);
  }
  function showBatch(next,info){
    if(opened.current?.dispose && opened.current!==info)opened.current.dispose();
    live.current=next;opened.current=info;stopped.current=false;setBlocked(false);setPageReady(false);setDoc(info);setBatch(next);setIndex(0);setTool('select');setSelection(null);setZoom(1);setScreen('paper');setShowRegion(false);
  }
  async function load({blob,name,result=null,persisted=null,activate=false}){
    cancelWork();
    const op=++epoch.current;
    await queue.current.catch(()=>{});
    setBusy('正在检查 PDF 页序和尺寸…');
    let inspected;
    let retained=false;
    try{
      inspected=await inspectPDF(blob);
      if(!appAlive.current || op!==epoch.current)return;
      const next=persisted || (result ? demoBatch(inspected,name,result) : assistedNew(newBatch(inspected.id,name,'upload',inspected.infos)));
      const restored=withAssist(persisted ? next : await openOrCreate(next,blob));
      validateBinding(restored,inspected.id,inspected.infos);checkStoredAssist(restored);
      if(restored.kind==='demo'){
        try{inspected.fixture=boundFixtures(inspected,result||await demoFixtures());}
        catch(e){inspected.fixture=[];notify(e.message,true);}
      }
      if(activate)await selectSource(restored.id);
      if(!appAlive.current || op!==epoch.current)return;
      showBatch(restored,inspected);retained=true;
      return restored;
    }finally{
      if(!retained)inspected?.dispose();
      if(appAlive.current && op===epoch.current)setBusy('');
    }
  }
  async function openDemo(announce=true){
    setBusy('正在载入合成样例…');
    try{const a=await demoAsset();const next=await load({blob:a.blob,name:a.name,result:a.results});if(next&&announce)notify('已载入 5 页合成示例。');}
    catch(e){notify(e.message||'未能载入合成示例。',true);setBusy('');}
  }
  useEffect(()=>{
    appAlive.current=true;
    (async ()=>{
      try{
        const active=await activeSource();
        if(active)await load({blob:active.blob,persisted:active.batch});
        else await openDemo(false);
      }catch(e){notify('无法恢复本地批次：'+e.message,true);setBusy('');}
    })();
    return()=>{appAlive.current=false;++epoch.current;work.current?.abort();opened.current?.dispose();clearTimeout(notice.current);};
  },[]);
  function commit(transform){
    if(!live.current || stopped.current || busy)return false;
    const before=live.current;
    let next;
    try{next=transform(before);if(next===before)return true;}
    catch(e){notify(e.message,true);return false;}
    live.current=next;setBatch(next);setPending(n=>n+1);
    queue.current=queue.current.then(async()=>{
      if(stopped.current)return;
      try{await save(before.revision,next);}
      catch(e){stopped.current=true;setBlocked(true);notify(e.message||'本地保存失败。请刷新后重试。',true);}
    }).finally(()=>setPending(n=>Math.max(0,n-1)));
    return true;
  }
  function change(patch){return commit(b=>markedChange(b,index,patch));}
  function cancelWork(){if(work.current){const stop=work.current;work.current=null;stop.abort();setAssistQueue(null);}}
  async function analyzePage(view,i,info,signal,region=view.setup.region){
    const p=view.pages[i],scanned=await sampleScan(info.pdf,p,signal);
    return analyzeScan(scanned,{...displaySize(p),printSafe:p.meta.printSafe},{baselineSize:displaySize(view.pages[0]),region});
  }
  async function startWork(onlyCurrent=false,cloudIndices=null){
    const initial=live.current, info=opened.current;
    if(!initial?.setup.confirmed){setModal('setup');return;}
    if(work.current||stopped.current||!info)return;
    const available=onlyUnreviewed(initial);
    const cloud=Array.isArray(cloudIndices);
    if(cloud&&!apiKey.current)return;
    const indices=cloud?cloudIndices.filter(i=>available.includes(i)&&!initial.pages[i].aid.decision):onlyCurrent?(available.includes(index)?[index]:[]):available.filter(i=>jobDisplay(initial,i)?.status!=='ready');
    if(indices.length===0){notify('目前没有需要重新生成的未确认页面。');return;}
    const tasks=indices.map(i=>basisFor(initial,i,crypto.randomUUID()));
    if(!commit(b=>tasks.reduce((u,t)=>setJob(u,t.sourceIndex,t,'queued'),b)))return;
    const ctl=new AbortController(), provider=offlineProvider(info.fixture);
    let fatal=false;
    work.current=ctl;setAssistQueue({done:0,total:tasks.length});
    try {
      const results=await runQueue(tasks,async(basis,signal)=>{
        if(!basisCurrent(live.current,basis))throw new Error('教师页、批次或模板已变更。');
        if(fatal)throw new Error('前面的请求失败，本页未发送。');
        const sc=await analyzePage(initial,basis.sourceIndex,info,signal);
        const request={version:1,basis,kind:initial.kind,setup:initial.setup,maxScore:initial.maxScore,scan:sc};
        if(!cloud)return provider.run(request,{signal});
        if(!apiKey.current)throw new Error('会话 Key 已清除。');
        const crop=await renderCrop(info.pdf,initial.pages[basis.sourceIndex],initial.setup.region,signal);
        if(!basisCurrent(live.current,basis))throw new Error('页面或任务已变更，未发送。');
        try{return await gradeWithSol(apiKey.current,request,crop,{signal});}
        catch(e){if([400,401,403,404,429].includes(e.status)||!e.status)fatal=true;throw e;}
      },{signal:ctl.signal,concurrency:cloud?1:2,onEvent:({task,status,done,total,result,error})=>{
        if(!appAlive.current||live.current?.id!==initial.id||opened.current!==info)return;
        if(work.current===ctl||status==='cancelled')commit(b=>setJob(b,task.sourceIndex,task,status,{result,error}));
        if(work.current===ctl)setAssistQueue({done,total});
      }});
      if(work.current===ctl){
        const failures=results.filter(v=>v.status==='failed').length;
        notify(failures?'已处理建议队列，'+failures+' 页失败。可逐页重试，不影响其他页。':'建议已生成，未自动采用。');
      }
    }catch(e){if(work.current===ctl)notify(e.message||'建议队列无法启动。',true);}
    finally{if(work.current===ctl){work.current=null;setAssistQueue(null);}}
  }
  function decideCurrent(status,options){
    if(commit(b=>decide(b,index,status,options)))notify('已记录本页处理决定，仍需核对纸面并确认。');
  }
  function confirmSetup(v,max){
    cancelWork();
    if(commit(b=>reviseSetup(b,v,max))){setModal(null);setShowRegion(true);notify('已确认批次题目、评分细则与答题框。');}
  }
  function startExport(){setPhysical(false);setTestPrint(false);setModal('export');}
  async function getCalibration(){
    try{
      const p=live.current.pages[index],dims=displaySize(p);
      if(!p.meta.printSafe)throw new Error('当前 PDF 几何不完整，请换一份完整相同纸型的样页。');
      if(Math.min(dims.width,dims.height)<170)throw new Error('纸面过小，无法提供可靠校准页。');
      download(await calibrationPDF(dims.width,dims.height),'套印校准页-仅用废纸.pdf');
      notify('已生成当前纸型的校准页。请用废纸实际大小打印并测量。');
    }catch(e){notify(e.message,true);}
  }
  function choose(next) {
    if(next!==index&&next>=0&&next<batch.pages.length){setPageReady(false);setIndex(next);setSelection(null);setTool('select');setScreen('paper');}
  }
  function nextReview(){
    const n=batch.pages.length;
    for(let j=1;j<=n;j++){const k=(index+j)%n;if(!approved(live.current.pages[k],live.current.maxScore)){choose(k);return;}}
  }
  useEffect(()=>{
    function key(e){
      if(!batch||busy||modal||e.metaKey||e.ctrlKey||e.altKey||interactive(e.target))return;
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();choose(index+(e.key==='ArrowLeft'?-1:1));}
      if(e.key==='Escape'){setTool('select');setSelection(null);}
      if(e.key==='['||e.key===']')setZoom(v=>e.key===']'?Math.min(1.75,v+.25):Math.max(.75,v-.25));
    }
    window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);
  },[index,batch,busy,modal]);
  async function importFile(e){
    const selected=e.target.files?.[0];e.target.value='';if(!selected)return;
    try{const next=await load({blob:selected,name:selected.name});if(next)notify(`已打开：${next.pages.length} 页，保留原 PDF 页序。`);}
    catch(err){notify(err.message||'无法打开 PDF。',true);setBusy('');}
  }
  async function openBatches(){
    setModal('saved');
    try{setSaved(await listBatches());}catch(e){notify(e.message,true);setSaved([]);}
  }
  async function switchBatch(id){
    if(id===batch?.id){setModal(null);return;}
    setModal(null);setBusy('正在恢复本地批次…');
    try{
      const v=await getSource(id);
      if(!v)throw new Error('未找到本地批次。');
      await load({blob:v.blob,persisted:v.batch,activate:true});
      notify('已切换本地批次。');
    }catch(e){setBusy('');notify(e.message,true);}
  }
  function settings(){setModal('setup');}
  async function removeBatch(id){
    if(!window.confirm('永久删除此批次在本浏览器中的 PDF 和批阅记录？不会删除原文件，操作不可撤销。'))return;
    setBusy('正在删除本地批次…');
    try{
      if(id===batch?.id)cancelWork();
      await queue.current;await deleteSource(id);
      if(id===batch?.id){
        opened.current?.dispose();opened.current=null;live.current=null;setDoc(null);setBatch(null);
        setIndex(0);setModal(null);
      }else setSaved(await listBatches());
      notify('已删除本地批次。');
    }catch(e){notify(e.message,true);}finally{setBusy('');}
  }
  async function savePDF(mode){
    if(stopped.current || !batch || busy || mode==='red'&&(!physical||!testPrint))return;
    const remembered=opened.current;
    setModal(null);
    setBusy('正在核对并生成 PDF…');
    try {
      await queue.current;
      if(stopped.current)throw new Error('有未写入或冲突的记录，暂不能导出。');
      const latest=await getSource(live.current.id);
      if(latest?.batch.revision!==live.current.revision)throw new Error('批次已在其他标签页更新。请刷新后再导出。');
      const current=live.current;
      const manifest=exportManifest(current,remembered.id,remembered.infos,mode);
      if(current.pages.some(p=>gateMessage(current,p)))throw new Error('部分页面缺少本批次人工处理决定。');
      if(mode==='red'&&batchReviewSummary(current).mixed.length)throw new Error('混合纸型无法作为同一套印批次，请分开处理。');
      const blob=await buildPDF(remembered.pdf,manifest,(done,total)=>setBusy(`正在生成 PDF · ${done} / ${total} 页`));
      download(blob,`${sourceTitle(batch.fileName)}-${mode==='red'?'红色套印':'带批注'}.pdf`);
      notify('PDF 已生成，请在浏览器下载列表查看。');
    }catch(e){notify(e.message||'未能生成 PDF。',true);}
    finally{setBusy('');}
  }
  function addMark(m){
    if(batch.pages[index].marks.length>=100){notify('单页最多可添加 100 条纸面批注。',true);return;}
    if(commit(b=>changePage(b,index,{marks:[...b.pages[index].marks,m]}))){setSelection(m.id);if(m.kind==='note')setScreen('review');}
  }
  const p=batch?.pages[index];
  const n=batch?.pages.filter(v=>approved(v,batch.maxScore)).length??0;
  const redIssue=batch?.pages.find(v=>!v.meta.printSafe||!v.scoreSpot);
  const mixedIssues=batch?batchReviewSummary(batch).mixed.length:0;
  const job=batch?jobDisplay(batch,index):null;
  const interact=!busy&&!blocked;

  return <>
    <header className="topbar">
      <div className="top-inner"><BoardLogo/>
        <div className="top-actions">
          <button type="button" className="outline sol-key" disabled={!!assistQueue} onClick={()=>setModal('connect')} title="配置个人 API Key"><LockKeyhole size={16}/>{connected?'Sol 已启用':'连接 Sol'}</button>
          <button type="button" className="outline desktop-label" onClick={openBatches} disabled={!!busy} title="本地批次"><FolderOpen size={18}/><span>本地批次</span></button>
          <button type="button" className="primary import-button" disabled={!!busy} onClick={()=>file.current.click()}><UploadCloud size={19}/><span>导入 PDF</span></button>
          <input className="visually-hidden" type="file" ref={file} aria-label="选择批改 PDF" accept="application/pdf,.pdf" onChange={importFile} tabIndex={-1}/>
        </div>
      </div>
    </header>
    <main className="app-main">
      <section className="intro">
        <div><div className="overline"><span/> ENGLISH WRITING <span className="overline-separator">／</span> REVIEW DESK</div>
          <h1>批阅台<span>.</span></h1>
          <p>英语作文 · 在原稿上批阅，确认后导出批注或红色套印层。</p>
        </div>
        <div className="intro-right">
          {batch?.kind==='demo'&&<details className="example-files"><summary>示例</summary><nav>{[['practice.pdf','原始扫描件'],['graded-example.pdf','批阅结果示例'],['red-example.pdf','红色套印示例']].map(([f,t])=><a key={f} href={import.meta.env.BASE_URL+'demo/'+f} target="_blank" rel="noopener noreferrer">{t} ↗</a>)}<a className="archived-cases-link" href={import.meta.env.BASE_URL+'demo/early-cases.html'} target="_blank" rel="noopener noreferrer">早期两张实卷 ↗</a></nav></details>}
          {batch?.kind==='demo'&&<span className="demo-tag"><Layers3 size={15}/> 合成演示批次</span>}
          <button type="button" className="outline export-button" disabled={!batch||!!busy||blocked} onClick={startExport}><ArrowDownToLine size={18}/> 导出批次</button>
        </div>
      </section>
      {busy&&<div className="busybar" role="status"><LoaderCircle size={16} className="spin"/>{busy}</div>}
      {batch&&p&&doc?<>
        <FlowBar batch={batch} index={index} job={job} queue={assistQueue} onSetup={settings}
          onIntake={()=>setModal('intake')} onAssist={()=>setModal('assist')} onExport={startExport} disabled={!interact}/>
        <div className="mobile-tabs" aria-label="工作区视图">
          <button type="button" className={screen==='queue'?'active':''} onClick={()=>setScreen('queue')}>页序 {n}/{batch.pages.length}</button>
          <button type="button" className={screen==='paper'?'active':''} onClick={()=>setScreen('paper')}>扫描页</button>
          <button type="button" className={screen==='review'?'active':''} onClick={()=>setScreen('review')}>复核表单</button>
        </div>
        <div className="workspace">
          <PageRail doc={doc} batch={batch} index={index} onSelect={choose} onNext={nextReview} panelHidden={screen!=='queue'}/>
          <section className={'stage panel'+(screen!=='paper'?' mobile-hide':'')} aria-label="纸面工作区">
            <header className="stage-head">
              <div className="stage-title"><ScanLine size={21}/><div><h2>扫描原稿</h2><small title={batch.fileName}>{sourceTitle(batch.fileName)}</small></div></div>
              <div className="sheet-controls"><button className="icon-button" type="button" aria-label="上一页" disabled={index===0||!!busy} onClick={()=>choose(index-1)}><ChevronLeft size={18}/></button>
                <span className="sheet-index">{String(index+1).padStart(2,'0')} <i>/</i> {String(batch.pages.length).padStart(2,'0')}</span>
                <button className="icon-button" type="button" aria-label="下一页" disabled={index===batch.pages.length-1||!!busy} onClick={()=>choose(index+1)}><ChevronRight size={18}/></button></div>
            </header>
            <div className="toolbar" aria-label="批注工具">
              <div className="tools-left">{Object.entries(BASE_TOOLS).map(([id,label])=>{
                const Icon=ICONS[id];
                return <button type="button" key={id} className={tool===id?'tool active':'tool'} aria-pressed={tool===id} aria-label={label} title={label} onClick={()=>{setTool(id);setSelection(null);}} disabled={!interact}>
                    <Icon size={17}/><span>{label}</span></button>;
              })}
              <button type="button" className="tool coordinate-tool" onClick={()=>setModal('coordinates')} disabled={!interact||!pageReady}
                title="按纸面坐标落笔" aria-label="按纸面坐标落笔"><Crosshair size={16}/></button></div>
              <div className="tools-right"><button type="button" aria-label="顺时针旋转 90 度" title="顺时针旋转 90°" className="icon-button"
                onClick={()=>{if(commit(b=>rotatePage(b,index)))setPageReady(false);}} disabled={!interact}><RotateCw size={16}/></button>
                <span className="tool-divider"/><button type="button" aria-label="缩小" className="icon-button" onClick={()=>setZoom(z=>Math.max(.75,z-.25))} disabled={zoom<=.75}><Minus size={15}/></button>
                <span className="zoom">{Math.round(zoom*100)}%</span><button type="button" aria-label="放大" className="icon-button" onClick={()=>setZoom(z=>Math.min(1.75,z+.25))} disabled={zoom>=1.75}><Plus size={15}/></button></div>
            </div>
            <Paper key={p.id+':'+p.angle} doc={doc} p={p} batch={batch} tool={tool} zoom={zoom} selected={selection} onSelect={setSelection}
              onMark={addMark} onScore={position=>{change({scoreSpot:position});setTool('select');}} onReady={setPageReady} onError={m=>notify(m,true)} disabled={!interact} showRegion={showRegion}/>
            <div className="stage-foot"><span><span className="status-dot"/> 原始页序 · 第 {index+1} 页</span>
              <button type="button" className="template-toggle" onClick={()=>setShowRegion(x=>!x)} aria-pressed={showRegion}>{showRegion?'隐藏答题框':'显示答题框'}</button>
              <span>{rounded(displaySize(p).width*25.4/72)} × {rounded(displaySize(p).height*25.4/72)} mm · {displayAngle(p)}°</span>
            </div>
            <div className="mobile-cta"><button type="button" className="primary wide" onClick={()=>setScreen('review')}>打开本页复核 <ArrowRight size={16}/></button></div>
          </section>
          <Review key={p.id} p={p} batch={batch} selected={selection} onSelect={setSelection} change={change}
            onAssistant={()=>setModal('assist')} job={job} queueActive={!!assistQueue}
            onReopen={()=>{if(commit(b=>changePage(b,index,{checked:false,aid:{...b.pages[index].aid,decision:null}})))notify('已重新打开本页。旧建议不会覆盖现有教师记录。');}}
            onApprove={()=>{if(commit(b=>{const gate=gateMessage(b,b.pages[index],!!assistQueue);if(gate)throw new Error(gate);return pageApproval(b,index);}))notify('第 '+(index+1)+' 页已确认。');}}
            next={nextReview} interact={interact} ready={pageReady} panelHidden={screen!=='review'}/>
        </div>
        <footer className="workspace-foot"><span><LockKeyhole size={13}/> 默认仅存本机；经确认才向 Sol 发送所选裁片</span>
          <div><span aria-live="polite">{blocked?'保存异常':pending?'正在保存…':'已保存在本机'}</span><span className="footer-sep">|</span>
            <button type="button" onClick={settings} disabled={!interact}><Settings2 size={15}/> 批次设置</button></div>
        </footer>
      </>:<section className="empty panel">
        <ScanLine size={32}/><h2>没有打开的扫描批次</h2>
        <p>从本机导入 PDF，或先试试五页虚构作文。支持 1–{MAX_PAGES} 页、最多 {MAX_MB} MB。</p>
        <div><button className="primary" onClick={()=>file.current.click()} disabled={!!busy}><UploadCloud size={17}/> 导入 PDF</button>
          <button className="outline" disabled={!!busy} onClick={()=>openDemo()}>加载演示</button></div>
      </section>}
    </main>
    {toast&&<div className={'toast'+(toast.error?' error':'')} role={toast.error?'alert':'status'}>
      {toast.error?<ShieldCheck size={18}/>:<Check size={18}/>}<span>{toast.message}</span><button type="button" className="icon-button" onClick={()=>setToast(null)} aria-label="关闭提示"><X size={17}/></button>
    </div>}
    {modal==='connect'&&<Modal name="连接 OpenAI · 实验性 BYOK" onClose={()=>setModal(null)}>
      <ConnectionPanel connected={connected} onKey={key=>{apiKey.current=key;setConnected(true);setModal(null);notify('Sol 已在本标签页启用，尚未发送请求。');}} onClear={()=>{cancelWork();apiKey.current=null;setConnected(false);setModal(null);notify('已清除会话 Key。');}}/>
    </Modal>}
    {modal==='sol'&&connected&&batch&&<Modal name="确认发送给 GPT-6.2 Sol" onClose={()=>setModal(null)}>
      <ConsentPanel batch={batch} doc={doc} index={index} onSetup={settings} onStart={pages=>{setModal('assist');startWork(false,pages);}}/>
    </Modal>}
    {modal==='export'&&batch&&<Modal name="导出批次" onClose={()=>setModal(null)}>
      <p>导出的两份 PDF 均按原始页序，固定当前方向和纸面尺寸。</p>
      {n<batch.pages.length?<p className="modal-warn">还有 {batch.pages.length-n} 页未确认。完成复核后才能导出。</p>:<p className="modal-good"><Check size={16}/> {n} 页均已确认</p>}
      <div className="export-option"><FileText size={22}/><div><strong>带批注的扫描件</strong><small>扫描内容和红笔标记合并，供留档和屏幕检查。</small></div>
        <button type="button" className="outline" disabled={n<batch.pages.length||!!pending} onClick={()=>savePDF('annotated')}>下载 PDF</button></div>
      <div className="export-option"><Layers3 size={22}/><div><strong>红色套印层</strong><small>透明纸面只包含红色标记。打印时选实际大小，不要适应纸张。</small></div>
        <button type="button" className="primary" disabled={n<batch.pages.length||!physical||!testPrint||!!redIssue||!!pending||!!mixedIssues} onClick={()=>savePDF('red')}>下载套印</button></div>
      {redIssue&&<p className="modal-warn">第 {redIssue.sourceIndex+1} 页{!redIssue.meta.printSafe?'存在裁剪、非零原点或特殊尺寸单位，不能安全套印。':'尚未落分，请用纸面工具指定分数位置。'}</p>}
      {!!mixedIssues&&!redIssue&&<p className="modal-warn">批次混用了不同纸型或方向。为防纸堆错位，请按相同纸型、正向分批。</p>}
      <div className="calibration-note"><strong>物理校准与原纸身份只能人工核对</strong>
        <p>先用同纸型废纸、同一纸盒与方向按实际大小试印。量标尺与角点位置；缩放或偏移超出可接受范围则停止。然后核对纸堆起页、页码和朝向。</p>
        <button className="outline compact" type="button" onClick={getCalibration}>下载当前纸型校准页（不含原稿）</button>
      </div>
      <label className="modal-check"><input type="checkbox" checked={physical} onChange={e=>setPhysical(e.target.checked)}/><span>我已核对要套印的原纸身份、顺序、朝向及尺寸。</span></label>
      <label className="modal-check"><input type="checkbox" checked={testPrint} onChange={e=>setTestPrint(e.target.checked)}/><span>我已用废纸按实际大小试印并检查比例与偏移。</span></label>
    </Modal>}
    {modal==='saved'&&<Modal name="本地批次" onClose={()=>setModal(null)}>
      <p>批次绑定到 PDF 内容。在这个浏览器重新打开完全相同的 PDF，会恢复对应的批阅记录。</p>
      <ul className="saved-list">{saved.map(s=><li key={s.id}><button type="button" className="saved-open" onClick={()=>switchBatch(s.id)} disabled={!!busy}><FileText size={18}/><span><strong>{s.fileName}</strong><small>{s.pages.length} 页{batch?.id===s.id?' · 当前':''}</small></span><ArrowUpRight size={16}/></button>
        <button className="icon-button saved-delete" type="button" aria-label={`删除 ${s.fileName}`} onClick={()=>removeBatch(s.id)} disabled={!!busy}><Trash2 size={16}/></button></li>)}</ul>
      <button className="outline wide" type="button" onClick={()=>{setModal(null);openDemo();}} disabled={!!busy}><Layers3 size={17}/> 打开合成样例</button>
    </Modal>}
    {modal==='setup'&&batch&&<Modal name="任务与模板" wide onClose={()=>setModal(null)}>
      <SetupPanel batch={batch} p={p} doc={doc} onAnalyze={signal=>analyzePage(live.current,index,opened.current,signal,null)}
        onCloudDraft={connected?(task,max,signal)=>draftWithSol(apiKey.current,task,max,{signal}):null} onConfirm={confirmSetup} onClose={()=>setModal(null)}/>
    </Modal>}
    {modal==='intake'&&batch&&<Modal name="验页与方向" wide onClose={()=>setModal(null)}>
      <button className="outline sol-run" disabled={!!assistQueue} onClick={()=>setModal(connected?'sol':'connect')}><Sparkles size={16}/>{connected?'选择 Sol 批量批阅范围…':'连接 Sol 进行模型批阅'}</button>
      <IntakePanel batch={batch} index={index} queue={assistQueue} onRun={()=>startWork()} onRunOne={()=>startWork(true)} onStop={cancelWork}
        onSelect={choose} onReview={()=>setModal('assist')} onSetup={settings}/>
    </Modal>}
    {modal==='assist'&&p&&<Modal name="助手建议" wide onClose={()=>setModal(null)}>
      <button className="primary sol-run" disabled={!!assistQueue||!!p.aid.decision||approved(p,batch.maxScore)} onClick={()=>setModal(connected?'sol':'connect')}><Sparkles size={16}/>{connected?'使用 Sol 批阅…':'连接 Sol 进行模型批阅'}</button>
      <SuggestionPanel doc={doc} batch={batch} p={p} job={job} queue={assistQueue} onRun={()=>startWork(true)} onStop={cancelWork} onDecide={decideCurrent}
        onPrev={()=>choose(index-1)} onNext={()=>choose(index+1)} onClose={()=>{setModal(null);setScreen('review');}} onSetup={settings}/>
    </Modal>}
    {modal==='coordinates'&&p&&<Modal name="按纸面坐标落笔" onClose={()=>setModal(null)}>
      <CoordinatesPanel kind={tool} onPlace={entry=>{
        const bounds=correctionBounds(entry.kind,{x:entry.x,y:entry.y},{x:entry.x2,y:entry.y2});
        if(!bounds){notify('起点和终点太近，请拉开纸面坐标。',true);return;}
        if(entry.kind==='score')change({scoreSpot:bounds});
        else addMark({id:idForMark(),kind:entry.kind,...bounds,label:entry.label,note:'',excerpt:''});
        setModal(null);setTool('select');
      }}/>
    </Modal>}
  </>;
}

createRoot(document.getElementById('root')).render(<App/>);
