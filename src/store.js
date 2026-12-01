const name='essay-grader-v1';
let connection;
function db(){
  if(!connection) connection=new Promise((resolve,reject)=>{
    const req=indexedDB.open(name,1);
    req.onupgradeneeded=()=>{const d=req.result;for(const n of ['batches','sources','settings'])d.createObjectStore(n);};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error??new Error('浏览器存储不可用。'));
    req.onblocked=()=>reject(new Error('请关闭使用旧版批阅台的标签页后重试。'));
  });
  return connection;
}
const resolveRequest=req=>new Promise((resolve,reject)=>{
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
});
function done(tx){
  return new Promise((resolve,reject)=>{
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(tx.error??new Error('本地写入已撤销。'));
    tx.onerror=()=>reject(tx.error??new Error('无法写入本地。'));
  });
}
export async function getSource(id) {
  const d=await db(); const tx=d.transaction(['batches','sources'],'readonly');
  const parts=await Promise.all([resolveRequest(tx.objectStore('batches').get(id)),resolveRequest(tx.objectStore('sources').get(id))]);
  if(!parts[0]&&!parts[1])return null;
  if(!parts[0]||!parts[1])throw new Error('本地批次不完整，请重新导入对应的 PDF。');
  return {batch:parts[0],blob:parts[1]};
}
export async function activeSource() {
  const d=await db(); const id=await resolveRequest(d.transaction('settings').objectStore('settings').get('active'));
  return id ? getSource(id) : null;
}
export async function openOrCreate(batch,blob){
  const d=await db(); const tx=d.transaction(['batches','sources','settings'],'readwrite');
  const completion=done(tx); let value;
  const batches=tx.objectStore('batches');
  const get=batches.get(batch.id);
  get.onsuccess=()=>{
    value=get.result??batch;
    if(!get.result){batches.add(batch,batch.id);tx.objectStore('sources').add(blob,batch.id);}
    tx.objectStore('settings').put(batch.id,'active');
  };
  await completion;
  return value;
}
export async function save(expected,next){
  const d=await db(); const tx=d.transaction('batches','readwrite');
  const completion=done(tx); const batches=tx.objectStore('batches'); let conflict=false;
  const req=batches.get(next.id);
  req.onsuccess=()=>{
    if(req.result?.revision!==expected){conflict=true;return;}
    batches.put(next,next.id);
  };
  await completion;
  if(conflict)throw new Error('此批次已在其他标签页更新。请刷新，避免覆盖教师记录。');
}
export async function listBatches(){
  const d=await db();
  return resolveRequest(d.transaction('batches').objectStore('batches').getAll());
}
export async function selectSource(id){
  const d=await db(),tx=d.transaction('settings','readwrite');
  const completion=done(tx);tx.objectStore('settings').put(id,'active');await completion;
}
export async function deleteSource(id){
  const d=await db(),tx=d.transaction(['batches','sources','settings'],'readwrite');
  const completion=done(tx);
  tx.objectStore('batches').delete(id);tx.objectStore('sources').delete(id);
  const settings=tx.objectStore('settings'), req=settings.get('active');
  req.onsuccess=()=>{if(req.result===id)settings.delete('active');};
  await completion;
}
