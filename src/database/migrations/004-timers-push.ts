import type { Queries } from '../connection.ts';

export async function addTimersAndPush(db:Queries) {
  const statements = [
    `CREATE TABLE timer_cycles (
      id TEXT PRIMARY KEY, focus_seconds INTEGER NOT NULL CHECK(focus_seconds BETWEEN 60 AND 10800),
      break_seconds INTEGER NOT NULL CHECK(break_seconds BETWEEN 60 AND 3600),
      rounds INTEGER NOT NULL CHECK(rounds BETWEEN 2 AND 8),
      started_at TEXT NOT NULL, ended_at TEXT,
      status TEXT NOT NULL CHECK(status IN ('running','completed','stopped'))
    )`,
    'ALTER TABLE timer_sessions ADD COLUMN cycle_id TEXT REFERENCES timer_cycles(id)',
    `ALTER TABLE timer_sessions ADD COLUMN cycle_round INTEGER CHECK(
      (cycle_id IS NULL AND cycle_round IS NULL) OR (cycle_id IS NOT NULL AND cycle_round IS NOT NULL AND cycle_round BETWEEN 1 AND 8))`,
    'ALTER TABLE timer_sessions ADD COLUMN revision INTEGER NOT NULL DEFAULT 0',
    'CREATE UNIQUE INDEX timer_cycle_phase_idx ON timer_sessions(cycle_id,cycle_round,kind)',
    `CREATE TABLE push_devices (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL, auth TEXT NOT NULL, vapid_key TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
      created_at TEXT NOT NULL, last_accepted_at TEXT, last_test_at TEXT
    )`,
    `CREATE TABLE notification_preferences (
      kind TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
    )`,
    `CREATE TABLE push_device_preferences (
      device_id TEXT NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
      PRIMARY KEY (device_id,kind)
    )`,
    `CREATE TABLE push_deliveries (
      event_id TEXT NOT NULL, device_id TEXT NOT NULL REFERENCES push_devices(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, payload TEXT NOT NULL, expires_at TEXT NOT NULL,
      next_attempt_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, lease_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','discarded')),
      PRIMARY KEY (event_id,device_id)
    )`,
    'CREATE INDEX push_delivery_ready_idx ON push_deliveries(status,next_attempt_at)',
    'CREATE INDEX push_delivery_expiry_idx ON push_deliveries(expires_at)',
    'CREATE INDEX push_delivery_device_idx ON push_deliveries(device_id)',
  ];
  for(const statement of statements)await db.run(statement);
}
