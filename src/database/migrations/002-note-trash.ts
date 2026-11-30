import type { Queries } from '../connection.ts';

export async function addNoteTrash(db:Queries) {
  await db.run('ALTER TABLE notes ADD COLUMN deleted_at TEXT');
  await db.run('CREATE INDEX notes_trash_idx ON notes(deleted_at) WHERE deleted_at IS NOT NULL');
}
