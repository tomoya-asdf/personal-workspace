import { randomUUID } from 'node:crypto';
import type { Queries } from '../database/connection.ts';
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

export async function projects({db,req,res,p,m}:RequestContext){
  if(p==='/api/projects'&&m==='GET')return json(res,await listProjects(db));
  if(p==='/api/projects'&&m==='POST'){
    const input=await body(req);
    const id=randomUUID();
    const timestamp=now();
    await db.transaction(async tx=>tx.run(
      'INSERT INTO projects (id,name,description,created_at,updated_at,goal_id) VALUES (?,?,?,?,?,?)',
      [id,text(input.name,100,true),text(input.description,5000),timestamp,timestamp,await goalId(tx,input.goal_id)],
    ));
    return json(res,{id},201);
  }
  const match=p.match(/^\/api\/projects\/([a-f0-9-]+)$/);
  if(!match)return;
  const id=match[1];
  if(m==='PUT'){
    const input=await body(req);
    const changed=await db.transaction(async tx=>{
      const fields=[text(input.name,100,true),text(input.description,5000),now()];
      if(!Object.hasOwn(input,'goal_id')){
        return tx.run('UPDATE projects SET name=?,description=?,updated_at=? WHERE id=?',[...fields,id]);
      }
      return tx.run('UPDATE projects SET name=?,description=?,updated_at=?,goal_id=? WHERE id=?',[
        ...fields,await goalId(tx,input.goal_id),id,
      ]);
    });
    if(!changed)fail(404,'プロジェクトが存在しません');
    return json(res,{ok:true});
  }
  if(m==='DELETE'){
    const changed=await db.transaction(transaction=>transaction.run('DELETE FROM projects WHERE id=?',[id]));
    if(!changed)fail(404,'プロジェクトが存在しません');
    return json(res,{ok:true});
  }
}
