import { createECDH, ECDH, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildPushPayload } from '@block65/webcrypto-web-push';
import type { Db, Queries } from '../database/connection.ts';
import type { NotificationKind, NotificationPreferences, PushDevice } from '../shared/models.js';
import { body, fail, json, type RequestContext } from './http.ts';
import { hash } from './security.ts';
import { text } from './validation.ts';

export type PushConfig = {subject:string; publicKey:string; privateKey:string};
type DeliveryKind = NotificationKind | 'test';
type Delivery = {
  event_id:string; device_id:string; kind:DeliveryKind; payload:string; expires_at:string;
  attempts:number; endpoint:string; p256dh:string; auth:string;
};

const notifications = {
  'focus-ended': '集中時間が終了しました',
  'break-ended': '休憩時間が終了しました',
  'cycle-ended': 'ポモドーロが完了しました',
  'calendar-reminder': '予定の時間が近づいています',
  test: 'テスト通知を受信しました',
} satisfies Record<DeliveryKind,string>;
const kinds = ['focus-ended','break-ended','cycle-ended','calendar-reminder'] as const satisfies readonly NotificationKind[];
const batchSize = 12;
const maxAttempts = 5;
const iso = (time:number) => new Date(time).toISOString();

function base64Key(value:unknown,size:number):value is string {
  if(typeof value!=='string'||!(/^[A-Za-z0-9_-]+$/).test(value))return false;
  const bytes=Buffer.from(value,'base64url');
  return bytes.length===size&&bytes.toString('base64url')===value;
}

export function loadPushConfig():PushConfig|null {
  const subject=process.env.VAPID_SUBJECT?.trim()||'';
  const publicKey=process.env.VAPID_PUBLIC_KEY?.trim()||'';
  const file=process.env.VAPID_PRIVATE_KEY_FILE?.trim();
  const inline=process.env.VAPID_PRIVATE_KEY?.trim();
  if(file&&inline)throw new Error('Set only one VAPID private key source');
  const privateKey=file?readFileSync(file,'utf8').trim():inline||'';
  if(!subject&&!publicKey&&!privateKey&&!file)return null;
  if(!/^mailto:[^\s@]+@[^\s@]+$/.test(subject)||!base64Key(publicKey,65)||!base64Key(privateKey,32)){
    throw new Error('Set VAPID_SUBJECT (mailto), VAPID_PUBLIC_KEY and a VAPID private key');
  }
  const ecdh=createECDH('prime256v1');
  try{ecdh.setPrivateKey(Buffer.from(privateKey,'base64url'));}
  catch{throw new Error('Invalid VAPID private key');}
  if(ecdh.getPublicKey().toString('base64url')!==publicKey)throw new Error('VAPID keys do not match');
  return {subject,publicKey,privateKey};
}

// Never send a request to an arbitrary URL supplied by a client.
export function pushEndpoint(value:unknown):string {
  if(typeof value!=='string'||value.length>2048)fail(400,'通知の購読先が無効です');
  const url=URL.parse(value);
  const host=url?.hostname||'';
  const allowed=host==='fcm.googleapis.com'||host==='updates.push.services.mozilla.com'||host.endsWith('.push.apple.com')
    ||host.endsWith('.notify.windows.com')||host==='notify.windows.com';
  if(!url||url.protocol!=='https:'||url.port||url.username||url.password||url.hash||url.pathname==='/'||!allowed){
    fail(400,'この通知の購読先には対応していません');
  }
  return url.href;
}

function subscription(value:unknown) {
  if(!value||typeof value!=='object'||!('endpoint' in value)||!('keys' in value))fail(400,'通知の購読情報が必要です');
  const endpoint=pushEndpoint(value.endpoint);
  const keys=value.keys;
  if(!keys||typeof keys!=='object'||!('p256dh' in keys)||!('auth' in keys)
      ||!base64Key(keys.p256dh,65)||!base64Key(keys.auth,16))fail(400,'通知の購読鍵が無効です');
  try{ECDH.convertKey(Buffer.from(keys.p256dh,'base64url'),'prime256v1');}
  catch{fail(400,'通知の購読鍵が無効です');}
  return {endpoint,p256dh:keys.p256dh,auth:keys.auth};
}

const enabledFor = `d.enabled=1 AND (requested.kind='test' OR (
  NOT EXISTS (SELECT 1 FROM notification_preferences p WHERE p.kind=requested.kind AND p.enabled=0)
  AND NOT EXISTS (SELECT 1 FROM push_device_preferences p WHERE p.device_id=d.id AND p.kind=requested.kind AND p.enabled=0)
))`;

export async function enqueueNotification(db:Queries,kind:DeliveryKind,eventId:string,occurredAt:number,time:number,deviceId?:string,message?:string) {
  const expiresAt=occurredAt+(kind==='test'?120_000:300_000);
  if(expiresAt<=time)return;
  const target=kind==='test'?'/?view=settings':kind==='calendar-reminder'?'/?view=calendar':'/?view=focus';
  const payload=JSON.stringify({body:message??notifications[kind],target,tag:hash(eventId).slice(0,32)});
  await db.run(`INSERT INTO push_deliveries (event_id,device_id,kind,payload,expires_at,next_attempt_at)
    SELECT ?,d.id,requested.kind,?,?,? FROM push_devices d
    CROSS JOIN (SELECT CAST(? AS TEXT) AS kind) requested
    WHERE ${enabledFor} ${deviceId?'AND d.id=?':''}
    ON CONFLICT (event_id,device_id) DO NOTHING`,
    [eventId,payload,iso(expiresAt),iso(time),kind,...(deviceId?[deviceId]:[])]);
}

const tokens = new Map<string,{config:PushConfig; expires:number; header:string}>();

function authorization(origin:string,config:PushConfig,header:string) {
  const now=Math.floor(Date.now()/1000);
  const cached=tokens.get(origin);
  if(cached?.config===config&&cached.expires>now+60)return cached.header;
  const expires=now+12*3600;
  if(tokens.size>=64)tokens.delete(tokens.keys().next().value!);
  tokens.set(origin,{config,expires,header});
  return header;
}

const send = async (delivery:Delivery,config:PushConfig,ttl:number) => {
  const endpoint=pushEndpoint(delivery.endpoint);
  const details=await buildPushPayload({data:delivery.payload,options:{ttl,topic:hash(delivery.event_id).slice(0,32),urgency:'high'}},{
    endpoint,expirationTime:null,keys:{p256dh:delivery.p256dh,auth:delivery.auth},
  },config);
  return fetch(endpoint,{
    ...details,method:'POST',headers:{...details.headers,authorization:authorization(new URL(endpoint).origin,config,details.headers.authorization)},
    redirect:'manual',signal:AbortSignal.timeout(8000),
  });
};

export async function dispatchNotifications(db:Db,config:PushConfig,transport=send) {
  const lease=randomUUID();
  const deliveries=await db.transaction(async tx=>{
    const time=Date.now();
    await tx.run('DELETE FROM push_deliveries WHERE expires_at<=?',[iso(time)]);
    const rows=await tx.all<Delivery>(`SELECT requested.*,d.endpoint,d.p256dh,d.auth FROM push_deliveries requested
      JOIN push_devices d ON d.id=requested.device_id
      WHERE requested.status='pending' AND requested.attempts<? AND requested.next_attempt_at<=?
        AND d.vapid_key=? AND ${enabledFor}
      ORDER BY requested.next_attempt_at,requested.event_id,requested.device_id LIMIT ${batchSize}`,[maxAttempts,iso(time),config.publicKey]);
    for(const row of rows)await tx.run(`UPDATE push_deliveries SET lease_id=?,next_attempt_at=?,attempts=attempts+1
      WHERE event_id=? AND device_id=?`,[lease,iso(time+30_000),row.event_id,row.device_id]);
    return rows;
  });
  await Promise.all(deliveries.map(async delivery=>{
    const key=[delivery.event_id,delivery.device_id,lease];
    const current=await db.all(`SELECT 1 FROM push_deliveries requested JOIN push_devices d ON d.id=requested.device_id
      WHERE requested.event_id=? AND requested.device_id=? AND requested.lease_id=? AND requested.status='pending'
        AND d.vapid_key=? AND d.endpoint=? AND d.auth=? AND d.p256dh=? AND ${enabledFor}`,
      [...key,config.publicKey,delivery.endpoint,delivery.auth,delivery.p256dh]);
    const ttl=Math.floor((Date.parse(delivery.expires_at)-Date.now())/1000);
    if(!current.length||ttl<1)return;
    const response=await transport(delivery,config,ttl).catch(()=>undefined);
    await response?.body?.cancel().catch(()=>{});
    const accepted=response?.ok===true;
    const status=response?.status;
    if(status===404||status===410){
      await db.run('DELETE FROM push_devices WHERE id=? AND endpoint=? AND p256dh=? AND auth=? AND vapid_key=?',
        [delivery.device_id,delivery.endpoint,delivery.p256dh,delivery.auth,config.publicKey]);
      return;
    }
    const delay=retryDelay(response?.headers.get('retry-after'),delivery.attempts);
    const next=Date.now()+delay;
    const retry=!accepted&&(status===undefined||status===408||status===429||status>=500)
      &&delivery.attempts+1<maxAttempts&&next<Date.parse(delivery.expires_at);
    await db.transaction(async tx=>{
      const updated=await tx.run(`UPDATE push_deliveries SET status=?,next_attempt_at=?,lease_id=NULL
        WHERE event_id=? AND device_id=? AND lease_id=? AND status='pending'`,
        [accepted?'accepted':retry?'pending':'discarded',iso(retry?next:Date.now()),...key]);
      if(accepted&&updated)await tx.run('UPDATE push_devices SET last_accepted_at=? WHERE id=?',[iso(Date.now()),delivery.device_id]);
    });
  }));
}

function retryDelay(header:string|null|undefined,attempts:number) {
  const time=header?(/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now()):0;
  return Math.max(5000*2**attempts,Number.isNaN(time)?0:time);
}

async function preferences(db:Queries,deviceId?:string):Promise<NotificationPreferences> {
  const rows=await db.all<{kind:string;enabled:number}>(deviceId
    ?'SELECT kind,enabled FROM push_device_preferences WHERE device_id=?':'SELECT kind,enabled FROM notification_preferences',deviceId?[deviceId]:[]);
  return Object.fromEntries(kinds.map(kind=>[kind,rows.find(row=>row.kind===kind)?.enabled!==0])) as NotificationPreferences;
}

async function setPreferences(db:Queries,value:unknown,deviceId?:string) {
  if(!value||typeof value!=='object'||Array.isArray(value))fail(400,'通知設定が無効です');
  for(const [type,on] of Object.entries(value)){
    const kind=kinds.find(kind=>kind===type);
    if(!kind||typeof on!=='boolean')fail(400,'通知設定が無効です');
    await db.run(deviceId
      ?`INSERT INTO push_device_preferences (device_id,kind,enabled) VALUES (?,?,?) ON CONFLICT (device_id,kind) DO UPDATE SET enabled=excluded.enabled`
      :`INSERT INTO notification_preferences (kind,enabled) VALUES (?,?) ON CONFLICT (kind) DO UPDATE SET enabled=excluded.enabled`,
    [...(deviceId?[deviceId]:[]),kind,Number(on)]);
    if(!on)await db.run(`UPDATE push_deliveries SET status='discarded' WHERE status='pending' AND kind=? ${deviceId?'AND device_id=?':''}`,
      [kind,...(deviceId?[deviceId]:[])]);
  }
}

type DeviceRow = Pick<PushDevice,'id'|'name'|'created_at'|'last_accepted_at'> & {enabled:number;endpoint:string;vapid_key:string;last_test_at:string|null};

export async function notificationRoutes({db,req,res,p,m}:RequestContext,config:PushConfig|null) {
  if(p==='/api/notifications'&&m==='GET'){
    const settings=await db.transaction(async tx=>{
      const rows=await tx.all<DeviceRow>(`SELECT id,name,endpoint,vapid_key,enabled,created_at,last_accepted_at
        FROM push_devices ORDER BY created_at,id`);
      const devices:PushDevice[]=[];
      for(const {id,name,enabled,endpoint,created_at,last_accepted_at,vapid_key} of rows){
        devices.push({id,name,enabled:!!enabled,endpoint_hash:hash(endpoint),created_at,last_accepted_at,
          needs_registration:!!config&&vapid_key!==config.publicKey,preferences:await preferences(tx,id)});
      }
      return {public_key:config?.publicKey??null,preferences:await preferences(tx),devices};
    });
    return json(res,settings);
  }
  if(p==='/api/notifications'&&m==='PUT'){
    const input=await body(req);
    await db.transaction(tx=>setPreferences(tx,input.preferences));
    return json(res,{ok:true});
  }
  if(p==='/api/notifications/devices'&&m==='POST'){
    if(!config)fail(503,'サーバーのプッシュ通知が設定されていません');
    const input=await body(req);
    const name=text(input.name,80,true).trim();
    const {endpoint,p256dh,auth}=subscription(input.subscription);
    if(input.public_key!==config.publicKey)fail(409,'通知鍵が変更されました。設定を開き直してください');
    const id=await db.transaction(async tx=>{
      const [existing]=await tx.all<{id:string}>('SELECT id FROM push_devices WHERE endpoint=?',[endpoint]);
      if(existing){
        await tx.run('UPDATE push_devices SET name=?,p256dh=?,auth=?,vapid_key=? WHERE id=?',[name,p256dh,auth,config.publicKey,existing.id]);
        return existing.id;
      }
      const [count]=await tx.all<{total:number}>('SELECT CAST(COUNT(*) AS INTEGER) AS total FROM push_devices');
      if(count.total>=30)fail(409,'通知端末は30台まで登録できます');
      const id=randomUUID();
      await tx.run('INSERT INTO push_devices (id,name,endpoint,p256dh,auth,vapid_key,created_at) VALUES (?,?,?,?,?,?,?)',
        [id,name,endpoint,p256dh,auth,config.publicKey,iso(Date.now())]);
      return id;
    });
    return json(res,{id});
  }
  const match=/^\/api\/notifications\/devices\/([0-9a-f-]{36})(\/test)?$/.exec(p);
  if(!match)return;
  const [,id,test]=match;
  if(test&&m==='POST'){
    await db.transaction(async tx=>{
      const [device]=await tx.all<DeviceRow>('SELECT enabled,vapid_key,last_test_at FROM push_devices WHERE id=?',[id]);
      if(!device)fail(404,'通知端末が見つかりません');
      if(!config||!device.enabled||device.vapid_key!==config.publicKey)fail(409,'この端末で通知を有効にしてください');
      const time=Date.now();
      if(device.last_test_at&&time-Date.parse(device.last_test_at)<30_000)fail(429,'30秒待ってから再試行してください');
      await tx.run('UPDATE push_devices SET last_test_at=? WHERE id=?',[iso(time),id]);
      await enqueueNotification(tx,'test',`test:${randomUUID()}`,time,time,id);
    });
    return json(res,{queued:true},202);
  }
  if(!test&&m==='DELETE'){
    await db.run('DELETE FROM push_devices WHERE id=?',[id]);
    return json(res,{ok:true});
  }
  if(!test&&m==='PUT'){
    const input=await body(req);
    await db.transaction(async tx=>{
      if(!(await tx.all('SELECT id FROM push_devices WHERE id=?',[id])).length)fail(404,'通知端末が見つかりません');
      if(input.enabled!==undefined){
        if(typeof input.enabled!=='boolean')fail(400,'通知設定が無効です');
        await tx.run('UPDATE push_devices SET enabled=? WHERE id=?',[Number(input.enabled),id]);
        if(!input.enabled)await tx.run("UPDATE push_deliveries SET status='discarded' WHERE status='pending' AND device_id=?",[id]);
      }
      if(input.name!==undefined)await tx.run('UPDATE push_devices SET name=? WHERE id=?',[text(input.name,80,true).trim(),id]);
      if(input.preferences!==undefined)await setPreferences(tx,input.preferences,id);
    });
    return json(res,{ok:true});
  }
}
