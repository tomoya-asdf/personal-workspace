import type { Queries } from '../database/connection.ts';
import type { EffortReport, EffortRow, TaskRecord, TimerSession } from '../shared/models.js';
import { fail, json, type RequestContext } from './http.ts';
import { addDays, isoDay, tokyoDate, tokyoStart } from './planning-dates.ts';
import { listProjects } from './projects.ts';
import { advanceTimer } from './timer.ts';
import { choice, date } from './validation.ts';

export function reportRange(period:'week'|'month',anchor:string){
  const start=new Date(anchor);
  if(period==='week'){
    const mondayOffset=(start.getUTCDay()+6)%7;
    const first=isoDay(addDays(anchor,-mondayOffset));
    return {start_date:first,end_date:isoDay(addDays(first,7))};
  }
  start.setUTCDate(1);
  const first=isoDay(start);
  start.setUTCMonth(start.getUTCMonth()+1);
  return {start_date:first,end_date:isoDay(start)};
}

export async function effortReport(db:Queries,period:'week'|'month',anchor:string):Promise<EffortReport>{
  const range=reportRange(period,anchor);
  const start=tokyoStart(range.start_date);
  const end=tokyoStart(range.end_date);
  const projects=await listProjects(db);
  const rows=new Map<string|null,EffortRow>([...projects.map(project=>[project.id,project.name] as const),[null,null]]
    .map(([id,name])=>[id,{project_id:id,project_name:name,planned_minutes:0,actual_seconds:0,completed_tasks:0}]));
  const tasks=await db.all<Pick<TaskRecord,'project_id'|'due_date'|'created_at'|'estimate_minutes'|'completed_at'>>(
    `SELECT project_id,due_date,created_at,estimate_minutes,completed_at FROM tasks
     WHERE (due_date>=? AND due_date<?) OR (due_date IS NULL AND created_at>=? AND created_at<?)
        OR (completed_at>=? AND completed_at<?)`,
    [range.start_date,range.end_date,start,end,start,end],
  );
  for(const task of tasks){
    const row=rows.get(task.project_id)??rows.get(null)!;
    const plannedDate=task.due_date??tokyoDate(Date.parse(task.created_at));
    if(plannedDate>=range.start_date&&plannedDate<range.end_date)row.planned_minutes+=task.estimate_minutes;
    if(task.completed_at&&task.completed_at>=start&&task.completed_at<end)row.completed_tasks++;
  }
  const sessions=await db.all<Pick<TimerSession,'project_id'|'elapsed_seconds'>>(
    `SELECT project_id,elapsed_seconds FROM timer_sessions
     WHERE kind='focus' AND status IN ('completed','stopped') AND ended_at>=? AND ended_at<?`,[start,end],
  );
  for(const session of sessions)(rows.get(session.project_id)??rows.get(null)!).actual_seconds+=session.elapsed_seconds;
  return {...range,rows:[...rows.values()]};
}

export async function effort({db,res,p,m,url}:RequestContext){
  if(p!=='/api/effort'||m!=='GET')return;
  const period=choice(url.searchParams.get('period')??undefined,['week','month'],'week');
  const anchor=date(url.searchParams.get('date'))??tokyoDate();
  if(anchor<'0001-01-01'||anchor>'9998-12-31')fail(400,'基準日は0001年から9998年の範囲で指定してください');
  return json(res,await db.transaction(async transaction=>{
    await advanceTimer(transaction);
    return effortReport(transaction,period,anchor);
  }));
}
