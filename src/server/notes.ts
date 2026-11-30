import type { RequestContext } from './http.ts';
import { body, fail, json } from './http.ts';
import { randomUUID } from 'node:crypto';
import type { Attachment, NoteRevision, TrashedNote } from '../shared/models.js';
import { readBody } from './http.ts';
import { now } from './security.ts';
import { integer, text } from './validation.ts';
const inlineImageTypes=new Set(['image/png','image/jpeg','image/gif','image/webp']);
function attachmentMime(data:Buffer){
  if(data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(data.subarray(0,3).equals(Buffer.from([255,216,255])))return 'image/jpeg';
  if(['GIF87a','GIF89a'].includes(data.subarray(0,6).toString()))return 'image/gif';
  if(data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP')return 'image/webp';
  return 'application/octet-stream';
}

export async function notes({db,req,res,url,p,m}:RequestContext) {

  if(p==='/api/notes/trash'&&m==='GET'){
    return json(res,await db.all<TrashedNote>('SELECT * FROM notes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC,id'));
  }
  const trash=p.match(/^\/api\/notes\/([a-f0-9-]+)\/(restore|trash)$/);
  if(trash){
    const [,id,action]=trash;
    if(action==='restore'&&m==='POST'){
      if(!await db.run('UPDATE notes SET deleted_at=NULL WHERE id=? AND deleted_at IS NOT NULL',[id]))fail(404,'ゴミ箱にノートがありません');
      return json(res,{ok:true});
    }
    if(action==='trash'&&m==='DELETE'){
      if(!await db.run('DELETE FROM notes WHERE id=? AND deleted_at IS NOT NULL',[id]))fail(404,'ゴミ箱にノートがありません');
      return json(res,{ok:true});
    }
  }
    const extra=p.match(/^\/api\/notes\/([a-f0-9-]+)\/(revisions|attachments)(?:\/([a-f0-9-]+))?$/);
    if(extra){const [,id,kind,sub]=extra;const [note]=await db.all('SELECT id FROM notes WHERE id=? AND deleted_at IS NULL',[id]);if(!note)fail(404,'ノートがありません');
      if(kind==='revisions'&&m==='GET'&&!sub)return json(res,await db.all('SELECT * FROM note_revisions WHERE note_id=? ORDER BY version DESC',[id]));
      if(kind==='revisions'&&m==='POST'&&sub){const b=await body(req),version=integer(b.version,1,2147483646),[old]=await db.all<NoteRevision>('SELECT * FROM note_revisions WHERE note_id=? AND version=?',[id,integer(sub,1,2147483646)]);if(!old)fail(404,'履歴がありません');const n=await db.run('UPDATE notes SET title=?,content=?,folder=?,tags=?,pinned=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND deleted_at IS NULL',[old.title,old.content,old.folder,old.tags,old.pinned,now(),id,version]);if(!n)fail(409,'ノートが変更されています');return json(res,{ok:true});}
      if(kind==='attachments'&&m==='GET'&&!sub)return json(res,await db.all('SELECT id,note_id,filename,mime,size_bytes,created_at FROM attachments WHERE note_id=? ORDER BY created_at',[id]));
      if(kind==='attachments'&&m==='POST'&&!sub){
        const filename=text(url.searchParams.get('filename'),200,true);
        if(/[\x00-\x1f\x7f/\\]/.test(filename))fail(400,'ファイル名が無効です');
        const data=await readBody(req,10*1024*1024,'添付は10 MiBまで');
        const size=data.length;
        if(!size)fail(400,'空ファイルは添付できません');
        const mime=attachmentMime(data);
        const aid=randomUUID();
        const inserted=await db.run(`INSERT INTO attachments (id,note_id,filename,mime,size_bytes,data_base64,created_at)
          SELECT ?,id,?,?,CAST(? AS INTEGER),?,? FROM notes WHERE id=? AND deleted_at IS NULL`,[aid,filename,mime,size,data.toString('base64'),now(),id]);
        if(!inserted)fail(404,'ノートがありません');
        return json(res,{id:aid,filename,mime,size_bytes:size,url:'/api/attachments/'+aid},201);
      }
      if(kind==='attachments'&&m==='DELETE'&&sub){
        const removed=await db.run('DELETE FROM attachments WHERE note_id=? AND id=? AND EXISTS (SELECT 1 FROM notes WHERE id=attachments.note_id AND deleted_at IS NULL)',[id,sub]);
        if(!removed)fail(404,'添付がありません');
        return json(res,{ok:true});
      }
    }
    const attachment=p.match(/^\/api\/attachments\/([a-f0-9-]+)$/);
    if(attachment&&m==='GET'){const [a]=await db.all<Attachment & {data_base64:string}>('SELECT attachments.* FROM attachments JOIN notes ON notes.id=attachments.note_id WHERE attachments.id=? AND notes.deleted_at IS NULL',[attachment[1]]);if(!a)fail(404,'添付がありません');const data=Buffer.from(a.data_base64,'base64');const inline=inlineImageTypes.has(a.mime)&&a.mime===attachmentMime(data)&&url.searchParams.get('download')!=='1';res.writeHead(200,{'Content-Type':inline?a.mime:'application/octet-stream','Content-Disposition':(inline?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(a.filename).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16)), 'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; sandbox"});return res.end(data);}

  return undefined;
}
