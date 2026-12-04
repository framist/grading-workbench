import {useEffect,useRef,useState} from 'react';
import {Eye,KeyRound,ScanLine} from 'lucide-react';
import {renderCrop} from './pdf.js';
import {approved} from './model.js';
import {jobDisplay} from './assistance.js';
export function ConnectionPanel({connected,onKey,onClear}){
  const [candidate,setCandidate]=useState(''),[accept,setAccept]=useState(false);
  return <div className="sol-connect">
    <p>默认离线。启用后可让 GPT-6.2 Sol 根据题干整理评分细则，或逐页读取答题框、转写、分项评分并提出原位修改。输入 Key 本身不发请求。</p>
    <div className="assist-callout"><KeyRound size={18}/><p>个人实验模式：Key 只留在当前标签页内存，刷新即清除。浏览器扩展、同源网站代码仍可能读取；不要填学校共用 Key 或管理员 Key。优先在可信本机部署，使用限权、可撤销的个人项目 Key。</p></div>
    <p><a href="https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety" target="_blank" rel="noopener noreferrer">OpenAI 不建议把密钥放在浏览器客户端</a>。学校多人使用应改用受控后端。本页固定直连 api.openai.com，不经过代理。</p>
    {connected?<button className="outline" onClick={onClear}>断开并清除会话 Key</button>:<form onSubmit={e=>{e.preventDefault();if(accept&&candidate.trim()){onKey(candidate.trim());setCandidate('');}}}>
      <label className="reason-label">个人项目 Key<input type="password" aria-label="个人项目 Key" autoComplete="off" autoCapitalize="none" spellCheck="false" value={candidate} onChange={e=>setCandidate(e.target.value)} maxLength={600}/></label>
      <label className="assist-check"><input type="checkbox" checked={accept} onChange={e=>setAccept(e.target.checked)}/>我了解客户端风险，在可信浏览器中使用自己的限权 Key。</label>
      <footer className="assist-actions"><button className="primary" disabled={!accept||!candidate.trim()||/\s/.test(candidate.trim())}>在本标签页启用</button></footer>
    </form>}
  </div>;
}
export function ConsentPanel({batch,doc,index,onStart,onSetup}){
  const [scope,setScope]=useState('one'),[seen,setSeen]=useState(false),[peek,setPeek]=useState(index),[preview,setPreview]=useState(null),[error,setError]=useState('');
  const pages=batch.pages.map((p,i)=>({p,i})).filter(({p,i})=>!approved(p,batch.maxScore)&&!p.aid.decision&&
    (scope==='one'?i===index:jobDisplay(batch,i)?.result?.provider!=='openai-sol-v1'||jobDisplay(batch,i)?.status!=='ready')).map(({i})=>i);
  const visible=pages.includes(peek)?peek:pages[0];
  useEffect(()=>{
    setPreview(null);setError('');setSeen(false);
    if(!batch.setup.confirmed||visible===undefined)return;
    const ctl=new AbortController();
    renderCrop(doc.pdf,batch.pages[visible],batch.setup.region,ctl.signal)
      .then(v=>{if(!ctl.signal.aborted)setPreview(v);}).catch(()=>{if(!ctl.signal.aborted)setError('无法裁出本页答题框，请检查页面。');});
    return ()=>ctl.abort();
  },[batch.setup.revision,doc,visible,scope]);
  if(!batch.setup.confirmed)return <><p>请先确认本批的题目、评分细则和答题框，设置时可让 Sol 起草细则。</p><button className="primary" onClick={onSetup}>打开任务与模板</button></>;
  return <div className="sol-send">
    <p>只发送<strong>题名、题干、评分细则、所选各页的答题框截图</strong>。不发完整 PDF、文件名、页外信息或已有教师批注。框内若含姓名仍会发送；请先调整模板。</p>
    <label className="reason-label">范围<select aria-label="Sol 批阅范围" value={scope} onChange={e=>setScope(e.target.value)}>
      <option value="one">仅当前页（建议初次先试一张）</option><option value="all">全部待批页（跳过已处理、已确认和已有 Sol 建议）</option></select></label>
    {!!pages.length&&<label className="reason-label"><span><Eye size={14}/> 查看将发送的图像</span>
      <select aria-label="预览待发送页" value={visible} onChange={e=>setPeek(Number(e.target.value))}>{pages.map(i=><option value={i} key={i}>第 {i+1} 页</option>)}</select></label>}
    {preview&&<img className="sol-crop" src={preview} alt="将发送的答题框裁剪，不含原页外部"/>}
    {error&&<p role="alert">{error}</p>}
    <p>预计 {pages.length} 次单页调用；按 OpenAI 项目计费，没有自动重试。停止后不再开始新页，已发送的调用可能计费。请求设 <code>store:false</code>，不等于零保留，仍适用组织数据政策。</p>
    <label className="assist-check"><input type="checkbox" checked={seen} onChange={e=>setSeen(e.target.checked)}/>我已核对所选页答题框和脱敏情况，有权将这些内容发给 OpenAI，并同意本次 API 费用。</label>
    <footer className="assist-actions"><button className="outline" onClick={onSetup}>调整题干或裁剪框</button><button className="primary" disabled={!seen||!preview||!pages.length} onClick={()=>onStart(pages.slice())}><ScanLine size={16}/>发送 {pages.length} 页并生成建议</button></footer>
  </div>;
}
