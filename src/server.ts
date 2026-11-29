import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { openDb, migrate, type Row, type Value } from './db.ts';
import { AttemptLimit, sessionHash } from './request-security.ts';
import { version } from './version.ts';
const password=process.env.APP_PASSWORD ?? '';
if(password.trim().length<8 || password==='change-me-local') throw new Error('Set a unique APP_PASSWORD (8+ characters).');
const db=await openDb(); await migrate(db);
const secure=process.env.COOKIE_SECURE==='true';
const now=()=>new Date().toISOString();
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const token=()=>randomBytes(32).toString('base64url');
const addSeconds=(n:number)=>new Date(Date.now()+n*1000).toISOString();
const equal=(a:string,b:string)=>timingSafeEqual(Buffer.from(hash(a),'hex'),Buffer.from(hash(b),'hex'));
class HttpError extends Error { status:number; constructor(status:number,message:string){super(message);this.status=status;} }
function fail(status:number,msg:string):never{throw new HttpError(status,msg);}
function cookie(req:IncomingMessage,name:string){return (req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1)||'';}
function setCookie(res:ServerResponse,name:string,value:string,max:number){res.setHeader('Set-Cookie',`${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${max}${secure?'; Secure':''}`);}
function json(res:ServerResponse,data:unknown,status=200){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
async function readBody(req:IncomingMessage,limit:number,message:string){
  if(Number(req.headers['content-length'])>limit){req.resume();return fail(413,message);}
  const chunks:Buffer[]=[];
  let size=0;
  for await(const chunk of req.iterator({destroyOnReturn:false})){
    const buf=Buffer.from(chunk);
    size+=buf.length;
    if(size>limit){req.pause();return fail(413,message);}
    chunks.push(buf);
  }
  return Buffer.concat(chunks,size);
}
async function body(req:IncomingMessage){
  const mime=req.headers['content-type']?.split(';',1)[0].trim().toLowerCase();
  if(mime!=='application/json')return fail(415,'JSONが必要です');
  const raw=await readBody(req,1_100_000,'データが大きすぎます');
  try{
    const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)||'{}');
    if(value && typeof value==='object' && !Array.isArray(value))return value;
  }catch{}
  return fail(400,'無効なJSON');
}
const text=(v:any,max=200,required=false)=>{if(typeof v!=='string') {if(required)fail(400,'必須項目を入力してください');return '';}if(v.length>max)fail(400,`文字数上限: ${max}`);if(required&&!v.trim())fail(400,'必須項目を入力してください');return v;};
const choice=(v:any,allowed:string[],fallback:string)=>{if(v===undefined)return fallback;if(!allowed.includes(v))fail(400,'選択値が無効です');return v;};
const integer=(v:any,min:number,max:number,fallback=0)=>{if(v===undefined||v==='')return fallback;const n=typeof v==='number'||(typeof v==='string'&&/^\d+$/.test(v))?Number(v):NaN;if(!Number.isInteger(n)||n<min||n>max)fail(400,'数値が範囲外です');return n;};
const flag=(v:any)=>v===true||v===1?1:0;
function date(v:any){if(v===null||v===undefined||v==='')return null;if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(400,'日付が無効です');return v;}
function instant(v:any){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(v)||!Number.isFinite(Date.parse(v)))fail(400,'日時が無効です');date(v.slice(0,10));return new Date(v).toISOString();}
async function taskId(v:any){if(!v)return null;if(typeof v!=='string'||!(await db.all('SELECT id FROM tasks WHERE id=?',[v])).length)fail(400,'タスクが存在しません');return v;}
async function admin(req:IncomingMessage){const s=cookie(req,'ws_session');return !!s&&(await db.all('SELECT token_hash FROM sessions WHERE token_hash=? AND expires_at>?',[sessionHash(s,password),now()])).length>0;}
async function kiosk(req:IncomingMessage){const s=cookie(req,'ws_kiosk');if(!s)return null;const [d]=await db.all('SELECT id,name FROM kiosk_devices WHERE token_hash=? AND revoked_at IS NULL',[hash(s)]);return d||null;}
function remaining(t:Row){return Math.max(0,t.duration_seconds-t.elapsed_seconds-(t.status==='running'?Math.max(0,Math.floor((Date.now()-Date.parse(t.segment_started_at))/1000)):0));}
async function active():Promise<(Row&{remaining_seconds:number})|null>{let [t]=await db.all('SELECT * FROM timer_sessions WHERE active_slot=1');if(t&&t.status==='running'&&remaining(t)===0){const end=new Date(Date.parse(t.segment_started_at)+(t.duration_seconds-t.elapsed_seconds)*1000).toISOString();await db.run("UPDATE timer_sessions SET status='completed',elapsed_seconds=duration_seconds,ended_at=?,segment_started_at=NULL,active_slot=NULL WHERE id=? AND status='running' AND segment_started_at=?",[end,t.id,t.segment_started_at]);[t]=await db.all('SELECT * FROM timer_sessions WHERE active_slot=1');}return t?{...t,remaining_seconds:remaining(t)}:null;}
async function state(){const timer=await active();return {tasks:await db.all('SELECT * FROM tasks ORDER BY created_at DESC'),events:await db.all('SELECT * FROM events ORDER BY start_at'),notes:await db.all('SELECT * FROM notes ORDER BY pinned DESC,updated_at DESC'),timer,history:await db.all('SELECT * FROM timer_sessions WHERE active_slot IS NULL ORDER BY ended_at DESC LIMIT 500'),server_now:now()};}
const tables:Record<string,string>={tasks:'tasks',events:'events',notes:'notes'};
async function fields(table:string,b:any):Promise<Record<string,Value>>{
  const common={title:text(b.title,200,true)};
  if(table==='notes')return {...common,content:text(b.content,250000),folder:text(b.folder,100),tags:text(b.tags,300),task_id:await taskId(b.task_id),pinned:flag(b.pinned),kiosk:flag(b.kiosk)};
  const category:Record<string,Value>=b.category===undefined?{}:{category:text(b.category,100)};
  if(table==='tasks')return {...common,description:text(b.description,20000),status:choice(b.status,['todo','doing','done'],'todo'),priority:choice(b.priority,['low','normal','high'],'normal'),due_date:date(b.due_date),estimate_minutes:integer(b.estimate_minutes,0,100000),...category,kiosk:flag(b.kiosk)};
  const all_day=flag(b.all_day);
  const start_at=all_day?date(b.start_at):instant(b.start_at);
  const end_at=all_day?date(b.end_at):instant(b.end_at);
  if(!start_at||!end_at||end_at<=start_at)fail(400,'終了は開始より後にしてください（終日予定の終了日は含みません）');
  const repeat_rule=choice(b.repeat_rule,['none','daily','weekly','monthly','yearly'],'none');
  const repeat_until=repeat_rule==='none'?null:date(b.repeat_until);
  if(repeat_until&&repeat_until<(all_day?start_at:new Date(Date.parse(start_at)+9*3600000).toISOString().slice(0,10)))fail(400,'繰り返し終了日が開始日より前です');
  return {...common,start_at,end_at,all_day,repeat_rule,repeat_until,color:choice(b.color,['blue','green','purple','orange','red'],'blue'),description:text(b.description,20000),task_id:await taskId(b.task_id),...category,kiosk:flag(b.kiosk)};
}
const loginAttempts=new AttemptLimit();
const pairingAttempts=new AttemptLimit();
const inlineImageTypes=new Set(['image/png','image/jpeg','image/gif','image/webp']);
function attachmentMime(data:Buffer){
  if(data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(data.subarray(0,3).equals(Buffer.from([255,216,255])))return 'image/jpeg';
  if(['GIF87a','GIF89a'].includes(data.subarray(0,6).toString()))return 'image/gif';
  if(data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP')return 'image/webp';
  return 'application/octet-stream';
}
const server=createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try{
    const url=new URL(req.url||'/','http://localhost'), p=url.pathname,m=req.method||'GET';
    if(p==='/health'&&m==='GET'){await db.all('SELECT 1');return json(res,{ok:true,version});}
    if(p==='/kiosk')res.setHeader('Content-Security-Policy',String(res.getHeader('Content-Security-Policy')).replace("img-src 'self' data:",'img-src data:'));
    if(!p.startsWith('/api/')){if(m!=='GET'&&m!=='HEAD')fail(405,'Method not allowed');const files:Record<string,string>={'/':'index.html','/kiosk':'index.html','/style.css':'style.css','/assets/app.js':'assets/app.js','/assets/recurrence.js':'assets/recurrence.js','/assets/enhancements.js':'assets/enhancements.js','/manifest.webmanifest':'manifest.webmanifest','/icon.svg':'icon.svg'};const f=files[p]||(/^\/assets\/vendor\/[a-zA-Z0-9_.-]+$/.test(p)?p.slice(1):undefined);if(!f)fail(404,'Not found');const data=await readFile(resolve('public',f)).catch(()=>fail(404,'Not found'));const types:Record<string,string>={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.png':'image/png','.gif':'image/gif','.txt':'text/plain; charset=utf-8'};res.writeHead(200,{'Content-Type':types[extname(f)]||'application/octet-stream','Cache-Control':'no-cache'});return res.end(m==='HEAD'?undefined:data);}
    if(!['GET','HEAD'].includes(m)&&req.headers['x-workspace']!=='1')fail(403,'Invalid request');
    const ip=req.socket.remoteAddress||'local';
    if(p==='/api/login'&&m==='POST'){
      const b=await body(req);
      if(!loginAttempts.take(ip,10))fail(429,'試行回数が多すぎます。時間を置いて再試行してください');
      if(typeof b.password!=='string'||!equal(b.password,password))fail(401,'パスワードが違います');
      loginAttempts.clear(ip);
      await db.run('DELETE FROM sessions WHERE expires_at<=?',[now()]);
      const session=token();
      await db.run('INSERT INTO sessions VALUES (?,?)',[sessionHash(session,password),addSeconds(1209600)]);
      setCookie(res,'ws_session',session,1209600);
      return json(res,{ok:true});
    }
    if(p==='/api/kiosk/pair'&&m==='POST'){const b=await body(req);if(!pairingAttempts.take(ip,20))fail(429,'登録の試行回数が多すぎます');const code=text(b.code,24,true).trim().toUpperCase();const s=token();const n=await db.run('UPDATE kiosk_devices SET token_hash=?,paired_at=?,last_seen_at=?,code_hash=NULL,code_expires_at=NULL WHERE code_hash=? AND code_expires_at>? AND revoked_at IS NULL',[hash(s),now(),now(),hash(code),now()]);if(!n)fail(400,'コードが無効または期限切れです');setCookie(res,'ws_kiosk',s,31536000);return json(res,{ok:true});}
    if(p==='/api/kiosk/state'&&m==='GET'){const d=await kiosk(req);if(!d)fail(401,'端末登録が必要です');await db.run('UPDATE kiosk_devices SET last_seen_at=? WHERE id=?',[now(),d.id]);return json(res,{device:d,events:await db.all('SELECT id,title,start_at,end_at,all_day,color,repeat_rule,repeat_until,category FROM events WHERE kiosk=1 ORDER BY start_at'),tasks:await db.all("SELECT id,title,status,priority,due_date,category FROM tasks WHERE kiosk=1 AND status<>'done' ORDER BY due_date"),notes:await db.all('SELECT id,title,content,folder FROM notes WHERE kiosk=1 ORDER BY pinned DESC,updated_at DESC LIMIT 20'),server_now:now()});}
    if(p==='/api/kiosk/logout'&&m==='POST'){const s=cookie(req,'ws_kiosk');if(s)await db.run('UPDATE kiosk_devices SET revoked_at=?,token_hash=NULL WHERE token_hash=?',[now(),hash(s)]);setCookie(res,'ws_kiosk','',0);return json(res,{ok:true});}
    if(!(await admin(req)))fail(401,'ログインしてください');
    if(p==='/api/logout'&&m==='POST'){await db.run('DELETE FROM sessions WHERE token_hash=?',[sessionHash(cookie(req,'ws_session'),password)]);setCookie(res,'ws_session','',0);return json(res,{ok:true});}
    if(p==='/api/state'&&m==='GET')return json(res,await state());
    if(p==='/api/watch'&&m==='GET'){const timer=await active();return json(res,{timer,server_now:now(),tasks:await db.all("SELECT id,title,due_date,status FROM tasks WHERE status<>'done' AND due_date IS NOT NULL"),events:await db.all('SELECT id,title,start_at,end_at,all_day,repeat_rule,repeat_until FROM events'),history:await db.all("SELECT id,task_title,kind,status,ended_at FROM timer_sessions WHERE status='completed' ORDER BY ended_at DESC LIMIT 500")});}
    if(p==='/api/export'&&m==='GET')return json(res,{format:'personal-workspace/2',exported_at:now(),tasks:await db.all('SELECT * FROM tasks'),events:await db.all('SELECT * FROM events'),notes:await db.all('SELECT * FROM notes'),note_revisions:await db.all('SELECT * FROM note_revisions'),attachments:await db.all('SELECT id,note_id,filename,mime,size_bytes,created_at FROM attachments'),timer_sessions:await db.all('SELECT id,task_id,task_title,kind,status,duration_seconds,elapsed_seconds,started_at,segment_started_at,ended_at FROM timer_sessions')});
    const extra=p.match(/^\/api\/notes\/([a-f0-9-]+)\/(revisions|attachments)(?:\/([a-f0-9-]+))?$/);
    if(extra){const [,id,kind,sub]=extra;const [note]=await db.all('SELECT * FROM notes WHERE id=?',[id]);if(!note)fail(404,'ノートがありません');
      if(kind==='revisions'&&m==='GET'&&!sub)return json(res,await db.all('SELECT * FROM note_revisions WHERE note_id=? ORDER BY version DESC',[id]));
      if(kind==='revisions'&&m==='POST'&&sub){const b=await body(req),version=integer(b.version,1,2147483646),[old]=await db.all('SELECT * FROM note_revisions WHERE note_id=? AND version=?',[id,integer(sub,1,2147483646)]);if(!old)fail(404,'履歴がありません');const n=await db.run('UPDATE notes SET title=?,content=?,folder=?,tags=?,pinned=?,updated_at=?,version=version+1 WHERE id=? AND version=?',[old.title,old.content,old.folder,old.tags,old.pinned,now(),id,version]);if(!n)fail(409,'ノートが変更されています');return json(res,{ok:true});}
      if(kind==='attachments'&&m==='GET'&&!sub)return json(res,await db.all('SELECT id,note_id,filename,mime,size_bytes,created_at FROM attachments WHERE note_id=? ORDER BY created_at',[id]));
      if(kind==='attachments'&&m==='POST'&&!sub){const filename=text(url.searchParams.get('filename'),200,true);if(/[\x00-\x1f\x7f/\\]/.test(filename))fail(400,'ファイル名が無効です');const data=await readBody(req,10*1024*1024,'添付は10 MiBまで');const size=data.length;if(!size)fail(400,'空ファイルは添付できません');const mime=attachmentMime(data);const aid=randomUUID();await db.run('INSERT INTO attachments VALUES (?,?,?,?,?,?,?)',[aid,id,filename,mime,size,data.toString('base64'),now()]);return json(res,{id:aid,filename,mime,size_bytes:size,url:'/api/attachments/'+aid},201);}
      if(kind==='attachments'&&m==='DELETE'&&sub){if(!await db.run('DELETE FROM attachments WHERE note_id=? AND id=?',[id,sub]))fail(404,'添付がありません');return json(res,{ok:true});}
    }
    const attachment=p.match(/^\/api\/attachments\/([a-f0-9-]+)$/);
    if(attachment&&m==='GET'){const [a]=await db.all('SELECT * FROM attachments WHERE id=?',[attachment[1]]);if(!a)fail(404,'添付がありません');const data=Buffer.from(a.data_base64,'base64');const inline=inlineImageTypes.has(a.mime)&&a.mime===attachmentMime(data)&&url.searchParams.get('download')!=='1';res.writeHead(200,{'Content-Type':inline?a.mime:'application/octet-stream','Content-Disposition':(inline?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(a.filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16)), 'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; sandbox"});return res.end(data);}
    const match=p.match(/^\/api\/(tasks|events|notes)(?:\/([a-f0-9-]+))?$/);
    if(match){const table=tables[match[1]],id=match[2];if(m==='DELETE'&&id){if(!await db.run(`DELETE FROM ${table} WHERE id=?`,[id]))fail(404,'データがありません');return json(res,{ok:true});}if(m==='POST'&&!id){const b=await body(req),data=await fields(table,b),newId=randomUUID(),time=now(),record={id:newId,...data,created_at:time,updated_at:time};const keys=Object.keys(record);await db.run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`,Object.values(record));return json(res,{id:newId},201);}if(m==='PUT'&&id){const b=await body(req);const data=await fields(table,b);const keys=Object.keys(data);const version=table==='notes'?integer(b.version,1,2147483646,0):0;const changed=await db.run(`UPDATE ${table} SET ${keys.map(k=>k+'=?').join(',')},updated_at=?${table==='notes'?',version=version+1':''} WHERE id=?${table==='notes'?' AND version=?':''}`,[...Object.values(data),now(),id,...(table==='notes'?[version]:[])]);if(!changed)fail(table==='notes'?409:404,table==='notes'?'ノートが変更されています。再読み込みしてください。':'データがありません');return json(res,{ok:true});}}
    if(p==='/api/timer/start'&&m==='POST'){if(await active())fail(409,'タイマーは既に稼働中です');const b=await body(req),kind=choice(b.kind,['focus','break'],'focus'),duration=integer(b.minutes,1,180,kind==='focus'?25:5)*60,id=await taskId(b.task_id),title=id?(await db.all('SELECT title FROM tasks WHERE id=?',[id]))[0]?.title||'':'',time=now();try{await db.run('INSERT INTO timer_sessions (id,task_id,task_title,kind,status,duration_seconds,elapsed_seconds,started_at,segment_started_at,active_slot) VALUES (?,?,?,?,?,?,?,?,?,1)',[randomUUID(),id,title,kind,'running',duration,0,time,time]);}catch(e){if(await active())fail(409,'タイマーは既に稼働中です');throw e;}return json(res,await active());}
    if(p==='/api/timer/action'&&m==='POST'){const b=await body(req),t=await active();if(!t||t.id!==b.id)fail(409,'タイマーは終了または変更されています');const action=choice(b.action,['pause','resume','stop'],'stop'),time=now(),elapsed=t.duration_seconds-remaining(t);let n=0;if(action==='pause'&&t.status==='running')n=await db.run("UPDATE timer_sessions SET status='paused',elapsed_seconds=?,segment_started_at=NULL WHERE id=? AND status='running' AND segment_started_at=?",[elapsed,t.id,t.segment_started_at]);if(action==='resume'&&t.status==='paused')n=await db.run("UPDATE timer_sessions SET status='running',segment_started_at=? WHERE id=? AND status='paused' AND elapsed_seconds=?",[time,t.id,t.elapsed_seconds]);if(action==='stop')n=await db.run("UPDATE timer_sessions SET status='stopped',elapsed_seconds=?,ended_at=?,segment_started_at=NULL,active_slot=NULL WHERE id=? AND status=? AND elapsed_seconds=?",[elapsed,time,t.id,t.status,t.elapsed_seconds]);if(!n)fail(409,'タイマーの状態が変わりました');return json(res,await active());}
    if(p==='/api/devices'&&m==='GET')return json(res,await db.all('SELECT id,name,created_at,paired_at,last_seen_at,revoked_at,code_expires_at FROM kiosk_devices ORDER BY created_at DESC'));
    if(p==='/api/devices'&&m==='POST'){const b=await body(req),code=randomBytes(6).toString('hex').toUpperCase(),id=randomUUID(),expiry=addSeconds(600);await db.run('INSERT INTO kiosk_devices (id,name,code_hash,code_expires_at,created_at) VALUES (?,?,?,?,?)',[id,text(b.name,100,true),hash(code),expiry,now()]);return json(res,{id,code,expires_at:expiry},201);}
    const deviceMatch=p.match(/^\/api\/devices\/([a-f0-9-]+)$/);if(deviceMatch&&m==='DELETE'){await db.run('UPDATE kiosk_devices SET revoked_at=?,token_hash=NULL,code_hash=NULL WHERE id=?',[now(),deviceMatch[1]]);return json(res,{ok:true});}
    fail(404,'Not found');
  }catch(e){if(e instanceof HttpError){if(e.status===413)res.setHeader('Connection','close');return json(res,{error:e.message},e.status);}console.error('Unhandled request error',e instanceof Error?e.name:'UnknownError');return json(res,{error:'サーバーエラー'},500);}
});
server.listen(Number(process.env.PORT||8080),process.env.HOST||'127.0.0.1',()=>console.log('Personal Workspace listening'));
for(const sig of ['SIGTERM','SIGINT'] as const)process.on(sig,()=>server.close(()=>{void db.close().finally(()=>process.exit(0));}));
