import type { Queries } from '../database/connection.ts';
import type { ChecklistItem, Task, TaskRecord } from '../shared/models.js';
import { fail } from './http.ts';
import { flag, text } from './validation.ts';

type ChecklistRow = ChecklistItem & {task_id:string};
type DependencyRow = {task_id:string;predecessor_id:string};

export async function readTasks(db:Queries):Promise<Task[]>{
  const records=await db.all<TaskRecord>('SELECT * FROM tasks ORDER BY created_at DESC');
  const checklist=await db.all<ChecklistRow>('SELECT task_id,title,completed FROM task_checklist ORDER BY position');
  const dependencies=await db.all<DependencyRow>('SELECT task_id,predecessor_id FROM task_dependencies ORDER BY predecessor_id');
  const tasks=records.map<Task>(record=>({...record,checklist:[],predecessor_ids:[],subtask_count:0,progress:0}));
  const byId=new Map(tasks.map(task=>[task.id,task]));
  for(const {task_id,title,completed} of checklist)byId.get(task_id)?.checklist.push({title,completed});
  for(const {task_id,predecessor_id} of dependencies)byId.get(task_id)?.predecessor_ids.push(predecessor_id);
  return tasks;
}

function childrenByTask(tasks:Task[]){
  const children=new Map<string,Task[]>();
  for(const task of tasks){
    if(!task.parent_id)continue;
    const siblings=children.get(task.parent_id)??[];
    siblings.push(task);
    children.set(task.parent_id,siblings);
  }
  return children;
}

// Evaluate leaves first so both deeply nested tasks and dependencies use bounded stack space.
function taskOrder(tasks:Task[],children:Map<string,Task[]>):Task[]{
  const byId=new Map(tasks.map(task=>[task.id,task]));
  const waiting=new Map<string,number>();
  const dependents=new Map<string,Task[]>();
  const ready:Task[]=[];
  for(const task of tasks){
    const prerequisites=new Set([...task.predecessor_ids,...(children.get(task.id)??[]).map(child=>child.id)]);
    waiting.set(task.id,prerequisites.size);
    if(prerequisites.size===0)ready.push(task);
    for(const id of prerequisites){
      if(!byId.has(id))fail(400,'先行タスクが存在しません');
      const list=dependents.get(id)??[];
      list.push(task);
      dependents.set(id,list);
    }
  }
  for(let index=0;index<ready.length;index++){
    for(const task of dependents.get(ready[index].id)??[]){
      const remaining=(waiting.get(task.id)??0)-1;
      waiting.set(task.id,remaining);
      if(remaining===0)ready.push(task);
    }
  }
  if(ready.length!==tasks.length)fail(409,'親子関係または先行タスクが循環しています');
  return ready;
}

export function calculateTaskProgress(tasks:Task[]){
  const children=childrenByTask(tasks);
  for(const task of taskOrder(tasks,children)){
    const subtasks=children.get(task.id)??[];
    task.subtask_count=subtasks.length;
    const total=subtasks.length+task.checklist.length;
    const points=subtasks.reduce((sum,child)=>sum+child.progress,0)
      +task.checklist.reduce((sum,item)=>sum+item.completed*100,0);
    task.progress=total?Math.round(points/total):task.status==='done'?100:0;
  }
  return tasks;
}

export async function assertTaskCompletion(db:Queries){
  const tasks=await readTasks(db);
  const children=childrenByTask(tasks);
  const byId=new Map(tasks.map(task=>[task.id,task]));
  for(const task of taskOrder(tasks,children)){
    if(task.status!=='done')continue;
    if(task.checklist.some(item=>!item.completed)
      ||children.get(task.id)?.some(child=>child.status!=='done')
      ||task.predecessor_ids.some(id=>byId.get(id)?.status!=='done')){
      fail(409,`「${task.title}」の未完了のサブタスク・チェック項目・先行タスクを完了してください`);
    }
  }
}

export async function saveTaskDetails(db:Queries,id:string,input:Record<string,unknown>){
  if(input.checklist!==undefined){
    const checklist=input.checklist;
    if(!Array.isArray(checklist)||checklist.length>100)fail(400,'チェック項目は100件までです');
    await db.run('DELETE FROM task_checklist WHERE task_id=?',[id]);
    for(const [position,value] of (checklist as unknown[]).entries()){
      if(!value||typeof value!=='object'||!('title' in value))fail(400,'チェック項目が無効です');
      const title=text(value.title,200,true);
      const completed='completed' in value?flag(value.completed):0;
      await db.run('INSERT INTO task_checklist (task_id,position,title,completed) VALUES (?,?,?,?)',[id,position,title,completed]);
    }
  }
  if(input.predecessor_ids!==undefined){
    const ids=input.predecessor_ids;
    if(!Array.isArray(ids)||ids.length>100)fail(400,'先行タスクは100件までです');
    await db.run('DELETE FROM task_dependencies WHERE task_id=?',[id]);
    for(const predecessor of new Set<unknown>(ids)){
      if(predecessor===id)fail(409,'同じタスクを先行タスクにできません');
      if(typeof predecessor!=='string'||!(await db.all('SELECT id FROM tasks WHERE id=?',[predecessor])).length){
        fail(400,'先行タスクが存在しません');
      }
      await db.run('INSERT INTO task_dependencies (task_id,predecessor_id) VALUES (?,?)',[id,predecessor]);
    }
  }
}
