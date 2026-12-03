import { fail, type RequestContext } from './http.ts';

export function configuredOrigin(value=process.env.APP_ORIGIN) {
  if(!value)return undefined;
  const url=URL.parse(value.trim());
  if(!url||!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/'){
    throw Error('APP_ORIGIN must be an HTTP(S) origin without a path');
  }
  return url.origin;
}

export function protectMutation({m,req}:RequestContext,origin:string|undefined) {
  if(m==='GET'||m==='HEAD')return;
  const browserOrigin=req.headers.origin;
  if(req.headers['x-workspace']!=='1'||req.headers['sec-fetch-site']==='cross-site'||
      (browserOrigin!==undefined&&(browserOrigin==='null'||(origin&&browserOrigin!==origin)))){
    fail(403,'Invalid request');
  }
}

export function setSecurityHeaders({res}:RequestContext,origin:string|undefined) {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if(origin?.startsWith('https://'))res.setHeader('Strict-Transport-Security','max-age=31536000');
}
