import { randomUUID } from 'node:crypto';
import type { Queries } from '../database/connection.ts';
import type { Goal } from '../shared/models.js';
import { body, fail, json, type RequestContext } from './http.ts';
import { now } from './security.ts';
import { choice, date, text } from './validation.ts';

export function listGoals(db:Queries){
  return db.all<Goal>(`SELECT * FROM goals
    ORDER BY CASE WHEN status='done' THEN 1 ELSE 0 END,COALESCE(due_date,'9999-99-99'),title,id`);
}

export async function goalId(db:Queries,value:unknown){
  if(value===null||value===undefined||value==='')return null;
  if(typeof value!=='string'||!(await db.all('SELECT id FROM goals WHERE id=?',[value])).length){
    fail(400,'目標が存在しません');
  }
  return value;
}

function fields(input:Record<string,unknown>){
  return [text(input.title,200,true),text(input.description,5000),date(input.due_date),
    choice(input.status,['todo','doing','done'],'todo')];
}

export async function goals({db,req,res,p,m}:RequestContext){
  if(p==='/api/goals'&&m==='GET')return json(res,await listGoals(db));
  if(p==='/api/goals'&&m==='POST'){
    const input=await body(req);
    const id=randomUUID(),timestamp=now();
    await db.run('INSERT INTO goals (id,title,description,due_date,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',[
      id,...fields(input),timestamp,timestamp,
    ]);
    return json(res,{id},201);
  }
  const match=p.match(/^\/api\/goals\/([a-f0-9-]+)$/);
  if(!match)return;
  const id=match[1];
  if(m==='PUT'){
    const input=await body(req);
    const changed=await db.run('UPDATE goals SET title=?,description=?,due_date=?,status=?,updated_at=? WHERE id=?',[
      ...fields(input),now(),id,
    ]);
    if(!changed)fail(404,'目標が存在しません');
    return json(res,{ok:true});
  }
  if(m==='DELETE'){
    const changed=await db.transaction(transaction=>transaction.run('DELETE FROM goals WHERE id=?',[id]));
    if(!changed)fail(404,'目標が存在しません');
    return json(res,{ok:true});
  }
}
