import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { backup, DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { openDb } from '../src/db.ts';
import { version } from '../src/version.ts';
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function fetchFixture(url,options){
  // The fixture kills and restarts the process on the same port, which invalidates pooled sockets.
  const headers=new Headers(options?.headers);
  headers.set('Connection','close');
  try{return await fetch(url,{...options,headers});}
  catch(error){throw new Error('Request failed: '+new URL(url).pathname,{cause:error});}
}
test('CRUD, validation, timer, kiosk access, persistence and exports',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'workspace-'));const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const port=s.address().port;await new Promise(r=>s.close(r));
  const postgres=process.env.WORKSPACE_TEST_POSTGRES==='1';
  const driver=postgres?'postgres':'sqlite';
  const sqlitePath=join(dir,'test.db');
  let currentPath=sqlitePath;
  const schema='workspace_test_'+randomUUID().replaceAll('-','');
  let scope;
  if(postgres){
    const {Pool}=await import('pg');
    scope=new Pool();
    await scope.query('CREATE SCHEMA '+schema);
    process.env.PGOPTIONS='-c search_path='+schema;
  }
  process.env.DB_DRIVER=driver;
  process.env.SQLITE_PATH=sqlitePath;
  let proc; const base=`http://127.0.0.1:${port}`;
  async function start(){proc=spawn(process.execPath,['--experimental-strip-types','src/server.ts'],{env:{...process.env,DB_DRIVER:driver,SQLITE_PATH:currentPath,APP_PASSWORD:'test-secret',PORT:String(port),HOST:'127.0.0.1',COOKIE_SECURE:'false'},stdio:['ignore','ignore','inherit']});for(let i=0;i<80;i++){try{if((await fetchFixture(base+'/health')).ok)return;}catch{}await delay(100);}throw Error('server did not start');}
  async function stop(){if(proc&&proc.exitCode===null){proc.kill('SIGTERM');await once(proc,'exit');}}
  let admin='',kiosk=''; async function req(path,method='GET',data,auth=admin,expect=200,header=true){const r=await fetchFixture(base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(header?{'X-Workspace':'1'}:{}),...(auth?{cookie:auth}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});const j=await r.json();assert.equal(r.status,expect,JSON.stringify(j));return {j,c:r.headers.get('set-cookie')?.split(';')[0]};}
  const firstSchema=`CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, priority TEXT NOT NULL, due_date TEXT, estimate_minutes INTEGER NOT NULL DEFAULT 0, category TEXT NOT NULL DEFAULT '', kiosk INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL); CREATE TABLE events (id TEXT PRIMARY KEY,title TEXT NOT NULL,start_at TEXT NOT NULL,end_at TEXT NOT NULL,all_day INTEGER NOT NULL DEFAULT 0,color TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,kiosk INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL); INSERT INTO events(id,title,start_at,end_at,all_day,color,created_at,updated_at) VALUES ('abcdef00','旧版予定','2026-11-01','2026-11-02',1,'blue','2026-11-01','2026-11-01');
    CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL, pinned INTEGER NOT NULL DEFAULT 0, kiosk INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    INSERT INTO notes(id,title,content,created_at,updated_at) VALUES ('abcdef01','旧版ノート','旧版本文','2026-11-01','2026-11-01');`;
  try{const legacy=await openDb();
    try{for(const sql of firstSchema.split(';').filter(part=>part.trim()))await legacy.run(sql);}finally{await legacy.close();}
    await start();
    const health=await fetchFixture(base+'/health');assert.deepEqual(await health.json(),{ok:true,version});
    assert.match((await fetchFixture(base+'/kiosk')).headers.get('content-security-policy'),/img-src data:;/);await req('/state','GET',undefined,'',401);await req('/login','POST',{password:'wrong'},'',401);await req('/login','POST',{password:'test-secret'},'',403,false);admin=(await req('/login','POST',{password:'test-secret'},'')).c;const migrated=(await req('/state')).j.events.find(e=>e.id==='abcdef00');assert.equal(migrated.title,'旧版予定');assert.equal(migrated.repeat_rule,'none');assert.equal(migrated.category,'');await req('/events/abcdef00','DELETE');
    const legacyNote=(await req('/state')).j.notes.find(n=>n.id==='abcdef01');
    assert.equal(legacyNote.content,'旧版本文');
    assert.equal(legacyNote.version,1);
    await req('/notes/abcdef01','DELETE');
    const t={title:'テスト作業',status:'todo',priority:'high',due_date:'2026-12-01',estimate_minutes:25,category:'公開カテゴリ',kiosk:true};const tid=(await req('/tasks','POST',t,admin,201)).j.id;await req('/tasks','POST',{title:'',status:'todo'},admin,400);await req('/tasks','POST',{title:'bad date',due_date:'2026-02-30'},admin,400);await req('/tasks/'+tid,'PUT',{...t,status:'doing'});
    const event={title:'予定',all_day:true,start_at:'2026-11-29',end_at:'2026-11-30',task_id:tid,category:'公開カテゴリ',kiosk:true};const eid=(await req('/events','POST',event,admin,201)).j.id;await req('/events','POST',{...event,end_at:event.start_at},admin,400);const privateId=(await req('/events','POST',{...event,title:'秘密',category:'非公開カテゴリ',kiosk:false},admin,201)).j.id;
    const note={title:'技術ノート',content:'# 見出し\n<script>alert(1)</script>',task_id:tid,kiosk:true,pinned:true};const nid=(await req('/notes','POST',note,admin,201)).j.id;await req('/notes/'+nid,'PUT',{...note,version:1,content:'更新'});await req('/notes/'+nid,'PUT',{...note,version:1},admin,409);
    let timer=(await req('/timer/start','POST',{task_id:tid,minutes:1})).j;await req('/timer/start','POST',{minutes:1},admin,409);await req('/timer/action','POST',{id:timer.id,action:'pause'});await req('/timer/action','POST',{id:timer.id,action:'resume'});await req('/timer/action','POST',{id:timer.id,action:'stop'});
    const auto=(await req('/timer/start','POST',{minutes:1})).j;const sim=await openDb();try{await sim.run('UPDATE timer_sessions SET segment_started_at=? WHERE id=?',[new Date(Date.now()-61000).toISOString(),auto.id]);}finally{await sim.close();}const completed=(await req('/state')).j;assert.equal(completed.timer,null);assert.equal(completed.history.find(h=>h.id===auto.id).status,'completed');assert.equal(completed.history.find(h=>h.id===auto.id).elapsed_seconds,60);
    const d=(await req('/devices','POST',{name:'画面'},admin,201)).j;kiosk=(await req('/kiosk/pair','POST',{code:d.code},'')).c;await req('/kiosk/pair','POST',{code:d.code},'',400);await req('/state','GET',undefined,kiosk,401);await req('/tasks','POST',t,kiosk,401);const ks=(await req('/kiosk/state','GET',undefined,kiosk)).j;assert.deepEqual(ks.events.map(e=>e.id),[eid]);assert.equal(ks.notes[0].content,'更新');assert.equal(ks.tasks[0].id,tid);assert.equal(ks.events[0].category,'公開カテゴリ');assert.equal(ks.tasks[0].category,'公開カテゴリ');assert.ok(!JSON.stringify(ks).includes('非公開カテゴリ'));await req('/devices/'+d.id,'DELETE');await req('/kiosk/state','GET',undefined,kiosk,401);
    // New features: transactional snapshots, attachment access, recurring series validation.
    const revisions=(await req('/notes/'+nid+'/revisions')).j;assert.equal(revisions.length,1);assert.equal(revisions[0].version,1);assert.equal(revisions[0].content,note.content);
    await req('/notes/'+nid+'/revisions/1','POST',{version:1},admin,409);
    await req('/notes/'+nid+'/revisions/1','POST',{version:2});let restored=(await req('/state')).j.notes[0];assert.equal(restored.version,3);assert.equal(restored.content,note.content);assert.equal(restored.kiosk,1);
    const raw=Buffer.from('sample file');const upload=await fetchFixture(base+'/api/notes/'+nid+'/attachments?filename='+encodeURIComponent('資料.txt'),{method:'POST',headers:{cookie:admin,'X-Workspace':'1','Content-Type':'application/octet-stream'},body:raw});assert.equal(upload.status,201);const attachment=await upload.json();assert.equal(attachment.mime,'application/octet-stream');assert.equal((await req('/notes/'+nid+'/attachments')).j.length,1);const download=await fetchFixture(base+attachment.url,{headers:{cookie:admin}});assert.equal(download.status,200);assert.match(download.headers.get('content-disposition'),/^attachment/);assert.deepEqual(Buffer.from(await download.arrayBuffer()),raw);assert.equal((await fetchFixture(base+attachment.url,{headers:{cookie:kiosk}})).status,401);
    const invalid=await fetchFixture(base+'/api/notes/'+nid+'/attachments?filename=..%2Ffile',{method:'POST',headers:{cookie:admin,'X-Workspace':'1'},body:raw});assert.equal(invalid.status,400);
    // Verify that the server rejects the declared size before the client uploads it.
    const oversize=await new Promise((resolve,reject)=>{
      const upload=httpRequest(base+'/api/notes/'+nid+'/attachments?filename=large',{
        method:'POST',
        headers:{cookie:admin,'X-Workspace':'1','Content-Length':10*1024*1024+1},
      },response=>{
        response.once('error',reject);
        response.once('end',()=>resolve(response.statusCode));
        response.resume();
      });
      upload.once('error',reject);
      upload.setTimeout(5000,()=>upload.destroy(new Error('Attachment size check timed out')));
      upload.end();
    });
    assert.equal(oversize,413);
    const {category:omitCategory,...legacyEvent}=event;assert.equal(omitCategory,'公開カテゴリ');
    await req('/events/'+eid,'PUT',{...legacyEvent,repeat_rule:'weekly',repeat_until:'2026-12-31'});
    await req('/events/'+eid,'PUT',{...event,category:'x'.repeat(101)},admin,400);await req('/events/'+eid,'PUT',{...event,repeat_rule:'daily',repeat_until:'2026-11-28'},admin,400);
    const watch=(await req('/watch')).j;assert.equal(watch.events.find(e=>e.id===eid).repeat_rule,'weekly');assert.equal(watch.notes,undefined);await req('/watch','GET',undefined,kiosk,401);
    const ex=(await req('/export')).j;assert.equal(ex.events.length,2);assert.equal(ex.timer_sessions[0].task_id,tid);await stop();if(!postgres){currentPath=join(dir,'restored.db');const source=new DatabaseSync(sqlitePath,{readOnly:true});try{await backup(source,currentPath);}finally{source.close();}}await start();const persisted=(await req('/state')).j;assert.equal(persisted.notes[0].version,3);assert.equal(persisted.events.find(e=>e.id===eid).repeat_rule,'weekly');assert.equal(persisted.events.find(e=>e.id===eid).category,'公開カテゴリ');assert.equal((await req('/notes/'+nid+'/attachments')).j[0].id,attachment.id);assert.equal((await req('/notes/'+nid+'/revisions')).j.length,2);assert.equal(persisted.tasks[0].status,'doing');assert.equal(persisted.history.find(h=>h.id===timer.id).status,'stopped');await req('/tasks/'+tid,'DELETE');const after=(await req('/state')).j;assert.equal(after.events.find(e=>e.id===eid).task_id,null);assert.equal(after.history.find(h=>h.id===timer.id).task_title,'テスト作業');await req('/events/'+privateId,'DELETE');await req('/notes/'+nid,'DELETE');assert.equal((await fetchFixture(base+attachment.url,{headers:{cookie:admin}})).status,404);await req('/logout','POST',{});await req('/state','GET',undefined,admin,401);
    admin=(await req('/login','POST',{password:'test-secret'},'')).c;
    const nextDevice=(await req('/devices','POST',{name:'解除テスト'},admin,201)).j;
    const nextKiosk=(await req('/kiosk/pair','POST',{code:nextDevice.code},'')).c;
    await req('/kiosk/logout','POST',{},nextKiosk);
    await req('/kiosk/state','GET',undefined,nextKiosk,401);
    const codes=await Promise.all(Array.from({length:12},()=>fetchFixture(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json','X-Workspace':'1'},body:JSON.stringify({password:'wrong'})}).then(r=>r.status)));
    assert.equal(codes.filter(code=>code===401).length,10);
    assert.equal(codes.filter(code=>code===429).length,2);
  }finally{await stop();if(scope)await scope.end();await rm(dir,{recursive:true,force:true});}
});
