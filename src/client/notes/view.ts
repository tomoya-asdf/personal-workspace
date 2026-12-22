import type { Note, Task, TrashedNote } from '../../shared/models.js';
import { button, dateLabel, empty, esc } from '../format.js';
import { markdown } from './markdown.js';

interface NotesView {
  notes: Note[];
  tasks: Task[];
  search: string;
  noteId: string;
  noteFolder: string | null;
  missingNote: boolean;
  expandedFolders: Set<string>;
  sort: NoteSort;
  readOnly?: boolean;
}

export function notesReaderUrl(id?:string){
  return '/window=notes-viewonly'+(id?'?'+new URLSearchParams({note:id}):'');
}

export const noteSortLabels = {'updated-new':'更新が新しい順','updated-old':'更新が古い順','created-new':'作成が新しい順','title':'タイトル順'} as const;
export type NoteSort = keyof typeof noteSortLabels;

function orderedNotes(a:Note,b:Note,sort:NoteSort) {
  const difference=sort==='title'?a.title.localeCompare(b.title,'ja'):
    sort==='created-new'?b.created_at.localeCompare(a.created_at):
      sort==='updated-old'?a.updated_at.localeCompare(b.updated_at):b.updated_at.localeCompare(a.updated_at);
  return Number(b.pinned)-Number(a.pinned)||difference||a.id.localeCompare(b.id);
}

export function folderPath(folder:string){return folder.split('/').filter(Boolean).join('/');}
export function inFolder(path:string,folder:string){return path===folder||!!folder&&path.startsWith(folder+'/');}

type FolderNode={name:string;path:string;count:number;children:Map<string,FolderNode>};
function noteTree(notes:Note[],noteFolder:string|null,expandedFolders:Set<string>){
  const root:FolderNode={name:'',path:'',count:0,children:new Map()};
  let unfiled=0;
  for(const note of notes){
    const path=folderPath(note.folder||'');
    if(!path){unfiled++;continue;}
    let parent=root;
    for(const name of path.split('/')){
      let node=parent.children.get(name);
      if(!node){
        node={name,path:parent.path?parent.path+'/'+name:name,count:0,children:new Map()};
        parent.children.set(name,node);
      }
      node.count++;
      parent=node;
    }
  }
  const entry=(label:string,count:number,path:string|null)=>`<button type="button" class="folder-link" data-act="${path===null?'folder-all':'folder-select'}" data-id="${esc(path)}" aria-pressed="${noteFolder===path}"><span>${esc(label)}</span><small>${count}</small></button>`;
  const branch=(node:FolderNode):string=>{
    const folders=[...node.children.values()].sort((a,b)=>a.name.localeCompare(b.name,'ja'));
    return `<ul>${folders.map(folder=>{
      const open=expandedFolders.has(folder.path);
      const toggle=folder.children.size?`<button type="button" class="folder-toggle" data-act="folder-toggle" data-id="${esc(folder.path)}" aria-label="${esc(folder.name)} のサブフォルダ" aria-expanded="${open}">${open?'▾':'▸'}</button>`:'';
      return `<li class="folder-node"><div class="folder-line">${toggle}${entry(folder.name,folder.count,folder.path)}</div>${open&&folder.children.size?branch(folder):''}</li>`;
    }).join('')}</ul>`;
  };
  return `<nav class="folder-tree" aria-label="フォルダ">${entry('すべてのノート',notes.length,null)}${entry('未分類',unfiled,'')}${root.children.size?branch(root):''}</nav>`;
}

export function renderTrash(trash:TrashedNote[]){
  const rows=trash.map(note=>{
    const deleted=new Date(note.deleted_at).toLocaleString('ja-JP');
    return `<div class="history-row"><div class="grow"><strong>${esc(note.title)}</strong>
      <small>${esc(note.folder||'未分類')} ・ 削除 ${esc(deleted)}</small></div>
      ${button('復元','restore-trash',note.id)}${button('完全に削除','purge-note',note.id,'danger')}</div>`;
  });
  return `<section class="panel"><div class="panel-head"><h2>ゴミ箱</h2>${button('ノートに戻る','close-trash')}</div>
    ${rows.join('')||empty('ゴミ箱は空です')}</section>`;
}
function noteContent(n:Note,tasks:Task[],readOnly:boolean){
  if(n.locked)return `<section class="panel note-content"><div class="panel-head"><h2>🔒 ${esc(n.title)}</h2></div><p>パスワードでロックされています。</p>${button('ロック解除','unlock-note',n.id,'primary')}</section>`;
  const lockControls=readOnly?'':n.password_protected?button('再ロック','relock-note',n.id)+button('パスワード変更','set-note-lock',n.id)+button('ロック設定を解除','remove-note-lock',n.id):button('パスワード設定','set-note-lock',n.id);
  return `<section class="panel note-content"><div class="panel-head"><div><p class="eyebrow">${esc(n.folder||'未分類')}</p><h2>${esc(n.title)}</h2></div>
    <div class="row">${readOnly?'':`<a class="secondary" href="${esc(notesReaderUrl(n.id))}">閲覧専用で開く</a>${button('履歴','open-note-history',n.id)}`}
      ${button('MD出力','export-note',n.id)}${readOnly?'':button('編集','edit-note',n.id,'primary')}</div></div>
    ${lockControls?`<div class="row note-lock-actions">${lockControls}</div>`:''}<div class="markdown">${markdown(n.content)}</div><p class="muted small">更新 ${dateLabel(n.updated_at)}${n.kiosk?' ・ Kiosk表示':''}${n.task_id?' ・ 関連タスク '+esc(tasks.find(t=>t.id===n.task_id)?.title||''):''}</p></section>`;
}

export function renderNotes({notes,tasks,search,noteId,noteFolder,missingNote,expandedFolders,sort,readOnly=false}:NotesView){
  if(readOnly&&noteId){
    const note=notes.find(item=>item.id===noteId);
    return note?noteContent(note,tasks,true):empty('ノートが見つかりません');
  }
  const query=search.toLowerCase();
  const list=notes.filter(n=>{
    const path=folderPath(n.folder||'');
    return (noteFolder===null||inFolder(path,noteFolder))
      && `${n.title} ${n.content} ${n.folder} ${n.tags}`.toLowerCase().includes(query);
  }).sort((a,b)=>orderedNotes(a,b,sort));
  const n=missingNote?undefined:list.find(item=>item.id===noteId)||list[0];
  return `<div class="${readOnly?'notes-reader-list':'notes-layout'}">
    <section class="panel note-list">
      <div class="panel-head"><h2>フォルダ</h2>${readOnly?'':`<div class="row">${button('ゴミ箱','open-trash')}${button('＋ ノート追加','new-note','','primary')}</div>`}</div>
      ${noteTree(notes,noteFolder,expandedFolders)}
      <label>検索<input id="search" class="search" value="${esc(search)}" placeholder="この一覧から検索"></label>
      <label class="note-sort">並び順<select name="note-sort">
        ${Object.entries(noteSortLabels).map(([value,label])=>`<option value="${value}" ${sort===value?'selected':''}>${label}</option>`).join('')}
      </select></label>
      <div id="note-list">${list.map(item=>{
        const label=`<strong>${item.pinned?'★ ':''}${item.password_protected?'🔒 ':''}${esc(item.title)}</strong><small>${esc(item.folder||'未分類')}${item.tags?' ・ '+esc(item.tags):''}</small>`;
        return readOnly?`<a class="note-row" href="${esc(notesReaderUrl(item.id))}">${label}</a>`:
          `<button class="note-row ${n?.id===item.id?'chosen':''}" data-act="select-note" data-id="${esc(item.id)}" aria-pressed="${n?.id===item.id}">${label}</button>`;
      }).join('')||empty('該当するノートはありません')}</div>
    </section>
    ${readOnly?'':n?noteContent(n,tasks,false):`<section class="panel note-content">${empty('表示するノートを選択してください')}<a class="secondary" href="${notesReaderUrl()}">閲覧専用で開く</a></section>`}
  </div>`;
}
