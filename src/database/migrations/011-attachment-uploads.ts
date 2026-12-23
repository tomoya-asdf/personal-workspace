import type { Queries } from '../connection.ts';
export async function addAttachmentUploads(db:Queries){
  await db.run(`CREATE TABLE attachment_uploads (
    id TEXT PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
    expected_bytes BIGINT NOT NULL CHECK(expected_bytes BETWEEN 0 AND 5000000000),
    transport_bytes INTEGER NOT NULL, updated_at TEXT NOT NULL)`);
  await db.run(`CREATE TABLE attachment_upload_parts (
    upload_id TEXT NOT NULL REFERENCES attachment_uploads(id) ON DELETE CASCADE,
    part_index INTEGER NOT NULL, digest TEXT NOT NULL,
    PRIMARY KEY (upload_id,part_index))`);
  await db.run('CREATE INDEX attachment_upload_expiry ON attachment_uploads(updated_at)');
}
