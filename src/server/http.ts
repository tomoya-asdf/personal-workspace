import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Db } from '../database/connection.ts';

export interface RequestContext {
  db: Db;
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  p: string;
  m: string;
}

const secure=process.env.COOKIE_SECURE==='true'||process.env.APP_ORIGIN?.trim().toLowerCase().startsWith('https://');
export class HttpError extends Error { status:number; constructor(status:number,message:string){super(message);this.status=status;} }
export function fail(status:number,msg:string):never{throw new HttpError(status,msg);}
export function cookie(req:IncomingMessage,name:string){return (req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1)||'';}
export function setCookie(res:ServerResponse,name:string,value:string,max:number){res.setHeader('Set-Cookie',`${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${max}${secure?'; Secure':''}`);}
export function json(res:ServerResponse,data:unknown,status=200){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});return res.end(JSON.stringify(data));}
export async function readBody(req:IncomingMessage,limit:number,message:string){
  if(Number(req.headers['content-length'])>limit){req.resume();return fail(413,message);}
  const chunks:Buffer[]=[];
  let size=0;
  for await(const chunk of req.iterator({destroyOnReturn:false})){
    const buf=Buffer.from(chunk);
    size+=buf.length;
    if(size>limit){req.pause();return fail(413,message);}
    chunks.push(buf);
  }
  return Buffer.concat(chunks,size);
}
export async function body(req:IncomingMessage):Promise<Record<string, unknown>>{
  const mime=req.headers['content-type']?.split(';',1)[0].trim().toLowerCase();
  if(mime!=='application/json')return fail(415,'JSONが必要です');
  const raw=await readBody(req,1_100_000,'データが大きすぎます');
  try{
    const value: unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)||'{}');
    if(value && typeof value==='object' && !Array.isArray(value))return value as Record<string,unknown>;
  }catch{}
  return fail(400,'無効なJSON');
}
