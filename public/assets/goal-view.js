import { button, empty, esc } from './format.js';
const statusLabels = { todo: '未着手', doing: '進行中', done: '達成' };
export function goalForm(goal) {
    return `<form id="goal-form" data-id="${esc(goal?.id)}">
    <div class="dialog-head"><h2>${goal ? '目標を編集' : '目標を追加'}</h2>${button('閉じる', 'close-dialog')}</div>
    <div class="dialog-body">
      <label>目標名<input name="title" value="${esc(goal?.title)}" required maxlength="200"></label>
      <label>説明<textarea name="description" rows="4" maxlength="5000">${esc(goal?.description)}</textarea></label>
      <div class="form-grid">
        <label>期限<input name="due_date" type="date" value="${esc(goal?.due_date)}"></label>
        <label>状態<select name="status">${Object.entries(statusLabels).map(([value, label]) => `<option value="${value}" ${value === (goal?.status ?? 'todo') ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      </div>
    </div>
    <div class="dialog-actions">${goal ? button('削除', 'goal-remove', goal.id, 'danger') : ''}
      <span class="grow"></span><button class="primary">保存</button></div>
  </form>`;
}
export function renderGoals(state, selectedId) {
    const selected = state.goals.find(goal => goal.id === selectedId) ?? state.goals[0];
    const projects = state.projects.filter(project => project.goal_id === selected?.id);
    const projectIds = new Set(projects.map(project => project.id));
    const tasks = state.tasks.filter(task => task.project_id && projectIds.has(task.project_id));
    const done = tasks.filter(task => task.status === 'done').length;
    return `<div class="goals-layout"><section class="panel">
    <div class="panel-head"><h2>目標一覧</h2>${button('＋ 目標追加', 'goal-add', '', 'primary')}</div>
    ${state.goals.map(goal => `<button type="button" class="note-row ${selected?.id === goal.id ? 'chosen' : ''}"
      data-act="goal-select" data-id="${esc(goal.id)}" aria-pressed="${selected?.id === goal.id}">
      <strong>${esc(goal.title)}</strong><small>${statusLabels[goal.status]}${goal.due_date ? ' ・ 期限 ' + esc(goal.due_date) : ''}</small>
    </button>`).join('') || empty('目標はありません')}
  </section>
  ${selected ? `<section class="panel goal-detail"><div class="panel-head"><div>
      <h2>${esc(selected.title)}</h2>
      <p class="muted">${statusLabels[selected.status]}${selected.due_date ? ' ・ 期限 ' + esc(selected.due_date) : ''}</p>
    </div>${button('目標を編集', 'goal-edit', selected.id)}</div>
    ${selected.description ? `<p class="project-description">${esc(selected.description)}</p>` : ''}
    <div class="panel-head"><div><h3>関連プロジェクト</h3>
      ${tasks.length ? `<small>完了タスク ${done} / ${tasks.length} 件</small>` : ''}</div>
      <div class="row">${button('＋ プロジェクト追加', 'project-add', selected.id)}${button('プロジェクト一覧', 'nav', 'projects')}</div>
    </div>
    ${projects.map(project => `<div class="history-row">${button(esc(project.name), 'goal-open-project', project.id, 'ghost')}</div>`).join('') || empty('関連プロジェクトはありません')}
  </section>` : ''}</div>`;
}
