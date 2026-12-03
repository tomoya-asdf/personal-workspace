import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, rename, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from './connection.ts';
import { externalBackup } from './external-backup.ts';

function readInteger(name:string, fallback:number, min:number, max:number) {
  const value=process.env[name];
  if(!value)return fallback;
  const parsed=Number(value);
  if(!/^\d+$/.test(value)||!Number.isInteger(parsed)||parsed<min||parsed>max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

export function startBackups(db:Db) {
  const hours=readInteger('BACKUP_INTERVAL_HOURS',24,0,168);
  const retention=readInteger('BACKUP_RETENTION',7,1,365);
  if(hours===0)return async()=>{};
  const upload=externalBackup();
  const interval=hours*60*60*1000;
  const directory=process.env.BACKUP_DIR||'backups';
  const extension=db.driver==='sqlite'?'sqlite':'dump';
  const namePattern=new RegExp(`^workspace-([0-9]{8}T[0-9]{9}Z)-[a-f0-9-]{36}\\.${extension}$`);
  const completed=async()=>(await readdir(directory,{withFileTypes:true}))
    .filter(entry=>entry.isFile()&&namePattern.test(entry.name))
    .map(entry=>entry.name).sort().reverse();

  async function snapshot(now:Date) {
    const staging=await mkdtemp(join(directory,'.backup-'));
    const partial=join(staging,'snapshot');
    const name=`workspace-${now.toISOString().replace(/[-:.]/g,'')}-${randomUUID()}.${extension}`;
    try{
      await db.snapshot(partial);
      await chmod(partial,0o600);
      await rename(partial,join(directory,name));
    }finally{
      // Staging is unique to this invocation and only contains its own output.
      await unlink(partial).catch((error:NodeJS.ErrnoException)=>{
        if(error.code!=='ENOENT')throw error;
      });
      await rmdir(staging);
    }
  }

  async function backupIfDue() {
    await mkdir(directory,{recursive:true,mode:0o700});
    const now=new Date();
    const cutoff=new Date(now.getTime()-interval).toISOString().replace(/[-:.]/g,'');
    let files=await completed();
    if(!files[0]||namePattern.exec(files[0])![1]<=cutoff){
      await snapshot(now);
      files=await completed();
    }
    if(upload)await upload(directory,files);
    for(const old of files.slice(retention)){
      await unlink(join(directory,old)).catch((error:NodeJS.ErrnoException)=>{
        if(error.code!=='ENOENT')throw error;
      });
    }
  }

  let pending:Promise<void>|undefined;
  const tick=()=>{
    if(pending)return;
    pending=backupIfDue().catch((error:unknown)=>{
      const message=error instanceof Error?error.message:'Unknown error';
      console.error('Automatic database backup failed:',message);
    }).finally(()=>{pending=undefined;});
  };
  tick();
  const timer=setInterval(tick,Math.min(interval,60*60*1000));
  timer.unref();
  return async()=>{
    clearInterval(timer);
    await pending;
  };
}
