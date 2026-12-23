import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { openDb } from '../src/database/connection.ts';
import { addAttachmentUploads } from '../src/database/migrations/011-attachment-uploads.ts';
import { attachmentUploads, attachmentPartSize, cleanupAttachmentUploads } from '../src/server/attachment-uploads.ts';
import { chunkBytes, readChunk } from '../src/server/attachment-storage.ts';
import { HttpError, json } from '../src/server/http.ts';

process.env.DB_DRIVER='sqlite';
process.env.SQLITE_PATH=':memory:';
process.env.STORAGE_ENCRYPTION_KEY='1'.repeat(64);
const sha=data=>createHash('sha256').update(data).digest('hex');
const note='aa', other='bb';
async function setup(t){
  const db=await openDb();
  await db.run('CREATE TABLE notes (id TEXT PRIMARY KEY, password_hash TEXT, deleted_at TEXT)');
  await db.run('CREATE TABLE attachments (id TEXT PRIMARY KEY, note_id TEXT REFERENCES notes(id) ON DELETE CASCADE, filename TEXT, relative_path TEXT, mime TEXT, size_bytes BIGINT, created_at TEXT, complete INTEGER)');
  await db.run('CREATE TABLE attachment_chunks (attachment_id TEXT REFERENCES attachments(id) ON DELETE CASCADE,chunk_index INTEGER,data BLOB,PRIMARY KEY(attachment_id,chunk_index))');
  await addAttachmentUploads(db);
  await db.run('INSERT INTO notes (id) VALUES (?),(?)',[note,other]);
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost');
    try{await attachmentUploads({db,req,res,url,p:url.pathname,m:req.method},()=> 'application/octet-stream');}
    catch(e){json(res,{error:e.message},e instanceof HttpError?e.status:500);}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await db.close();});
  const root=`http://127.0.0.1:${server.address().port}/api/notes/`;
  const path=(id,noteId=note)=>`${root}${noteId}/attachment-uploads/${id}`;
  const call=async(url,method='GET',data)=>{
    const binary=Buffer.isBuffer(data);
    const r=await fetch(url,{method,headers:{'Content-Type':binary?'application/octet-stream':'application/json'},body:data===undefined?undefined:binary?data:JSON.stringify(data)});
    return {status:r.status,data:await r.json()};
  };
  const init=(id,size,filename='test.bin',relative_path='folder/test.bin')=>call(path(id),'POST',{filename,relative_path,size_bytes:size});
  const put=(id,index,data,digest=sha(data))=>call(path(id)+'/'+index+'?sha256='+digest,'PUT',data);
  return {db,path,call,init,put};
}
test('attachment size boundaries',()=>{
  const size=5_000_000_000,unit=10*chunkBytes;
  assert.equal(attachmentPartSize(size,unit,476),size-476*unit);
  assert.throws(()=>attachmentPartSize(size,unit,477));
  assert.throws(()=>attachmentPartSize(0,unit,0));
});
test('resume an empty legacy upload under a 1 MiB proxy limit without repartitioning received data',async t=>{
  const {db,path,call,init,put}=await setup(t);
  const id=randomUUID(),size=2*chunkBytes+7;
  const unit=Number(process.env.UPLOAD_CHUNK_MIB??1)*chunkBytes;
  assert.equal((await init(id,size)).data.chunk_bytes,unit);
  const legacy=10*chunkBytes;
  await db.run('UPDATE attachment_uploads SET transport_bytes=? WHERE id=?',[legacy,id]);
  const resumed=await init(id,size);
  assert.equal(resumed.data.chunk_bytes,Math.min(legacy,unit));
  for(let offset=0,index=0;offset<size;offset+=resumed.data.chunk_bytes,index++){
    const data=Buffer.alloc(Math.min(resumed.data.chunk_bytes,size-offset),index);
    assert.equal((await put(id,index,data)).status,200);
  }
  assert.equal((await call(path(id)+'/complete','POST',{})).data.size_bytes,size);

  const partial=randomUUID(),tail=Buffer.alloc(7,42);
  await init(partial,legacy+tail.length);
  await db.run('UPDATE attachment_uploads SET transport_bytes=? WHERE id=?',[legacy,partial]);
  assert.equal((await put(partial,1,tail)).status,200);
  const preserved=await init(partial,legacy+tail.length);
  assert.equal(preserved.data.chunk_bytes,legacy);
  assert.deepEqual(preserved.data.received,[{part_index:1,digest:sha(tail)}]);
});
test('out of order, duplicate, corruption, missing, lock, cancel, expiry and empty file',async t=>{
  const {db,path,call,init,put}=await setup(t),id=randomUUID();
  const probe=randomUUID(),config=await init(probe,0);
  const unit=config.data.chunk_bytes;await call(path(probe),'DELETE');
  const started=await init(id,unit+7);assert.equal(started.status,200);
  const first=Buffer.alloc(unit,12),last=Buffer.alloc(7,34);
  assert.equal((await put(id,1,last)).status,200);
  assert.equal((await put(id,1,last)).status,200);
  assert.equal((await put(id,1,Buffer.alloc(7,99))).status,409);
  assert.equal((await put(id,0,first,'0'.repeat(64))).status,400);
  assert.equal((await put(id,0,Buffer.alloc(2))).status,400);
  assert.equal((await call(path(id)+'/complete','POST',{})).status,409);
  assert.equal((await call(path(id,other))).status,404);
  assert.equal((await db.all('SELECT id FROM attachments WHERE complete=1')).length,0);
  await db.run('UPDATE notes SET password_hash=? WHERE id=?',['locked',note]);
  assert.equal((await put(id,0,first)).status,423);
  await db.run('UPDATE notes SET password_hash=NULL WHERE id=?',[note]);
  assert.deepEqual((await init(id,unit+7)).data.received,[{part_index:1,digest:sha(last)}]);
  assert.equal((await put(id,0,first)).status,200);
  const result=await call(path(id)+'/complete','POST',{});assert.equal(result.status,200);assert.equal(result.data.size_bytes,unit+7);
  assert.deepEqual(await call(path(id)+'/complete','POST',{}),result);
  assert.equal((await call(path(id),'DELETE')).status,409);
  const stored=await db.all('SELECT chunk_index,data FROM attachment_chunks WHERE attachment_id=? ORDER BY chunk_index',[id]);
  for(const row of stored)assert.deepEqual(await readChunk(id,row.chunk_index,row.data),row.chunk_index===unit/chunkBytes?last:first.subarray(0,chunkBytes));
  const cancelled=randomUUID();assert.equal((await init(cancelled,1)).status,200);await put(cancelled,0,Buffer.from([1]));
  assert.equal((await call(path(cancelled),'DELETE')).status,200);
  assert.equal((await db.all('SELECT * FROM attachment_chunks WHERE attachment_id=?',[cancelled])).length,0);
  const stale=randomUUID();await init(stale,1);await put(stale,0,Buffer.from([2]));
  await db.run('UPDATE attachment_uploads SET updated_at=?',['2000-01-01T00:00:00.000Z']);
  await cleanupAttachmentUploads(db);
  assert.equal((await call(path(stale))).status,404);
  assert.equal((await db.all('SELECT * FROM attachments WHERE id=?',[id])).length,1);
  const empty=randomUUID();await init(empty,0);assert.equal((await call(path(empty)+'/complete','POST',{})).data.size_bytes,0);
  assert.equal((await init(randomUUID(),5_000_000_001)).status,413);
  const boundary=randomUUID(),b=await init(boundary,5_000_000_000);assert.equal(b.status,200);
  const idx=Math.ceil(5_000_000_000/b.data.chunk_bytes)-1;
  assert.equal((await put(boundary,idx,Buffer.alloc(5_000_000_000-idx*b.data.chunk_bytes))).status,200);
  assert.equal((await call(path(boundary)+'/complete','POST',{})).status,409);
});
test('aborted HTTP request leaves no receipt and resumes, parallel chunks',async t=>{
  const {path,call,init,put}=await setup(t),probe=randomUUID();
  const config=(await init(probe,0)).data;await call(path(probe),'DELETE');
  const id=randomUUID(),unit=config.chunk_bytes,block=Buffer.alloc(unit,23),tail=Buffer.from([9]);
  await init(id,unit+1);
  await new Promise(resolve=>{
    const req=httpRequest(path(id)+'/0?sha256='+sha(block),{method:'PUT',headers:{'Content-Type':'application/octet-stream','Content-Length':unit}});
    req.on('error',()=>resolve());req.on('close',resolve);
    req.write(block.subarray(0,4096));
    setTimeout(()=>req.destroy(),40);
  });
  assert.deepEqual((await call(path(id))).data.received,[]);
  await new Promise(resolve=>setTimeout(resolve,50));
  const results=config.concurrency>1?await Promise.all([put(id,1,tail),put(id,0,block)]):[await put(id,1,tail),await put(id,0,block)];
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  assert.equal((await call(path(id)+'/complete','POST',{})).data.size_bytes,unit+1);
});
test('large transfer over 100 MB, optional 5 GB',async t=>{
  const {db,path,call,init,put}=await setup(t),id=randomUUID();
  const size=process.env.UPLOAD_TEST_LARGE==='1'?5_000_000_000:110_000_001;
  const s=await init(id,size);assert.equal(s.status,200);
  const unit=s.data.chunk_bytes;
  const block=Buffer.alloc(unit,77);
  for(let i=0;i<Math.ceil(size/unit);i+=2){
    const indices=[i,i+1].filter(j=>j<Math.ceil(size/unit));
    for(const j of indices){const r=await put(id,j,block.subarray(0,Math.min(unit,size-j*unit)));assert.equal(r.status,200);}
    if(i===2)assert.equal((await call(path(id))).data.received.length,indices.at(-1)+1);
  }
  assert.equal((await call(path(id)+'/complete','POST',{})).data.size_bytes,size);
  const [row]=await db.all('SELECT data FROM attachment_chunks WHERE attachment_id=? AND chunk_index=?',[id,Math.ceil(size/chunkBytes)-1]);
  assert.equal((await readChunk(id,Math.ceil(size/chunkBytes)-1,row.data)).length,(size-1)%chunkBytes+1);
});
