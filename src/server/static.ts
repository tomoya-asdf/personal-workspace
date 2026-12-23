import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fail, type RequestContext } from './http.ts';

const files=new Set([
  '/style.css','/manifest.webmanifest','/icon.svg','/sw.js','/offline.html',
  '/icons/workspace-192.png','/icons/workspace-512.png','/icons/workspace-maskable.png','/icons/apple-touch-icon.png',
  '/assets/app.js','/assets/api.js','/assets/attachment-upload.js','/assets/export.js','/assets/format.js',
  '/assets/recurrence.js','/assets/enhancements.js','/assets/mcp-settings.js',
  '/assets/project-view.js','/assets/task-planning.js','/assets/pwa.js',
  '/assets/preferences.js','/assets/timer-sounds.js','/assets/search.js',
  '/assets/shortcuts.js','/assets/command-palette.js',
  '/assets/goal-view.js','/assets/theme.js',
  '/assets/notes/markdown.js','/assets/notes/view.js','/assets/notes/locks.js','/assets/notes/scroll-sync.js',
  '/sounds/bell.wav','/sounds/chime.wav','/sounds/clock-0.wav','/sounds/clock-1.wav',
  '/sounds/high-tick-0.wav','/sounds/high-tick-1.wav',
]);
const types:Record<string,string>={
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.webmanifest':'application/manifest+json',
  '.svg':'image/svg+xml','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf',
  '.png':'image/png','.gif':'image/gif','.txt':'text/plain; charset=utf-8','.wav':'audio/wav',
};

export async function staticPage({res,p,m}:RequestContext){
  if(p==='/kiosk'){
    res.setHeader('Content-Security-Policy',String(res.getHeader('Content-Security-Policy')).replace("img-src 'self' data:",'img-src data:'));
  }
  if(m!=='GET'&&m!=='HEAD')fail(405,'Method not allowed');
  const file=p==='/'||p==='/kiosk'||p==='/window=notes-viewonly'?'index.html'
    : files.has(p)||/^\/assets\/vendor\/[a-zA-Z0-9_.-]+$/.test(p)?p.slice(1):undefined;
  if(!file)fail(404,'Not found');
  const data=await readFile(resolve('public',file)).catch(()=>fail(404,'Not found'));
  const page=p==='/kiosk'?data.toString('utf8')
    .replace('href="/icon.svg"',`href="data:image/svg+xml;base64,${(await readFile(resolve('public','icon.svg'))).toString('base64')}"`)
    .replace(/<link rel="(?:apple-touch-icon|manifest)"[^>]+>/g,''):data;
  if(p==='/offline.html'||p==='/icons/workspace-192.png')res.setHeader('X-Workspace-Public-Asset','1');
  res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});
  return res.end(m==='HEAD'?undefined:page);
}
