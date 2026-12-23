import { uploadAttachment } from './attachment-upload.js';

export class ApiError extends Error {
  readonly status:number;

  constructor(status:number,message:string) {
    super(message);
    this.status=status;
  }
}

export function errorMessage(error:unknown) {
  return error instanceof Error?error.message:'通信エラー';
}

async function responseJson<T>(response:Response):Promise<T> {
  const result:unknown=await response.json();
  if(!response.ok){
    const message=typeof result==='object'&&result!==null&&'error' in result&&typeof result.error==='string'
      ? result.error : '通信エラー';
    throw new ApiError(response.status,message);
  }
  return result as T;
}

export async function api<T=unknown>(path:string,method='GET',data?:object):Promise<T> {
  const response=await fetch('/api'+path,{
    method,
    headers:{'Content-Type':'application/json','X-Workspace':'1'},
    ...(data!==undefined?{body:JSON.stringify(data)}:{}),
  });
  return responseJson<T>(response);
}

export async function upload<T>(path:string,file:File,progress?:(loaded:number)=>void):Promise<T> {
  if(/^\/notes\/[a-f0-9-]+\/attachments(?:\?|$)/.test(path))return uploadAttachment<T>(path,file,progress);
  return new Promise((resolve,reject)=>{
    const request=new XMLHttpRequest();
    request.open('POST','/api'+path);
    request.setRequestHeader('X-Workspace','1');
    request.setRequestHeader('Content-Type','application/octet-stream');
    request.responseType='json';
    request.upload.onprogress=event=>progress?.(event.loaded);
    request.onerror=()=>reject(new Error('アップロードの通信エラー'));
    request.onabort=()=>reject(new Error('アップロードを中止しました'));
    request.onload=()=>{
      if(request.status>=200&&request.status<300)resolve(request.response as T);
      else reject(new ApiError(request.status,request.response?.error||'アップロードに失敗しました'));
    };
    request.send(file);
  });
}
