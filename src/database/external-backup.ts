import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

const run=promisify(execFile);

export function externalBackup(){
  if(process.env.BACKUP_REMOTE_ENABLED!=='true')return undefined;
  const remote=process.env.BACKUP_REMOTE;
  const config=process.env.BACKUP_RCLONE_CONFIG;
  if(!remote||!config||!isAbsolute(config)||!/^[A-Za-z0-9][A-Za-z0-9_-]+:[^\r\n]*$/.test(remote)){
    throw Error('Set BACKUP_REMOTE to an rclone remote:path and BACKUP_RCLONE_CONFIG to an absolute config path');
  }
  return async(directory:string,files:string[])=>{
    if(!files.length)return;
    const staging=await mkdtemp(join(directory,'.upload-'));
    const list=join(staging,'files');
    try{
      await writeFile(list,files.join('\n')+'\n',{mode:0o600});
      await run('rclone',['copy',directory,remote,'--config',config,'--files-from-raw',list,
        '--immutable','--retries','2','--contimeout','15s','--timeout','1m'],
      {timeout:15*60*1000,windowsHide:true});
    }catch{
      throw Error('External backup copy failed; local snapshots retained. Check rclone access and configuration.');
    }finally{
      await unlink(list).catch((error:NodeJS.ErrnoException)=>{
        if(error.code!=='ENOENT')throw error;
      });
      await rmdir(staging);
    }
  };
}
