export const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export const day=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
export const fromDay=(s:string)=>new Date(s+'T00:00:00');
export const today=()=>day(new Date());
export const localTime=(s:string)=>new Date(s).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'});
export const localInput=(d:Date)=>day(d)+'T'+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
export const dateLabel=(s:string)=>s?new Date(s).toLocaleDateString('ja-JP'):'—';

export const empty=(s:string)=>`<div class="empty">${s}</div>`;
export const button=(title:string,act:string,id='',cls='secondary')=>`<button type="button" class="${cls}" data-act="${act}" data-id="${esc(id)}">${title}</button>`;
