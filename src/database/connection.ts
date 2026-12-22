import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

export type Driver = 'sqlite' | 'postgres';
export type Value = string | number | null | Buffer;
export interface Queries {
  all<T extends object = Record<string, unknown>>(sql:string, params?:Value[]):Promise<T[]>;
  run(sql:string, params?:Value[]):Promise<number>;
}
export interface Db extends Queries {
  driver: Driver;
  close():Promise<void>;
  transaction<T>(work:(db:Queries)=>Promise<T>):Promise<T>;
  snapshot(path:string):Promise<void>;
}

const runFile=promisify(execFile);

export async function openDb():Promise<Db> {
  const driver=process.env.DB_DRIVER || 'sqlite';
  if(driver!=='sqlite' && driver!=='postgres')throw new Error('DB_DRIVER must be sqlite or postgres');
  if(driver==='postgres'){
    const { Pool } = await import('pg');
    type Connection=Pick<InstanceType<typeof Pool>,'query'>;
    const pool = new Pool({max: 5});
    const rewrite = (sql:string) => { let i=0; return sql.replace(/\?/g,()=>`$${++i}`); };
    const queries=(connection:Connection):Queries=>({
      all:async <T extends object>(sql:string,p:Value[]=[]) => (await connection.query<T>(rewrite(sql),p)).rows,
      run:async(sql,p=[]) => (await connection.query(rewrite(sql),p)).rowCount ?? 0,
    });
    return {...queries(pool),driver,close:()=>pool.end(),async snapshot(path){
      await runFile('pg_dump',['--no-password','--format=custom','--file',path],{timeout:30*60*1000,windowsHide:true});
    },async transaction(work){
      const client=await pool.connect();
      try{
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(741798216)');
        const result=await work(queries(client));
        await client.query('COMMIT');
        return result;
      }catch(error){
        await client.query('ROLLBACK');
        throw error;
      }finally{client.release();}
    }};
  }
  const { DatabaseSync, backup } = await import('node:sqlite');
  const path=process.env.SQLITE_PATH || 'data/workspace.sqlite';
  if(path!==':memory:') mkdirSync(dirname(path),{recursive:true});
  const db=new DatabaseSync(path); db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
  const queries:Queries={
    all:async <T extends object>(sql:string,p:Value[]=[])=>db.prepare(sql).all(...p) as unknown as T[],
    run:async(sql,p=[])=>Number(db.prepare(sql).run(...p).changes),
  };
  let queue=Promise.resolve();
  function enqueue<T>(work:()=>Promise<T>):Promise<T>{
    const result=queue.then(work);
    queue=result.then(()=>{},()=>{});
    return result;
  }
  return {
    all:(sql,params)=>enqueue(()=>queries.all(sql,params)),
    run:(sql,params)=>enqueue(()=>queries.run(sql,params)),
    driver,close:async()=>db.close(),async snapshot(path){
    await backup(db,path);
  },transaction(work){
    return enqueue(async()=>{
      db.exec('BEGIN IMMEDIATE');
      try{
        const result=await work(queries);
        db.exec('COMMIT');
        return result;
      }catch(error){
        db.exec('ROLLBACK');
        throw error;
      }
    });
  }};
}
