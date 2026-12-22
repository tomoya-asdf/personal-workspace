import type { RequestContext } from './http.ts';
import { body, fail, json } from './http.ts';
import { randomUUID } from 'node:crypto';
import type { Db, Queries, Value } from '../database/connection.ts';
import { now } from './security.ts';
import { projectId } from './projects.ts';
import { assertTaskCompletion, saveTaskDetails } from './task-graph.ts';
import { choice, date, flag, instant, integer, taskId, text } from './validation.ts';
import { requireUnlocked } from './record-locks.ts';
import type { IncomingMessage } from 'node:http';
export type Table='tasks'|'events'|'notes';

async function fields(db:Queries,table:Table,b:Record<string,unknown>):Promise<Record<string,Value>>{
  const common:Record<string,Value>={title:text(b.title,200,true)};
  if(b.project_id!==undefined)common.project_id=await projectId(db,b.project_id);
  if(table==='notes')return {...common,content:text(b.content,250000),folder:text(b.folder,100),tags:text(b.tags,300),task_id:await taskId(db,b.task_id),pinned:flag(b.pinned),kiosk:flag(b.kiosk)};
  const category:Record<string,Value>=b.category===undefined?{}:{category:text(b.category,100)};
  if(table==='tasks'){
    const parent:Record<string,Value>=b.parent_id===undefined?{}:{parent_id:await taskId(db,b.parent_id)};
    return {...common,description:text(b.description,20000),status:choice(b.status,['todo','doing','done'],'todo'),priority:choice(b.priority,['low','normal','high'],'normal'),due_date:date(b.due_date),estimate_minutes:integer(b.estimate_minutes,0,100000),...category,...parent,kiosk:flag(b.kiosk)};
  }
  const all_day=flag(b.all_day);
  const start_at=all_day?date(b.start_at):instant(b.start_at);
  const end_at=all_day?date(b.end_at):instant(b.end_at);
  if(!start_at||!end_at||end_at<=start_at)fail(400,'終了は開始より後にしてください（終日予定の終了日は含みません）');
  const repeat_rule=choice(b.repeat_rule,['none','daily','weekly','monthly','yearly'],'none');
  const repeat_until=repeat_rule==='none'?null:date(b.repeat_until);
  if(repeat_until&&repeat_until<(all_day?start_at:new Date(Date.parse(start_at)+9*3600000).toISOString().slice(0,10)))fail(400,'繰り返し終了日が開始日より前です');
  const reminder:Record<string,Value>=b.reminder_minutes===undefined?{}:{reminder_minutes:b.reminder_minutes===null||b.reminder_minutes===''?null:integer(b.reminder_minutes,0,10080)};
  return {...common,start_at,end_at,all_day,repeat_rule,repeat_until,color:choice(b.color,['blue','green','purple','orange','red'],'blue'),description:text(b.description,20000),task_id:await taskId(db,b.task_id),...category,...reminder,kiosk:flag(b.kiosk)};
}

export async function createRecord(db:Db,table:Table,input:Record<string,unknown>,newId:string=randomUUID(),signal?:AbortSignal){
  await db.transaction(async transaction=>{
    signal?.throwIfAborted();
    if(signal&&(await transaction.all(`SELECT id FROM ${table} WHERE id=?`,[newId])).length)fail(409,'ID already exists');
    const data=await fields(transaction,table,input);
    const time=now();
    if(table==='tasks'&&data.status==='done')data.completed_at=time;
    const record={id:newId,...data,created_at:time,updated_at:time};
    const keys=Object.keys(record);
    await transaction.run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`,Object.values(record));
    if(table==='tasks'){
      await saveTaskDetails(transaction,newId,input);
      await assertTaskCompletion(transaction);
    }
    signal?.throwIfAborted();
  });
  return {id:newId};
}

export async function changeRecord(db:Db,table:Table,id:string,input:Record<string,unknown>|null,expected?:string,
    signal?:AbortSignal,complete=false,req?:IncomingMessage){
  const note=table==='notes';
  await db.transaction(async transaction=>{
    signal?.throwIfAborted();
    const protectedNote=note?(await transaction.all<{password_hash:string|null}>('SELECT password_hash FROM notes WHERE id=? AND deleted_at IS NULL',[id]))[0]:undefined;
    if(protectedNote)requireUnlocked(protectedNote.password_hash,'notes',id,req);
    if(expected!==undefined){
      const [current]=await transaction.all<{updated_at:string}>(`SELECT updated_at FROM ${table} WHERE id=?`+
        (note?' AND deleted_at IS NULL':''),[id]);
      if(!current)fail(404,'Record not found');
      if(current.updated_at!==expected)fail(409,'The record changed. Reload it before retrying.');
    }
    const time=expected?new Date(Math.max(Date.now(),Date.parse(expected)+1)).toISOString():now();
    if(input===null){
      const changed=note
        ? await transaction.run('UPDATE notes SET deleted_at=? WHERE id=? AND deleted_at IS NULL',[time,id])
        : await transaction.run(`DELETE FROM ${table} WHERE id=?`,[id]);
      if(!changed)fail(404,'データがありません');
    }else{
      const version=note?integer(input.version,1,2147483646,0):0;
      const data:Record<string,Value>=complete?{status:'done'}:await fields(transaction,table,input);
      if(protectedNote?.password_hash)data.kiosk=0;
      if(table==='tasks'){
        const [current]=await transaction.all<{completed_at:string|null}>('SELECT completed_at FROM tasks WHERE id=?',[id]);
        data.completed_at=data.status==='done'?current?.completed_at??time:null;
      }
      const assignments=Object.keys(data).map(key=>key+'=?').join(',');
      const changed=await transaction.run(`UPDATE ${table} SET ${assignments},updated_at=?${note?',version=version+1':''} WHERE id=?${note?' AND version=? AND deleted_at IS NULL':''}`,[
        ...Object.values(data),time,id,...(note?[version]:[]),
      ]);
      if(!changed)fail(note?409:404,note?'ノートが変更されています。再読み込みしてください。':'データがありません');
      if(table==='tasks'){
        if(!complete)await saveTaskDetails(transaction,id,input);
        await assertTaskCompletion(transaction);
      }
    }
    signal?.throwIfAborted();
  });
  return {ok:true};
}

export async function records({db,req,res,p,m}:RequestContext) {
  const match=p.match(/^\/api\/(tasks|events|notes)(?:\/([a-f0-9-]+))?$/);
  if(!match)return;
  const table=match[1] as Table;
  const id=match[2];
  if(m==='DELETE'&&id)return json(res,await changeRecord(db,table,id,null,undefined,undefined,false,req));
  if(m==='POST'&&!id)return json(res,await createRecord(db,table,await body(req)),201);
  if(m==='PUT'&&id)return json(res,await changeRecord(db,table,id,await body(req),undefined,undefined,false,req));
}
