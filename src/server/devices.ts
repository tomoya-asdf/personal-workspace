import type { RequestContext } from './http.ts';
import { body, fail, json } from './http.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { AttemptLimit } from '../request-security.ts';
import { cookie, setCookie } from './http.ts';
import { now, hash, token, addSeconds } from './security.ts';
import { text } from './validation.ts';
const pairingAttempts=new AttemptLimit();
export async function kiosk({db,req,res,p,m}:RequestContext){
  const ip=req.socket.remoteAddress||'local';
    if(p==='/api/kiosk/pair'&&m==='POST'){const b=await body(req);if(!pairingAttempts.take(ip,20))fail(429,'登録の試行回数が多すぎます');const code=text(b.code,24,true).trim().toUpperCase();const s=token();const n=await db.run('UPDATE kiosk_devices SET token_hash=?,paired_at=?,last_seen_at=?,code_hash=NULL,code_expires_at=NULL WHERE code_hash=? AND code_expires_at>? AND revoked_at IS NULL',[hash(s),now(),now(),hash(code),now()]);if(!n)fail(400,'コードが無効または期限切れです');setCookie(res,'ws_kiosk',s,31536000);return json(res,{ok:true});}
    if(p==='/api/kiosk/state'&&m==='GET'){const s=cookie(req,'ws_kiosk');const [d]=s?await db.all<{id:string;name:string}>('SELECT id,name FROM kiosk_devices WHERE token_hash=? AND revoked_at IS NULL',[hash(s)]):[];if(!d)fail(401,'端末登録が必要です');await db.run('UPDATE kiosk_devices SET last_seen_at=? WHERE id=?',[now(),d.id]);return json(res,{device:d,events:await db.all('SELECT id,title,start_at,end_at,all_day,color,repeat_rule,repeat_until,category FROM events WHERE kiosk=1 ORDER BY start_at'),tasks:await db.all("SELECT id,title,status,priority,due_date,category FROM tasks WHERE kiosk=1 AND status<>'done' ORDER BY due_date"),notes:await db.all('SELECT id,title,content,folder FROM notes WHERE kiosk=1 AND deleted_at IS NULL ORDER BY pinned DESC,updated_at DESC LIMIT 20'),server_now:now()});}
    if(p==='/api/kiosk/logout'&&m==='POST'){const s=cookie(req,'ws_kiosk');if(s)await db.run('UPDATE kiosk_devices SET revoked_at=?,token_hash=NULL WHERE token_hash=?',[now(),hash(s)]);setCookie(res,'ws_kiosk','',0);return json(res,{ok:true});}

}
export async function devices({db,req,res,p,m}:RequestContext){
    if(p==='/api/devices'&&m==='GET')return json(res,await db.all('SELECT id,name,created_at,paired_at,last_seen_at,revoked_at,code_expires_at FROM kiosk_devices ORDER BY created_at DESC'));
    if(p==='/api/devices'&&m==='POST'){const b=await body(req),code=randomBytes(6).toString('hex').toUpperCase(),id=randomUUID(),expiry=addSeconds(600);await db.run('INSERT INTO kiosk_devices (id,name,code_hash,code_expires_at,created_at) VALUES (?,?,?,?,?)',[id,text(b.name,100,true),hash(code),expiry,now()]);return json(res,{id,code,expires_at:expiry},201);}
    const deviceMatch=p.match(/^\/api\/devices\/([a-f0-9-]+)$/);if(deviceMatch&&m==='DELETE'){await db.run('UPDATE kiosk_devices SET revoked_at=?,token_hash=NULL,code_hash=NULL WHERE id=?',[now(),deviceMatch[1]]);return json(res,{ok:true});}

}
