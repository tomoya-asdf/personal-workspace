import type { EffortReport, Goal, Project, WorkspaceState } from '../shared/models.js';
import { button, empty, esc } from './format.js';

export function projectPicker(projects:Project[],selected?:string|null){
  return `<label>プロジェクト<select name="project_id"><option value="">未所属</option>${
    projects.map(project=>`<option value="${esc(project.id)}" ${project.id===selected?'selected':''}>${esc(project.name)}</option>`).join('')
  }</select></label>`;
}

export function projectForm(goals:Goal[],project?:Project,goalId=project?.goal_id){
  return `<form id="project-form" data-id="${esc(project?.id)}">
    <div class="dialog-head"><h2>${project?'プロジェクトを編集':'プロジェクトを追加'}</h2>
      ${button('閉じる','close-dialog')}</div>
    <div class="dialog-body">
      <label>プロジェクト名<input name="name" value="${esc(project?.name)}" required maxlength="100"></label>
      <label>説明<textarea name="description" rows="4" maxlength="5000">${esc(project?.description)}</textarea></label>
      <label>上位目標<select name="goal_id"><option value="">未所属</option>${goals.map(goal=>
        `<option value="${esc(goal.id)}" ${goalId===goal.id?'selected':''}>${esc(goal.title)}</option>`).join('')}</select></label>
    </div>
    <div class="dialog-actions">${project?button('削除','project-remove',project.id,'danger'):''}
      <span class="grow"></span><button class="primary">保存</button></div>
  </form>`;
}

function linkedRecords(state:WorkspaceState,project:Project){
  const tasks=state.tasks.filter(task=>task.project_id===project.id);
  const events=state.events.filter(event=>event.project_id===project.id);
  const notes=state.notes.filter(note=>note.project_id===project.id);
  const work=state.history.filter(session=>session.project_id===project.id&&session.kind==='focus').slice(0,10);
  const goal=state.goals.find(goal=>goal.id===project.goal_id);
  return `<section class="panel"><div class="panel-head"><div>${goal?button('↑ '+esc(goal.title),'project-open-goal',goal.id,'ghost'):''}<h2>${esc(project.name)}</h2></div>
    <div class="row">${button('プロジェクトを編集','project-edit',project.id)}${button('ポモドーロを開始','start-project-focus',project.id)}</div>
    </div>${project.description?`<p class="project-description">${esc(project.description)}</p>`:''}
    <div class="project-records">
      <section><div class="panel-head"><h3>タスク</h3>${button('＋ タスク','project-add-task',project.id)}</div>
        ${tasks.map(task=>`<div class="history-row">
          ${button(esc(task.title),'edit-task',task.id,'ghost')}<small>進捗 ${task.progress}% ・ ${task.estimate_minutes}分</small></div>`).join('')||empty('関連タスクなし')}
      </section>
      <section><div class="panel-head"><h3>予定</h3>${button('＋ 予定','project-add-event',project.id)}</div>
        ${events.map(event=>`<div class="history-row">
          ${button(esc(event.title),'edit-event',event.id,'ghost')}<small>${esc(event.start_at.slice(0,10))}</small></div>`).join('')||empty('関連予定なし')}
      </section>
      <section><div class="panel-head"><h3>ノート</h3>${button('＋ ノート','project-add-note',project.id)}</div>
        ${notes.map(note=>`<div class="history-row">${button(esc(note.title),'project-view-note',note.id,'ghost')}</div>`).join('')||empty('関連ノートなし')}
      </section>
      <section><div class="panel-head"><h3>最近の作業</h3></div>
        ${work.map(session=>`<div class="history-row"><div class="grow"><strong>${esc(session.task_title||'集中')}</strong>
          <small>${session.ended_at?esc(new Date(session.ended_at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'})):''}</small></div>
          <small>${Math.floor(session.elapsed_seconds/60)}分 ${session.elapsed_seconds%60}秒</small></div>`).join('')||empty('作業履歴なし')}
      </section>
    </div>
  </section>`;
}

export function renderProjects(state:WorkspaceState,projectId:string,report:EffortReport|null,period:'week'|'month',date:string){
  const selected=state.projects.find(project=>project.id===projectId)??state.projects[0];
  const hours=(seconds:number)=>(seconds/3600).toLocaleString('ja-JP',{maximumFractionDigits:2});
  return `<section class="panel"><div class="panel-head"><h2>プロジェクト一覧</h2>
    ${button('＋ プロジェクト追加','project-add','','primary')}</div>
    <div class="row project-list">${state.projects.map(project=>`<button type="button" class="${selected?.id===project.id?'active':'secondary'}"
      data-act="project-select" data-id="${esc(project.id)}" aria-pressed="${selected?.id===project.id}">${esc(project.name)}</button>`).join('')||empty('プロジェクトはありません')}</div>
  </section>
  ${selected?linkedRecords(state,selected):''}
  <section class="panel"><div class="panel-head"><h2>工数レポート</h2></div>
    <form id="effort-form" class="inline-form">
      <label>集計期間<select name="period">
        <option value="week" ${period==='week'?'selected':''}>週</option>
        <option value="month" ${period==='month'?'selected':''}>月</option>
      </select></label>
      <label>基準日<input name="date" type="date" value="${esc(date)}" required></label>
      <button class="secondary">集計</button>
    </form>
    ${report?`<p class="muted small">${esc(report.start_date)} 〜 ${esc(report.end_date)}（終了日を含まない・日本時間）</p>
      <div class="effort-table"><table><thead><tr><th scope="col">プロジェクト</th><th scope="col">予定工数（h）</th>
        <th scope="col">実績工数（h）</th><th scope="col">差（実績 − 予定）</th><th scope="col">完了タスク</th></tr></thead>
      <tbody>${report.rows.map(row=>`<tr><td>${esc(row.project_name??'未所属')}</td><td>${hours(row.planned_minutes*60)}</td>
        <td>${hours(row.actual_seconds)}</td><td>${hours(row.actual_seconds-row.planned_minutes*60)}</td><td>${row.completed_tasks}</td></tr>`).join('')}</tbody>
      </table></div>`:''}
  </section>`;
}
