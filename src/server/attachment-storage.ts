import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { deflateRaw, inflateRaw } from 'node:zlib';
import { promisify } from 'node:util';
import type { Queries } from '../database/connection.ts';

export const maxAttachmentBytes=5_000_000_000;
export const chunkBytes=1024*1024;
const compress=promisify(deflateRaw), decompress=promisify(inflateRaw);
let key:Buffer|undefined;

function storageKey(){
  if(key)return key;
  const configured=process.env.STORAGE_ENCRYPTION_KEY;
  if(configured){
    if(!/^[a-fA-F0-9]{64}$/.test(configured))throw Error('STORAGE_ENCRYPTION_KEY must contain 64 hexadecimal characters');
    key=Buffer.from(configured,'hex');
  }else{
    if(!process.env.APP_PASSWORD)throw Error('Set STORAGE_ENCRYPTION_KEY or APP_PASSWORD');
    key=scryptSync(process.env.APP_PASSWORD,'personal-workspace-attachment-storage-v1',32);
  }
  return key;
}

export async function verifyStorageKey(db:Queries){
  const fingerprint=createHash('sha256').update(storageKey()).update('workspace-storage-key-v1').digest('hex');
  await db.run('INSERT INTO storage_settings (id,key_fingerprint) VALUES (1,?) ON CONFLICT (id) DO NOTHING',[fingerprint]);
  const [stored]=await db.all<{key_fingerprint:string}>('SELECT key_fingerprint FROM storage_settings WHERE id=1');
  if(stored.key_fingerprint!==fingerprint)throw Error('Storage encryption key differs from the original key');
}

export async function storeChunk(db:Queries,id:string,index:number,data:Buffer){
  const compressed=await compress(data);
  const useCompressed=compressed.length<data.length;
  const nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',storageKey(),nonce);
  const flag=Number(useCompressed);
  cipher.setAAD(Buffer.from(`${id}:${index}:${flag}`));
  const ciphertext=Buffer.concat([cipher.update(useCompressed?compressed:data),cipher.final()]);
  await db.run('INSERT INTO attachment_chunks (attachment_id,chunk_index,data) VALUES (?,?,?)',
    [id,index,Buffer.concat([Buffer.from([flag]),nonce,cipher.getAuthTag(),ciphertext])]);
}

export async function readChunk(id:string,index:number,stored:Uint8Array){
  const data=Buffer.from(stored);
  const flag=data[0];
  if(data.length<29||(flag!==0&&flag!==1))throw Error('Invalid attachment chunk');
  const decipher=createDecipheriv('aes-256-gcm',storageKey(),data.subarray(1,13));
  decipher.setAAD(Buffer.from(`${id}:${index}:${flag}`));
  decipher.setAuthTag(data.subarray(13,29));
  const plaintext=Buffer.concat([decipher.update(data.subarray(29)),decipher.final()]);
  return flag?decompress(plaintext,{maxOutputLength:chunkBytes}):plaintext;
}
