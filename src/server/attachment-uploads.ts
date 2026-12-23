import { createHash } from 'node:crypto';
import type { Db, Queries } from '../database/connection.ts';
import { chunkBytes, maxAttachmentBytes, storeChunk } from './attachment-storage.ts';
import { body, fail, json, readBody, type RequestContext } from './http.ts';
import { noteAccess } from './record-locks.ts';

const ttl=24*60*60*1000;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{64}$/;
function setting(name:string,def:number,min:number,max:number){
  const n=Number(process.env[name]??def);
  if(!Number.isInteger(n)||n<min||n>max)throw Error('Invalid '+name);
  return n;
}
const transportBytes=setting('UPLOAD_CHUNK_MIB',1,1,32)*chunkBytes;
const concurrency=setting('UPLOAD_CONCURRENCY',2,1,4);
const pendingLimit=setting('UPLOAD_MAX_PENDING_GB',10,5,100)*1_000_000_000;
const stamp=()=>new Date().toISOString();
const cutoff=()=>new Date(Date.now()-ttl).toISOString();
type Session={id:string;note_id:string;filename:string;relative_path:string;mime:string;size_bytes:number|string;complete:number;expected_bytes:number|string;transport_bytes:number;updated_at:string};
type Receipt={part_index:number;digest:string};
export function attachmentPartSize(total:number,unit:number,index:number){
  if(!Number.isSafeInteger(index)||index<0||index>=Math.ceil(total/unit))fail(400,'チャンク番号が無効です');
  return Math.min(unit,total-index*unit);
}
function filenameValue(v:unknown,max:number,empty=false){
  if(typeof v!=='string'||v.length>max||(!empty&&!v.trim()))fail(400,'ファイル名またはパスが無効です');
  return v;
}
function validName(name:string){return !!name&&name!=='.'&&name!=='..'&&!/[\x00-\x1f\x7f/\\]/.test(name);}
async function session(tx:Queries,note:string,id:string){
  return (await tx.all<Session>(`SELECT a.id,a.note_id,a.filename,a.relative_path,a.mime,a.size_bytes,a.complete,u.expected_bytes,u.transport_bytes,u.updated_at
    FROM attachment_uploads u JOIN attachments a ON a.id=u.id WHERE a.note_id=? AND u.id=?`,[note,id]))[0];
}
async function requireSession(tx:Queries,note:string,id:string,req:RequestContext['req']){
  await noteAccess(tx,note,req);
  const s=await session(tx,note,id);
  if(!s||s.updated_at<cutoff())fail(404,'アップロードが存在しないか、有効期限が切れました');
  return s;
}
function attachment(s:Session){return {id:s.id,filename:s.filename,relative_path:s.relative_path,mime:s.mime,size_bytes:Number(s.expected_bytes),url:'/api/attachments/'+s.id};}
async function state(tx:Queries,s:Session){
  const received=await tx.all<Receipt>('SELECT part_index,digest FROM attachment_upload_parts WHERE upload_id=? ORDER BY part_index',[s.id]);
  return {id:s.id,size_bytes:Number(s.expected_bytes),chunk_bytes:s.transport_bytes,concurrency,received,complete:!!s.complete,...(s.complete?{attachment:attachment(s)}:{})};
}
export async function cleanupAttachmentUploads(db:Db){
  await db.transaction(async tx=>{
    const expired=cutoff();
    await tx.run('DELETE FROM attachments WHERE complete=0 AND id IN (SELECT id FROM attachment_uploads WHERE updated_at<?)',[expired]);
    await tx.run('DELETE FROM attachment_uploads WHERE updated_at<?',[expired]);
    // Retain the old API's three-hour cleanup without touching resumable uploads.
    await tx.run('DELETE FROM attachments WHERE complete=0 AND created_at<? AND id NOT IN (SELECT id FROM attachment_uploads)',[new Date(Date.now()-3*60*60*1000).toISOString()]);
  });
}
let inFlight=0;
export async function attachmentUploads(context:RequestContext,detectMime:(data:Buffer)=>string){
  const {db,req,res,p,m,url}=context;
  const match=p.match(/^\/api\/notes\/([a-f0-9-]+)\/attachment-uploads\/([a-f0-9-]+)(?:\/(complete|\d+))?$/);
  if(!match)return;
  const [,note,id,action]=match;
  if(!uuid.test(id))fail(400,'アップロードIDが無効です');
  if(m==='POST'&&!action){
    const b=await body(req);
    const filename=filenameValue(b.filename,255),relativePath=filenameValue(b.relative_path??'',2048,true);
    if(!validName(filename)||relativePath&&(!relativePath.split('/').every(validName)||relativePath.split('/').at(-1)!==filename))fail(400,'ファイル名またはパスが無効です');
    const size=b.size_bytes;
    if(typeof size!=='number'||!Number.isSafeInteger(size)||size<0)fail(400,'ファイルサイズが無効です');
    if(size>maxAttachmentBytes)fail(413,'添付は5 GBまでです');
    return json(res,await db.transaction(async tx=>{
      await noteAccess(tx,note,req);
      const existing=await session(tx,note,id);
      if(existing){
        if(existing.filename!==filename||existing.relative_path!==relativePath||Number(existing.expected_bytes)!==size)fail(409,'アップロード情報が一致しません');
        if(existing.updated_at<cutoff())fail(404,'アップロードの有効期限が切れました');
        const resumed=await state(tx,existing);
        // A proxy may have rejected every PUT. Only change boundaries before the first receipt.
        if(!resumed.complete&&!resumed.received.length&&resumed.chunk_bytes>transportBytes){
          await tx.run('UPDATE attachment_uploads SET transport_bytes=? WHERE id=?',[transportBytes,id]);
          resumed.chunk_bytes=transportBytes;
        }
        return resumed;
      }
      if((await tx.all('SELECT id FROM attachments WHERE id=?',[id])).length)fail(409,'アップロードIDは使用済みです');
      const [pending]=await tx.all<{reserved:string|number;count:string|number}>('SELECT COALESCE(SUM(u.expected_bytes),0) AS reserved,COUNT(*) AS count FROM attachment_uploads u JOIN attachments a ON a.id=u.id WHERE a.complete=0');
      if(Number(pending.count)>=32||Number(pending.reserved)+size>pendingLimit)fail(429,'未完了の添付容量が上限に達しました。不要なアップロードを中止してください');
      const time=stamp();
      await tx.run('INSERT INTO attachments (id,note_id,filename,relative_path,mime,size_bytes,created_at,complete) VALUES (?,?,?,?,?,?,?,0)',[id,note,filename,relativePath,'application/octet-stream',0,time]);
      await tx.run('INSERT INTO attachment_uploads (id,expected_bytes,transport_bytes,updated_at) VALUES (?,?,?,?)',[id,size,transportBytes,time]);
      return state(tx,(await session(tx,note,id))!);
    }));
  }
  if(m==='GET'&&!action)return json(res,await db.transaction(async tx=>state(tx,await requireSession(tx,note,id,req))));
  if(m==='DELETE'&&!action){
    await db.transaction(async tx=>{
      await noteAccess(tx,note,req);
      const s=await session(tx,note,id);
      if(s?.complete)fail(409,'保存済みの添付は通常の削除操作を使用してください');
      if(s)await tx.run('DELETE FROM attachments WHERE id=? AND complete=0',[id]);
    });
    return json(res,{ok:true});
  }
  if(m==='PUT'&&action&&action!=='complete'){
    const index=Number(action),digest=url.searchParams.get('sha256')??'';
    if(!sha.test(digest))fail(400,'SHA-256が無効です');
    if(req.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/octet-stream')fail(415,'バイナリデータが必要です');
    const s=await requireSession(db,note,id,req);
    const size=attachmentPartSize(Number(s.expected_bytes),s.transport_bytes,index);
    if(inFlight>=concurrency)fail(429,'同時送信数が上限に達しました');
    inFlight++;
    try{
      const data=await readBody(req,size,'チャンクの容量が上限を超えています');
      if(data.length!==size||createHash('sha256').update(data).digest('hex')!==digest)fail(400,'チャンクの長さまたはSHA-256が一致しません');
      await db.transaction(async tx=>{
        const current=await requireSession(tx,note,id,req);
        if(current.transport_bytes!==s.transport_bytes)fail(409,'チャンクサイズが変わりました。再開してください');
        const [old]=await tx.all<Receipt>('SELECT part_index,digest FROM attachment_upload_parts WHERE upload_id=? AND part_index=?',[id,index]);
        if(old){if(old.digest!==digest)fail(409,'同じチャンク番号に異なるデータがあります');return;}
        if(current.complete)fail(409,'すでに保存済みです');
        // All encrypted subchunks and the receipt commit atomically.
        const first=index*current.transport_bytes/chunkBytes;
        for(let offset=0;offset<data.length;offset+=chunkBytes)await storeChunk(tx,id,first+offset/chunkBytes,data.subarray(offset,offset+chunkBytes));
        await tx.run('INSERT INTO attachment_upload_parts (upload_id,part_index,digest) VALUES (?,?,?)',[id,index,digest]);
        if(index===0)await tx.run('UPDATE attachments SET mime=? WHERE id=?',[detectMime(data),id]);
        await tx.run('UPDATE attachment_uploads SET updated_at=? WHERE id=?',[stamp(),id]);
      });
      return json(res,{ok:true});
    }finally{inFlight--;}
  }
  if(m==='POST'&&action==='complete'){
    return json(res,await db.transaction(async tx=>{
      const s=await requireSession(tx,note,id,req);
      if(s.complete)return attachment(s);
      const size=Number(s.expected_bytes),count=Math.ceil(size/s.transport_bytes);
      const parts=await tx.all<Receipt>('SELECT part_index,digest FROM attachment_upload_parts WHERE upload_id=? ORDER BY part_index',[id]);
      if(parts.length!==count||parts.some((part,i)=>part.part_index!==i||!sha.test(part.digest)))fail(409,'未受信または不正なチャンクがあります');
      const [stored]=await tx.all<{count:number|string;min:number|null;max:number|null}>('SELECT COUNT(*) AS count,MIN(chunk_index) AS min,MAX(chunk_index) AS max FROM attachment_chunks WHERE attachment_id=?',[id]);
      const expected=Math.ceil(size/chunkBytes);
      if(Number(stored.count)!==expected||(expected>0&&(Number(stored.min)!==0||Number(stored.max)!==expected-1)))fail(409,'保存チャンクの整合性が確認できません');
      await tx.run('UPDATE attachments SET size_bytes=?,complete=1 WHERE id=? AND complete=0',[size,id]);
      await tx.run('UPDATE attachment_uploads SET updated_at=? WHERE id=?',[stamp(),id]);
      return attachment(s);
    }));
  }
}
