import type { SearchKind, SearchHit } from '../shared/models.js';
import { fail, json, type RequestContext } from './http.ts';

const entries:Record<SearchKind,string>={
  goals:"SELECT 'goals' AS kind,id,title,description AS content,COALESCE(due_date,'') AS metadata,updated_at FROM goals",
  tasks:"SELECT 'tasks' AS kind,id,title,description AS content,category AS metadata,updated_at FROM tasks",
  events:"SELECT 'events' AS kind,id,title,description AS content,category AS metadata,updated_at FROM events",
  notes:"SELECT 'notes' AS kind,id,title,content,folder || ' ' || tags AS metadata,updated_at FROM notes WHERE deleted_at IS NULL",
  projects:"SELECT 'projects' AS kind,id,name AS title,description AS content,'' AS metadata,updated_at FROM projects",
};
export const searchKinds=Object.keys(entries) as SearchKind[];
const pageSize=40;

export async function searchRoutes({db,res,p,m,url}:RequestContext){
  if(p!=='/api/search'||m!=='GET')return;
  const query=url.searchParams.get('q')?.trim()||'';
  if(!query||query.length>120)fail(400,'検索語は1〜120文字で入力してください');
  const kind=url.searchParams.get('kind')||'all';
  const kinds=kind==='all'?searchKinds:searchKinds.filter(entry=>entry===kind);
  if(!kinds.length)fail(400,'検索対象が無効です');
  const pattern='%'+query.replace(/[!%_]/g,'!$&')+'%';
  const source=kinds.map(entry=>entries[entry]).join(' UNION ALL ');
  const match="LIKE LOWER(?) ESCAPE '!'";
  const results=await db.all<SearchHit>(`SELECT kind,id,title,updated_at,
    SUBSTR(CASE WHEN LOWER(metadata) ${match} THEN metadata ELSE content END,1,160) AS excerpt
    FROM (${source}) AS entries
    WHERE LOWER(title) ${match} OR LOWER(content) ${match} OR LOWER(metadata) ${match}
    ORDER BY CASE WHEN LOWER(title) ${match} THEN 0 ELSE 1 END,updated_at DESC,kind,id
    LIMIT ?`,[pattern,pattern,pattern,pattern,pattern,pageSize+1]);
  return json(res,{results:results.slice(0,pageSize),has_more:results.length>pageSize});
}
