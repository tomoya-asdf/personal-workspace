import type { Queries } from '../database/connection.ts';
import type { ActiveTimer, Event, Note, TimerSession, WorkspaceState } from '../shared/models.js';
import { listGoals } from './goals.ts';
import { json, type RequestContext } from './http.ts';
import { listProjects } from './projects.ts';
import { calculateTaskProgress, readTasks } from './task-graph.ts';
import { listTaskSeries } from './task-series.ts';
import { advanceTimer, timerPreferences, timerSounds } from './timer.ts';
import { now } from './security.ts';

async function recordedFocusSeconds(db:Queries) {
  const [focus]=await db.all<{seconds:number|string}>(`SELECT COALESCE(SUM(elapsed_seconds),0) AS seconds FROM timer_sessions
    WHERE active_slot IS NULL AND kind='focus'`);
  return Number(focus.seconds);
}

async function state(db:Queries,timer:ActiveTimer|null):Promise<WorkspaceState>{
  return {
    goals:await listGoals(db),
    projects:await listProjects(db),
    task_series:await listTaskSeries(db),
    tasks:calculateTaskProgress(await readTasks(db)),
    events:await db.all<Event>('SELECT * FROM events ORDER BY start_at'),
    notes:await db.all<Note>('SELECT * FROM notes WHERE deleted_at IS NULL ORDER BY pinned DESC,updated_at DESC'),
    timer,
    timer_preferences:await timerPreferences(db),
    timer_sounds:await timerSounds(db),
    recorded_focus_seconds:await recordedFocusSeconds(db),
    history:await db.all<TimerSession>(`SELECT t.*,c.rounds AS cycle_rounds FROM timer_sessions t LEFT JOIN timer_cycles c ON c.id=t.cycle_id
      WHERE t.active_slot IS NULL ORDER BY t.ended_at DESC LIMIT 500`),
    server_now:now(),
  };
}

export async function stateRoutes({db,res,p,m}:RequestContext){
    if(p==='/api/state'&&m==='GET'){
      return json(res,await db.transaction(async transaction=>state(transaction,await advanceTimer(transaction))));
    }
    if(p==='/api/watch'&&m==='GET')return json(res,await db.transaction(async tx=>({
      timer:await advanceTimer(tx),server_now:now(),timer_sounds:await timerSounds(tx),
      recorded_focus_seconds:await recordedFocusSeconds(tx),
      tasks:await tx.all("SELECT id,title,due_date,status FROM tasks WHERE status<>'done' AND due_date IS NOT NULL"),
      events:await tx.all('SELECT id,title,start_at,end_at,all_day,repeat_rule,repeat_until FROM events'),
      history:await tx.all(`SELECT t.id,t.task_title,t.kind,t.status,t.ended_at,t.break_type,t.cycle_round,c.rounds AS cycle_rounds
        FROM timer_sessions t LEFT JOIN timer_cycles c ON c.id=t.cycle_id
        WHERE t.status='completed' ORDER BY t.ended_at DESC LIMIT 500`),
    })));
    if(p==='/api/export'&&m==='GET')return json(res,await db.transaction(async transaction=>({
      format:'personal-workspace/2',
      exported_at:now(),
      goals:await listGoals(transaction),
      projects:await listProjects(transaction),
      task_series:await listTaskSeries(transaction),
      tasks:calculateTaskProgress(await readTasks(transaction)),
      events:await transaction.all('SELECT * FROM events'),
      notes:await transaction.all('SELECT * FROM notes WHERE deleted_at IS NULL'),
      note_revisions:await transaction.all('SELECT note_revisions.* FROM note_revisions JOIN notes ON notes.id=note_revisions.note_id WHERE notes.deleted_at IS NULL'),
      attachments:await transaction.all('SELECT attachments.id,note_id,filename,mime,size_bytes,attachments.created_at FROM attachments JOIN notes ON notes.id=attachments.note_id WHERE notes.deleted_at IS NULL'),
      timer_sessions:await transaction.all(`SELECT id,task_id,task_title,kind,status,duration_seconds,elapsed_seconds,elapsed_milliseconds,
        started_at,segment_started_at,ended_at,project_id,cycle_id,cycle_round,break_type,awaiting_start,finish_reason FROM timer_sessions`),
      timer_cycles:await transaction.all('SELECT * FROM timer_cycles'),
      timer_preferences:await timerPreferences(transaction),
      timer_sounds:await timerSounds(transaction),
    })));
}
