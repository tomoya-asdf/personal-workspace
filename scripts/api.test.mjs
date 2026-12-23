import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { createECDH, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { generateVapidKeys } from './generate-vapid.mjs';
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
  async function start(settings={}){proc=spawn(process.execPath,['--experimental-strip-types','src/server.ts'],{env:{...process.env,DB_DRIVER:driver,SQLITE_PATH:currentPath,APP_PASSWORD:'test-secret',PORT:String(port),HOST:'127.0.0.1',COOKIE_SECURE:'false',APP_ORIGIN:base,BACKUP_INTERVAL_HOURS:'0',BACKUP_REMOTE_ENABLED:'false',BACKUP_REMOTE:'',BACKUP_RCLONE_CONFIG:'',...settings},stdio:['ignore','ignore','inherit']});for(let i=0;i<80;i++){try{if((await fetchFixture(base+'/health')).ok)return;}catch{}await delay(100);}throw Error('server did not start');}
  async function stop(){if(proc&&proc.exitCode===null){proc.kill('SIGTERM');await once(proc,'exit');}}
  let admin='',kiosk=''; async function req(path,method='GET',data,auth=admin,expect=200,header=true){const r=await fetchFixture(base+'/api'+path,{method,headers:{'Content-Type':'application/json',...(header?{'X-Workspace':'1'}:{}),...(auth?{cookie:auth}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});const j=await r.json();assert.equal(r.status,expect,JSON.stringify(j));return {j,c:r.headers.get('set-cookie')?.split(';')[0]};}
  const firstSchema=`CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, priority TEXT NOT NULL, due_date TEXT, estimate_minutes INTEGER NOT NULL DEFAULT 0, category TEXT NOT NULL DEFAULT '', kiosk INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL); CREATE TABLE events (id TEXT PRIMARY KEY,title TEXT NOT NULL,start_at TEXT NOT NULL,end_at TEXT NOT NULL,all_day INTEGER NOT NULL DEFAULT 0,color TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,kiosk INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL); INSERT INTO events(id,title,start_at,end_at,all_day,color,created_at,updated_at) VALUES ('abcdef00','旧版予定','2026-11-01','2026-11-02',1,'blue','2026-11-01','2026-11-01');
    CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL, pinned INTEGER NOT NULL DEFAULT 0, kiosk INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    INSERT INTO notes(id,title,content,created_at,updated_at) VALUES ('abcdef01','旧版ノート','旧版本文','2026-11-01','2026-11-01');`;
  try{const legacy=await openDb();
    try{
      for(const sql of firstSchema.split(';').filter(part=>part.trim()))await legacy.run(sql);
      await legacy.run('CREATE TABLE attachments (id TEXT PRIMARY KEY, note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, filename TEXT NOT NULL, mime TEXT NOT NULL, size_bytes INTEGER NOT NULL, data_base64 TEXT NOT NULL, created_at TEXT NOT NULL)');
      await legacy.run('INSERT INTO attachments VALUES (?,?,?,?,?,?,?)',['abcdef02','abcdef01','old.txt','application/octet-stream',3,Buffer.from('old').toString('base64'),'2026-11-01']);
    }finally{await legacy.close();}
    await start();
    const health=await fetchFixture(base+'/health');assert.deepEqual(await health.json(),{ok:true,version});
    const spec=await (await fetchFixture(base+'/openapi.json')).json();
    assert.equal(spec.openapi,'3.1.1');
    assert.equal(spec.info.version,version);
    assert.deepEqual(spec.paths['/api/search'].get.security,[{adminSession:[]}]);
    assert.deepEqual(spec.paths['/api/goals'].post.security,[{adminSession:[],mutationHeader:[]}]);
    assert.equal((await fetchFixture(base+'/window=notes-viewonly?note=abcdef01')).status,200);
    assert.deepEqual(spec.paths['/api/timer/action'].post.security,[{adminSession:[],mutationHeader:[]}]);
    assert.equal(spec.paths['/api/notifications/devices/{id}/test'].post.responses[202].description,'Accepted');
    const foreignOrigin=await fetchFixture(base+'/api/login',{method:'POST',headers:{
      'Content-Type':'application/json','X-Workspace':'1',Origin:'https://different.example',
    },body:JSON.stringify({password:'test-secret'})});
    assert.equal(foreignOrigin.status,403);
    const token=randomBytes(32).toString('base64url');
    const key=createHmac('sha256','test-secret').update('workspace-session:').update(token).digest('hex');
    const sessions=await openDb();
    try{
      await sessions.run('INSERT INTO sessions (token_hash,expires_at) VALUES (?,?)',
        [key,new Date(Date.now()+86400_000).toISOString()]);
      await req('/state','GET',undefined,'ws_session='+token);
      assert.ok((await sessions.all('SELECT last_seen_at FROM sessions WHERE token_hash=?',[key]))[0].last_seen_at);
      await sessions.run('UPDATE sessions SET last_seen_at=? WHERE token_hash=?',[new Date(Date.now()-8*86400_000).toISOString(),key]);
      await req('/state','GET',undefined,'ws_session='+token,401);
    }finally{await sessions.close();}
    assert.match((await fetchFixture(base+'/kiosk')).headers.get('content-security-policy'),/img-src data:;/);await req('/state','GET',undefined,'',401);await req('/login','POST',{password:'wrong'},'',401);await req('/login','POST',{password:'test-secret'},'',403,false);admin=(await req('/login','POST',{password:'test-secret'},'')).c;const migrated=(await req('/state')).j.events.find(e=>e.id==='abcdef00');assert.equal(migrated.title,'旧版予定');assert.equal(migrated.repeat_rule,'none');assert.equal(migrated.category,'');await req('/events/abcdef00','DELETE');
    const legacyNote=(await req('/state')).j.notes.find(n=>n.id==='abcdef01');
    assert.equal(legacyNote.content,'旧版本文');
    assert.equal(legacyNote.version,1);
    assert.equal(await (await fetchFixture(base+'/api/attachments/abcdef02',{headers:{cookie:admin}})).text(),'old');
    // A missing module in the static file allowlist prevents the whole app from starting.
    for(const file of await readdir('public/assets',{recursive:true})){
      const path=file.replaceAll('\\','/');
      if(!path.endsWith('.js')||path.startsWith('vendor/'))continue;
      const response=await fetchFixture(base+'/assets/'+path,{method:'HEAD'});
      assert.equal(response.status,200,path);
      assert.match(response.headers.get('content-type')??'',/^text\/javascript\b/,path);
    }
    await req('/notes/abcdef01','DELETE');
    assert.deepEqual((await req('/notes/trash')).j.map(note=>note.id),['abcdef01']);
    await req('/notes/abcdef01/trash','DELETE');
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
        headers:{cookie:admin,'X-Workspace':'1','Content-Length':5_000_000_001},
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
    const protectedId=(await req('/notes','POST',{title:'ロック試験',content:'protected body'},admin,201)).j.id;
    const large=Buffer.alloc(11*1024*1024,65);
    const largeResponse=await fetchFixture(base+'/api/notes/'+protectedId+'/attachments?filename=large.bin&path=folder%2Fsub%2Flarge.bin',{
      method:'POST',headers:{cookie:admin,'X-Workspace':'1'},body:large,
    });
    assert.equal(largeResponse.status,201);
    const largeFile=await largeResponse.json();
    assert.equal(largeFile.size_bytes,large.length);
    assert.equal(largeFile.relative_path,'folder/sub/large.bin');
    const downloaded=await fetchFixture(base+largeFile.url,{headers:{cookie:admin}});
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),large);
    const storage=await openDb();
    try{
      const chunks=await storage.all('SELECT data FROM attachment_chunks WHERE attachment_id=? ORDER BY chunk_index',[largeFile.id]);
      assert.equal(chunks.length,11);
      assert.ok(chunks.every(chunk=>chunk.data.length<2048));
      assert.ok(chunks.every(chunk=>!Buffer.from(chunk.data).equals(large.subarray(0,chunk.data.length))));
    }finally{await storage.close();}
    const uploadId=randomUUID(),uploadPath='/notes/'+protectedId+'/attachment-uploads/'+uploadId;
    const uploadMeta={filename:'new.bin',relative_path:'folder/new.bin',size_bytes:3};
    await req(uploadPath,'POST',uploadMeta,'',401);
    await req(uploadPath,'POST',uploadMeta,admin,403,false);
    await req(uploadPath,'POST',uploadMeta);
    await req(uploadPath+'/complete','POST',{},admin,409);
    const payload=Buffer.from('abc');
    const part=await fetchFixture(base+'/api'+uploadPath+'/0?sha256=ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',{
      method:'PUT',headers:{cookie:admin,'X-Workspace':'1','Content-Type':'application/octet-stream'},body:payload,
    });
    assert.equal(part.status,200);
    const newFile=(await req(uploadPath+'/complete','POST',{})).j;
    assert.equal(newFile.relative_path,'folder/new.bin');
    assert.deepEqual(Buffer.from(await (await fetchFixture(base+newFile.url,{headers:{cookie:admin}})).arrayBuffer()),payload);
    await req('/notes/'+protectedId+'/attachments/'+newFile.id,'DELETE');
    await req('/attachments/'+largeFile.id+'/lock','POST',{password:'file-secret'});
    assert.equal((await fetchFixture(base+largeFile.url,{headers:{cookie:admin}})).status,423);
    await req('/attachments/'+largeFile.id+'/unlock','POST',{password:'wrong-pass'},admin,401);
    await req('/attachments/'+largeFile.id+'/unlock','POST',{password:'file-secret'});
    assert.equal((await fetchFixture(base+largeFile.url,{headers:{cookie:admin}})).status,200);
    await req('/notes/'+protectedId+'/lock','POST',{password:'note-secret'});
    const hidden=(await req('/state')).j.notes.find(n=>n.id===protectedId);
    assert.equal(hidden.content,'');assert.equal(hidden.locked,true);assert.equal(hidden.password_hash,undefined);
    await req('/notes/'+protectedId+'/revisions','GET',undefined,admin,423);
    await req('/notes/'+protectedId+'/attachments','GET',undefined,admin,423);
    assert.equal((await fetchFixture(base+largeFile.url,{headers:{cookie:admin}})).status,423);
    assert.ok(!(await req('/export')).j.notes.some(n=>n.id===protectedId));
    await req('/notes/'+protectedId+'/unlock','POST',{password:'note-secret'});
    assert.equal((await req('/state')).j.notes.find(n=>n.id===protectedId).content,'protected body');
    await req('/notes/'+protectedId,'DELETE');
    await req('/notes/'+protectedId+'/trash','DELETE');
    const {category:omitCategory,...legacyEvent}=event;assert.equal(omitCategory,'公開カテゴリ');
    await req('/events/'+eid,'PUT',{...legacyEvent,repeat_rule:'weekly',repeat_until:'2026-12-31'});
    await req('/events/'+eid,'PUT',{...event,category:'x'.repeat(101)},admin,400);await req('/events/'+eid,'PUT',{...event,repeat_rule:'daily',repeat_until:'2026-11-28'},admin,400);
    const watch=(await req('/watch')).j;assert.equal(watch.events.find(e=>e.id===eid).repeat_rule,'weekly');assert.equal(watch.notes,undefined);await req('/watch','GET',undefined,kiosk,401);
    const ex=(await req('/export')).j;assert.equal(ex.events.length,2);assert.equal(ex.timer_sessions[0].task_id,tid);
    const trashPath='/notes/'+nid;
    const device=(await req('/devices','POST',{name:'ゴミ箱公開確認'},admin,201)).j;
    const displaySession=(await req('/kiosk/pair','POST',{code:device.code},'')).c;
    await req(trashPath+'/trash','DELETE',undefined,admin,404);
    await req(trashPath,'DELETE');
    await req(trashPath,'DELETE',undefined,admin,404);
    await req(trashPath,'PUT',{...note,version:3},admin,409);
    await req('/notes/trash','GET',undefined,displaySession,401);
    assert.deepEqual((await req('/kiosk/state','GET',undefined,displaySession)).j.notes,[]);
    assert.deepEqual((await req('/state')).j.notes,[]);
    const trashed=(await req('/notes/trash')).j[0];
    assert.equal(trashed.id,nid);
    assert.ok(Number.isFinite(Date.parse(trashed.deleted_at)));
    const exported=(await req('/export')).j;
    assert.deepEqual([exported.notes,exported.note_revisions,exported.attachments],[[],[],[]]);
    await req(trashPath+'/revisions','GET',undefined,admin,404);
    await req(trashPath+'/attachments','GET',undefined,admin,404);
    assert.equal((await fetchFixture(base+attachment.url,{headers:{cookie:admin}})).status,404);
    const find=kind=>'/search?'+new URLSearchParams({q:'横断100%_',kind});
    const searchTask=(await req('/tasks','POST',{title:'横断100%_ タスク'},admin,201)).j.id;
    const searchEvent=(await req('/events','POST',{...event,title:'検索対象',description:'横断100%_'},admin,201)).j.id;
    const searchNote=(await req('/notes','POST',{title:'検索対象',tags:'横断100%_'},admin,201)).j.id;
    const searchProject=(await req('/projects','POST',{name:'横断100%_ 案件'},admin,201)).j.id;
    const goal={title:'横断100%_ 目標',description:'関連プロジェクトの目標',due_date:'2027-03-31',status:'doing'};
    const goalId=(await req('/goals','POST',goal,admin,201)).j.id;
    await req('/goals','GET',undefined,displaySession,401);
    await req('/goals','POST',{...goal,due_date:'2027-02-29'},admin,400);
    await req('/goals/'+goalId,'PUT',{...goal,status:'done'});
    await req('/projects/'+searchProject,'PUT',{name:'横断100%_ 案件',goal_id:'missing'},admin,400);
    await req('/projects/'+searchProject,'PUT',{name:'横断100%_ 案件',goal_id:goalId});
    await req('/projects/'+searchProject,'PUT',{name:'横断100%_ 案件（更新）'});
    assert.equal((await req('/export')).j.goals.find(row=>row.id===goalId).status,'done');
    assert.equal((await req('/state')).j.projects.find(row=>row.id===searchProject).goal_id,goalId);
    const similar=(await req('/notes','POST',{title:'横断100A1'},admin,201)).j.id;
    assert.deepEqual(new Set((await req(find('all'))).j.results.map(hit=>hit.id)),
      new Set([searchTask,searchEvent,searchNote,searchProject,goalId]));
    assert.deepEqual((await req(find('goals'))).j.results.map(hit=>hit.id),[goalId]);
    assert.deepEqual((await req(find('events'))).j.results.map(hit=>hit.id),[searchEvent]);
    await req(find('all'),'GET',undefined,displaySession,401);
    await req(find('all'),'GET',undefined,'',401);
    await req(find('unknown'),'GET',undefined,admin,400);
    await req('/search?q=%20','GET',undefined,admin,400);
    await req('/notes/'+searchNote,'DELETE');
    assert.deepEqual((await req(find('notes'))).j,{results:[],has_more:false});
    for(const id of [searchNote,similar]){
      if(id===similar)await req('/notes/'+id,'DELETE');
      await req('/notes/'+id+'/trash','DELETE');
    }
    await req('/tasks/'+searchTask,'DELETE');
    await req('/events/'+searchEvent,'DELETE');
    await stop();
    if(!postgres){
      const backupDir=join(dir,'backups');
      const old='workspace-20000101T000000000Z-00000000-0000-0000-0000-000000000000.sqlite';
      await mkdir(backupDir);
      await writeFile(join(backupDir,old),'old backup fixture');
      await writeFile(join(backupDir,'manual.sqlite'),'manual backup fixture');
      await start({BACKUP_INTERVAL_HOURS:'24',BACKUP_RETENTION:'1',BACKUP_DIR:backupDir});
      let files=[];
      for(let attempt=0;attempt<80;attempt++){
        files=(await readdir(backupDir)).sort();
        if(files.length===2&&!files.includes(old))break;
        await delay(50);
      }
      assert.match(files[1],/^workspace-.*\.sqlite$/);
      assert.equal(files[0],'manual.sqlite');
      assert.notEqual(files[1],old);
      await stop();
      await start({BACKUP_INTERVAL_HOURS:'24',BACKUP_RETENTION:'1',BACKUP_DIR:backupDir});
      await stop();
      assert.deepEqual((await readdir(backupDir)).sort(),files);
      currentPath=join(dir,'restored.db');
      await cp(join(backupDir,files[1]),currentPath);
      process.env.SQLITE_PATH=currentPath;
      const snapshot=new DatabaseSync(currentPath,{readOnly:true});
      try{
        assert.equal(snapshot.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
        const stored=snapshot.prepare('SELECT data FROM attachment_chunks WHERE attachment_id=?').get(attachment.id).data;
        assert.equal(stored.length,raw.length+29);
        assert.ok(!Buffer.from(stored).includes(raw));
      }finally{snapshot.close();}
    }
    await start();
    const check=await openDb();
    try{
      assert.deepEqual((await check.all('SELECT version FROM schema_migrations ORDER BY version')).map(row=>row.version),[1,2,3,4,5,6,7,8,9,10,11]);
    }finally{await check.close();}
    assert.equal((await req('/notes/trash')).j[0].deleted_at,trashed.deleted_at);
    await req(trashPath+'/restore','POST');
    await req(trashPath+'/restore','POST',undefined,admin,404);
    assert.deepEqual((await req('/notes/trash')).j,[]);
    assert.equal((await req('/kiosk/state','GET',undefined,displaySession)).j.notes[0].id,nid);
    const persisted=(await req('/state')).j;
    assert.equal(persisted.goals.find(goal=>goal.id===goalId).status,'done');
    assert.equal(persisted.projects.find(project=>project.id===searchProject).goal_id,goalId);
    await req('/goals/'+goalId,'DELETE');
    assert.equal((await req('/projects')).j.find(project=>project.id===searchProject).goal_id,null);
    await req('/projects/'+searchProject,'DELETE');
    assert.equal(persisted.notes[0].version,3);
    assert.equal(persisted.events.find(e=>e.id===eid).repeat_rule,'weekly');
    assert.equal(persisted.events.find(e=>e.id===eid).category,'公開カテゴリ');
    assert.equal((await req(trashPath+'/attachments')).j[0].id,attachment.id);
    assert.equal((await req(trashPath+'/revisions')).j.length,2);
    assert.equal(persisted.tasks[0].status,'doing');
    assert.equal(persisted.history.find(h=>h.id===timer.id).status,'stopped');
    await req('/tasks/'+tid,'DELETE');
    const after=(await req('/state')).j;
    assert.equal(after.events.find(e=>e.id===eid).task_id,null);
    assert.equal(after.history.find(h=>h.id===timer.id).task_title,'テスト作業');
    await req('/events/'+privateId,'DELETE');
    await req(trashPath,'DELETE');
    await req(trashPath+'/trash','DELETE');
    await req(trashPath+'/restore','POST',undefined,admin,404);
    assert.deepEqual((await req('/notes/trash')).j,[]);
    assert.equal((await fetchFixture(base+attachment.url,{headers:{cookie:admin}})).status,404);
    const stored=await openDb();
    try{
      assert.deepEqual(await stored.all('SELECT id FROM attachments WHERE note_id=?',[nid]),[]);
      assert.deepEqual(await stored.all('SELECT version FROM note_revisions WHERE note_id=?',[nid]),[]);
    }finally{await stored.close();}
    const projectId=(await req('/projects','POST',{name:'請求管理',description:'プロジェクト説明'},admin,201)).j.id;
    await req('/projects/'+projectId,'PUT',{name:'支払い管理',description:'プロジェクト説明'});
    assert.equal((await req('/projects')).j[0].name,'支払い管理');
    const projectEvent=(await req('/events','POST',{...event,task_id:null,project_id:projectId},admin,201)).j.id;
    const projectNote=(await req('/notes','POST',{title:'支払い資料',project_id:projectId},admin,201)).j.id;
    const plan={project_id:projectId,due_date:'2020-02-29'};
    const parentTask={...plan,title:'親タスク',estimate_minutes:60};
    const childTask={...plan,title:'サブタスク',estimate_minutes:30};
    const predecessorTask={title:'先行タスク'};
    const parentId=(await req('/tasks','POST',{...parentTask,checklist:[{title:'資料確認',completed:false}]},admin,201)).j.id;
    const predecessorId=(await req('/tasks','POST',predecessorTask,admin,201)).j.id;
    const childId=(await req('/tasks','POST',{...childTask,parent_id:parentId,predecessor_ids:[predecessorId]},admin,201)).j.id;
    await req('/tasks/'+parentId,'PUT',{...parentTask,parent_id:childId},admin,409);
    await req('/tasks/'+childId,'PUT',{...childTask,predecessor_ids:[parentId]},admin,409);
    await req('/tasks/'+parentId,'PUT',{...parentTask,status:'done'},admin,409);
    await req('/tasks/'+childId,'PUT',{...childTask,status:'done'},admin,409);
    await req('/tasks/'+predecessorId,'PUT',{...predecessorTask,status:'done'});
    await req('/tasks/'+childId,'PUT',{...childTask,status:'done'});
    let planning=(await req('/state')).j;
    assert.equal(planning.tasks.find(task=>task.id===parentId).progress,50);
    assert.equal(planning.tasks.find(task=>task.id===parentId).subtask_count,1);
    assert.equal(planning.events.find(record=>record.id===projectEvent).project_id,projectId);
    assert.equal(planning.notes.find(record=>record.id===projectNote).project_id,projectId);
    const child=planning.tasks.find(task=>task.id===childId);
    assert.equal(child.parent_id,parentId);
    assert.deepEqual(child.predecessor_ids,[predecessorId]);
    assert.ok(child.completed_at);
    await req('/tasks/'+predecessorId,'PUT',{...predecessorTask,status:'todo'},admin,409);
    await req('/tasks/'+parentId,'PUT',{...parentTask,status:'done',checklist:[{title:'資料確認',completed:true}]});
    assert.equal((await req('/state')).j.tasks.find(task=>task.id===parentId).progress,100);

    const seriesId=(await req('/task-series','POST',{
      title:'月末の支払い',repeat_rule:'monthly',first_due_date:'2020-01-31',repeat_until:'2020-03-31',
      project_id:projectId,estimate_minutes:20,
    },admin,201)).j.id;
    const occurrences=async()=>(await req('/state')).j.tasks
      .filter(task=>task.series_id===seriesId).sort((a,b)=>a.occurrence_date.localeCompare(b.occurrence_date));
    let generated=await occurrences();
    assert.deepEqual(generated.map(task=>task.occurrence_date),['2020-01-31','2020-02-29','2020-03-31']);
    await req('/tasks/'+generated[0].id,'PUT',{...generated[0],status:'done'});
    generated=await occurrences();
    assert.deepEqual(generated.map(task=>task.status),['done','todo','todo']);
    assert.ok(generated[0].completed_at);
    await req('/task-series/'+seriesId,'PUT',{enabled:false});
    assert.equal((await req('/task-series')).j.find(series=>series.id===seriesId).enabled,0);
    await req('/task-series/'+seriesId,'PUT',{enabled:true});
    const catchupId=(await req('/task-series','POST',{
      title:'毎週の報告',repeat_rule:'weekly',first_due_date:'9998-01-01',
    },admin,201)).j.id;
    const schedule=await openDb();
    try{
      await schedule.run('UPDATE task_series SET first_due_date=?,repeat_until=? WHERE id=?',[
        '2020-01-01','2020-01-08',catchupId,
      ]);
    }finally{await schedule.close();}
    await stop();
    await start();
    assert.deepEqual((await occurrences()).map(task=>task.id),generated.map(task=>task.id));
    assert.deepEqual((await req('/state')).j.tasks.filter(task=>task.series_id===catchupId)
      .map(task=>task.occurrence_date).sort(),['2020-01-01','2020-01-08']);

    const work=(await req('/timer/start','POST',{task_id:childId,minutes:1})).j;
    assert.equal(work.project_id,projectId);
    await req('/timer/action','POST',{id:work.id,action:'stop'});
    const shortBreak=(await req('/timer/start','POST',{project_id:projectId,kind:'break'})).j;
    await req('/timer/action','POST',{id:shortBreak.id,action:'stop'});
    const timeFixture=await openDb();
    try{
      await timeFixture.run('UPDATE timer_sessions SET elapsed_seconds=600,ended_at=? WHERE id=?',['2020-02-29T14:59:59.999Z',work.id]);
      await timeFixture.run('UPDATE timer_sessions SET elapsed_seconds=180,ended_at=? WHERE id=?',['2020-02-29T14:00:00.000Z',shortBreak.id]);
      await timeFixture.run('UPDATE tasks SET completed_at=? WHERE id=?',['2020-02-29T15:00:00.000Z',childId]);
      await timeFixture.run('UPDATE tasks SET completed_at=? WHERE id=?',['2020-02-29T14:59:59.999Z',parentId]);
    }finally{await timeFixture.close();}
    const february=(await req('/effort?period=month&date=2020-02-29')).j;
    assert.deepEqual([february.start_date,february.end_date],['2020-02-01','2020-03-01']);
    assert.deepEqual(february.rows.find(row=>row.project_id===projectId),{
      project_id:projectId,project_name:'支払い管理',planned_minutes:110,actual_seconds:600,completed_tasks:1,
    });
    const week=(await req('/effort?period=week&date=2020-03-01')).j;
    assert.deepEqual([week.start_date,week.end_date],['2020-02-24','2020-03-02']);
    assert.equal(week.rows.find(row=>row.project_id===projectId).completed_tasks,2);
    await req('/tasks/'+childId,'PUT',{...childTask,project_id:null,status:'done'});
    planning=(await req('/state')).j;
    assert.equal(planning.history.find(session=>session.id===work.id).project_id,projectId);
    await req('/projects/'+projectId,'DELETE');
    planning=(await req('/state')).j;
    assert.equal(planning.history.find(session=>session.id===work.id).project_id,null);
    assert.equal(planning.tasks.find(task=>task.id===parentId).project_id,null);
    assert.equal(planning.notes.find(record=>record.id===projectNote).project_id,null);
    assert.equal(planning.events.find(record=>record.id===projectEvent).project_id,null);
    const pushKeys=generateVapidKeys();
    await stop();
    await start({VAPID_SUBJECT:'mailto:fixture@example.com',VAPID_PUBLIC_KEY:pushKeys.publicKey,VAPID_PRIVATE_KEY:pushKeys.privateKey});
    await req('/notifications','GET',undefined,'',401);
    await req('/notifications','GET',undefined,kiosk,401);
    const secondAdmin=(await req('/login','POST',{password:'test-secret'},'')).c;
    const subscribe={name:'通知端末',public_key:pushKeys.publicKey,subscription:{
      endpoint:'https://fcm.googleapis.com/fcm/send/fixture',
      keys:{p256dh:createECDH('prime256v1').generateKeys().toString('base64url'),auth:randomBytes(16).toString('base64url')},
    }};
    await req('/notifications/devices','POST',{...subscribe,subscription:{...subscribe.subscription,endpoint:'https://fcm.googleapis.com.example.com/fcm/send/fixture'}},admin,400);
    const pushDevice=(await req('/notifications/devices','POST',subscribe)).j;
    const otherPushDevice=(await req('/notifications/devices','POST',{...subscribe,name:'別端末',subscription:{...subscribe.subscription,endpoint:subscribe.subscription.endpoint+'-2'}})).j;
    assert.deepEqual((await req('/notifications/devices','POST',subscribe)).j,pushDevice);
    await req('/notifications/devices/'+pushDevice.id,'PUT',{preferences:{'break-ended':false}});
    await req('/notifications/devices/'+otherPushDevice.id,'PUT',{enabled:false});
    await req('/notifications','PUT',{preferences:{'focus-ended':false}});
    const settings=(await req('/notifications','GET',undefined,secondAdmin)).j;
    assert.equal(settings.public_key,pushKeys.publicKey);
    assert.equal(settings.preferences['focus-ended'],false);
    assert.equal(settings.devices.find(item=>item.id===pushDevice.id).preferences['break-ended'],false);
    assert.equal(settings.devices.find(item=>item.id===otherPushDevice.id).enabled,false);
    assert.doesNotMatch(JSON.stringify(settings),/fcm\.googleapis\.com|privateKey|p256dh/);
    await req('/notifications/devices/'+otherPushDevice.id+'/test','POST',{},admin,409);
    await req('/logout','POST',{push_endpoint:subscribe.subscription.endpoint},secondAdmin);
    assert.deepEqual((await req('/notifications')).j.devices.map(item=>item.id),[otherPushDevice.id]);
    await req('/notifications/devices/'+otherPushDevice.id,'DELETE');

    const defaults={focus_minutes:25,short_break_minutes:5,long_break_minutes:15,auto_start_break:true,auto_start_focus:false};
    assert.equal((await req('/state')).j.timer_sounds,null);
    const sharedSounds={start:'bell',focus:'chime',short:'off',long:'off',tick:'high-tick'};
    assert.deepEqual((await req('/timer/sounds','PUT',{...sharedSounds,initialize:true})).j,sharedSounds);
    assert.deepEqual((await req('/timer/sounds','PUT',{start:'off',initialize:true})).j,sharedSounds);
    await req('/timer/sounds','PUT',{tick:'bell'},admin,400);
    await req('/timer/sounds','PUT',{start:'high-tick'},admin,400);
    await req('/timer/sounds','PUT',{tick:'off'},kiosk,401);
    assert.deepEqual((await req('/watch')).j.timer_sounds,sharedSounds);
    const soundFile=await fetchFixture(base+'/sounds/high-tick-0.wav');
    assert.equal(soundFile.headers.get('content-type'),'audio/wav');
    assert.equal(Buffer.from(await soundFile.arrayBuffer()).subarray(0,4).toString(),'RIFF');
    assert.deepEqual((await req('/timer/preferences')).j,defaults);
    await req('/timer/preferences','GET',undefined,kiosk,401);
    await req('/timer/preferences','PUT',{auto_start_focus:'false'},admin,400);
    const prefs={...defaults,focus_minutes:1,short_break_minutes:1,long_break_minutes:2};
    assert.deepEqual((await req('/timer/preferences','PUT',prefs)).j,prefs);
    const timerProject=(await req('/projects','POST',{name:'タイマー工数検証'},admin,201)).j.id;
    const planBody={mode:'pomodoro',rounds:2,task_id:childId,project_id:timerProject};
    await req('/timer/start','POST',{...planBody,rounds:1},admin,400);
    const headers={'X-Workspace':'1','Content-Type':'application/json',cookie:admin};
    const concurrent=await Promise.all([0,1].map(()=>fetchFixture(base+'/api/timer/start',{method:'POST',headers,body:JSON.stringify(planBody)})));
    assert.deepEqual(concurrent.map(result=>result.status).sort(),[200,409]);
    const first=await concurrent.find(result=>result.ok).json();
    assert.deepEqual([first.kind,first.cycle_round,first.cycle_rounds,first.revision],['focus',1,2,0]);
    assert.deepEqual([first.phase,first.next_phase,first.remaining_seconds,first.completed_focus_rounds,first.project_id],['focus','short-break',60,0,timerProject]);
    const action={id:first.id,revision:first.revision};
    const paused=(await req('/timer/action','POST',{...action,action:'pause'})).j;
    assert.equal(paused.status,'paused');
    await req('/timer/action','POST',{...action,action:'stop'},admin,409);
    const resumed=(await req('/timer/action','POST',{...action,revision:paused.revision,action:'resume'})).j;
    assert.equal(resumed.status,'running');
    const forceDeadline=async (id,secondsAgo)=>{
      const fixture=await openDb();
      try{await fixture.run('UPDATE timer_sessions SET segment_started_at=? WHERE id=?',[new Date(Date.now()-secondsAgo*1000).toISOString(),id]);}
      finally{await fixture.close();}
    };
    await forceDeadline(first.id,61);
    // Read the DB directly to show that the background worker advances without an API request.
    const observer=await openDb();
    try{
      let phase;
      for(let attempt=0;attempt<40;attempt++){
        [phase]=await observer.all('SELECT kind FROM timer_sessions WHERE active_slot=1');
        if(phase?.kind==='break')break;
        await delay(100);
      }
      assert.equal(phase?.kind,'break');
    }finally{await observer.close();}
    const rest=(await req('/watch')).j.timer;
    assert.equal(rest.cycle_id,first.cycle_id);
    assert.deepEqual([rest.phase,rest.next_phase,rest.completed_focus_rounds,rest.prior_focus_seconds],['short-break','focus',1,60]);
    await req('/timer/action','POST',{...action,revision:resumed.revision,action:'stop'},admin,409);
    await stop();
    await forceDeadline(rest.id,125);
    await start();
    assert.deepEqual((await req('/timer/preferences')).j,prefs);
    const waiting=(await req('/state')).j.timer;
    assert.deepEqual([waiting.phase,waiting.awaiting_start,waiting.remaining_seconds,waiting.next_phase],['focus',1,60,'long-break']);
    const last=(await req('/timer/action','POST',{id:waiting.id,revision:waiting.revision,action:'start'})).j;
    await forceDeadline(last.id,61);
    const long=(await req('/state')).j.timer;
    assert.deepEqual([long.phase,long.next_phase,long.awaiting_start,long.duration_seconds,long.completed_focus_rounds,long.prior_focus_seconds],
      ['long-break',null,0,120,2,120]);
    await forceDeadline(long.id,121);
    const recovered=(await req('/state')).j;
    assert.equal(recovered.timer,null);
    await req('/timer/completions','GET',undefined,'',401);
    const sounds=(await req('/timer/completions')).j.history;
    assert.equal(sounds.find(timer=>timer.id===long.id).break_type,'long');
    const phases=recovered.history.filter(row=>row.cycle_id===first.cycle_id)
      .sort((a,b)=>a.cycle_round-b.cycle_round||b.kind.localeCompare(a.kind));
    assert.deepEqual(phases.map(row=>[row.kind,row.cycle_round,row.elapsed_seconds]),[['focus',1,60],['break',1,60],['focus',2,60],['break',2,120]]);
    assert.ok(phases[2].started_at>phases[1].ended_at);
    const cycles=(await req('/export')).j.timer_cycles;
    assert.equal(cycles.find(cycle=>cycle.id===first.cycle_id).status,'completed');
    await req('/timer/preferences','PUT',{auto_start_break:false,auto_start_focus:true});
    const partial=(await req('/timer/start','POST',planBody)).j;
    const pose=async (timer,action)=>(await req('/timer/action','POST',{id:timer.id,revision:timer.revision,action})).j;
    await forceDeadline(partial.id,20);
    const held=await pose(partial,'pause');
    assert.ok(held.elapsed_seconds>=20&&held.elapsed_seconds<25);
    const skipped=await pose(held,'skip');
    assert.deepEqual([skipped.phase,skipped.awaiting_start,skipped.completed_focus_rounds,skipped.prior_focus_seconds],['short-break',1,0,held.elapsed_seconds]);
    const retryFocus=await pose(skipped,'skip');
    assert.deepEqual([retryFocus.phase,retryFocus.awaiting_start,retryFocus.cycle_round,retryFocus.completed_focus_rounds],['focus',0,1,0]);
    await forceDeadline(retryFocus.id,10);
    const reset=await pose(retryFocus,'reset');
    assert.notEqual(reset.id,retryFocus.id);
    assert.deepEqual([reset.phase,reset.awaiting_start,reset.remaining_seconds,reset.completed_focus_rounds],['focus',1,60,0]);
    await req('/timer/action','POST',{id:retryFocus.id,revision:retryFocus.revision,action:'reset'},admin,409);
    const restarted=await pose(reset,'start');
    await forceDeadline(restarted.id,5);
    const stopped=await pose(restarted,'stop');
    assert.equal(stopped,null);
    assert.equal((await req('/export')).j.timer_cycles.find(cycle=>cycle.id===partial.cycle_id).status,'stopped');
    const attempts=(await req('/state')).j.history.filter(row=>row.cycle_id===partial.cycle_id&&row.kind==='focus');
    assert.equal(attempts.length,3);
    assert.ok(attempts.every(row=>row.status==='stopped'));
    assert.equal(attempts.find(row=>row.finish_reason==='skip').elapsed_seconds,held.elapsed_seconds);
    const worked=attempts.reduce((sum,row)=>sum+row.elapsed_seconds,0);
    const effort=(await req('/effort')).j.rows.find(row=>row.project_id===timerProject);
    assert.equal(effort.actual_seconds,120+worked);
    await req('/logout','POST',{});
    await req('/state','GET',undefined,admin,401);
    admin=(await req('/login','POST',{password:'test-secret'},'')).c;
    const nextDevice=(await req('/devices','POST',{name:'解除テスト'},admin,201)).j;
    const nextKiosk=(await req('/kiosk/pair','POST',{code:nextDevice.code},'')).c;
    await req('/kiosk/logout','POST',{},nextKiosk);
    await req('/kiosk/state','GET',undefined,nextKiosk,401);
    const codes=await Promise.all(Array.from({length:12},()=>fetchFixture(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json','X-Workspace':'1'},body:JSON.stringify({password:'wrong'})}).then(r=>r.status)));
    assert.equal(codes.filter(code=>code===401).length,10);
    assert.equal(codes.filter(code=>code===429).length,2);
    await stop();
    await start();
    const limited=await fetchFixture(base+'/api/login',{method:'POST',headers:{
      'Content-Type':'application/json','X-Workspace':'1',Origin:base,
    },body:JSON.stringify({password:'test-secret'})});
    assert.equal(limited.status,429);
    assert.equal(limited.headers.get('retry-after'),'300');
    await req('/state');
  }finally{
    await stop();
    if(scope){await scope.query('DROP SCHEMA '+schema+' CASCADE');await scope.end();}
    await rm(dir,{recursive:true,force:true});
  }
});
