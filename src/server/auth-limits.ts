import { createHash } from 'node:crypto';
import { fail, type RequestContext } from './http.ts';

const windowSeconds=300;
const limits={login:{address:10,total:100},pairing:{address:20,total:200},'record-lock':{address:10,total:100}} as const;
type Action=keyof typeof limits;

function addressBucket({req}:RequestContext,action:Action) {
  const address=createHash('sha256').update(req.socket.remoteAddress||'local').digest('hex');
  return action+':'+address;
}

export async function limitAuthAttempts(context:RequestContext,action:Action) {
  const {db,req,res}=context;
  const time=Date.now();
  const current=new Date(time).toISOString();
  const expiry=new Date(time+windowSeconds*1000).toISOString();
  const {address,total}=limits[action];
  const allowed=await db.transaction(async tx=>{
    await tx.run('DELETE FROM auth_attempts WHERE expires_at<=?',[current]);
    const count=async(bucket:string)=>(await tx.all<{attempts:number}>(
      'SELECT attempts FROM auth_attempts WHERE bucket=?',[bucket],
    ))[0]?.attempts??0;
    const bucket=addressBucket(context,action);
    if(await count(bucket)>=address||await count(action)>=total)return false;
    for(const key of [action,bucket]){
      await tx.run(`INSERT INTO auth_attempts (bucket,attempts,expires_at) VALUES (?,1,?)
        ON CONFLICT (bucket) DO UPDATE SET attempts=auth_attempts.attempts+1`,[key,expiry]);
    }
    return true;
  });
  if(!allowed){
    req.resume();
    res.setHeader('Retry-After',windowSeconds);
    fail(429,'試行回数が多すぎます。時間をおいて再試行してください');
  }
}

export async function clearAuthAttempts(context:RequestContext,action:Action) {
  await context.db.run('DELETE FROM auth_attempts WHERE bucket=?',[addressBucket(context,action)]);
}
