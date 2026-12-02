import { createServer } from 'node:http';
import { startBackups } from './database/backup.ts';
import { openDb } from './database/connection.ts';
import { migrate } from './database/migrate.ts';
import { fail, HttpError, json } from './server/http.ts';
import { devices, kiosk } from './server/devices.ts';
import { effort } from './server/effort.ts';
import { notes } from './server/notes.ts';
import { dispatchNotifications, loadPushConfig, notificationRoutes } from './server/notifications.ts';
import { projects } from './server/projects.ts';
import { records } from './server/records.ts';
import { auth, isAdmin, logout } from './server/security.ts';
import { stateRoutes } from './server/state.ts';
import { staticPage } from './server/static.ts';
import { startTaskSeries, taskSeries } from './server/task-series.ts';
import { advanceTimer, timer } from './server/timer.ts';
import { version } from './version.ts';

const password=process.env.APP_PASSWORD??'';
if(password.trim().length<8||password==='change-me-local') {
  throw new Error('Set a unique APP_PASSWORD (8+ characters).');
}

const push=loadPushConfig();
const db=await openDb();
await migrate(db);
await db.transaction(tx=>advanceTimer(tx));
const stopBackups=startBackups(db);
const stopTaskSeries=startTaskSeries(db);
const stopTimer=runPeriodically('Timer',1000,()=>db.transaction(tx=>advanceTimer(tx)));
const stopPush=push?runPeriodically('Web Push',2000,()=>dispatchNotifications(db,push)):undefined;
const authenticatedRoutes=[stateRoutes,notes,records,timer,devices,projects,taskSeries,effort,notificationRoutes];

function runPeriodically(label:string,interval:number,work:()=>Promise<unknown>) {
  let pending:Promise<unknown>|undefined;
  const run=()=>{
    if(pending)return;
    pending=work().catch((error:unknown)=>{
      console.error(label+' worker failed:',error instanceof Error?error.name:'Unknown error');
    }).finally(()=>{pending=undefined;});
  };
  run();
  const schedule=setInterval(run,interval);
  schedule.unref();
  return async()=>{clearInterval(schedule);await pending;};
}

const server=createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try{
    const url=new URL(req.url||'/','http://localhost');
    const p=url.pathname;
    const m=req.method||'GET';
    const context={db,req,res,url,p,m};
    if(p==='/health'&&m==='GET'){
      await db.all('SELECT 1');
      return json(res,{ok:true,version});
    }
    if(!p.startsWith('/api/'))return await staticPage(context);
    if(m!=='GET'&&m!=='HEAD'&&req.headers['x-workspace']!=='1')fail(403,'Invalid request');
    if(await auth(context,password)||await kiosk(context))return;
    if(!await isAdmin(context,password))fail(401,'ログインしてください');
    if(await logout(context,password))return;
    for(const route of authenticatedRoutes){
      if((await route(context,push))!==undefined)return;
    }
    fail(404,'Not found');
  }catch(error){
    if(error instanceof HttpError){
      if(error.status===413)res.setHeader('Connection','close');
      return json(res,{error:error.message},error.status);
    }
    console.error('Unhandled request error',error instanceof Error?error.name:'UnknownError');
    return json(res,{error:'サーバーエラー'},500);
  }
});

server.listen(Number(process.env.PORT||8080),process.env.HOST||'127.0.0.1',()=>console.log('Personal Workspace listening'));
let stopping=false;
for(const signal of ['SIGTERM','SIGINT'] as const)process.on(signal,()=>{
  if(stopping)return;
  stopping=true;
  const servicesStopped=Promise.all([stopBackups(),stopTaskSeries(),stopTimer(),stopPush?.()]);
  server.close(()=>{void servicesStopped.then(()=>db.close()).finally(()=>process.exit(0));});
});
