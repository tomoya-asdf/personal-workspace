import type { ChecklistItem, Project, Task, TaskSeries } from '../shared/models.js';
import { button, empty, esc } from './format.js';
import { projectPicker } from './project-view.js';

export function checklistRow(item?:ChecklistItem){
  return `<div class="checklist-item row">
    <label class="check-label"><input type="checkbox" name="check-completed" ${item?.completed?'checked':''}>完了</label>
    <input name="check-title" aria-label="チェック項目の内容" value="${esc(item?.title)}" required maxlength="200">
    ${button('項目を削除','checklist-remove','','ghost')}
  </div>`;
}

export function taskPlanningFields(tasks:Task[],task?:Task){
  const other=tasks.filter(item=>item.id!==task?.id);
  const children=task?other.filter(item=>item.parent_id===task.id):[];
  const options=other.map(item=>`<option value="${esc(item.id)}" ${item.id===task?.parent_id?'selected':''}>${esc(item.title)}</option>`).join('');
  return `<section class="task-planning">
    <label>親タスク<select name="parent_id"><option value="">なし</option>${options}</select></label>
    ${children.length?`<div><h3>サブタスク</h3><ul>${children.map(child=>`<li>${esc(child.title)} ・ 進捗 ${child.progress}%</li>`).join('')}</ul></div>`:''}
    <details ${task?.predecessor_ids.length?'open':''}>
      <summary>先行タスク</summary>
      <div class="task-predecessors">${other.map(item=>`<label class="check-label">
        <input type="checkbox" name="predecessor_id" value="${esc(item.id)}"
         ${task?.predecessor_ids.includes(item.id)?'checked':''}>${esc(item.title)}${item.status==='done'?'（完了）':''}</label>`).join('')||empty('選択できるタスクはありません')}</div>
    </details>
    <div class="panel-head"><h3>チェックリスト</h3>${button('＋ 項目追加','checklist-add')}</div>
    <div id="task-checklist">${task?.checklist.map(checklistRow).join('')??''}</div>
  </section>`;
}

export function taskPlanningInput(form:HTMLFormElement){
  const data=new FormData(form);
  const rows=[...form.querySelectorAll('.checklist-item')];
  return {
    checklist:rows.map(row=>({
      title:row.querySelector<HTMLInputElement>('[name=check-title]')!.value,
      completed:row.querySelector<HTMLInputElement>('[name=check-completed]')!.checked,
    })),
    predecessor_ids:data.getAll('predecessor_id').filter((id):id is string=>typeof id==='string'),
  };
}

const rules={daily:'毎日',weekly:'毎週',monthly:'毎月'};

export function seriesPanel(series:TaskSeries[],projects:Project[]){
  const rows=series.map(item=>{
    const project=projects.find(entry=>entry.id===item.project_id);
    return `<div class="history-row"><div class="grow"><strong>${esc(item.title)}</strong>
      <small>${rules[item.repeat_rule]} ・ ${esc(item.first_due_date)}${item.repeat_until?' 〜 '+esc(item.repeat_until):' から'}
        ${project?' ・ '+esc(project.name):''}${item.enabled?'':' ・ 停止中'}</small></div>
      ${button('履歴','series-history',item.id)}${button(item.enabled?'停止':'再開','series-toggle',item.id)}</div>`;
  });
  return `<section class="panel"><div class="panel-head"><h2>繰り返しタスク</h2>
    ${button('＋ 繰り返しタスク追加','series-add')}</div>${rows.join('')||empty('繰り返し設定はありません')}</section>`;
}

export function seriesHistory(series:TaskSeries,tasks:Task[]){
  const occurrences=tasks.filter(task=>task.series_id===series.id&&task.occurrence_date)
    .sort((a,b)=>(b.occurrence_date??'').localeCompare(a.occurrence_date??''));
  return `<div class="dialog-head"><h2>${esc(series.title)}の履歴</h2>${button('閉じる','close-dialog')}</div>
    <div class="dialog-body">${occurrences.map(task=>`<div class="history-row"><div class="grow">
      <strong>${esc(task.occurrence_date)}</strong><small>${task.completed_at
        ? '完了 '+esc(new Date(task.completed_at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'}))
        : task.status==='doing'?'進行中':'未着手'}</small></div>
      ${button('編集','series-edit-occurrence',task.id)}</div>`).join('')||empty('生成されたタスクはありません')}</div>`;
}

export function seriesForm(projects:Project[],today:string){
  return `<form id="series-form"><div class="dialog-head"><h2>繰り返しタスクを追加</h2>${button('閉じる','close-dialog')}</div>
    <div class="dialog-body"><label>タイトル<input name="title" required maxlength="200"></label>
      <div class="form-grid">
        <label>繰り返し<select name="repeat_rule">${Object.entries(rules).map(([rule,label])=>`<option value="${rule}">${label}</option>`).join('')}</select></label>
        <label>初回の期限<input name="first_due_date" type="date" value="${esc(today)}" required></label>
        <label>繰り返し終了日<input name="repeat_until" type="date"></label>
        <label>予定工数（分）<input name="estimate_minutes" type="number" min="0" max="100000" value="0"></label>
        ${projectPicker(projects)}
        <label>カテゴリ<input name="category" maxlength="100"></label>
      </div>
      <label>説明<textarea name="description" rows="4" maxlength="20000"></textarea></label>
    </div><div class="dialog-actions"><button class="primary">追加</button></div></form>`;
}
