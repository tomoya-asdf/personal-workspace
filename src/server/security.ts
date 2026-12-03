import { randomBytes, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { clearAuthAttempts, limitAuthAttempts } from './auth-limits.ts';
import { body, cookie, fail, json, setCookie, type RequestContext } from './http.ts';
export const now=()=>new Date().toISOString();
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export const token=()=>randomBytes(32).toString('base64url');
export const addSeconds=(n:number)=>new Date(Date.now()+n*1000).toISOString();
const equal=(a:string,b:string)=>timingSafeEqual(Buffer.from(hash(a),'hex'),Buffer.from(hash(b),'hex'));
const sessionHash=(session:string,password:string)=>
  createHmac('sha256',password).update('workspace-session:').update(session).digest('hex');

const maxAge=14*24*60*60;
const idleAge=7*24*60*60;
const updateInterval=5*60;

export async function isAdmin({db,req}:RequestContext,password:string){
  const session=cookie(req,'ws_session');
  if(!/^[A-Za-z0-9_-]{43}$/.test(session))return false;
  const key=sessionHash(session,password);
  const current=now();
  const idle=addSeconds(-idleAge);
  const [row]=await db.all<{last_seen_at:string|null}>(`SELECT last_seen_at FROM sessions
    WHERE token_hash=? AND expires_at>? AND (last_seen_at IS NULL OR last_seen_at>?)`,[key,current,idle]);
  if(!row)return false;
  const refresh=addSeconds(-updateInterval);
  if(row.last_seen_at===null||row.last_seen_at<=refresh){
    const updated=await db.run(`UPDATE sessions SET last_seen_at=? WHERE token_hash=? AND expires_at>?
      AND (last_seen_at IS NULL OR (last_seen_at>? AND last_seen_at<=?))`,[current,key,current,idle,refresh]);
    if(!updated){
      return (await db.all('SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>? AND last_seen_at>?',[key,current,idle])).length>0;
    }
  }
  return true;
}

export async function auth(context:RequestContext,password:string){
  const {db,req,res,p,m}=context;
  if(p!=='/api/login'||m!=='POST')return;
  await limitAuthAttempts(context,'login');
  const input=await body(req);
  if(typeof input.password!=='string'||!equal(input.password,password))fail(401,'パスワードが違います');
  const session=token();
  const previous=cookie(req,'ws_session');
  await db.transaction(async tx=>{
    await tx.run('DELETE FROM sessions WHERE expires_at<=? OR last_seen_at<=?',[now(),addSeconds(-idleAge)]);
    if(previous)await tx.run('DELETE FROM sessions WHERE token_hash=?',[sessionHash(previous,password)]);
    await tx.run('INSERT INTO sessions (token_hash,expires_at,last_seen_at) VALUES (?,?,?)',
      [sessionHash(session,password),addSeconds(maxAge),now()]);
  });
  await clearAuthAttempts(context,'login');
  setCookie(res,'ws_session',session,maxAge);
  return json(res,{ok:true});
}
export async function logout({db,req,res,p,m}:RequestContext,password:string){
  if(p==='/api/logout'&&m==='POST'){
    const input=req.headers['content-type']?.split(';',1)[0].trim().toLowerCase()==='application/json'?await body(req):{};
    const endpoint=typeof input.push_endpoint==='string'&&input.push_endpoint.length<=2048?URL.parse(input.push_endpoint)?.href:undefined;
    await db.transaction(async tx=>{
      if(endpoint)await tx.run('DELETE FROM push_devices WHERE endpoint=?',[endpoint]);
      await tx.run('DELETE FROM sessions WHERE token_hash=?',[sessionHash(cookie(req,'ws_session'),password)]);
    });
    setCookie(res,'ws_session','',0);
    return json(res,{ok:true});
  }
}
