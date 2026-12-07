import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { openDb } from '../src/database/connection.ts';
import { migrate } from '../src/database/migrate.ts';
import { changeRecord, createRecord } from '../src/server/records.ts';
import { findWorkspace } from '../src/server/search.ts';
import { saveProject } from '../src/server/projects.ts';
import { saveGoal } from '../src/server/goals.ts';

test('MCP mutations enforce write preconditions and share the existing database records',async()=>{
  process.env.DB_DRIVER='sqlite';
  process.env.SQLITE_PATH=':memory:';
  const db=await openDb();
  const signal=new AbortController().signal;
  const rows=async sql=>(await db.all(sql)).map(row=>({...row}));
  try{
    await migrate(db);
    assert.deepEqual(await rows('SELECT enabled,max_items FROM mcp_settings'),[{enabled:0,max_items:50}]);
    const taskId=randomUUID(),noteId=randomUUID(),goalId=randomUUID(),projectId=randomUUID();
    await saveGoal(db,goalId,{title:'仕分け'},undefined,signal);
    await saveProject(db,projectId,{name:'受信箱',goal_id:goalId},undefined,signal);
    await createRecord(db,'tasks',{title:'通知の確認',project_id:projectId},taskId,signal);
    await assert.rejects(createRecord(db,'tasks',{title:'通知の確認'},taskId,signal),{status:409});
    const [before]=await db.all('SELECT updated_at FROM tasks WHERE id=?',[taskId]);
    await changeRecord(db,'tasks',taskId,{status:'done'},before.updated_at,signal,true);
    await assert.rejects(changeRecord(db,'tasks',taskId,null,before.updated_at,signal),{status:409});
    assert.deepEqual((await db.all('SELECT title,status,project_id FROM tasks WHERE id=?',[taskId])).map(row=>({...row})),
      [{title:'通知の確認',status:'done',project_id:projectId}]);

    await createRecord(db,'notes',{title:'通知の原文',content:'# 応答\n本文',task_id:taskId},noteId,signal);
    const first=await findWorkspace(db,'通知','all',1,0);
    const second=await findWorkspace(db,'通知','all',1,1);
    assert.equal(first.has_more,true);
    assert.equal(second.has_more,false);
    assert.notEqual(first.results[0].id,second.results[0].id);
    assert.deepEqual((await db.all('SELECT content FROM notes WHERE id=?',[noteId])).map(row=>({...row})),[{content:'# 応答\n本文'}]);

    const abort=new AbortController();
    abort.abort();
    await assert.rejects(createRecord(db,'tasks',{title:'未登録'},randomUUID(),abort.signal),{name:'AbortError'});
    assert.deepEqual(await rows('SELECT title FROM tasks'),[{title:'通知の確認'}]);
  }finally{await db.close();}
});
