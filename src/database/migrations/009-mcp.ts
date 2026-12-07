import type { Queries } from '../connection.ts';

export const defaultDisabledMcpTools=['workspace_delete_task','workspace_delete_event','workspace_delete_note'];

export async function addMcp(db:Queries) {
  await db.run(`CREATE TABLE mcp_settings (
    id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0,
    max_items INTEGER NOT NULL DEFAULT 50 CHECK(max_items BETWEEN 1 AND 100), disabled_tools TEXT NOT NULL
  )`);
  await db.run('INSERT INTO mcp_settings (id,disabled_tools) VALUES (1,?)',[JSON.stringify(defaultDisabledMcpTools)]);
  await db.run(`CREATE TABLE mcp_tokens (
    id TEXT PRIMARY KEY, label TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
    tools TEXT NOT NULL, created_at TEXT NOT NULL
  )`);
  await db.run(`CREATE TABLE mcp_log (
    id TEXT PRIMARY KEY, at TEXT NOT NULL, credential TEXT NOT NULL, tool TEXT NOT NULL, status INTEGER NOT NULL
  )`);
  await db.run('CREATE INDEX mcp_log_at ON mcp_log (at,id)');
}
