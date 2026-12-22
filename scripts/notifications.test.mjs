import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { generateVapidKeys } from './generate-vapid.mjs';
import { openDb, migrate } from '../src/db.ts';
import { advanceTimer } from '../src/server/timer.ts';
import { advanceCalendarReminders } from '../src/server/calendar-reminders.ts';
import { dispatchNotifications, enqueueNotification, loadPushConfig } from '../src/server/notifications.ts';

const iso = time => new Date(time).toISOString();

test('calendar reminders honor JST all-day and recurring starts, lead time and deduplication',async()=>{
  process.env.DB_DRIVER='sqlite';
  process.env.SQLITE_PATH=':memory:';
  const db=await openDb();
  try{
    await migrate(db);
    const now=Date.parse('2026-12-21T14:50:00Z');
    await db.run("INSERT INTO push_devices (id,name,endpoint,p256dh,auth,vapid_key,created_at) VALUES ('one','one','https://fcm.googleapis.com/fcm/send/one','key','auth','vapid',?)",[iso(now)]);
    const insert=async(id,start,end,allDay,repeat,minutes,until=null)=>db.run(
      'INSERT INTO events (id,title,start_at,end_at,all_day,repeat_rule,repeat_until,reminder_minutes,color,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [id,id,start,end,allDay,repeat,until,minutes,'blue',iso(now),iso(now)]);
    await insert('all-day','2026-12-22','2026-12-23',1,'none',10);
    await insert('daily','2026-12-20T15:00:00.000Z','2026-12-20T16:00:00.000Z',0,'daily',10,'2026-12-22');
    await insert('later','2026-12-21T16:00:00.000Z','2026-12-21T17:00:00.000Z',0,'none',10);
    await insert('disabled','2026-12-21T15:00:00.000Z','2026-12-21T16:00:00.000Z',0,'none',null);
    await db.transaction(tx=>advanceCalendarReminders(tx,now));
    await db.transaction(tx=>advanceCalendarReminders(tx,now+1000));
    const queued=await db.all('SELECT kind,payload FROM push_deliveries ORDER BY event_id');
    assert.equal(queued.length,2);
    assert.ok(queued.every(row=>row.kind==='calendar-reminder'&&JSON.parse(row.payload).target==='/?view=calendar'));
    assert.deepEqual(queued.map(row=>JSON.parse(row.payload).body),['all-day（10分前）','daily（10分前）']);
    assert.equal((await db.all('SELECT event_id FROM calendar_reminders')).length,2);
  }finally{await db.close();}
});

test('notification delivery honors settings, claims, retries, expiry and invalid subscriptions', async t => {
  process.env.DB_DRIVER='sqlite';
  process.env.SQLITE_PATH=':memory:';
  const db=await openDb();
  const config={subject:'mailto:fixture@example.com',...generateVapidKeys()};
  Object.assign(process.env,{VAPID_SUBJECT:config.subject,VAPID_PUBLIC_KEY:config.publicKey,VAPID_PRIVATE_KEY:config.privateKey});
  assert.deepEqual(loadPushConfig(),config);
  const now=Date.now();
  const install=async (id,key=config.publicKey,enabled=1) => {
    await db.run('INSERT INTO push_devices (id,name,endpoint,p256dh,auth,vapid_key,enabled,created_at) VALUES (?,?,?,?,?,?,?,?)',[
      id,id,`https://fcm.googleapis.com/fcm/send/${id}`,createECDH('prime256v1').generateKeys().toString('base64url'),
      randomBytes(16).toString('base64url'),key,enabled,iso(now),
    ]);
  };
  try{
    await migrate(db);
    await install('first');
    await install('second');
    await install('disabled',config.publicKey,0);
    await install('rotated','old-key');
    await db.run("INSERT INTO push_device_preferences VALUES ('second','focus-ended',0)");
    await db.run("INSERT INTO notification_preferences VALUES ('break-ended',0)");
    await db.transaction(async tx=>{
      await enqueueNotification(tx,'focus-ended','timer:first',now,now);
      await enqueueNotification(tx,'focus-ended','timer:first',now,now);
      await enqueueNotification(tx,'break-ended','timer:break',now,now);
      await enqueueNotification(tx,'cycle-ended','cycle:old',now-301_000,now);
    });
    assert.deepEqual((await db.all('SELECT event_id,device_id FROM push_deliveries ORDER BY device_id'))
      .map(row=>[row.event_id,row.device_id]),[['timer:first','first'],['timer:first','rotated']]);
    let sends=0;
    const throttled=async (row,push,ttl)=>{
      assert.equal(row.device_id,'first');
      assert.equal(push.publicKey,config.publicKey);
      assert.ok(ttl>0&&ttl<=300);
      sends++;
      return new Response(null,{status:429,headers:{'retry-after':'20'}});
    };
    await Promise.all([dispatchNotifications(db,config,throttled),dispatchNotifications(db,config,throttled)]);
    assert.equal(sends,1);
    const [retry]=await db.all("SELECT next_attempt_at,attempts,status FROM push_deliveries WHERE device_id='first'");
    assert.equal(retry.status,'pending');
    assert.equal(retry.attempts,1);
    assert.ok(Date.parse(retry.next_attempt_at)>=now+20_000);
    await db.run('UPDATE push_deliveries SET next_attempt_at=?',[iso(now)]);
    await dispatchNotifications(db,config,async row=>{
      const payload=JSON.parse(row.payload);
      assert.equal(payload.body,'集中時間が終了しました');
      assert.equal(payload.target,'/?view=focus');
      assert.match(payload.tag,/^[0-9a-f]{32}$/);
      assert.equal(row.attempts,1);
      sends++;
      return new Response(null,{status:201});
    });
    await dispatchNotifications(db,config,async()=>{sends++;});
    assert.equal(sends,2);
    assert.ok((await db.all("SELECT last_accepted_at FROM push_devices WHERE id='first'"))[0].last_accepted_at);

    await enqueueNotification(db,'test','test:second',now,now,'second');
    await dispatchNotifications(db,config,async row=>{
      assert.equal(row.device_id,'second');
      assert.equal(JSON.parse(row.payload).target,'/?view=settings');
      return new Response(null,{status:410});
    });
    assert.deepEqual(await db.all("SELECT id FROM push_devices WHERE id='second'"),[]);
    assert.deepEqual(await db.all("SELECT event_id FROM push_deliveries WHERE device_id='second'"),[]);

    // Recover a cycle far past its deadlines. Old phases still account for time, but cannot enqueue late pushes.
    const started=iso(now-600_000);
    await db.run("INSERT INTO timer_cycles (id,focus_seconds,break_seconds,rounds,started_at,status) VALUES ('old',60,60,2,?,'running')",[started]);
    await db.run(`INSERT INTO timer_sessions (id,task_title,kind,status,duration_seconds,started_at,segment_started_at,active_slot,cycle_id,cycle_round)
      VALUES ('previous','private task title','focus','running',60,?,?,1,'old',1)`,[started,started]);
    assert.equal(await db.transaction(tx=>advanceTimer(tx,now)),null);
    assert.equal(await db.transaction(tx=>advanceTimer(tx,now)),null);
    assert.equal((await db.all("SELECT SUM(elapsed_seconds) AS total FROM timer_sessions WHERE kind='focus'"))[0].total,120);
    assert.equal((await db.all('SELECT event_id FROM push_deliveries')).length,2);
    await db.run('UPDATE push_deliveries SET expires_at=?',[iso(now-1000)]);
    await dispatchNotifications(db,config,async()=>{sends++;});
    assert.equal(sends,2);
    assert.deepEqual(await db.all('SELECT event_id FROM push_deliveries'),[]);

    await install('final-device');
    await db.run("INSERT INTO push_device_preferences VALUES ('first','cycle-ended',0)");
    await db.run("INSERT INTO timer_cycles (id,focus_seconds,break_seconds,rounds,started_at,status) VALUES ('current',60,60,2,?,'running')",[iso(now-180_000)]);
    await db.run(`INSERT INTO timer_sessions (id,task_title,kind,status,duration_seconds,elapsed_seconds,started_at,ended_at,cycle_id,cycle_round)
      VALUES ('first-round','','focus','completed',60,60,?,?,'current',1)`,[iso(now-180_000),iso(now-120_000)]);
    await db.run(`INSERT INTO timer_sessions (id,task_title,kind,status,duration_seconds,started_at,segment_started_at,active_slot,cycle_id,cycle_round)
      VALUES ('last','private task title','focus','running',60,?,?,1,'current',2)`,[iso(now-61_000),iso(now-61_000)]);
    await db.transaction(tx=>advanceTimer(tx,now));
    const final=await db.all("SELECT device_id,kind,payload FROM push_deliveries WHERE event_id='timer:last' ORDER BY device_id");
    assert.deepEqual(final.map(row=>[row.device_id,row.kind]),[['final-device','cycle-ended'],['first','focus-ended'],['rotated','cycle-ended']]);
    assert.ok(final.every(row=>!row.payload.includes('private task title')));

    const outbound=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:201}));
    await dispatchNotifications(db,config);
    const calls=outbound.mock.calls.map(call=>call.arguments);
    assert.equal(calls.length,2);
    assert.equal(calls[0][1].headers.authorization,calls[1][1].headers.authorization);
    for(const [endpoint,init] of calls){
      assert.match(endpoint,/^https:\/\/fcm\.googleapis\.com\/fcm\/send\//);
      assert.equal(init.redirect,'manual');
      assert.equal(init.method,'POST');
      assert.equal(init.headers['content-encoding'],'aes128gcm');
      assert.match(init.headers.authorization,/^vapid t=/);
      assert.ok(init.body.length>86);
    }
  }finally{
    await db.close();
  }
});
