import { randomUUID } from 'node:crypto';
import type { Db, Queries } from '../database/connection.ts';
import type { TaskRepeatRule, TaskSeries } from '../shared/models.js';
import { body, fail, json, type RequestContext } from './http.ts';
import { addDays, isoDay, tokyoDate } from './planning-dates.ts';
import { projectId } from './projects.ts';
import { now } from './security.ts';
import { choice, date, integer, text } from './validation.ts';

export function occurrenceDate(first:string,rule:TaskRepeatRule,index:number){
  if(rule!=='monthly'){
    const occurrence=addDays(first,index*(rule==='weekly'?7:1));
    return occurrence.getUTCFullYear()<=9999?isoDay(occurrence):null;
  }
  const occurrence=new Date(first);
  const day=occurrence.getUTCDate();
  occurrence.setUTCDate(1);
  occurrence.setUTCMonth(occurrence.getUTCMonth()+index+1,0);
  if(occurrence.getUTCFullYear()>9999)return null;
  occurrence.setUTCDate(Math.min(day,occurrence.getUTCDate()));
  return isoDay(occurrence);
}

function firstIndexOnOrAfter(series:TaskSeries,today:string){
  const first=new Date(series.first_due_date);
  const target=new Date(today);
  const days=(target.getTime()-first.getTime())/86_400_000;
  const monthOffset=(target.getUTCFullYear()-first.getUTCFullYear())*12+target.getUTCMonth()-first.getUTCMonth();
  const estimated=series.repeat_rule==='monthly'?monthOffset:Math.floor(days/(series.repeat_rule==='weekly'?7:1));
  const index=Math.max(series.next_index,estimated);
  const occurrence=occurrenceDate(series.first_due_date,series.repeat_rule,index);
  return occurrence&&occurrence<today?index+1:index;
}

export function listTaskSeries(db:Queries){
  return db.all<TaskSeries>('SELECT * FROM task_series ORDER BY created_at DESC,id');
}

export async function generateDueTasks(db:Queries,today:string,onlyId?:string){
  const matching=onlyId?' AND id=?':'';
  const series=await db.all<TaskSeries>(
    'SELECT * FROM task_series WHERE enabled=1 AND first_due_date<=?'+matching,
    onlyId?[today,onlyId]:[today],
  );
  const createdAt=now();
  for(const template of series){
    let index=template.next_index;
    // Bound each transaction while allowing a long offline period to catch up over several passes.
    while(index-template.next_index<366){
      const due=occurrenceDate(template.first_due_date,template.repeat_rule,index);
      if(!due||due>today||(template.repeat_until&&due>template.repeat_until))break;
      await db.run(`INSERT INTO tasks
        (id,title,description,status,priority,due_date,estimate_minutes,category,project_id,series_id,occurrence_date,created_at,updated_at)
        VALUES (?,?,?,'todo',?,?,?,?,?,?,?,?,?) ON CONFLICT (series_id,occurrence_date) DO NOTHING`,[
        randomUUID(),template.title,template.description,template.priority,due,template.estimate_minutes,
        template.category,template.project_id,template.id,due,createdAt,createdAt,
      ]);
      index++;
    }
    if(index!==template.next_index)await db.run('UPDATE task_series SET next_index=? WHERE id=?',[index,template.id]);
  }
}

export function startTaskSeries(db:Db){
  let pending:Promise<void>|undefined;
  const tick=()=>{
    if(pending)return;
    pending=db.transaction(transaction=>generateDueTasks(transaction,tokyoDate())).catch((error:unknown)=>{
      console.error('Recurring task generation failed:',error instanceof Error?error.name:'Unknown error');
    }).finally(()=>{pending=undefined;});
  };
  tick();
  const timer=setInterval(tick,60_000);
  timer.unref();
  return async()=>{
    clearInterval(timer);
    await pending;
  };
}

export async function taskSeries({db,req,res,p,m}:RequestContext){
  if(p==='/api/task-series'&&m==='GET')return json(res,await listTaskSeries(db));
  if(p==='/api/task-series'&&m==='POST'){
    const input=await body(req);
    const first=date(input.first_due_date);
    const until=date(input.repeat_until);
    if(!first)fail(400,'初回の期限を指定してください');
    if(until&&until<first)fail(400,'終了日は初回の期限以降にしてください');
    const rule=choice(input.repeat_rule,['daily','weekly','monthly'],'daily');
    const id=randomUUID();
    await db.transaction(async transaction=>{
      const project=await projectId(transaction,input.project_id);
      await transaction.run(`INSERT INTO task_series
        (id,title,description,priority,estimate_minutes,category,project_id,repeat_rule,first_due_date,repeat_until,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`,[
        id,text(input.title,200,true),text(input.description,20000),choice(input.priority,['low','normal','high'],'normal'),
        integer(input.estimate_minutes,0,100000),text(input.category,100),project,rule,first,until,now(),
      ]);
      await generateDueTasks(transaction,tokyoDate(),id);
    });
    return json(res,{id},201);
  }
  const match=p.match(/^\/api\/task-series\/([a-f0-9-]+)$/);
  if(!match||m!=='PUT')return;
  const input=await body(req);
  if(typeof input.enabled!=='boolean')fail(400,'有効・停止を指定してください');
  const enabled=input.enabled;
  const id=match[1];
  await db.transaction(async transaction=>{
    const [series]=await transaction.all<TaskSeries>('SELECT * FROM task_series WHERE id=?',[id]);
    if(!series)fail(404,'繰り返し設定が存在しません');
    let next=series.next_index;
    if(enabled&&!series.enabled){
      // A paused series resumes from today without creating tasks for days while paused.
      next=firstIndexOnOrAfter(series,tokyoDate());
    }
    await transaction.run('UPDATE task_series SET enabled=?,next_index=? WHERE id=?',[enabled?1:0,next,id]);
    if(enabled)await generateDueTasks(transaction,tokyoDate(),id);
  });
  return json(res,{ok:true});
}
