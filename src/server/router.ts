import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Db } from '../database/connection.ts';
import { version } from '../version.ts';
import { devices, kiosk } from './devices.ts';
import { effort } from './effort.ts';
import { goals } from './goals.ts';
import { fail, HttpError, json } from './http.ts';
import { mcpAdmin, workspaceMcp } from './mcp.ts';
import { notes } from './notes.ts';
import { notificationRoutes, type PushConfig } from './notifications.ts';
import { openapi } from './openapi.ts';
import { projects } from './projects.ts';
import { records } from './records.ts';
import { recordLockRoutes } from './record-locks.ts';
import { configuredOrigin, protectMutation, setSecurityHeaders } from './request-policy.ts';
import { searchRoutes } from './search.ts';
import { auth, isAdmin, logout } from './security.ts';
import { stateRoutes } from './state.ts';
import { staticPage } from './static.ts';
import { taskSeries } from './task-series.ts';
import { timer } from './timer.ts';

const routes=[mcpAdmin,stateRoutes,searchRoutes,recordLockRoutes,notes,records,timer,devices,goals,projects,taskSeries,effort,notificationRoutes];

export function requestHandler(db:Db,password:string,push:PushConfig|null){
  const origin=configuredOrigin();
  const mcp=workspaceMcp(origin);
  return async(req:IncomingMessage,res:ServerResponse)=>{
    try{
      const url=new URL(req.url||'/','http://localhost');
      const p=url.pathname;
      const m=req.method||'GET';
      const context={db,req,res,url,p,m};
      setSecurityHeaders(context,origin);
      if(p==='/health'&&m==='GET'){
        await db.all('SELECT 1');
        return json(res,{ok:true,version});
      }
      if(p==='/openapi.json'&&m==='GET')return json(res,openapi);
      if(p==='/mcp')return await mcp(context);
      if(!p.startsWith('/api/'))return await staticPage(context);
      protectMutation(context,origin);
      if(await auth(context,password)||await kiosk(context))return;
      if(!await isAdmin(context,password))fail(401,'ログインしてください');
      if(await logout(context,password))return;
      for(const route of routes){
        if((await route(context,push))!==undefined)return;
      }
      fail(404,'Not found');
    }catch(error){
      if(res.headersSent){res.destroy();return;}
      if(error instanceof HttpError){
        if(error.status===413)res.setHeader('Connection','close');
        return json(res,{error:error.message},error.status);
      }
      console.error('Unhandled request error',error instanceof Error?error.name:'UnknownError');
      return json(res,{error:'サーバーエラー'},500);
    }
  };
}
