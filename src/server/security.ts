import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { AttemptLimit, sessionHash } from '../request-security.ts';
import { body, cookie, fail, json, setCookie, type RequestContext } from './http.ts';
export const now=()=>new Date().toISOString();
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export const token=()=>randomBytes(32).toString('base64url');
export const addSeconds=(n:number)=>new Date(Date.now()+n*1000).toISOString();
const equal=(a:string,b:string)=>timingSafeEqual(Buffer.from(hash(a),'hex'),Buffer.from(hash(b),'hex'));

const loginAttempts=new AttemptLimit();
export async function isAdmin({db,req}:RequestContext,password:string){const s=cookie(req,'ws_session');return !!s&&(await db.all('SELECT token_hash FROM sessions WHERE token_hash=? AND expires_at>?',[sessionHash(s,password),now()])).length>0;}
export async function auth({db,req,res,p,m}:RequestContext,password:string){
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
