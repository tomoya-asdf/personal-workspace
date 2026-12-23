export type UploadReceipt={part_index:number;digest:string};
type State<T>={id:string;size_bytes:number;chunk_bytes:number;concurrency:number;received:UploadReceipt[];complete:boolean;attachment?:T};
class UploadError extends Error {readonly status:number;constructor(status:number,message:string){super(message);this.status=status;}}
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
const retryable=(e:unknown)=>!(e instanceof UploadError)||e.status===408||e.status===429||e.status>=500;
async function retry<T>(work:()=>Promise<T>,stopped:()=>boolean){
  for(let attempt=0;;attempt++){
    if(stopped())throw Error('アップロードを停止しました');
    try{return await work();}catch(e){if(stopped()||attempt===3||!retryable(e))throw e;await sleep(500*2**attempt);}
  }
}
async function request<T>(path:string,method:string,data?:object){
  const res=await fetch('/api'+path,{method,headers:{'X-Workspace':'1','Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(90_000)});
  const result=await res.json().catch(()=>null);
  if(!res.ok)throw new UploadError(res.status,result?.error??`HTTP ${res.status}`);
  if(result===null)throw Error('サーバーの応答が無効です');
  return result as T;
}
const hex=(data:ArrayBuffer)=>Array.from(new Uint8Array(data),v=>v.toString(16).padStart(2,'0')).join('');
const format=(n:number)=>`${(n/1024/1024).toFixed(1)} MiB`;
let queue=Promise.resolve();
export function uploadAttachment<T>(path:string,file:File,progress?:(loaded:number)=>void):Promise<T>{
  const work=queue.then(()=>runUpload<T>(path,file,progress));
  queue=work.then(()=>{},()=>{});
  return work;
}
async function runUpload<T>(path:string,file:File,progress?:(loaded:number)=>void):Promise<T>{
  if(file.size>5_000_000_000)throw Error('添付は5 GBまでです');
  if(!globalThis.crypto?.subtle||!globalThis.crypto.randomUUID)throw Error('添付にはHTTPSまたはlocalhostが必要です');
  const url=new URL('/api'+path,location.origin);
  const filename=url.searchParams.get('filename')??file.name;
  const relative_path=url.searchParams.get('path')??'';
  const key='workspace-upload:'+JSON.stringify([url.pathname,filename,relative_path,file.size,file.lastModified]);
  const readId=()=>{try{return localStorage.getItem(key);}catch{return null;}};
  const saveId=(id:string|null)=>{try{if(id)localStorage.setItem(key,id);else localStorage.removeItem(key);}catch{/* current page can still resume */}};
  let id=readId()??crypto.randomUUID();
  saveId(id);
  const base=()=>url.pathname.slice(4).replace(/\/attachments$/,'/attachment-uploads/')+id;
  const dialog=document.createElement('dialog');
  dialog.style.cssText='max-width:min(92vw,420px);width:420px;padding:1rem;box-sizing:border-box;overflow-wrap:anywhere;color:inherit;background:Canvas;border:1px solid GrayText;border-radius:12px';
  const heading=document.createElement('strong');heading.textContent=filename;
  const bar=document.createElement('progress');bar.max=Math.max(file.size,1);bar.value=0;bar.style.width='100%';
  const stats=document.createElement('p');stats.setAttribute('aria-live','polite');
  const message=document.createElement('p');message.setAttribute('role','status');
  const controls=document.createElement('div');controls.style.cssText='display:flex;flex-wrap:wrap;gap:.5rem';
  const toggle=document.createElement('button');toggle.type='button';toggle.textContent='一時停止';
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent='キャンセル';
  const restart=document.createElement('button');restart.type='button';restart.textContent='最初から';restart.hidden=true;
  const close=document.createElement('button');close.type='button';close.textContent='閉じる（後で再開）';close.hidden=true;
  controls.append(toggle,cancel,restart,close);dialog.append(heading,bar,stats,message,controls);document.body.append(dialog);dialog.showModal();
  const active=new Set<XMLHttpRequest>();
  let paused=false,cancelled=false,detached=false,reset=false,finalizing=false;
  let confirmed=0,initial=0,start=performance.now();
  const pending=new Map<number,number>();
  function render(){
    const sent=Math.min(file.size,confirmed+[...pending.values()].reduce((a,b)=>a+b,0));
    bar.value=sent;progress?.(sent);
    const speed=Math.max(0,(sent-initial)/Math.max(1,(performance.now()-start)/1000));
    const seconds=speed>0?Math.ceil((file.size-sent)/speed):null;
    stats.textContent=`${format(sent)} / ${format(file.size)} ・ ${format(speed)}/s ・ 残り ${seconds===null?'計算中':seconds+'秒'}`;
  }
  const abort=()=>{for(const x of active)x.abort();};
  let wake:()=>void=()=>{};
  const signal=()=>wake();
  toggle.onclick=()=>{paused=!paused;toggle.textContent=paused?'再開':'一時停止';if(paused){abort();message.textContent='一時停止中';}signal();};
  cancel.onclick=()=>{if(!finalizing){cancelled=true;abort();signal();}};
  restart.onclick=()=>{reset=true;paused=false;signal();};
  close.onclick=()=>{detached=true;abort();signal();};
  dialog.addEventListener('cancel',e=>{e.preventDefault();if(!finalizing){paused=true;toggle.textContent='再開';abort();signal();}});
  const stopped=()=>paused||cancelled||detached||reset;
  const wait=()=>new Promise<void>(resolve=>{wake=resolve;});
  const onOnline=()=>{if(paused)message.textContent='接続が回復しました。再開を押してください。';};
  window.addEventListener('online',onOnline);
  function put(index:number,digest:string,blob:Blob){
    return new Promise<void>((resolve,reject)=>{
      const x=new XMLHttpRequest();active.add(x);
      const done=()=>{active.delete(x);pending.delete(index);render();};
      x.open('PUT','/api'+base()+'/'+index+'?sha256='+digest);x.timeout=120_000;x.responseType='json';
      x.setRequestHeader('X-Workspace','1');x.setRequestHeader('Content-Type','application/octet-stream');
      x.upload.onprogress=e=>{pending.set(index,e.loaded);render();};
      x.onload=()=>{
        done();
        if(x.status>=200&&x.status<300)return resolve();
        const fallback=x.status===413?'HTTP 413：分割したデータが送信上限を超えました。サーバーの UPLOAD_CHUNK_MIB とプロキシの上限を確認してください。':`HTTP ${x.status}`;
        reject(new UploadError(x.status,x.response?.error??fallback));
      };
      x.onerror=x.ontimeout=()=>{done();reject(Error('通信が切断されました'));};
      x.onabort=()=>{done();reject(Error('送信を中断しました'));};
      x.send(blob);
    });
  }
  async function transfer():Promise<T>{
    const s=await retry(()=>request<State<T>>(base(),'POST',{filename,relative_path,size_bytes:file.size}),stopped);
    if(s.size_bytes!==file.size||!Number.isInteger(s.chunk_bytes)||s.chunk_bytes<1048576||s.chunk_bytes>32*1048576||!Number.isInteger(s.concurrency)||s.concurrency<1||s.concurrency>4)throw Error('サーバーのアップロード設定が無効です');
    const count=Math.ceil(file.size/s.chunk_bytes),receipts=new Map(s.received.map(r=>[r.part_index,r.digest]));
    if(receipts.size!==s.received.length||[...receipts.keys()].some(i=>!Number.isInteger(i)||i<0||i>=count))throw Error('受信済み情報が無効です');
    confirmed=0;pending.clear();
    // Re-selected files must match every acknowledged part, not just name/size/mtime.
    message.textContent='受信済みデータを確認中';
    for(const [i,digest] of receipts){
      if(stopped())throw Error('停止しました');
      const blob=file.slice(i*s.chunk_bytes,(i+1)*s.chunk_bytes);
      if(hex(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))!==digest)throw new UploadError(409,'以前のファイルと内容が一致しません。最初からやり直してください');
      confirmed+=blob.size;
    }
    initial=confirmed;start=performance.now();render();
    if(s.complete){if(receipts.size!==count||!s.attachment)throw Error('保存済み情報が無効です');return s.attachment;}
    message.textContent='アップロード中';
    let next=0,failed=false;
    const worker=async()=>{
      try{
        while(!stopped()&&!failed){
          const i=next++;if(i>=count)return;if(receipts.has(i))continue;
          const blob=file.slice(i*s.chunk_bytes,(i+1)*s.chunk_bytes);
          const digest=hex(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()));
          if(failed)return;
          await retry(()=>put(i,digest,blob),()=>stopped()||failed);
          confirmed+=blob.size;render();
        }
      }catch(e){failed=true;abort();throw e;}
    };
    const results=await Promise.allSettled(Array.from({length:s.concurrency},worker));
    const failure=results.find(r=>r.status==='rejected'&&r.reason instanceof UploadError)??results.find(r=>r.status==='rejected');
    if(failure?.status==='rejected')throw failure.reason;
    if(stopped())throw Error('停止しました');
    finalizing=true;toggle.disabled=cancel.disabled=true;message.textContent='整合性確認・保存中';
    try{return await retry(()=>request<T>(base()+'/complete','POST',{}),()=>false);}
    finally{finalizing=false;toggle.disabled=cancel.disabled=false;}
  }
  try{
    while(true){
      if(detached)throw Error('アップロードを保留しました。同じファイルを選択すると再開できます');
      if(cancelled||reset){
        try{await retry(()=>request(base(),'DELETE'),()=>false);}
        catch(e){message.textContent=`中止処理に失敗: ${e instanceof Error?e.message:'通信エラー'}`;cancelled=reset=false;paused=true;toggle.textContent='再開';close.hidden=false;await wait();continue;}
        saveId(null);
        if(cancelled)throw Error('アップロードをキャンセルしました');
        id=crypto.randomUUID();saveId(id);reset=false;confirmed=0;
      }
      if(paused){close.hidden=false;await wait();continue;}
      restart.hidden=close.hidden=true;toggle.textContent='一時停止';
      try{const result=await transfer();saveId(null);progress?.(file.size);return result;}
      catch(e){
        if(cancelled||reset||detached)continue;
        paused=true;toggle.textContent='再開';restart.hidden=false;close.hidden=false;
        message.textContent=e instanceof Error?e.message:'アップロードに失敗しました';
      }
    }
  }finally{window.removeEventListener('online',onOnline);abort();dialog.close();dialog.remove();}
}
