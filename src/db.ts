import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
export type Value = string | number | null;
export type Row = Record<string, any>;
interface Queries { all(sql:string, params?:Value[]):Promise<Row[]>; run(sql:string, params?:Value[]):Promise<number>; }
export interface Db extends Queries { close():Promise<void>; migrate(work:(db:Queries)=>Promise<void>):Promise<void>; }
export async function openDb():Promise<Db> {
  const driver=process.env.DB_DRIVER || 'sqlite';
  if(driver!=='sqlite' && driver!=='postgres')throw new Error('DB_DRIVER must be sqlite or postgres');
  if(driver==='postgres'){
    const { Pool } = await import('pg');
    type Connection=Pick<InstanceType<typeof Pool>,'query'>;
    const pool = new Pool({max: 5});
    const rewrite = (sql:string) => { let i=0; return sql.replace(/\?/g,()=>`$${++i}`); };
    const queries=(connection:Connection):Queries=>({
      all:async(sql,p=[]) => (await connection.query(rewrite(sql),p)).rows,
      run:async(sql,p=[]) => (await connection.query(rewrite(sql),p)).rowCount ?? 0,
    });
    return {...queries(pool),close:()=>pool.end(),async migrate(work){
      const client=await pool.connect();
      try{
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(741798216)');
        await work(queries(client));
        await client.query('COMMIT');
      }catch(error){
        await client.query('ROLLBACK');
        throw error;
      }finally{client.release();}
    }};
  }
  const { DatabaseSync } = await import('node:sqlite');
  const path=process.env.SQLITE_PATH || 'data/workspace.sqlite';
  if(path!==':memory:') mkdirSync(dirname(path),{recursive:true});
  const db=new DatabaseSync(path); db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
  const queries:Queries={
    all:async(sql,p=[])=>db.prepare(sql).all(...p) as Row[],
    run:async(sql,p=[])=>Number(db.prepare(sql).run(...p).changes),
  };
  return {...queries,close:async()=>db.close(),async migrate(work){
    db.exec('BEGIN IMMEDIATE');
    try{await work(queries);db.exec('COMMIT');}
    catch(error){db.exec('ROLLBACK');throw error;}
  }};
}
export async function migrate(db:Db){
  await db.migrate(applySchema);
}
async function applySchema(db:Queries){
  const statements=[
    `CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL CHECK(status IN ('todo','doing','done')), priority TEXT NOT NULL CHECK(priority IN ('low','normal','high')), due_date TEXT, estimate_minutes INTEGER NOT NULL DEFAULT 0, category TEXT NOT NULL DEFAULT '', kiosk INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, title TEXT NOT NULL, start_at TEXT NOT NULL, end_at TEXT NOT NULL, all_day INTEGER NOT NULL DEFAULT 0, color TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL, kiosk INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '', task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL, pinned INTEGER NOT NULL DEFAULT 0, kiosk INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS timer_sessions (id TEXT PRIMARY KEY, task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL, task_title TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('focus','break')), status TEXT NOT NULL CHECK(status IN ('running','paused','completed','stopped')), duration_seconds INTEGER NOT NULL, elapsed_seconds INTEGER NOT NULL DEFAULT 0, started_at TEXT NOT NULL, segment_started_at TEXT, ended_at TEXT, active_slot INTEGER UNIQUE CHECK(active_slot IS NULL OR active_slot=1))`,
    `CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at TEXT NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS kiosk_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, code_hash TEXT UNIQUE, code_expires_at TEXT, token_hash TEXT UNIQUE, created_at TEXT NOT NULL, paired_at TEXT, last_seen_at TEXT, revoked_at TEXT)`,
    `CREATE INDEX IF NOT EXISTS events_start_idx ON events(start_at)`,
    `CREATE INDEX IF NOT EXISTS tasks_due_idx ON tasks(due_date)`,
    `CREATE INDEX IF NOT EXISTS timer_started_idx ON timer_sessions(started_at)`
  ];
  for(const statement of statements) await db.run(statement);
  const postgres=(process.env.DB_DRIVER==='postgres');
  const schemaColumns=(table:'events'|'notes')=>postgres
    ? db.all('SELECT column_name AS name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=?',[table])
    : db.all('PRAGMA table_info('+table+')');
  const eventColumns=await schemaColumns('events');
  if(!eventColumns.some(c=>c.name==='repeat_rule')) await db.run("ALTER TABLE events ADD COLUMN repeat_rule TEXT NOT NULL DEFAULT 'none'");
  if(!eventColumns.some(c=>c.name==='repeat_until')) await db.run('ALTER TABLE events ADD COLUMN repeat_until TEXT');
  if(!eventColumns.some(c=>c.name==='category')) await db.run("ALTER TABLE events ADD COLUMN category TEXT NOT NULL DEFAULT ''");
  const noteColumns=await schemaColumns('notes');
  if(!noteColumns.some(c=>c.name==='version')) await db.run('ALTER TABLE notes ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
  await db.run(`CREATE TABLE IF NOT EXISTS note_revisions (note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, version INTEGER NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, folder TEXT NOT NULL, tags TEXT NOT NULL, task_id TEXT, pinned INTEGER NOT NULL, kiosk INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(note_id,version))`);
  await db.run(`CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, filename TEXT NOT NULL, mime TEXT NOT NULL, size_bytes INTEGER NOT NULL, data_base64 TEXT NOT NULL, created_at TEXT NOT NULL)`);
  await db.run('CREATE INDEX IF NOT EXISTS attachments_note_idx ON attachments(note_id)');
  const snapshot=`INSERT INTO note_revisions (note_id,version,title,content,folder,tags,task_id,pinned,kiosk,updated_at) VALUES (OLD.id,OLD.version,OLD.title,OLD.content,OLD.folder,OLD.tags,OLD.task_id,OLD.pinned,OLD.kiosk,OLD.updated_at)`;
  if(postgres){
    await db.run(`CREATE OR REPLACE FUNCTION workspace_note_revision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.version > OLD.version THEN ${snapshot}; END IF; RETURN NEW; END; $$`);
    await db.run('DROP TRIGGER IF EXISTS workspace_note_revision ON notes');
    await db.run('CREATE TRIGGER workspace_note_revision BEFORE UPDATE ON notes FOR EACH ROW EXECUTE FUNCTION workspace_note_revision()');
  }else await db.run(`CREATE TRIGGER IF NOT EXISTS workspace_note_revision BEFORE UPDATE ON notes WHEN NEW.version > OLD.version BEGIN ${snapshot}; END`);
}
