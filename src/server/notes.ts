import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Attachment, NoteRevision, TrashedNote } from '../shared/models.js';
import { body, fail, json, type RequestContext } from './http.ts';
import { chunkBytes, maxAttachmentBytes, readChunk, storeChunk } from './attachment-storage.ts';
import { attachmentUploads } from './attachment-uploads.ts';
import { isLocked, noteAccess, requireUnlocked, visibleNote } from './record-locks.ts';
import { now } from './security.ts';
import { integer, text } from './validation.ts';

type StoredAttachment=Attachment & {password_hash:string|null};
const inlineImageTypes=new Set(['image/png','image/jpeg','image/gif','image/webp']);
const attachmentFields='id,note_id,filename,relative_path,mime,size_bytes,created_at,password_hash';

function attachmentMime(data:Buffer){
  if(data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(data.subarray(0,3).equals(Buffer.from([255,216,255])))return 'image/jpeg';
  if(['GIF87a','GIF89a'].includes(data.subarray(0,6).toString()))return 'image/gif';
  if(data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP')return 'image/webp';
  return 'application/octet-stream';
}

function validName(name:string){
  return !!name&&name!=='.'&&name!=='..'&&!/[\x00-\x1f\x7f/\\]/.test(name);
}

async function uploadAttachment({db,req,res,url}:RequestContext,id:string){
  const filename=text(url.searchParams.get('filename'),255,true);
  const relativePath=text(url.searchParams.get('path'),2048);
  if(!validName(filename)||relativePath&&(!relativePath.split('/').every(validName)||relativePath.split('/').at(-1)!==filename))fail(400,'ファイル名またはパスが無効です');
  if(Number(req.headers['content-length'])>maxAttachmentBytes){req.resume();fail(413,'添付は5 GBまでです');}
  const aid=randomUUID();
  await db.transaction(async tx=>{
    await noteAccess(tx,id,req);
    await tx.run('INSERT INTO attachments (id,note_id,filename,relative_path,mime,size_bytes,created_at,complete) VALUES (?,?,?,?,?,?,?,0)',
      [aid,id,filename,relativePath,'application/octet-stream',0,now()]);
  });
  let size=0,index=0,used=0,mime='application/octet-stream';
  const buffer=Buffer.allocUnsafe(chunkBytes);
  const flush=async()=>{
    if(!index)mime=attachmentMime(buffer.subarray(0,used));
    await storeChunk(db,aid,index++,buffer.subarray(0,used));
    used=0;
  };
  try{
    for await(const part of req.iterator({destroyOnReturn:false})){
      const data=Buffer.from(part);
      size+=data.length;
      if(size>maxAttachmentBytes){req.pause();fail(413,'添付は5 GBまでです');}
      for(let offset=0;offset<data.length;){
        const copied=data.copy(buffer,used,offset,offset+chunkBytes-used);
        used+=copied;
        offset+=copied;
        if(used===chunkBytes)await flush();
      }
    }
    if(used)await flush();
    await db.transaction(async tx=>{
      await noteAccess(tx,id,req);
      if(!await tx.run('UPDATE attachments SET mime=?,size_bytes=?,complete=1 WHERE id=?',[mime,size,aid]))fail(404,'添付がありません');
    });
  }catch(error){
    await db.run('DELETE FROM attachments WHERE id=? AND complete=0',[aid]);
    throw error;
  }
  return json(res,{id:aid,filename,relative_path:relativePath,mime,size_bytes:size,url:'/api/attachments/'+aid},201);
}

async function downloadAttachment({db,req,res,url}:RequestContext,id:string){
  const [a]=await db.all<StoredAttachment>('SELECT '+attachmentFields+' FROM attachments WHERE id=? AND complete=1',[id]);
  if(!a)fail(404,'添付がありません');
  await noteAccess(db,a.note_id,req);
  requireUnlocked(a.password_hash,'attachments',id,req);
  const size=Number(a.size_bytes);
  const first=size?await readPart(0):Buffer.alloc(0);
  const inline=inlineImageTypes.has(a.mime)&&a.mime===attachmentMime(first)&&url.searchParams.get('download')!=='1';
  res.writeHead(200,{'Content-Type':inline?a.mime:'application/octet-stream','Content-Length':size,
    'Content-Disposition':(inline?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(a.filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16)),
    'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; sandbox"});
  for(let index=0;index<Math.ceil(size/chunkBytes);index++){
    if(res.destroyed)return res;
    const data=index?await readPart(index):first;
    if(!res.write(data)){
      const controller=new AbortController();
      try{await Promise.race([once(res,'drain',{signal:controller.signal}),once(res,'close',{signal:controller.signal})]);}
      finally{controller.abort();}
    }
  }
  return res.end();

  async function readPart(index:number){
    const [chunk]=await db.all<{data:Uint8Array}>('SELECT data FROM attachment_chunks WHERE attachment_id=? AND chunk_index=?',[id,index]);
    if(!chunk)throw Error('Missing attachment chunk');
    const data=await readChunk(id,index,chunk.data);
    if(data.length!==Math.min(chunkBytes,size-index*chunkBytes))throw Error('Invalid attachment chunk size');
    return data;
  }
}

export async function notes(context:RequestContext){
  const uploaded=await attachmentUploads(context,attachmentMime);
  if(uploaded!==undefined)return uploaded;
  const {db,req,res,p,m}=context;
  if(p==='/api/notes/trash'&&m==='GET'){
    const rows=await db.all<TrashedNote & {password_hash:string|null}>('SELECT * FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC,id');
    return json(res,rows.map(row=>visibleNote(row,req)));
  }
  const trash=p.match(/^\/api\/notes\/([a-f0-9-]+)\/(restore|trash)$/);
  if(trash){
    const [,id,action]=trash;
    if(action==='restore'&&m==='POST'||action==='trash'&&m==='DELETE'){
      await db.transaction(async tx=>{
        await noteAccess(tx,id,req,true);
        await tx.run(action==='restore'?'UPDATE notes SET deleted_at=NULL WHERE id=?':'DELETE FROM notes WHERE id=?',[id]);
      });
      return json(res,{ok:true});
    }
  }
  const extra=p.match(/^\/api\/notes\/([a-f0-9-]+)\/(revisions|attachments)(?:\/([a-f0-9-]+))?$/);
  if(extra){
    const [,id,kind,sub]=extra;
    await noteAccess(db,id,req);
    if(kind==='revisions'&&m==='GET'&&!sub)return json(res,await db.all('SELECT * FROM note_revisions WHERE note_id=? ORDER BY version DESC',[id]));
    if(kind==='revisions'&&m==='POST'&&sub){
      const b=await body(req),version=integer(b.version,1,2147483646);
      await db.transaction(async tx=>{
        await noteAccess(tx,id,req);
        const [old]=await tx.all<NoteRevision>('SELECT * FROM note_revisions WHERE note_id=? AND version=?',[id,integer(sub,1,2147483646)]);
        if(!old)fail(404,'履歴がありません');
        if(!await tx.run('UPDATE notes SET title=?,content=?,folder=?,tags=?,pinned=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND deleted_at IS NULL',
          [old.title,old.content,old.folder,old.tags,old.pinned,now(),id,version]))fail(409,'ノートが変更されています');
      });
      return json(res,{ok:true});
    }
    if(kind==='attachments'&&m==='GET'&&!sub){
      const rows=await db.all<StoredAttachment>('SELECT '+attachmentFields+' FROM attachments WHERE note_id=? AND complete=1 ORDER BY created_at,id',[id]);
      return json(res,rows.map(({password_hash,...a})=>({...a,size_bytes:Number(a.size_bytes),password_protected:!!password_hash,locked:isLocked(password_hash,'attachments',a.id,req)})));
    }
    if(kind==='attachments'&&m==='POST'&&!sub)return uploadAttachment(context,id);
    if(kind==='attachments'&&m==='DELETE'&&sub){
      await db.transaction(async tx=>{
        await noteAccess(tx,id,req);
        const [row]=await tx.all<{password_hash:string|null}>('SELECT password_hash FROM attachments WHERE note_id=? AND id=? AND complete=1',[id,sub]);
        if(!row)fail(404,'添付がありません');
        requireUnlocked(row.password_hash,'attachments',sub,req);
        await tx.run('DELETE FROM attachments WHERE id=?',[sub]);
      });
      return json(res,{ok:true});
    }
  }
  const attachment=p.match(/^\/api\/attachments\/([a-f0-9-]+)$/);
  if(attachment&&m==='GET')return downloadAttachment(context,attachment[1]);
}
