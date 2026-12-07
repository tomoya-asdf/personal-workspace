import { randomUUID } from 'node:crypto';
import type { Db, Queries } from '../database/connection.ts';
import type { Project } from '../shared/models.js';
import { goalId } from './goals.ts';
import { body, fail, json, type RequestContext } from './http.ts';
import { now } from './security.ts';
import { text } from './validation.ts';

export function listProjects(db:Queries){
  return db.all<Project>('SELECT * FROM projects ORDER BY name,id');
}

export async function projectId(db:Queries,value:unknown){
  if(value===null||value===undefined||value==='')return null;
  if(typeof value!=='string'||!(await db.all('SELECT id FROM projects WHERE id=?',[value])).length){
    fail(400,'プロジェクトが存在しません');
  }
  return value;
}

export async function saveProject(db:Db,id:string,input:Record<string,unknown>,expected?:string,signal?:AbortSignal){
  await db.transaction(async tx=>{
    signal?.throwIfAborted();
    const timestamp=expected?new Date(Math.max(Date.now(),Date.parse(expected)+1)).toISOString():now();
    const values=[text(input.name,100,true),text(input.description,5000),timestamp] as const;
    if(expected===undefined){
      if(signal&&(await tx.all('SELECT id FROM projects WHERE id=?',[id])).length)fail(409,'ID already exists');
      await tx.run('INSERT INTO projects (name,description,updated_at,created_at,goal_id,id) VALUES (?,?,?,?,?,?)',
        [...values,timestamp,await goalId(tx,input.goal_id),id]);
    }else{
      const fields: (string|null)[]=[...values];
      const includeGoal=Object.hasOwn(input,'goal_id');
      if(includeGoal)fields.push(await goalId(tx,input.goal_id));
      const changed=await tx.run('UPDATE projects SET name=?,description=?,updated_at=?'+(includeGoal?',goal_id=?':'')+
        ' WHERE id=?'+(expected?' AND updated_at=?':''),[...fields,id,...(expected?[expected]:[])]);
      if(!changed)fail(expected?409:404,expected?'Project changed. Reload it before retrying.':'プロジェクトが存在しません');
    }
    signal?.throwIfAborted();
  });
  return expected===undefined?{id}:{ok:true};
}

export async function projects({db,req,res,p,m}:RequestContext){
  if(p==='/api/projects'&&m==='GET')return json(res,await listProjects(db));
  if(p==='/api/projects'&&m==='POST'){
    const input=await body(req);
    return json(res,await saveProject(db,randomUUID(),input),201);
  }
  const match=p.match(/^\/api\/projects\/([a-f0-9-]+)$/);
  if(!match)return;
  const id=match[1];
  if(m==='PUT'){
    const input=await body(req);
    return json(res,await saveProject(db,id,input,''));
  }
  if(m==='DELETE'){
    const changed=await db.transaction(transaction=>transaction.run('DELETE FROM projects WHERE id=?',[id]));
    if(!changed)fail(404,'プロジェクトが存在しません');
    return json(res,{ok:true});
  }
}
