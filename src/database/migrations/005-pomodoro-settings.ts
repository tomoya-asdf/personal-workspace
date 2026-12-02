import type { Queries } from '../connection.ts';

export async function addPomodoroSettings(db:Queries) {
  const statements=[
    `CREATE TABLE timer_preferences (
      slot INTEGER PRIMARY KEY CHECK(slot=1), focus_minutes INTEGER NOT NULL CHECK(focus_minutes BETWEEN 1 AND 180),
      short_break_minutes INTEGER NOT NULL CHECK(short_break_minutes BETWEEN 1 AND 60),
      long_break_minutes INTEGER NOT NULL CHECK(long_break_minutes BETWEEN 1 AND 60),
      auto_start_break INTEGER NOT NULL CHECK(auto_start_break IN (0,1)),
      auto_start_focus INTEGER NOT NULL CHECK(auto_start_focus IN (0,1))
    )`,
    'INSERT INTO timer_preferences VALUES (1,25,5,15,1,0)',
    'ALTER TABLE timer_cycles ADD COLUMN long_break_seconds INTEGER CHECK(long_break_seconds BETWEEN 60 AND 3600)',
    'ALTER TABLE timer_cycles ADD COLUMN auto_start_break INTEGER NOT NULL DEFAULT 1 CHECK(auto_start_break IN (0,1))',
    'ALTER TABLE timer_cycles ADD COLUMN auto_start_focus INTEGER NOT NULL DEFAULT 1 CHECK(auto_start_focus IN (0,1))',
    "ALTER TABLE timer_sessions ADD COLUMN break_type TEXT CHECK(break_type IS NULL OR (kind='break' AND break_type IN ('short','long')))",
    'ALTER TABLE timer_sessions ADD COLUMN awaiting_start INTEGER NOT NULL DEFAULT 0 CHECK(awaiting_start IN (0,1))',
    "ALTER TABLE timer_sessions ADD COLUMN finish_reason TEXT CHECK(finish_reason IN ('skip','reset'))",
    'ALTER TABLE timer_sessions ADD COLUMN elapsed_milliseconds INTEGER CHECK(elapsed_milliseconds>=0)',
    'DROP INDEX timer_cycle_phase_idx',
    'CREATE INDEX timer_cycle_history_idx ON timer_sessions(cycle_id,kind,status)',
  ];
  for(const statement of statements)await db.run(statement);
}
