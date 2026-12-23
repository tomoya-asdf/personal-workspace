import type { Db } from './connection.ts';
import { applySchema } from './migrations/001-initial.ts';
import { addNoteTrash } from './migrations/002-note-trash.ts';
import { addProjectPlanning } from './migrations/003-project-planning.ts';
import { addTimersAndPush } from './migrations/004-timers-push.ts';
import { addPomodoroSettings } from './migrations/005-pomodoro-settings.ts';
import { addSessionSecurity } from './migrations/006-session-security.ts';
import { addGoals } from './migrations/007-goals.ts';
import { addTimerSounds } from './migrations/008-timer-sounds.ts';

import { addMcp } from './migrations/009-mcp.ts';
import { addStorageAndReminders } from './migrations/010-storage-reminders.ts';

import { addAttachmentUploads } from './migrations/011-attachment-uploads.ts';
const migrations = [
  {version:1, name:'initial schema', up:applySchema},
  {version:2, name:'note trash', up:addNoteTrash},
  {version:3, name:'project and task planning', up:addProjectPlanning},
  {version:4, name:'pomodoro and push notifications', up:addTimersAndPush},
  {version:5, name:'pomodoro preferences and phase controls', up:addPomodoroSettings},
  {version:6, name:'persistent authentication limits and session activity', up:addSessionSecurity},
  {version:7, name:'goals and project links', up:addGoals},
  {version:8, name:'shared timer sounds', up:addTimerSounds},
  {version:9, name:'MCP settings, credentials and call audit', up:addMcp},
  {version:10, name:'encrypted attachment storage, record locks and calendar reminders', up:addStorageAndReminders},
  {version:11, name:'resumable attachment uploads', up:addAttachmentUploads},
];

export async function migrate(db:Db) {
  await db.transaction(async transaction=>{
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
