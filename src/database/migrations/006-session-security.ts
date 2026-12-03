import type { Queries } from '../connection.ts';

export async function addSessionSecurity(db:Queries) {
  await db.run('ALTER TABLE sessions ADD COLUMN last_seen_at TEXT');
  await db.run('CREATE TABLE auth_attempts (bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires_at TEXT NOT NULL)');
  await db.run('CREATE INDEX auth_attempt_expiry_idx ON auth_attempts(expires_at)');
}
