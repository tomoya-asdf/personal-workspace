import type { Queries } from '../connection.ts';

export async function addTimerSounds(db:Queries) {
  await db.run('ALTER TABLE timer_preferences ADD COLUMN sounds TEXT');
}
