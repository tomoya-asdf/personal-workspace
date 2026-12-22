import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { IncomingMessage } from 'node:http';
import type { Queries } from '../database/connection.ts';
import type { Note } from '../shared/models.js';
import { body, cookie, fail, json, type RequestContext } from './http.ts';
import { clearAuthAttempts, limitAuthAttempts } from './auth-limits.ts';
import { hash, now } from './security.ts';

type Resource='notes'|'attachments';
type Protected={password_hash:string|null};
const derive=promisify(scrypt);
const unlocks=new Map<string,{verifier:string;expires:number}>();
const unlockDuration=60*60*1000;

function grantKey(req:IncomingMessage,resource:Resource,id:string){
  return hash(cookie(req,'ws_session'))+':'+resource+':'+id;
}

export function isLocked(verifier:string|null,resource:Resource,id:string,req?:IncomingMessage){
  if(!verifier)return false;
  const grant=req&&unlocks.get(grantKey(req,resource,id));
  return !grant||grant.verifier!==verifier||grant.expires<=Date.now();
}

export function requireUnlocked(verifier:string|null,resource:Resource,id:string,req?:IncomingMessage){
  if(isLocked(verifier,resource,id,req))fail(423,'パスワードでロックされています');
}

export async function noteAccess(db:Queries,id:string,req?:IncomingMessage,trashed=false){
  const [note]=await db.all<Protected>(`SELECT password_hash FROM notes WHERE id=? AND deleted_at IS ${trashed?'NOT ':''}NULL`,[id]);
  if(!note)fail(404,'ノートがありません');
  requireUnlocked(note.password_hash,'notes',id,req);
}

export function visibleNote<T extends Note & Protected>({password_hash,...note}:T,req?:IncomingMessage){
  const locked=isLocked(password_hash,'notes',note.id,req);
  return {...note,password_protected:!!password_hash,locked,...(locked?{content:'',tags:'',task_id:null,kiosk:0 as const}: {})};
}

function passwordValue(value:unknown){
  if(typeof value!=='string'||value.length<8||value.length>256)fail(400,'パスワードは8〜256文字で入力してください');
  return value;
}

async function passwordHash(password:string){
  const salt=randomBytes(16).toString('hex');
  return salt+':'+(await derive(password,salt,32) as Buffer).toString('hex');
}

async function matches(password:string,verifier:string){
  const [salt,digest]=verifier.split(':');
  return timingSafeEqual(await derive(password,salt,32) as Buffer,Buffer.from(digest,'hex'));
}

export async function recordLockRoutes(context:RequestContext){
  const {db,req,res,p,m}=context;
  const match=p.match(/^\/api\/(notes|attachments)\/([a-f0-9-]+)\/(lock|unlock|access)$/);
  if(!match)return;
  const [,target,id,action]=match;
  const resource=target as Resource;
  const read=async(tx:Queries)=>{
    if(resource==='notes')return (await tx.all<Protected>('SELECT password_hash FROM notes WHERE id=?',[id]))[0];
    const [row]=await tx.all<Protected & {note_id:string}>(`SELECT a.password_hash,a.note_id FROM attachments a
      JOIN notes n ON n.id=a.note_id WHERE a.id=? AND a.complete=1 AND n.deleted_at IS NULL`,[id]);
    if(row)await noteAccess(tx,row.note_id,req);
    return row;
  };
  const row=await read(db);
  if(!row)fail(404,'データがありません');
  if(action==='access'&&m==='GET')return json(res,{password_protected:!!row.password_hash,locked:isLocked(row.password_hash,resource,id,req)});
  if(action==='unlock'&&m==='POST'){
    if(!row.password_hash)return json(res,{ok:true});
    await limitAuthAttempts(context,'record-lock');
    const password=passwordValue((await body(req)).password);
    if(!await matches(password,row.password_hash))fail(401,'パスワードが違います');
    await clearAuthAttempts(context,'record-lock');
    for(const [key,grant] of unlocks)if(grant.expires<=Date.now())unlocks.delete(key);
    unlocks.set(grantKey(req,resource,id),{verifier:row.password_hash,expires:Date.now()+unlockDuration});
    return json(res,{ok:true});
  }
  if(action==='lock'&&m==='POST'){
    const input=await body(req);
    if(input.password===undefined){
      unlocks.delete(grantKey(req,resource,id));
      return json(res,{ok:true});
    }
    requireUnlocked(row.password_hash,resource,id,req);
    const verifier=input.password===null?null:await passwordHash(passwordValue(input.password));
    await db.transaction(async tx=>{
      const current=await read(tx);
      if(!current)fail(404,'データがありません');
      if(current.password_hash!==row.password_hash)fail(409,'ロック設定が変更されました');
      if(resource==='notes')await tx.run('UPDATE notes SET password_hash=?,kiosk=0,updated_at=? WHERE id=?',[verifier,now(),id]);
      else await tx.run('UPDATE attachments SET password_hash=? WHERE id=?',[verifier,id]);
    });
    unlocks.delete(grantKey(req,resource,id));
    return json(res,{ok:true});
  }
}
