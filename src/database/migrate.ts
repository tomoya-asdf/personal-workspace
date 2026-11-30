import type { Db } from './connection.ts';
import { applySchema } from './migrations/001-initial.ts';
import { addNoteTrash } from './migrations/002-note-trash.ts';

const migrations = [
  {version:1, name:'initial schema', up:applySchema},
  {version:2, name:'note trash', up:addNoteTrash},
];

export async function migrate(db:Db) {
  await db.migrate(async transaction=>{
    await transaction.run('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
    const applied=await transaction.all<{version:number;name:string}>('SELECT version,name FROM schema_migrations ORDER BY version');
    for(const [index,migration] of applied.entries()){
      const expected=migrations[index];
      if(expected?.version!==migration.version||expected.name!==migration.name){
        throw new Error(`Unsupported database migration ${migration.version} (${migration.name})`);
      }
    }
    for(const migration of migrations.slice(applied.length)){
      await migration.up(transaction,db.driver);
      await transaction.run('INSERT INTO schema_migrations (version,name,applied_at) VALUES (?,?,?)',[
        migration.version,migration.name,new Date().toISOString(),
      ]);
    }
  });
}
