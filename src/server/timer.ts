import { randomUUID } from 'node:crypto';
import type { Queries } from '../database/connection.ts';
import type { ActiveTimer, TaskRecord, TimerPhase, TimerPreferences, TimerSession, TimerSounds } from '../shared/models.js';
import { body, fail, json, type RequestContext } from './http.ts';
import { enqueueNotification } from './notifications.ts';
import { projectId } from './projects.ts';
import { choice, integer, taskId } from './validation.ts';

type Cycle = {
  id:string; focus_seconds:number; break_seconds:number; long_break_seconds:number|null; rounds:number;
  auto_start_break:number; auto_start_focus:number; completed_focus_rounds:number; prior_focus_seconds:number;
};
type Phase = Pick<TimerSession,'task_id'|'task_title'|'kind'|'duration_seconds'|'project_id'|'cycle_id'|'cycle_round'|'break_type'>;
type PreferenceRow = Omit<TimerPreferences,'auto_start_break'|'auto_start_focus'> & {auto_start_break:number;auto_start_focus:number};
const iso = (time:number) => new Date(time).toISOString();

export async function timerPreferences(db:Queries):Promise<TimerPreferences> {
  const [row]=await db.all<PreferenceRow>('SELECT focus_minutes,short_break_minutes,long_break_minutes,auto_start_break,auto_start_focus FROM timer_preferences WHERE slot=1');
  return {...row,auto_start_break:!!row.auto_start_break,auto_start_focus:!!row.auto_start_focus};
}

export async function timerSounds(db:Queries):Promise<TimerSounds|null> {
  const [row]=await db.all<{sounds:string|null}>('SELECT sounds FROM timer_preferences WHERE slot=1');
  return row.sounds===null?null:JSON.parse(row.sounds) as TimerSounds;
}

function bool(input:unknown,fallback:boolean) {
  if(input===undefined)return fallback;
  if(typeof input!=='boolean')fail(400,'自動開始の設定が無効です');
  return input;
}

function elapsed(timer:TimerSession,time:number) {
  const running=timer.segment_started_at?Math.max(0,time-Date.parse(timer.segment_started_at)):0;
  return Math.min(timer.duration_seconds*1000,(timer.elapsed_milliseconds??timer.elapsed_seconds*1000)+running);
}

function nextPhase(timer:TimerSession,cycle:Cycle|undefined,completed:boolean):TimerPhase|null {
  if(!cycle||timer.break_type==='long')return null;
  if(timer.kind==='break')return 'focus';
  if(completed&&cycle.completed_focus_rounds+1>=cycle.rounds)return cycle.long_break_seconds?'long-break':null;
  return 'short-break';
}

function presentation(timer:TimerSession,cycle:Cycle|undefined,time:number):ActiveTimer {
  const phase=timer.kind==='focus'?'focus':timer.break_type==='long'?'long-break':cycle?'short-break':'single-break';
  return {...timer,phase,next_phase:nextPhase(timer,cycle,true),
    remaining_seconds:Math.ceil((timer.duration_seconds*1000-elapsed(timer,time))/1000),
    cycle_rounds:cycle?.rounds??null,completed_focus_rounds:cycle?.completed_focus_rounds??0,prior_focus_seconds:cycle?.prior_focus_seconds??0};
}

async function insertPhase(db:Queries,phase:Phase,time:number,start:boolean):Promise<TimerSession> {
  const id=randomUUID(),startedAt=iso(time),segment=start?startedAt:null,status=start?'running':'paused',awaiting=start?0:1;
  await db.run(`INSERT INTO timer_sessions
    (id,task_id,task_title,kind,status,duration_seconds,elapsed_seconds,started_at,segment_started_at,project_id,active_slot,cycle_id,cycle_round,break_type,awaiting_start)
    VALUES (?,?,?,?,?,?,0,?,?,?,1,?,?,?,?)`,[id,phase.task_id,phase.task_title,phase.kind,status,phase.duration_seconds,
    startedAt,segment,phase.project_id,phase.cycle_id,phase.cycle_round,phase.break_type,awaiting]);
  return {...phase,id,status,elapsed_seconds:0,elapsed_milliseconds:null,started_at:startedAt,segment_started_at:segment,
    ended_at:null,active_slot:1,revision:0,awaiting_start:awaiting,finish_reason:null};
}

async function readCycle(db:Queries,cycleId:string|null) {
  if(!cycleId)return undefined;
  const [cycle]=await db.all<Cycle>(`SELECT c.*,
    (SELECT CAST(COUNT(*) AS INTEGER) FROM timer_sessions WHERE cycle_id=c.id AND kind='focus' AND status='completed') AS completed_focus_rounds,
    (SELECT COALESCE(SUM(elapsed_seconds),0) FROM timer_sessions WHERE cycle_id=c.id AND kind='focus' AND active_slot IS NULL) AS prior_focus_seconds
    FROM timer_cycles c WHERE c.id=?`,[cycleId]);
  return cycle?{...cycle,prior_focus_seconds:Number(cycle.prior_focus_seconds)}:undefined;
}

async function successor(db:Queries,timer:TimerSession,cycle:Cycle,phase:TimerPhase,time:number,completedFocus:number) {
  const focus=phase==='focus';
  return insertPhase(db,{task_id:timer.task_id,task_title:timer.task_title,project_id:timer.project_id,
    kind:focus?'focus':'break',break_type:focus?null:phase==='long-break'?'long':'short',
    duration_seconds:focus?cycle.focus_seconds:phase==='long-break'?cycle.long_break_seconds!:cycle.break_seconds,
    cycle_id:cycle.id,cycle_round:focus?completedFocus+1:timer.cycle_round,
  },time,!!(focus?cycle.auto_start_focus:cycle.auto_start_break));
}

async function finish(db:Queries,timer:TimerSession,status:'completed'|'stopped',time:number,reason:'skip'|'reset'|null=null) {
  const spent=elapsed(timer,time);
  await db.run(`UPDATE timer_sessions SET status=?,elapsed_seconds=?,elapsed_milliseconds=?,ended_at=?,segment_started_at=NULL,
    active_slot=NULL,awaiting_start=0,finish_reason=?,revision=revision+1 WHERE id=?`,[status,Math.floor(spent/1000),spent,iso(time),reason,timer.id]);
}

// All timer changes run in the workspace write transaction.
export async function advanceTimer(db:Queries,time=Date.now()):Promise<ActiveTimer|null> {
  let [timer]=await db.all<TimerSession>('SELECT * FROM timer_sessions WHERE active_slot=1');
  if(!timer)return null;
  const cycle=await readCycle(db,timer.cycle_id);
  while(timer.status==='running'&&timer.segment_started_at){
    const deadline=Date.parse(timer.segment_started_at)+timer.duration_seconds*1000-(timer.elapsed_milliseconds??timer.elapsed_seconds*1000);
    if(deadline>time)break;
    const next=nextPhase(timer,cycle,true);
    await finish(db,timer,'completed',deadline);
    const eventId=`timer:${timer.id}`;
    if(cycle&&timer.kind==='focus'){
      cycle.completed_focus_rounds++;
      cycle.prior_focus_seconds+=timer.duration_seconds;
      if(cycle.completed_focus_rounds===cycle.rounds){
        await db.run("UPDATE timer_cycles SET status='completed',ended_at=? WHERE id=?",[iso(deadline),cycle.id]);
        await enqueueNotification(db,'cycle-ended',eventId,deadline,time);
      }
    }
    await enqueueNotification(db,timer.kind==='focus'?'focus-ended':'break-ended',eventId,deadline,time);
    if(!cycle||!next)return null;
    timer=await successor(db,timer,cycle,next,deadline,cycle.completed_focus_rounds);
  }
  return presentation(timer,cycle,time);
}

export async function timer({db,req,res,p,m}:RequestContext) {
  if(p==='/api/timer/completions'&&m==='GET'){
    const time=Date.now();
    const history=await db.all(`SELECT id,kind,break_type,ended_at FROM timer_sessions
      WHERE status='completed' AND ended_at>=? AND ended_at<=? ORDER BY ended_at DESC`,[iso(time-20_000),iso(time)]);
    return json(res,{history,server_now:iso(time)});
  }
  if(p==='/api/timer/preferences'&&m==='GET')return json(res,await timerPreferences(db));
  if(p==='/api/timer/sounds'&&m==='PUT'){
    const input=await body(req);
    for(const key of Object.keys(input)){
      if(!['initialize','start','focus','short','long','tick'].includes(key))fail(400,'タイマー音の設定項目が無効です');
    }
    if(input.initialize!==undefined&&typeof input.initialize!=='boolean')fail(400,'タイマー音の初期化設定が無効です');
    return json(res,await db.transaction(async tx=>{
      const saved=await timerSounds(tx);
      const signals=['off','bell','chime'] as const;
      const next:TimerSounds={
        start:choice(input.start,signals,saved?.start??'off'),
        focus:choice(input.focus,signals,saved?.focus??'off'),
        short:choice(input.short,signals,saved?.short??'off'),
        long:choice(input.long,signals,saved?.long??'off'),
        tick:choice(input.tick,['off','clock','high-tick'],saved?.tick??'off'),
      };
      if(saved&&input.initialize)return saved;
      await tx.run('UPDATE timer_preferences SET sounds=? WHERE slot=1',[JSON.stringify(next)]);
      return next;
    }));
  }
  if(p==='/api/timer/preferences'&&m==='PUT'){
    const input=await body(req);
    return json(res,await db.transaction(async tx=>{
      const saved=await timerPreferences(tx);
      await tx.run(`UPDATE timer_preferences SET focus_minutes=?,short_break_minutes=?,long_break_minutes=?,
        auto_start_break=?,auto_start_focus=? WHERE slot=1`,[
        integer(input.focus_minutes,1,180,saved.focus_minutes),integer(input.short_break_minutes,1,60,saved.short_break_minutes),
        integer(input.long_break_minutes,1,60,saved.long_break_minutes),Number(bool(input.auto_start_break,saved.auto_start_break)),
        Number(bool(input.auto_start_focus,saved.auto_start_focus)),
      ]);
      return timerPreferences(tx);
    }));
  }
  if(p==='/api/timer/start'&&m==='POST'){
    const input=await body(req);
    const mode=choice(input.mode,['single','pomodoro'],'single');
    const kind=choice(input.kind,['focus','break'],'focus');
    if(mode==='pomodoro'&&kind!=='focus')fail(400,'ポモドーロは集中から開始します');
    const started=await db.transaction(async tx=>{
      if(await advanceTimer(tx))return null;
      const settings=mode==='pomodoro'?await timerPreferences(tx):null;
      const duration=integer(input.minutes,1,180,settings?.focus_minutes??(kind==='focus'?25:5))*60;
      const cycle:Cycle|undefined=settings?{
        id:randomUUID(),focus_seconds:duration,break_seconds:integer(input.break_minutes,1,60,settings.short_break_minutes)*60,
        long_break_seconds:settings.long_break_minutes*60,rounds:integer(input.rounds,2,8,4),
        auto_start_break:Number(settings.auto_start_break),auto_start_focus:Number(settings.auto_start_focus),
        completed_focus_rounds:0,prior_focus_seconds:0,
      }:undefined;
      const id=await taskId(tx,input.task_id);
      const [task]=id?await tx.all<Pick<TaskRecord,'title'|'project_id'>>('SELECT title,project_id FROM tasks WHERE id=?',[id]):[];
      const requested=await projectId(tx,input.project_id);
      if(task?.project_id&&requested&&task.project_id!==requested)fail(400,'タスクと同じプロジェクトを選択してください');
      const time=Date.now();
      if(cycle)await tx.run(`INSERT INTO timer_cycles (id,focus_seconds,break_seconds,rounds,started_at,status,long_break_seconds,auto_start_break,auto_start_focus)
        VALUES (?,?,?,?,?,'running',?,?,?)`,[cycle.id,cycle.focus_seconds,cycle.break_seconds,cycle.rounds,iso(time),
        cycle.long_break_seconds,cycle.auto_start_break,cycle.auto_start_focus]);
      const phase=await insertPhase(tx,{task_id:id,task_title:task?.title??'',project_id:task?.project_id??requested,kind,
        duration_seconds:duration,cycle_id:cycle?.id??null,cycle_round:cycle?1:null,break_type:null},time,true);
      return presentation(phase,cycle,time);
    });
    if(!started)fail(409,'タイマーは既に稼働中です');
    return json(res,started);
  }
  if(p==='/api/timer/action'&&m==='POST'){
    const input=await body(req);
    const action=choice(input.action,['start','pause','resume','stop','skip','reset'],'stop');
    const revision=integer(input.revision,0,2_147_483_647,-1);
    const result=await db.transaction(async tx=>{
      const time=Date.now();
      const current=await advanceTimer(tx,time);
      if(!current||current.id!==input.id||(revision!==-1&&current.revision!==revision))return;
      if(action==='pause'&&current.status==='running'){
        const spent=elapsed(current,time);
        await tx.run(`UPDATE timer_sessions SET status='paused',elapsed_seconds=?,elapsed_milliseconds=?,segment_started_at=NULL,
          revision=revision+1 WHERE id=?`,[Math.floor(spent/1000),spent,current.id]);
      }else if((action==='resume'||(action==='start'&&current.awaiting_start))&&current.status==='paused'){
        await tx.run(`UPDATE timer_sessions SET status='running',started_at=?,segment_started_at=?,awaiting_start=0,
          revision=revision+1 WHERE id=?`,[current.awaiting_start?iso(time):current.started_at,iso(time),current.id]);
      }else if(action==='stop'||action==='skip'||action==='reset'){
        await finish(tx,current,'stopped',time,action==='stop'?null:action);
        if(action==='stop'){
          if(current.cycle_id)await tx.run("UPDATE timer_cycles SET status='stopped',ended_at=? WHERE id=? AND status='running'",[iso(time),current.cycle_id]);
          return null;
        }
        if(action==='reset')await insertPhase(tx,current,time,false);
        else{
          const cycle=await readCycle(tx,current.cycle_id);
          const next=nextPhase(current,cycle,false);
          if(cycle&&next)await successor(tx,current,cycle,next,time,cycle.completed_focus_rounds);
        }
      }else return;
      return advanceTimer(tx,time);
    });
    if(result===undefined)fail(409,'タイマーの状態が変わりました。最新の状態を確認してください');
    return json(res,result);
  }
}
