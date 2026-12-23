import { version } from '../version.ts';
import { searchKinds } from './search.ts';

type Schema=Record<string,unknown>;
type Method='get'|'post'|'put'|'delete';
const str={type:'string'};
const int={type:'integer'};
const bool={type:'boolean'};
const id={type:'string',pattern:'^[a-f0-9-]+$'};
const nullableId={type:['string','null']};
const date={type:'string',format:'date'};
const dateTime={type:'string',format:'date-time'};
const flag={anyOf:[bool,{enum:[0,1]}]};
const binary={type:'string',format:'binary'};
const object=(properties:Record<string,Schema>={},required:string[]=Object.keys(properties)):Schema=>
  ({type:'object',properties,...(required.length?{required}:{})});
const array=(items:Schema):Schema=>({type:'array',items});
const ref=(name:string)=>({$ref:'#/components/schemas/'+name});
const choices=(...values:string[])=>({type:'string',enum:values});
const query=(name:string,schema:Schema,required=false)=>({name,in:'query',required,schema});
const content=(schema:Schema,mime='application/json')=>({[mime]:{schema}});
const ok=object({ok:{const:true}});
const created=object({id});
const limited=(maxLength:number)=>({type:'string',maxLength});
const range=(minimum:number,maximum:number)=>({type:'integer',minimum,maximum});
const priority=choices('low','normal','high');
const taskStatus=choices('todo','doing','done');
const goalFields={title:limited(200),description:limited(5000),due_date:{type:['string','null'],format:'date'},status:taskStatus};
const taskFields={title:limited(200),description:str,priority,category:limited(100),project_id:nullableId,estimate_minutes:range(0,100000)};
const repeat=choices('daily','weekly','monthly');
const timerPhase=choices('focus','short-break','long-break','single-break');
const timerPreferences={focus_minutes:range(1,180),short_break_minutes:range(1,60),long_break_minutes:range(1,60),auto_start_break:bool,auto_start_focus:bool};
const timerSignal=choices('off','bell','chime');
const timerSoundFields={start:timerSignal,focus:timerSignal,short:timerSignal,long:timerSignal,tick:choices('off','clock','high-tick')};
const timerSounds={anyOf:[object(timerSoundFields),{type:'null'}]};
const notificationPreferences=object({'focus-ended':bool,'break-ended':bool,'cycle-ended':bool,'calendar-reminder':bool},[]);
const pushSubscription=object({endpoint:{type:'string',format:'uri'},keys:object({p256dh:str,auth:str})});
const baseRecord={id,title:str,created_at:dateTime,updated_at:dateTime};
const attachment=object({id,note_id:id,filename:str,relative_path:str,mime:str,size_bytes:range(0,5_000_000_000),created_at:dateTime,password_protected:bool,locked:bool});
const searchKind=choices(...searchKinds);
const schemas={
  Error:object({error:str}),
  Task:object({...baseRecord,...taskFields,status:taskStatus,progress:int}),
  Event:object({...baseRecord,start_at:str,end_at:str,all_day:{enum:[0,1]},category:str,reminder_minutes:{anyOf:[range(0,10080),{type:'null'}]}}),
  Note:object({...baseRecord,content:str,folder:str,tags:str,version:int,password_protected:bool,locked:bool}),
  Project:object({id,name:str,description:str,goal_id:nullableId,created_at:dateTime,updated_at:dateTime}),
  Goal:object({id,...goalFields,created_at:dateTime,updated_at:dateTime}),
  TaskSeries:object({id,...taskFields,first_due_date:date,repeat_rule:repeat,enabled:{enum:[0,1]}}),
  Timer:object({id,phase:timerPhase,next_phase:{anyOf:[timerPhase,{type:'null'}]},revision:int,
    status:choices('running','paused'),duration_seconds:int,elapsed_seconds:int,completed_focus_rounds:int,prior_focus_seconds:int}),
  SearchHit:object({kind:searchKind,id,title:str,excerpt:str,updated_at:dateTime}),
};
const activeTimer={anyOf:[ref('Timer'),{type:'null'}]};
const watched={timer:activeTimer,server_now:dateTime,recorded_focus_seconds:int,timer_sounds:timerSounds};
const state=object({...watched,goals:array(ref('Goal')),projects:array(ref('Project')),task_series:array(ref('TaskSeries')),
  tasks:array(ref('Task')),events:array(ref('Event')),notes:array(ref('Note')),history:array(object()),
  timer_preferences:object(timerPreferences)});
const errorDescriptions:Record<number,string>={
  400:'Invalid input',401:'Authentication required or invalid credential',403:'Invalid request origin or mutation header',
  404:'Resource not found',409:'Conflicting state',413:'Payload too large',415:'Unsupported content type',
  423:'Record is password locked',429:'Rate limit exceeded',500:'Server error',503:'Web Push is not configured',
};

type Options={
  scope?:'public'|'admin'|'kiosk';
  input?:Schema;
  output?:Schema;
  status?:200|201|202;
  optionalBody?:boolean;
  params?:ReturnType<typeof query>[];
  errors?:number[];
  rawInput?:boolean;
  rawOutput?:boolean;
};
const paths:Record<string,Partial<Record<Method,object>>>={};

function add(method:Method,path:string,summary:string,options:Options={}){
  const {scope='admin',input,output=ok,optionalBody,params=[],status=200,errors=[],rawInput,rawOutput}=options;
  const security:Record<string,string[]>={};
  if(scope==='admin')security.adminSession=[];
  if(scope==='kiosk')security.kioskSession=[];
  if(method!=='get')security.mutationHeader=[];
  const failures=new Set([500,...(method==='get'?[]:[403]),...(scope==='public'?[]:[401]),
    ...(input&&!rawInput?[400,413,415]:[]),...errors]);
  const responses=Object.fromEntries([...failures].sort().map(code=>
    [code,{description:errorDescriptions[code],content:content(ref('Error'))}]));
  const success={
    description:status===201?'Created':status===202?'Accepted':'OK',
    content:rawOutput?{'application/octet-stream':{schema:binary},'image/*':{schema:binary}}:content(output),
    ...(path==='/api/login'||path==='/api/kiosk/pair'||path.endsWith('/logout')?
      {headers:{'Set-Cookie':{schema:str}}}:{}),
  };
  const parameters=[...Array.from(path.matchAll(/\{(\w+)\}/g),([,name])=>
    ({name,in:'path',required:true,schema:name==='version'?range(1,2147483646):name==='index'?range(0,4768):id})),...params];
  (paths[path]??={})[method]={
    operationId:method+path.replace(/[^a-zA-Z0-9]+/g,'_').replace(/_$/,''),
    summary,security:Object.keys(security).length?[security]:[],
    ...(parameters.length?{parameters}:{}),
    ...(input?{requestBody:{required:!optionalBody,content:content(input,rawInput?'application/octet-stream':undefined)}}:{}),
    responses:{[status]:success,...responses},
  };
}

add('get','/health','Check service and database health',{scope:'public',output:object({ok:{const:true},version:str})});
add('get','/openapi.json','Read this OpenAPI document',{scope:'public',output:object()});
add('post','/api/login','Create an administrator session',{scope:'public',input:object({password:{type:'string',format:'password'}}),errors:[401,429]});
add('post','/api/logout','End the current administrator session',{input:object({push_endpoint:str},[]),optionalBody:true});
add('get','/api/state','Read workspace state',{output:state});
add('get','/api/watch','Read CLI watch state',{output:object({...watched,tasks:array(object({id,title:str,due_date:date,status:taskStatus})),
  events:array(object()),history:array(object())})});
add('get','/api/export','Export workspace data as JSON',{output:object({format:{const:'personal-workspace/2'},
  exported_at:dateTime,goals:array(ref('Goal')),projects:array(ref('Project')),tasks:array(ref('Task')),events:array(ref('Event')),notes:array(ref('Note')),
  task_series:array(ref('TaskSeries')),attachments:array(attachment),note_revisions:array(object()),timer_sessions:array(object()),
  timer_cycles:array(object()),timer_preferences:object(timerPreferences),timer_sounds:timerSounds})});
add('get','/api/search','Search goals, projects, tasks, events and notes',{
  params:[query('q',{type:'string',minLength:1,maxLength:120},true),query('kind',{...choices('all',...searchKinds),default:'all'})],
  output:object({results:{type:'array',items:ref('SearchHit'),maxItems:40},has_more:bool}),errors:[400],
});

const records:{path:string;name:string;fields:Record<string,Schema>;required:string[]}[]=[
  {path:'/api/tasks',name:'task',fields:{...taskFields,kiosk:flag,status:taskStatus,parent_id:nullableId,
    due_date:{type:['string','null']},predecessor_ids:array(id),checklist:array(object({title:str,completed:flag},['title']))},required:['title']},
  {path:'/api/events',name:'event',fields:{title:limited(200),start_at:str,end_at:str,all_day:flag,description:str,
    task_id:nullableId,project_id:nullableId,kiosk:flag,color:choices('blue','green','purple','orange','red'),
    category:limited(100),repeat_rule:choices('none','daily','weekly','monthly','yearly'),repeat_until:{type:['string','null']},reminder_minutes:{anyOf:[range(0,10080),{type:'null'}]}},
  required:['title','start_at','end_at']},
  {path:'/api/notes',name:'note',fields:{title:limited(200),content:limited(250000),folder:limited(100),tags:limited(300),
    task_id:nullableId,project_id:nullableId,kiosk:flag,pinned:flag},required:['title']},
];
for(const {path,name,fields,required} of records){
  add('post',path,'Create a '+name,{input:object(fields,required),output:created,status:201,errors:[409]});
  add('put',path+'/{id}','Update a '+name,{input:name==='note'?
    object({...fields,version:range(1,2147483646)},[...required,'version']):object(fields,required),errors:[404,409]});
  add('delete',path+'/{id}',name==='note'?'Move a note to trash':'Delete a '+name,{errors:[404,409]});
}
const note='/api/notes/{id}';
add('get','/api/notes/trash','List trashed notes',{output:array(object({id,title:str,folder:str,deleted_at:dateTime}))});
add('post',note+'/restore','Restore a trashed note',{errors:[404]});
add('delete',note+'/trash','Permanently delete a trashed note',{errors:[404]});
add('get',note+'/revisions','List note revisions',{output:array(object({note_id:id,version:int,title:str,content:str,updated_at:dateTime})),errors:[404]});
add('post',note+'/revisions/{version}','Restore a note revision',{input:object({version:range(1,2147483646)}),errors:[404,409]});
add('get',note+'/attachments','List note attachments',{output:array(attachment),errors:[404]});
add('post',note+'/attachments','Upload an attachment (up to 5 GB)',{input:binary,rawInput:true,
  params:[query('filename',str,true),query('path',str)],output:object({id,filename:str,relative_path:str,mime:str,size_bytes:int,url:str}),status:201,errors:[400,404,413,423]});
const uploadPath=note+'/attachment-uploads/{uploadId}';
const uploadedAttachment=object({id,filename:str,relative_path:str,mime:str,size_bytes:int,url:str});
const uploadState=object({id,size_bytes:int,chunk_bytes:int,concurrency:int,received:array(object({part_index:int,digest:str})),complete:bool,attachment:uploadedAttachment},['id','size_bytes','chunk_bytes','concurrency','received','complete']);
add('post',uploadPath,'Initialize or resume attachment upload',{input:object({filename:str,relative_path:str,size_bytes:range(0,5_000_000_000)},['filename','size_bytes']),output:uploadState,errors:[404,409,423,429]});
add('get',uploadPath,'Read attachment upload status',{output:uploadState,errors:[404,423]});
add('put',uploadPath+'/{index}','Store an attachment transport chunk',{input:binary,rawInput:true,params:[query('sha256',str,true)],errors:[400,404,409,413,415,423,429]});
add('post',uploadPath+'/complete','Finalize attachment upload',{output:uploadedAttachment,errors:[404,409,423]});
add('delete',uploadPath,'Cancel incomplete attachment upload',{errors:[404,409,423]});
add('delete',note+'/attachments/{attachmentId}','Delete a note attachment',{errors:[404]});
add('get','/api/attachments/{id}','Download a note attachment',{rawOutput:true,params:[query('download',{type:'integer',enum:[1]})],errors:[404]});
for(const resource of [note,'/api/attachments/{id}']){
  add('get',resource+'/access','Get password lock status',{output:object({password_protected:bool,locked:bool}),errors:[404,423]});
  add('post',resource+'/unlock','Unlock for the current session',{input:object({password:limited(256)}),errors:[401,404,423,429]});
  add('post',resource+'/lock','Set, remove or re-engage password lock',{input:object({password:{type:['string','null']}},[]),errors:[404,409,423]});
}

add('get','/api/devices','List kiosk devices',{output:array(object({id,name:str,created_at:dateTime},['id','name','created_at']))});
add('post','/api/devices','Generate a kiosk pairing code',{input:object({name:limited(100)}),output:object({id,code:str,expires_at:dateTime}),status:201});
add('delete','/api/devices/{id}','Revoke a kiosk device');
add('post','/api/kiosk/pair','Pair a kiosk device',{scope:'public',input:object({code:limited(24)}),errors:[429]});
add('get','/api/kiosk/state','Read published kiosk data',{scope:'kiosk',output:object({device:object({id,name:str}),events:array(object()),
  tasks:array(object()),notes:array(object()),server_now:dateTime})});
add('post','/api/kiosk/logout','Revoke the current kiosk device',{scope:'public'});

const goal=object(goalFields,['title']);
add('get','/api/goals','List goals',{output:array(ref('Goal'))});
add('post','/api/goals','Create a goal',{input:goal,output:created,status:201});
add('put','/api/goals/{id}','Update a goal',{input:goal,errors:[404]});
add('delete','/api/goals/{id}','Delete a goal and unlink its projects',{errors:[404]});

const project=object({name:limited(100),description:limited(5000),goal_id:nullableId},['name']);
add('get','/api/projects','List projects',{output:array(ref('Project'))});
add('post','/api/projects','Create a project',{input:project,output:created,status:201});
add('put','/api/projects/{id}','Update a project',{input:project,errors:[404]});
add('delete','/api/projects/{id}','Delete a project and unlink its records',{errors:[404]});
add('get','/api/task-series','List recurring task rules',{output:array(ref('TaskSeries'))});
add('post','/api/task-series','Create a recurring task rule',{input:object({...taskFields,first_due_date:date,repeat_rule:repeat,
  repeat_until:{type:['string','null']}},['title','first_due_date','repeat_rule']),output:created,status:201});
add('put','/api/task-series/{id}','Enable or stop a recurring task rule',{input:object({enabled:bool}),errors:[404]});
add('get','/api/effort','Read weekly or monthly effort in Tokyo time',{params:[query('period',choices('week','month')),query('date',date)],
  output:object({start_date:date,end_date:date,rows:array(object({project_id:nullableId,project_name:{type:['string','null']},
    planned_minutes:int,actual_seconds:int,completed_tasks:int}))}),errors:[400]});

add('post','/api/timer/start','Start a focus timer or Pomodoro cycle',{input:object({mode:choices('single','pomodoro'),
  kind:choices('focus','break'),minutes:range(1,180),break_minutes:range(1,60),rounds:range(2,8),task_id:nullableId,project_id:nullableId},[]),
  output:ref('Timer'),errors:[409]});
add('post','/api/timer/action','Transition the current timer phase',{input:object({id,revision:int,
  action:choices('start','pause','resume','stop','skip','reset')},['id','action']),output:activeTimer,errors:[409]});
add('get','/api/timer/preferences','Read timer defaults',{output:object(timerPreferences)});
add('put','/api/timer/preferences','Update timer defaults',{input:object(timerPreferences,[]),output:object(timerPreferences)});
add('put','/api/timer/sounds','Update shared timer sounds',{input:object({...timerSoundFields,initialize:bool},[]),output:object(timerSoundFields)});
add('get','/api/timer/completions','Read phases completed during the past 20 seconds',{output:object({history:array(object()),server_now:dateTime})});

add('get','/api/notifications','Read notification settings',{output:object({public_key:{type:['string','null']},preferences:notificationPreferences,
  devices:array(object({id,name:str,enabled:bool,preferences:notificationPreferences,needs_registration:bool}))})});
add('put','/api/notifications','Update notification preferences',{input:object({preferences:notificationPreferences})});
const pushDevice='/api/notifications/devices';
add('post',pushDevice,'Register or refresh a push subscription',{input:object({name:str,public_key:str,subscription:pushSubscription}),
  output:created,errors:[409,503]});
add('put',pushDevice+'/{id}','Update a push device',{input:object({name:str,enabled:bool,preferences:notificationPreferences},[]),errors:[404]});
add('delete',pushDevice+'/{id}','Delete a push device and its queued notifications');
add('post',pushDevice+'/{id}/test','Queue a test notification',{output:object({queued:{const:true}}),status:202,errors:[404,409,429]});

export const openapi={
  openapi:'3.1.1',
  info:{title:'Personal Workspace API',version},
  paths,
  components:{
    schemas,
    securitySchemes:{
      adminSession:{type:'apiKey',in:'cookie',name:'ws_session'},
      kioskSession:{type:'apiKey',in:'cookie',name:'ws_kiosk'},
      mutationHeader:{type:'apiKey',in:'header',name:'X-Workspace',description:'Use the value 1 for modifying requests.'},
    },
  },
};
