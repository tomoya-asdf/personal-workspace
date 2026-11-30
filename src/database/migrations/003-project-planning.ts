import type { Queries } from '../connection.ts';

export async function addProjectPlanning(db:Queries){
  await db.run(`CREATE TABLE projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  await db.run(`CREATE TABLE task_series (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
    priority TEXT NOT NULL CHECK(priority IN ('low','normal','high')),
    estimate_minutes INTEGER NOT NULL, category TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    repeat_rule TEXT NOT NULL CHECK(repeat_rule IN ('daily','weekly','monthly')),
    first_due_date TEXT NOT NULL, repeat_until TEXT, next_index INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)), created_at TEXT NOT NULL
  )`);
  for(const table of ['tasks','events','notes','timer_sessions']){
    await db.run(`ALTER TABLE ${table} ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL`);
    await db.run(`CREATE INDEX ${table}_project_idx ON ${table}(project_id)`);
  }
  await db.run('ALTER TABLE tasks ADD COLUMN parent_id TEXT REFERENCES tasks(id) ON DELETE SET NULL');
  await db.run('ALTER TABLE tasks ADD COLUMN series_id TEXT REFERENCES task_series(id)');
  await db.run('ALTER TABLE tasks ADD COLUMN occurrence_date TEXT');
  await db.run('ALTER TABLE tasks ADD COLUMN completed_at TEXT');
  await db.run("UPDATE tasks SET completed_at=updated_at WHERE status='done'");
  await db.run('CREATE INDEX tasks_parent_idx ON tasks(parent_id)');
  await db.run('CREATE UNIQUE INDEX tasks_series_date_idx ON tasks(series_id,occurrence_date)');
  await db.run(`CREATE TABLE task_dependencies (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    predecessor_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    PRIMARY KEY(task_id,predecessor_id), CHECK(task_id<>predecessor_id)
  )`);
  await db.run('CREATE INDEX task_dependency_predecessor_idx ON task_dependencies(predecessor_id)');
  await db.run(`CREATE TABLE task_checklist (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    position INTEGER NOT NULL, title TEXT NOT NULL,
    completed INTEGER NOT NULL CHECK(completed IN (0,1)), PRIMARY KEY(task_id,position)
  )`);
}
