import type { Queries } from '../connection.ts';

export async function addGoals(db:Queries){
  await db.run(`CREATE TABLE goals (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    due_date TEXT,
    status TEXT NOT NULL CHECK (status IN ('todo','doing','done')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  await db.run('ALTER TABLE projects ADD COLUMN goal_id TEXT REFERENCES goals(id) ON DELETE SET NULL');
  await db.run('CREATE INDEX projects_goal_id ON projects(goal_id)');
}
