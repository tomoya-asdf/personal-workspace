import type { Queries } from '../database/connection.ts';
import type { ActiveTimer, Event, Note, TimerSession, WorkspaceState } from '../shared/models.js';
import { json, type RequestContext } from './http.ts';
import { listProjects } from './projects.ts';
import { calculateTaskProgress, readTasks } from './task-graph.ts';
import { listTaskSeries } from './task-series.ts';
import { active } from './timer.ts';
import { now } from './security.ts';

async function state(db:Queries,timer:ActiveTimer|null):Promise<WorkspaceState>{
  return {
    projects:await listProjects(db),
    task_series:await listTaskSeries(db),
    tasks:calculateTaskProgress(await readTasks(db)),
    events:await db.all<Event>('SELECT * FROM events ORDER BY start_at'),
    notes:await db.all<Note>('SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY pinned DESC,updated_at DESC'),
    timer,
    history:await db.all<TimerSession>('SELECT * FROM timer_sessions WHERE active_slot IS NULL ORDER BY ended_at DESC LIMIT 500'),
    server_now:now(),
  };
}

export async function stateRoutes({db,res,p,m}:RequestContext){
    if(p==='/api/state'&&m==='GET'){
      const timer=await active(db);
      return json(res,await db.transaction(transaction=>state(transaction,timer)));
    }
    if(p==='/api/watch'&&m==='GET'){const timer=await active(db);return json(res,{timer,server_now:now(),tasks:await db.all("SELECT id,title,due_date,status FROM tasks WHERE status<>'done' AND due_date IS NOT NULL"),events:await db.all('SELECT id,title,start_at,end_at,all_day,repeat_rule,repeat_until FROM events'),history:await db.all("SELECT id,task_title,kind,status,ended_at FROM timer_sessions WHERE status='completed' ORDER BY ended_at DESC LIMIT 500")});}
    if(p==='/api/export'&&m==='GET')return json(res,await db.transaction(async transaction=>({
      format:'personal-workspace/2',
      exported_at:now(),
      projects:await listProjects(transaction),
      task_series:await listTaskSeries(transaction),
      tasks:calculateTaskProgress(await readTasks(transaction)),
      events:await transaction.all('SELECT * FROM events'),
      notes:await transaction.all('SELECT * FROM notes WHERE deleted_at IS NULL'),
      note_revisions:await transaction.all('SELECT note_revisions.* FROM note_revisions JOIN notes ON notes.id=note_revisions.note_id WHERE notes.deleted_at IS NULL'),
      attachments:await transaction.all('SELECT attachments.id,note_id,filename,mime,size_bytes,attachments.created_at FROM attachments JOIN notes ON notes.id=attachments.note_id WHERE notes.deleted_at IS NULL'),
      timer_sessions:await transaction.all('SELECT id,task_id,task_title,kind,status,duration_seconds,elapsed_seconds,started_at,segment_started_at,ended_at,project_id FROM timer_sessions'),
    })));
}
