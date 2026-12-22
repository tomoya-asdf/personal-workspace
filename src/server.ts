import { createServer } from 'node:http';
import { startBackups } from './database/backup.ts';
import { openDb } from './database/connection.ts';
import { migrate } from './database/migrate.ts';
import { dispatchNotifications, loadPushConfig } from './server/notifications.ts';
import { requestHandler } from './server/router.ts';
import { startTaskSeries } from './server/task-series.ts';
import { advanceTimer } from './server/timer.ts';
import { verifyStorageKey } from './server/attachment-storage.ts';
import { advanceCalendarReminders } from './server/calendar-reminders.ts';

const password=process.env.APP_PASSWORD??'';
if(password.trim().length<8||password==='change-me-local') {
  throw new Error('Set a unique APP_PASSWORD (8+ characters).');
}

const push=loadPushConfig();
const db=await openDb();
await migrate(db);
await db.transaction(tx=>verifyStorageKey(tx));
const server=createServer(requestHandler(db,password,push));
server.requestTimeout=2*60*60*1000;
await db.transaction(tx=>advanceTimer(tx));
const stopBackups=startBackups(db);
const stopTaskSeries=startTaskSeries(db);
const stopTimer=runPeriodically('Timer',1000,()=>db.transaction(tx=>advanceTimer(tx)));
const stopPush=push?runPeriodically('Web Push',2000,()=>dispatchNotifications(db,push)):undefined;
const stopCalendar=push?runPeriodically('Calendar reminders',15_000,()=>db.transaction(tx=>advanceCalendarReminders(tx))):undefined;
const stopUploads=runPeriodically('Incomplete uploads',60*60*1000,()=>db.run('DELETE FROM attachments WHERE complete=0 AND created_at<?',[new Date(Date.now()-3*60*60*1000).toISOString()]));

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

server.listen(Number(process.env.PORT||8080),process.env.HOST||'127.0.0.1',()=>console.log('Personal Workspace listening'));
let stopping=false;
for(const signal of ['SIGTERM','SIGINT'] as const)process.on(signal,()=>{
  if(stopping)return;
  stopping=true;
  const servicesStopped=Promise.all([stopBackups(),stopTaskSeries(),stopTimer(),stopPush?.(),stopCalendar?.(),stopUploads()]);
  server.close(()=>{void servicesStopped.then(()=>db.close()).finally(()=>process.exit(0));});
});
