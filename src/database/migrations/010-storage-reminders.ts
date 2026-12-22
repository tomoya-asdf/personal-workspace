import type { Driver, Queries } from '../connection.ts';
import { chunkBytes, storeChunk, verifyStorageKey } from '../../server/attachment-storage.ts';

export async function addStorageAndReminders(db:Queries,driver:Driver){
  await db.run('ALTER TABLE notes ADD COLUMN password_hash TEXT');
  await db.run('ALTER TABLE attachments ADD COLUMN password_hash TEXT');
  await db.run("ALTER TABLE attachments ADD COLUMN relative_path TEXT NOT NULL DEFAULT ''");
  await db.run('ALTER TABLE attachments ADD COLUMN complete INTEGER NOT NULL DEFAULT 1');
  if(driver==='postgres')await db.run('ALTER TABLE attachments ALTER COLUMN size_bytes TYPE BIGINT');
  await db.run(`CREATE TABLE attachment_chunks (
    attachment_id TEXT NOT NULL REFERENCES attachments(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL, data ${driver==='postgres'?'BYTEA':'BLOB'} NOT NULL,
    PRIMARY KEY (attachment_id,chunk_index))`);
  await db.run('CREATE TABLE storage_settings (id INTEGER PRIMARY KEY, key_fingerprint TEXT NOT NULL)');
  const legacy=await db.all<{id:string}>('SELECT id FROM attachments');
  if(legacy.length)await verifyStorageKey(db);
  for(const {id} of legacy){
    const [row]=await db.all<{data_base64:string}>('SELECT data_base64 FROM attachments WHERE id=?',[id]);
    const data=Buffer.from(row.data_base64,'base64');
    for(let offset=0;offset<data.length;offset+=chunkBytes){
      await storeChunk(db,id,offset/chunkBytes,data.subarray(offset,offset+chunkBytes));
    }
  }
  await db.run('ALTER TABLE attachments DROP COLUMN data_base64');
  await db.run('ALTER TABLE events ADD COLUMN reminder_minutes INTEGER CHECK(reminder_minutes BETWEEN 0 AND 10080)');
  await db.run(`CREATE TABLE calendar_reminders (event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    occurrence_start TEXT NOT NULL, reminder_minutes INTEGER NOT NULL, notified_at TEXT NOT NULL,
    PRIMARY KEY (event_id,occurrence_start,reminder_minutes))`);
}
