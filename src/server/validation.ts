import type { Queries } from '../database/connection.ts';
import { fail } from './http.ts';
export const text=(v:unknown,max=200,required=false)=>{if(typeof v!=='string') {if(required)fail(400,'必須項目を入力してください');return '';}if(v.length>max)fail(400,`文字数上限: ${max}`);if(required&&!v.trim())fail(400,'必須項目を入力してください');return v;};
export const choice=<T extends string>(v:unknown,allowed:readonly T[],fallback:T):T=>{if(v===undefined)return fallback;const match=allowed.find(option=>option===v);if(match===undefined)fail(400,'選択値が無効です');return match;};
export const integer=(v:unknown,min:number,max:number,fallback=0)=>{if(v===undefined||v==='')return fallback;const n=typeof v==='number'||(typeof v==='string'&&/^\d+$/.test(v))?Number(v):NaN;if(!Number.isInteger(n)||n<min||n>max)fail(400,'数値が範囲外です');return n;};
export const flag=(v:unknown)=>v===true||v===1?1:0;
export function date(v:unknown){if(v===null||v===undefined||v==='')return null;if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)fail(400,'日付が無効です');return v;}
export function instant(v:unknown){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(v)||!Number.isFinite(Date.parse(v)))fail(400,'日時が無効です');date(v.slice(0,10));return new Date(v).toISOString();}
export async function taskId(db:Queries,v:unknown){if(!v)return null;if(typeof v!=='string'||!(await db.all('SELECT id FROM tasks WHERE id=?',[v])).length)fail(400,'タスクが存在しません');return v;}
