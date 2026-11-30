import type { RequestContext } from './http.ts';
import { body, fail, json } from './http.ts';
import { randomUUID } from 'node:crypto';
import type { Queries } from '../database/connection.ts';
import type { Task, TimerSession } from '../shared/models.js';
import { now } from './security.ts';
import { choice, integer, taskId } from './validation.ts';
function remaining(t:TimerSession){return Math.max(0,t.duration_seconds-t.elapsed_seconds-(t.status==='running'&&t.segment_started_at?Math.max(0,Math.floor((Date.now()-Date.parse(t.segment_started_at))/1000)):0));}
export async function active(db:Queries){let [t]=await db.all<TimerSession>('SELECT * FROM timer_sessions WHERE active_slot=1');if(t?.segment_started_at&&t.status==='running'&&remaining(t)===0){const end=new Date(Date.parse(t.segment_started_at)+(t.duration_seconds-t.elapsed_seconds)*1000).toISOString();await db.run("UPDATE timer_sessions SET status='completed',elapsed_seconds=duration_seconds,ended_at=?,segment_started_at=NULL,active_slot=NULL WHERE id=? AND status='running' AND segment_started_at=?",[end,t.id,t.segment_started_at]);[t]=await db.all<TimerSession>('SELECT * FROM timer_sessions WHERE active_slot=1');}return t?{...t,remaining_seconds:remaining(t)}:null;}

export async function timer({db,req,res,p,m}:RequestContext) {
    if(p==='/api/timer/start'&&m==='POST'){if(await active(db))fail(409,'タイマーは既に稼働中です');const b=await body(req),kind=choice(b.kind,['focus','break'],'focus'),duration=integer(b.minutes,1,180,kind==='focus'?25:5)*60,id=await taskId(db,b.task_id),title=id?(await db.all<Pick<Task,'title'>>('SELECT title FROM tasks WHERE id=?',[id]))[0]?.title||'':'',time=now();try{await db.run('INSERT INTO timer_sessions (id,task_id,task_title,kind,status,duration_seconds,elapsed_seconds,started_at,segment_started_at,active_slot) VALUES (?,?,?,?,?,?,?,?,?,1)',[randomUUID(),id,title,kind,'running',duration,0,time,time]);}catch(e){if(await active(db))fail(409,'タイマーは既に稼働中です');throw e;}return json(res,await active(db));}
    if(p==='/api/timer/action'&&m==='POST'){const b=await body(req),t=await active(db);if(!t||t.id!==b.id)fail(409,'タイマーは終了または変更されています');const action=choice(b.action,['pause','resume','stop'],'stop'),time=now(),elapsed=t.duration_seconds-remaining(t);let n=0;if(action==='pause'&&t.status==='running')n=await db.run("UPDATE timer_sessions SET status='paused',elapsed_seconds=?,segment_started_at=NULL WHERE id=? AND status='running' AND segment_started_at=?",[elapsed,t.id,t.segment_started_at]);if(action==='resume'&&t.status==='paused')n=await db.run("UPDATE timer_sessions SET status='running',segment_started_at=? WHERE id=? AND status='paused' AND elapsed_seconds=?",[time,t.id,t.elapsed_seconds]);if(action==='stop')n=await db.run("UPDATE timer_sessions SET status='stopped',elapsed_seconds=?,ended_at=?,segment_started_at=NULL,active_slot=NULL WHERE id=? AND status=? AND elapsed_seconds=?",[elapsed,time,t.id,t.status,t.elapsed_seconds]);if(!n)fail(409,'タイマーの状態が変わりました');return json(res,await active(db));}

  return undefined;
}
