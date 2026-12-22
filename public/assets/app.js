import { occurrences } from './recurrence.js';
import { installMcpSettings } from './mcp-settings.js';
import { loadVendor, vendor } from './enhancements.js';
import { api, ApiError, errorMessage, upload } from './api.js';
import { button, dateLabel, day, empty, esc, fromDay, localInput, localTime, today } from './format.js';
import { download, exportIcs } from './export.js';
import { markdown } from './notes/markdown.js';
import { unlock, setRecordLock } from './notes/locks.js';
import { syncEditorScroll } from './notes/scroll-sync.js';
import { folderPath, inFolder, noteSortLabels, notesReaderUrl, renderNotes, renderTrash } from './notes/view.js';
import { goalForm, renderGoals } from './goal-view.js';
import { projectForm, projectPicker, renderProjects } from './project-view.js';
import { checklistRow, seriesForm, seriesHistory, seriesPanel, taskPlanningFields, taskPlanningInput } from './task-planning.js';
import { clearNotifications, initializePwa, loadNotifications, logoutPush, renderNotifications } from './pwa.js';
import { readPreference, savePreference } from './preferences.js';
import { workspaceSearch } from './search.js';
import { workspaceShortcuts } from './shortcuts.js';
import { workspaceCommandPalette } from './command-palette.js';
import { appearanceSettings, changeTheme } from './theme.js';
import { playCompletedTimer, pollCompletedTimers, prepareTimerSound, previewTimerSound, renderTimerSounds, resetTimerSounds, setTimerSound, syncTimerSounds, updateTimerSound } from './timer-sounds.js';
const emptyState = () => ({ goals: [], projects: [], task_series: [], tasks: [], events: [], notes: [], timer: null, history: [], server_now: '', recorded_focus_seconds: 0,
    timer_preferences: { focus_minutes: 25, short_break_minutes: 5, long_break_minutes: 15, auto_start_break: true, auto_start_focus: false }, timer_sounds: null });
const todayInTokyo = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
let selectedProject = '';
let selectedGoal = '';
let effortPeriod = 'week';
let effortDate = todayInTokyo();
let report = null;
let effortRequest = 0;
const app = document.querySelector('#app'), dialog = document.querySelector('#editor'), toast = document.querySelector('#toast');
const kioskMode = location.pathname === '/kiosk';
const brandIcon = document.querySelector('link[rel="icon"]').href;
const narrowScreen = matchMedia('(max-width:650px)');
let sidebarPreference = readPreference('sidebar');
let mobileMenuOpen = false;
const sidebarCollapsed = () => narrowScreen.matches ? !mobileMenuOpen : sidebarPreference === 'collapsed';
const savedSort = readPreference('note-sort');
let noteSort = savedSort && Object.hasOwn(noteSortLabels, savedSort) ? savedSort : 'updated-new';
const locationParams = new URLSearchParams(location.search);
const readOnlyNotes = !kioskMode && (location.pathname === notesReaderUrl() || locationParams.get('window') === 'notes-viewonly');
const requestedWindow = kioskMode ? null : readOnlyNotes ? 'notes' : locationParams.get('window');
const windowView = requestedWindow === 'notes' || requestedWindow === 'focus' ? requestedWindow : null;
const linkedNote = kioskMode || windowView === 'focus' ? '' : locationParams.get('note') || '';
function linkedView(path) {
    const view = new URL(path, location.origin).searchParams.get('view');
    return view === 'goals' || view === 'notes' || view === 'focus' || view === 'settings' || view === 'calendar' ? view : 'home';
}
const categoryFilters = { home: null, calendar: null, tasks: null, focus: null, kiosk: null };
const expandedFolders = new Set();
let noteFolder = null;
let pendingNote = readOnlyNotes ? '' : linkedNote;
let missingNote = false;
let rich;
let dragging = false;
let boardMode = false;
let calendarTrayOpen = true;
let state = emptyState(), view = windowView ?? (linkedNote ? 'notes' : linkedView(location.href)), selectedDate = new Date(), filter = 'all', search = '', devices = [], noteId = readOnlyNotes ? linkedNote : '', timerOffset = 0, authenticated = false, busy = false, lastSync = 0, toastTimer = 0, requestSeq = 0;
const globalSearch = workspaceSearch(openSearchResult, () => palette.open());
let timerSyncAt = 0, syncFailed = false;
const defaultTimerDraft = () => ({ mode: 'pomodoro', minutes: '', break_minutes: '', project_id: '', task_id: '' });
const phases = { 'focus': '集中', 'short-break': '短休憩', 'long-break': '長休憩', 'single-break': '休憩' };
let timerDraft = defaultTimerDraft();
const statusNames = { todo: '未着手', doing: '進行中', done: '完了' };
const priorityNames = { low: '低', normal: '普通', high: '高' };
const names = { search: '横断検索', home: 'ホーム', goals: '目標', projects: 'プロジェクト', calendar: 'カレンダー', tasks: 'タスク', notes: 'ノート', focus: '集中タイマー', kiosk: 'Kiosk端末', settings: '設定' };
const navIcons = {
    home: '<path d="m3 10 9-7 9 7v10H3zM9 20v-7h6v7"/>',
    goals: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    projects: '<path d="M3 7h7l2 2h9v11H3zM3 7V5h6l2 2h8v2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    tasks: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m7 12 3 3 6-6"/>',
    notes: '<path d="M5 3h10l4 4v14H5zM14 3v5h5M8 12h8m-8 4h8"/>',
    focus: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    kiosk: '<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/>',
    settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.5" fill="var(--nav-bg)"/><circle cx="15" cy="17" r="2.5" fill="var(--nav-bg)"/>',
};
const icon = (shape) => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${shape}</svg>`;
const searchIcon = icon('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>');
const sidebarIcon = icon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>');
const openWindowIcon = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 5H5v14h14v-8M13 11l7-7m-6 0h6v6"/></svg>';
if (windowView)
    document.title = (readOnlyNotes ? 'ノート閲覧' : names[windowView]) + ' | Personal Workspace';
const appleKeyboard = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
const actionModifiers = appleKeyboard ? 'Ctrl+Shift+' : 'Alt+Shift+';
const shortcuts = workspaceShortcuts(app, {
    ...names,
    'goal-add': '目標を作成', 'project-add': 'プロジェクトを作成', 'new-task': 'タスクを登録', 'new-event': '予定を登録', 'new-note': 'ノートを作成',
    'timer-toggle': '集中タイマーを開始・一時停止・再開',
    'notes-window': 'ノートを別ウィンドウで開く', 'focus-window': '集中タイマーを別ウィンドウで開く',
    'notes-viewonly': 'ノート閲覧専用画面を開く',
    'command-palette': 'コマンドパレット',
}, {
    search: actionModifiers + 'S', goals: actionModifiers + 'G', 'goal-add': actionModifiers + 'B', 'new-task': actionModifiers + 'J', 'new-event': actionModifiers + 'E',
    'new-note': actionModifiers + 'M', 'project-add': actionModifiers + 'P', 'timer-toggle': actionModifiers + 'F',
    'command-palette': appleKeyboard ? 'Meta+K' : 'Ctrl+K',
}, flash);
const palette = workspaceCommandPalette(() => shortcuts.commands().filter(command => command.action !== 'command-palette'), async (action) => {
    if (action !== 'search')
        globalSearch.close();
    await runWorkspaceAction(action);
}, flash);
const colorClass = (v) => ['blue', 'green', 'purple', 'orange', 'red'].includes(v) ? v : 'blue';
const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const duration = (s) => `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`;
function flash(message, error = false) {
    toast.textContent = message;
    showToast(error ? 'error show' : 'show', 4000);
}
function showToast(className, timeout) {
    toast.className = className;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.className = '', timeout);
}
function timerStarted() {
    if (windowView === 'focus') {
        flash('タイマーを開始しました');
        return;
    }
    const action = document.createElement('button');
    action.type = 'button';
    action.dataset.act = 'open-timer-toast';
    action.textContent = 'タイマーを開始しました。集中タイマーを開く';
    toast.replaceChildren(action);
    showToast('show toast-action', 12000);
}
let kioskState = null;
let trashedNotes = null;
let trashRequest = 0;
let version = '';
function logoutView() {
    requestSeq++;
    clearNotifications();
    resetTimerSounds();
    globalSearch.reset();
    palette.close();
    timerDraft = defaultTimerDraft();
    authenticated = false;
    kioskState = null;
    closeTrash();
    state = emptyState();
    report = null;
    selectedProject = '';
    selectedGoal = '';
    effortRequest++;
    mobileMenuOpen = false;
    app.innerHTML = `<main class="login"><header class="login-brand">
    <div><img class="login-mark" src="${esc(brandIcon)}" alt="" width="48" height="48"><strong>Personal Workspace</strong></div>
    ${version ? `<small>v${esc(version)}</small>` : ''}
    </header><section class="login-main"><div class="login-card">
    <h1>${kioskMode ? '端末を登録' : 'ログイン'}</h1>
    ${kioskMode ? '<p class="muted">管理画面で発行された登録コードを入力してください。</p>' : ''}
    <form id="login-form"><label>${kioskMode ? '登録コード' : 'パスワード'}
      <input name="credential" ${kioskMode ? 'autocomplete="off" maxlength="12"' : 'type="password" autocomplete="current-password"'} aria-describedby="login-error" required autofocus>
    </label><p id="login-error" role="alert" hidden></p><button class="primary wide" type="submit">${kioskMode ? '端末登録' : 'ログイン'}</button></form>
    ${kioskMode ? '<a class="login-back" href="/">管理画面に戻る</a>' : ''}
  </div></section></main>`;
}
async function refresh(render = true, afterLogin = false) {
    const seq = ++requestSeq;
    try {
        if (kioskMode) {
            const next = await api('/kiosk/state');
            if (seq !== requestSeq)
                return;
            kioskState = next;
            authenticated = true;
            lastSync = Date.now();
            syncFailed = false;
            renderApp();
            return;
        }
        const next = await api('/state');
        if (seq !== requestSeq)
            return;
        const firstLogin = !authenticated;
        if (windowView !== 'notes') {
            if (firstLogin)
                resetTimerSounds(next.server_now);
            syncTimerSounds(next.timer_sounds);
            if (!firstLogin)
                playCompletedTimer(next.history, next.server_now);
        }
        const changed = !render && (firstLogin || day(new Date(state.server_now)) !== day(new Date(next.server_now))
            || JSON.stringify([state.tasks, state.events, state.notes, state.history, state.goals, state.projects, state.task_series, state.timer_preferences, state.timer?.id, state.timer?.revision])
                !== JSON.stringify([next.tasks, next.events, next.notes, next.history, next.goals, next.projects, next.task_series, next.timer_preferences, next.timer?.id, next.timer?.revision]));
        state = next;
        authenticated = true;
        openLinkedNote();
        timerOffset = Date.parse(next.server_now) - Date.now();
        lastSync = Date.now();
        syncFailed = false;
        if (!dialog.open && (render || (changed && (view !== 'settings' || firstLogin)))) {
            renderApp();
            if (view === 'projects')
                await loadEffort();
            if (view === 'settings' && firstLogin)
                await loadNotifications();
        }
    }
    catch (e) {
        if (seq !== requestSeq)
            return;
        if (afterLogin)
            throw e;
        if (e instanceof ApiError && e.status === 401) {
            if (dialog.open)
                dialog.close();
            logoutView();
        }
        else {
            if (render || !syncFailed)
                flash(errorMessage(e), true);
            syncFailed = true;
            if (!authenticated)
                logoutView();
            updateClock();
        }
    }
}
async function submitLogin(form) {
    const button = form.querySelector('button[type="submit"]');
    if (button.disabled)
        return;
    const credential = form.querySelector('input[name="credential"]');
    const alert = form.querySelector('#login-error');
    button.disabled = true;
    button.textContent = kioskMode ? '登録中…' : 'ログイン中…';
    alert.hidden = true;
    credential.removeAttribute('aria-invalid');
    try {
        await api(kioskMode ? '/kiosk/pair' : '/login', 'POST', kioskMode ? { code: credential.value } : { password: credential.value });
        await refresh(true, true);
    }
    catch (error) {
        const invalid = error instanceof ApiError && (kioskMode ? error.status === 400 : error.status === 401);
        const heading = kioskMode ? '端末を登録できませんでした' : 'ログインできませんでした';
        const reason = error instanceof ApiError ? error.message : '接続を確認して、もう一度お試しください。';
        alert.textContent = heading + '。' + reason;
        alert.hidden = false;
        if (invalid) {
            credential.setAttribute('aria-invalid', 'true');
            if (kioskMode)
                credential.select();
            else
                credential.value = '';
        }
        credential.focus();
    }
    finally {
        button.disabled = false;
        button.textContent = kioskMode ? '端末登録' : 'ログイン';
    }
}
function closeTrash() {
    trashRequest++;
    trashedNotes = null;
}
async function loadTrash() {
    const request = ++trashRequest;
    const notes = await api('/notes/trash');
    if (request !== trashRequest || !authenticated || view !== 'notes')
        return;
    trashedNotes = notes;
    renderApp();
}
async function loadEffort() {
    const request = ++effortRequest;
    const params = new URLSearchParams({ period: effortPeriod, date: effortDate });
    const result = await api('/effort?' + params);
    if (request !== effortRequest || !authenticated || view !== 'projects')
        return;
    report = result;
    if (!dialog.open)
        renderApp();
}
function syncSidebar() {
    const sidebar = app.querySelector('#workspace-sidebar');
    const toggle = app.querySelector('#sidebar-toggle');
    if (!sidebar || !toggle)
        return;
    const collapsed = sidebarCollapsed();
    const label = collapsed ? 'メニューを開く' : 'メニューを閉じる';
    sidebar.hidden = collapsed;
    sidebar.closest('.shell')?.classList.toggle('sidebar-collapsed', collapsed);
    const backdrop = app.querySelector('.sidebar-backdrop');
    if (backdrop)
        backdrop.hidden = !narrowScreen.matches || collapsed;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
}
function keepNavItemVisible(sidebar, active) {
    if (!active || sidebar.hidden)
        return;
    const item = active.getBoundingClientRect(), bounds = sidebar.getBoundingClientRect();
    sidebar.scrollTop += Math.max(0, item.bottom - bounds.bottom) + Math.min(0, item.top - bounds.top);
}
function renderApp() {
    if (!authenticated)
        return;
    if (kioskMode) {
        renderKiosk();
        void vendor?.enhance(app);
        return;
    }
    const oldSidebar = app.querySelector('.sidebar');
    const oldNav = oldSidebar?.querySelector('.nav');
    const sidebarScroll = oldSidebar?.scrollTop ?? 0;
    const previousView = oldNav?.querySelector('[aria-current]')?.dataset.id;
    const pages = {
        home, goals: () => renderGoals(state, selectedGoal), projects: () => renderProjects(state, selectedProject, report, effortPeriod, effortDate), calendar, tasks,
        notes: () => trashedNotes ? renderTrash(trashedNotes) : renderNotes({ notes: state.notes, tasks: state.tasks, search, noteId, noteFolder, missingNote, expandedFolders, sort: noteSort, readOnly: readOnlyNotes }),
        focus, kiosk: devicePage, settings,
    };
    const title = readOnlyNotes ? 'ノート閲覧' : names[view];
    const header = `<header class="topbar${windowView ? '' : ' workspace-topbar'}">
    <div class="page-heading">${windowView ? '' : `<button type="button" id="sidebar-toggle" class="ghost" aria-controls="workspace-sidebar">${sidebarIcon}</button>`}<h1>${title}</h1></div>
    <div class="header-actions">
    ${readOnlyNotes && noteId ? `<a class="secondary" href="${notesReaderUrl()}">ノート一覧</a>` : ''}
    ${readOnlyNotes ? `<a class="secondary" href="/?${esc(new URLSearchParams(noteId ? { note: noteId } : { view: 'notes' }).toString())}">通常表示</a>` : ''}
    ${!windowView && (view === 'notes' || view === 'focus') ? `<button type="button" class="header-icon" data-act="open-window" aria-label="別ウィンドウで開く" title="別ウィンドウで開く">${openWindowIcon}</button>` : ''}
    ${windowView ? '' : `<button type="button" class="top-search" aria-haspopup="dialog" aria-controls="workspace-search" data-act="nav" data-id="search">${searchIcon}<span>横断検索</span></button>`}
    <button type="button" data-act="refresh" title="更新" aria-label="更新" class="header-icon ghost">${icon('<path d="M20 11a8 8 0 1 0-2 6m2-11v5h-5"/>')}</button></div>
    </header>`;
    const main = `<main class="main${readOnlyNotes ? ' notes-reader' : ''}${windowView === 'focus' ? ' focus-window' : ''}">${windowView === 'focus' ? '<h1>集中タイマー</h1>' : windowView ? header : ''}${pages[view]()}</main>`;
    app.innerHTML = windowView ? main : `<div class="shell"><aside id="workspace-sidebar" class="sidebar" ${sidebarCollapsed() ? 'hidden' : ''}>
    <button type="button" class="brand" data-act="nav" data-id="home"><img class="brand-mark" src="${esc(brandIcon)}" alt="" width="35" height="35"><span>Personal Workspace</span></button>
    <nav class="nav" aria-label="メインメニュー">${Object.entries(navIcons).map(([key, shape]) => `<button type="button" class="nav-item${view === key ? ' selected' : ''}" ${view === key ? 'aria-current="page"' : ''} data-act="nav" data-id="${key}">
        ${icon(shape)}${names[key]}</button>`).join('')}</nav>
    <div class="side-bottom"><button class="nav-item" data-act="logout">${icon('<path d="M10 17v3H4V4h6v3m4 1 4 4-4 4m-4-4h10"/>')}ログアウト</button></div>
    </aside><div class="sidebar-backdrop" hidden></div><div class="workspace-body">${header}${main}</div></div>`;
    syncSidebar();
    const sidebar = app.querySelector('.sidebar');
    const nav = sidebar?.querySelector('.nav');
    if (sidebar && nav) {
        sidebar.scrollTop = sidebarScroll;
        if (view !== previousView)
            keepNavItemVisible(sidebar, nav.querySelector('[aria-current]'));
    }
    updateClock();
    if (view === 'settings') {
        renderNotifications();
        const mcpSettings = app.querySelector('#mcp-settings');
        if (mcpSettings)
            installMcpSettings(mcpSettings);
    }
    void vendor?.enhance(app);
}
function categoryOptions(records) {
    return [...new Set(records.map(r => String(r.category ?? '')).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));
}
function categoryRows(records, page) {
    const selected = categoryFilters[page];
    return selected === null ? records : records.filter(r => (r.category ?? '') === selected.value);
}
function categoryFilter(page, records) {
    const options = categoryOptions(records);
    const selected = categoryFilters[page];
    if (selected?.value && !options.includes(selected.value))
        options.push(selected.value);
    const values = options.map((name) => ['category:' + name, name]);
    return select('カテゴリで絞り込み', 'category-filter', [['all', 'すべて'], ['category:', '未分類'], ...values], selected === null ? 'all' : 'category:' + selected.value);
}
function categoryHistory(page) {
    const selected = categoryFilters[page];
    if (selected === null)
        return state.history;
    const tasks = new Map(state.tasks.map(t => [t.id, t.category ?? '']));
    return state.history.filter(h => (tasks.get(h.task_id ?? '') ?? '') === selected.value);
}
function dayEvents(d, events = state.events) {
    const start = fromDay(d), end = new Date(start);
    end.setDate(end.getDate() + 1);
    return occurrences(events, start, end).filter(e => eventOn(e, d));
}
function eventOn(e, d) { if (e.all_day)
    return e.start_at <= d && d < e.end_at; const start = fromDay(d); const end = new Date(start); end.setDate(end.getDate() + 1); return Date.parse(e.start_at) < end.getTime() && Date.parse(e.end_at) > start.getTime(); }
function eventRow(e, edit = true) { return `<div class="event-row ${colorClass(e.color)}"><div class="event-time">${e.all_day ? '終日' : esc(localTime(e.start_at))}</div><div class="grow"><strong>${esc(e.title)}</strong><small>${e.all_day ? '' : esc(localTime(e.start_at)) + ' – ' + esc(localTime(e.end_at)) + ' ・ '}${esc(e.category || '未分類')}</small></div>${edit ? button('編集', 'edit-event', e.id, 'ghost') : ''}</div>`; }
function taskProgress(task) {
    if (!task.checklist.length && !task.subtask_count)
        return '';
    return ' ・ 進捗 ' + task.progress + '%';
}
function taskRow(t, edit = true) { return `<div class="task-row" ${edit ? `draggable="true" data-task="${esc(t.id)}"` : ""}>${edit ? `<button class="check ${t.status === 'done' ? 'checked' : ''}" data-act="toggle-task" data-id="${esc(t.id)}" aria-label="完了切替">${t.status === 'done' ? '✓' : ''}</button>` : `<span class="check kiosk-check ${t.status === 'done' ? 'checked' : ''}" role="img" aria-label="${t.status === 'done' ? '完了' : '未完了'}">${t.status === 'done' ? icon('<path d="m6 12 4 4 8-8"/>') : ''}</span>`}<div class="grow"><strong class="${t.status === 'done' ? 'strike' : ''}">${esc(t.title)}</strong><small>${esc(t.category || '未分類')}${t.due_date ? ' ・ ' + esc(t.due_date) : ''}${'progress' in t ? taskProgress(t) : ''} ${'kiosk' in t && t.kiosk ? ' ・ Kiosk' : ''}${edit && 'estimate_minutes' in t && t.estimate_minutes ? ' ・ 見積 ' + t.estimate_minutes + '分' : ''}${edit && state.history.some(h => h.task_id === t.id && h.kind === 'focus') ? ' ・ 実績 ' + duration(state.history.filter(h => h.task_id === t.id && h.kind === 'focus').reduce((sum, h) => sum + h.elapsed_seconds, 0)) : ''}</small></div><span class="pill ${t.priority === 'high' ? 'urgent' : ''}">${priorityNames[t.priority] || ''}</span>${edit ? button('集中', 'start-task', t.id, 'ghost') + button('編集', 'edit-task', t.id, 'ghost') : ''}</div>`; }
function home() { const open = categoryRows(state.tasks, 'home').filter(t => t.status !== 'done'), due = open.filter(t => t.due_date && t.due_date <= today()), events = dayEvents(today(), categoryRows(state.events, 'home')), seconds = categoryHistory('home').filter(h => h.kind === 'focus' && h.ended_at && day(new Date(h.ended_at)) === today()).reduce((s, h) => s + h.elapsed_seconds, 0); return `<div class="view-tools">${categoryFilter('home', [...state.tasks, ...state.events])}<div class="row">${button('＋ 予定追加', 'new-event')}${button('＋ タスク追加', 'new-task', '', 'primary')}</div></div><div class="stats"><div class="stat"><span>未完了タスク</span><strong>${open.length}<small> 件</small></strong></div><div class="stat"><span>今日までの期限</span><strong>${due.length}<small> 件</small></strong></div><div class="stat"><span>今日の予定</span><strong>${events.length}<small> 件</small></strong></div><div class="stat"><span>今日の集中実績</span><strong>${duration(seconds)}</strong></div></div><div class="dashboard"><section class="panel"><div class="panel-head"><h2>今日の予定</h2>${button('＋ 予定', 'new-event')}</div>${events.map(e => eventRow(e)).join('') || empty('予定はありません')}</section><section class="panel"><div class="panel-head"><h2>次のタスク</h2>${button('すべて', 'nav', 'tasks')}</div>${open.slice().sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999')).slice(0, 6).map(t => taskRow(t)).join('') || empty('タスクを追加しましょう')}</section><section class="panel">${timerCard()}</section><section class="panel"><div class="panel-head"><h2>最近のノート</h2>${button('＋ ノート', 'new-note')}</div>${state.notes.slice(0, 5).map(n => `<button class="note-row" data-act="edit-note" data-id="${esc(n.id)}"><strong>${n.pinned ? '★ ' : ''}${esc(n.title)}</strong><small>${esc(n.folder || '未分類')} ・ ${dateLabel(n.updated_at)}</small></button>`).join('') || empty('ノートはありません')}</section></div>`; }
function calendarTasks(tasks) {
    return tasks.filter(task => task.status !== 'done').map(task => `<div class="calendar-task" role="group" aria-label="${esc(task.title)}"><button draggable="true" data-task="${esc(task.id)}" data-act="schedule-task" data-id="${esc(task.id)}" class="drag-task">⠿ ${esc(task.title)}</button>${button('集中', 'start-task', task.id, 'ghost')}</div>`).join('');
}
function calendar() { const events = categoryRows(state.events, 'calendar'), tasks = categoryRows(state.tasks, 'calendar'); const y = selectedDate.getFullYear(), m = selectedDate.getMonth(), first = new Date(y, m, 1), start = new Date(y, m, 1 - first.getDay()); let cells = ''; for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const ds = day(d), es = dayEvents(ds, events);
    cells += `<div data-drop-date="${ds}" class="cal-cell ${d.getMonth() !== m ? 'outside' : ''} ${ds === today() ? 'is-today' : ''}"><button class="day-number" data-act="new-event" data-id="${ds}" aria-label="${ds} に予定追加">${d.getDate()}</button>${es.slice(0, 3).map(e => `<button class="cal-event ${colorClass(e.color)}" data-act="edit-event" data-id="${esc(e.id)}">${e.all_day ? '' : esc(localTime(e.start_at)) + ' '}${e.repeat_rule && e.repeat_rule !== 'none' ? '↻ ' : ''}${esc(e.title)}</button>`).join('')}${es.length > 3 ? `<small>ほか ${es.length - 3} 件</small>` : ''}</div>`;
} const monthStart = day(first), monthEnd = day(new Date(y, m + 1, 1)); const monthEvents = occurrences(events, first, new Date(y, m + 1, 1)); return `<section class="panel calendar-panel"><div class="panel-head"><div class="row">${button('‹', 'month-prev')}<h2>${y}年 ${m + 1}月</h2>${button('›', 'month-next')}${button('今日', 'month-today')}</div>${button('＋ 予定追加', 'new-event', '', 'primary')}</div><div class="view-tools">${categoryFilter('calendar', [...state.events, ...state.tasks])}</div><details class="calendar-tray" ${calendarTrayOpen ? 'open' : ''}><summary>タスクを予定に追加</summary><div class="drag-tray">${calendarTasks(tasks) || '<small>該当する未完了タスクはありません</small>'}</div><small>クリックするか、カレンダーの日付にドラッグしてください。</small></details><div class="calendar-grid">${['日', '月', '火', '水', '木', '金', '土'].map(d => `<div class="weekday">${d}</div>`).join('')}${cells}</div></section><section class="panel"><div class="panel-head"><h2>月内の予定一覧</h2></div>${monthEvents.filter(e => { const s = e.all_day ? e.start_at : day(new Date(e.start_at)); const end = e.all_day ? e.end_at : day(new Date(e.end_at)); return s < monthEnd && end >= monthStart; }).map(e => `<div class="event-list-date"><small>${esc(e.all_day ? e.start_at : day(new Date(e.start_at)))}</small>${eventRow(e)}</div>`).join('') || empty('予定はありません')}</section>`; }
function tasks() { const list = categoryRows(state.tasks, 'tasks').filter(t => (filter === 'all' || t.status === filter) && `${t.title} ${t.description} ${t.category}`.toLowerCase().includes(search.toLowerCase())); return `<section class="panel"><div class="panel-head"><div class="tabs">${[['all', 'すべて'], ['todo', '未着手'], ['doing', '進行中'], ['done', '完了']].map(([k, v]) => button(v, 'filter', k, filter === k ? 'active' : 'ghost')).join('')}</div>${button(boardMode ? '一覧' : 'カンバン', 'board-mode')}${button('＋ タスク追加', 'new-task', '', 'primary')}</div><div class="view-tools">${categoryFilter('tasks', state.tasks)}<label>検索<input class="search" id="search" value="${esc(search)}" placeholder="タスク名・説明"></label></div><div id="task-list">${boardMode ? `<div class="kanban">${Object.entries(statusNames).map(([status, label]) => `<section class="kanban-col" data-drop-status="${status}"><h3>${label} <span class="pill">${list.filter(t => t.status === status).length}</span></h3>${list.filter(t => t.status === status).map(t => `<article class="kanban-card" draggable="true" data-task="${esc(t.id)}"><strong>${esc(t.title)}</strong><small>${esc(t.category || '未分類')} ・ ${esc(t.due_date || '期限なし')} ・ ${priorityNames[t.priority]}${taskProgress(t)}</small><div class="row">${button('編集', 'edit-task', t.id, 'ghost')}${button('集中', 'start-task', t.id, 'ghost')}</div><select data-board-task="${esc(t.id)}" aria-label="状態を変更">${Object.entries(statusNames).map(([v, n]) => `<option value="${v}" ${status === v ? 'selected' : ''}>${n}</option>`).join('')}</select></article>`).join('') || empty('タスクなし')}</section>`).join('')}</div>` : list.map(t => taskRow(t)).join('') || empty('該当するタスクはありません')}</div></section>${seriesPanel(state.task_series, state.projects)}`; }
function expandFolder(path) {
    while (path) {
        expandedFolders.add(path);
        path = path.slice(0, Math.max(0, path.lastIndexOf('/')));
    }
}
function openLinkedNote() {
    if (!pendingNote)
        return;
    const note = state.notes.find(n => n.id === pendingNote);
    noteId = pendingNote;
    pendingNote = '';
    if (note) {
        noteFolder = folderPath(note.folder || '') || null;
        expandFolder(noteFolder || '');
    }
    else {
        missingNote = true;
        flash('ノートが見つかりません', true);
    }
}
function primaryTimerAction(timer) {
    return timer.awaiting_start ? 'start' : timer.status === 'paused' ? 'resume' : 'pause';
}
function timerCard() {
    const timer = state.timer;
    const project = state.projects.find(project => project.id === timer?.project_id);
    const action = timer ? primaryTimerAction(timer) : 'pause';
    return `<div class="panel-head"><h2>${timer && !timer.cycle_id ? '単発タイマー' : 'ポモドーロタイマー'}</h2>
    <span class="pill">${timer?.awaiting_start ? '開始待ち' : timer?.status === 'paused' ? '一時停止' : timer ? '実行中' : '待機中'}</span></div>
    <div class="timer"><div class="timer-ring"><span class="timer-value" id="timer-value">${fmt(timer?.remaining_seconds ?? state.timer_preferences.focus_minutes * 60)}</span>
    <small>${timer ? phases[timer.phase] : '集中'}${timer?.cycle_rounds ? ` ・ ${timer.cycle_round}/${timer.cycle_rounds}` : ''}</small></div>
    ${timer ? `<div class="timer-detail">
      <progress id="phase-progress" aria-label="現在のフェーズの進捗" max="${timer.duration_seconds}" value="${timer.duration_seconds - timer.remaining_seconds}"></progress>
      ${timer.cycle_rounds ? `<span>集中完了 ${timer.completed_focus_rounds}/${timer.cycle_rounds} ・ 次 ${timer.next_phase ? phases[timer.next_phase] : 'サイクル終了'}<br>サイクルの集中時間 <time id="cycle-focus-time">${fmt(timer.prior_focus_seconds)}</time></span>` : ''}
      ${timer.task_title ? `<strong>${esc(timer.task_title)}</strong>` : ''}
      ${project ? `<span>プロジェクト ${esc(project.name)}</span>` : ''}
    </div>` : ''}
    <p>累計集中時間 <time id="total-focus-time">${fmt(state.recorded_focus_seconds)}</time></p>
    <p id="timer-sync" class="muted small" role="status" hidden>接続待ち。最新の状態を確認できません。</p>
    <div class="row centered timer-controls">${timer ?
        button(action === 'start' ? '開始' : action === 'resume' ? '再開' : '一時停止', 'timer-action', action, 'primary') +
            button('途中終了', 'timer-action', 'stop') + button('スキップ', 'timer-action', 'skip') + button('リセット', 'timer-action', 'reset') :
        view === 'home' ? button('ポモドーロを開始', 'start-free', '', 'primary') + button('タイマー設定', 'nav', 'focus') : ''}</div></div>`;
}
function timerForm(tasks) {
    const pomodoro = timerDraft.mode === 'pomodoro';
    const pause = timerDraft.mode === 'single-break';
    const prefs = state.timer_preferences;
    return `<form id="custom-timer" class="inline-form">
    ${select('モード', 'mode', [['pomodoro', 'ポモドーロ'], ['single-focus', '単発の集中'], ['single-break', '単発の休憩']], timerDraft.mode)}
    ${projectPicker(state.projects, timerDraft.project_id)}
    <label>タスク<select name="task_id"><option value="">指定なし</option>
      ${tasks.map(task => `<option value="${esc(task.id)}" ${task.id === timerDraft.task_id ? 'selected' : ''}>${esc(task.title)}</option>`).join('')}
    </select></label>
    ${field(pause ? '休憩（分）' : '集中（分）', 'minutes', timerDraft.minutes, 'number', `min="1" max="180" ${pomodoro ? `placeholder="${prefs.focus_minutes}"` : 'required'}`)}
    <label ${pomodoro ? '' : 'hidden'}>短休憩（分）<input type="number" min="1" max="60" name="break_minutes" value="${esc(timerDraft.break_minutes)}" placeholder="${prefs.short_break_minutes}" ${pomodoro ? '' : 'disabled'}></label>
    <button class="primary" ${state.timer ? 'disabled' : ''}>${pomodoro ? 'ポモドーロを開始' : '開始'}</button>
    ${button('ポモドーロ設定', 'nav', 'settings')}</form>`;
}
function focus() {
    if (windowView === 'focus')
        return `<section class="panel">${timerCard()}<div class="row centered timer-controls">
    ${state.timer ? '' : button('ポモドーロを開始', 'start-free', '', 'primary')}
    ${button('ポモドーロ設定', 'edit-timer-preferences')}</div></section>`;
    const tasks = categoryRows(state.tasks, 'focus').filter(t => t.status !== 'done');
    const history = categoryHistory('focus');
    return `<div class="view-tools">${categoryFilter('focus', state.tasks)}</div>
    <div class="dashboard"><section class="panel">${timerCard()}${timerForm(tasks)}</section>
      <section class="panel"><div class="panel-head"><h2>作業履歴</h2></div>
        ${history.slice(0, 30).map(h => `<div class="history-row"><div class="grow">
          <strong>${esc(h.task_title || (h.kind === 'focus' ? '集中' : '休憩'))}</strong>
          <small>${dateLabel(h.started_at)} ・ ${h.cycle_rounds ? `${h.kind === 'focus' ? '集中' : h.break_type === 'long' ? '長休憩' : '短休憩'} ${h.cycle_round}/${h.cycle_rounds} ・ ` : ''}${h.status === 'completed' ? h.kind === 'focus' && h.cycle_rounds && h.cycle_round === h.cycle_rounds ? 'ポモドーロ完了' : '完了' : h.finish_reason === 'skip' ? 'スキップ' : h.finish_reason === 'reset' ? 'リセット' : '途中終了'}</small>
        </div><strong>${fmt(h.elapsed_seconds)}</strong></div>`).join('') || empty('該当する履歴はありません')}
      </section></div>`;
}
function devicePage() { return `<section class="panel"><div class="panel-head"><h2>端末を登録</h2><a class="secondary" href="/kiosk" target="_blank" rel="noopener">Kiosk画面を開く ↗</a></div><p class="muted">表示専用端末です。各予定・タスク・ノートで「Kioskに表示」をオンにしたものだけが見えます。</p><form id="device-form" class="inline-form"><label>端末名<input name="name" required maxlength="100" placeholder="デスクモニター"></label><button class="primary">登録コード発行</button></form><div id="pair-code"></div></section><section class="panel"><div class="panel-head"><h2>登録端末</h2>${button('更新', 'refresh-devices')}</div><div id="device-list">${deviceRows()}</div></section>`; }
function deviceRows() { return devices.map(d => `<div class="history-row"><div class="grow"><strong>${esc(d.name)}</strong><small>${d.revoked_at ? '解除済み' : d.paired_at ? '登録済み' : 'ペアリング待ち'} ${d.last_seen_at ? ' ・ 最終通信 ' + esc(new Date(d.last_seen_at).toLocaleString('ja-JP')) : ''}</small></div>${!d.revoked_at ? button('解除', 'revoke-device', d.id, 'danger') : ''}</div>`).join('') || empty('登録端末はありません'); }
async function loadDevices() { devices = await api('/devices'); const el = document.querySelector('#device-list'); if (el)
    el.innerHTML = deviceRows(); }
function timerPreferencesForm() {
    const prefs = state.timer_preferences;
    return `<form id="timer-preferences" class="inline-form">
    ${field('集中（分）', 'focus_minutes', prefs.focus_minutes, 'number', 'min="1" max="180" required')}
    ${field('短休憩（分）', 'short_break_minutes', prefs.short_break_minutes, 'number', 'min="1" max="60" required')}
    ${field('長休憩（分）', 'long_break_minutes', prefs.long_break_minutes, 'number', 'min="1" max="60" required')}
    <div class="timer-preference-checks">${check('休憩を自動開始', 'auto_start_break', prefs.auto_start_break)}${check('集中を自動開始', 'auto_start_focus', prefs.auto_start_focus)}</div>
    <button class="primary">タイマー設定を保存</button></form>`;
}
function settings() {
    return `${appearanceSettings()}<section class="panel"><h2>ポモドーロ設定</h2>${timerPreferencesForm()}</section>${renderTimerSounds()}${shortcuts.render()}<section class="panel" id="push-settings"></section><section class="panel" id="mcp-settings"></section><section class="panel"><h2>データの持ち出し</h2><p class="muted">JSONには目標、プロジェクト、タスク、予定、ノート、タイマー履歴が含まれます。</p><div class="row">${button('JSONエクスポート', 'export', '', 'primary')}${button('カレンダー ICS', 'export-ics')}</div></section><section class="panel"><h2>バージョン情報</h2><p>Personal Workspace${version ? ' v' + esc(version) : ''}</p></section>`;
}
function kioskMonth(events) { const d = new Date(), first = new Date(d.getFullYear(), d.getMonth(), 1), last = new Date(d.getFullYear(), d.getMonth() + 1, 0); let cells = ['日', '月', '火', '水', '木', '金', '土'].map(x => `<span class="mini-week">${x}</span>`).join(''); for (let i = 0; i < first.getDay(); i++)
    cells += '<span></span>'; for (let i = 1; i <= last.getDate(); i++) {
    const x = new Date(d.getFullYear(), d.getMonth(), i), has = dayEvents(day(x), events).length > 0;
    cells += `<span class="mini-day ${i === d.getDate() ? 'mini-today' : ''} ${has ? 'mini-has-event' : ''}">${i}</span>`;
} return `<section class="panel kiosk-month"><div class="panel-head"><h2>${d.getMonth() + 1}月のカレンダー</h2></div><div class="mini-calendar">${cells}</div><p class="small muted">下線：公開済みの予定あり</p></section>`; }
function renderKiosk() { if (!kioskState)
    return; const events = categoryRows(kioskState.events, 'kiosk'), tasks = categoryRows(kioskState.tasks, 'kiosk'), es = dayEvents(today(), events); app.innerHTML = `<main class="kiosk-screen"><header class="kiosk-head"><div><div class="kiosk-brand"><img src="${esc(brandIcon)}" alt="" width="32" height="32"><p class="eyebrow">PERSONAL WORKSPACE / ${esc(kioskState.device.name || 'KIOSK')}</p></div><h1 id="clock">${new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}</h1><p id="clock-date">${new Date().toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })}</p></div><div><span id="sync-status" class="pill">同期済み</span> ${button('全画面', 'fullscreen', '', 'ghost')} ${button('解除画面', 'kiosk-logout', '', 'ghost')}</div></header><div class="view-tools">${categoryFilter('kiosk', [...kioskState.events, ...kioskState.tasks])}</div><div class="dashboard kiosk-grid">${kioskMonth(events)}<section class="panel"><div class="panel-head"><h2>今日の予定</h2><span class="pill">${es.length} 件</span></div>${es.map(e => eventRow(e, false)).join('') || empty('表示対象の予定はありません')}</section><section class="panel"><div class="panel-head"><h2>タスク</h2><span class="pill">${tasks.length} 件</span></div>${tasks.slice(0, 12).map(t => taskRow(t, false)).join('') || empty('表示対象のタスクはありません')}</section><section class="panel kiosk-notes"><div class="panel-head"><h2>備忘録</h2></div><div class="kiosk-note-grid">${kioskState.notes.map(n => `<article><h3>${esc(n.title)}</h3><div class="markdown">${markdown(n.content)}</div>${!vendor ? '<p class="muted small">簡易プレビュー：リッチ編集・Mermaid・数式を使用するには npm run build が必要です。</p>' : ''}</article>`).join('') || empty('表示対象のノートはありません')}</div></section></div><footer>閲覧専用 ・ 15秒ごとに更新 ・ 最終同期 ${new Date(lastSync).toLocaleTimeString('ja-JP')}</footer></main>`; }
function updateClock() {
    const time = Date.now();
    const c = document.querySelector('#clock');
    if (c)
        c.textContent = new Date(time).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
    const cd = document.querySelector('#clock-date');
    if (cd)
        cd.textContent = new Date(time).toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
    const stale = syncFailed || !navigator.onLine || time - lastSync > 35_000;
    const sync = document.querySelector('#sync-status');
    if (sync)
        sync.textContent = stale ? '通信停止 / 古いデータ' : '同期済み';
    const timerSync = document.querySelector('#timer-sync');
    if (timerSync)
        timerSync.hidden = !stale;
    if (windowView === 'notes')
        return;
    const timer = state.timer, el = document.querySelector('#timer-value');
    if (!timer) {
        updateTimerSound(null, 0, 0);
        return;
    }
    const running = timer.status === 'running' && timer.segment_started_at ? Math.max(0, time + timerOffset - Date.parse(timer.segment_started_at)) : 0;
    const spent = Math.min(timer.duration_seconds, Math.floor(((timer.elapsed_milliseconds ?? timer.elapsed_seconds * 1000) + running) / 1000));
    const remaining = timer.duration_seconds - spent;
    updateTimerSound(timer, remaining, time + timerOffset);
    if (el)
        el.textContent = fmt(remaining);
    const progress = document.querySelector('#phase-progress');
    if (progress)
        progress.value = spent;
    const activeFocus = timer.kind === 'focus' ? spent : 0;
    const cycleFocus = document.querySelector('#cycle-focus-time');
    if (cycleFocus)
        cycleFocus.textContent = fmt(timer.prior_focus_seconds + activeFocus);
    const totalFocus = document.querySelector('#total-focus-time');
    if (totalFocus)
        totalFocus.textContent = fmt(state.recorded_focus_seconds + activeFocus);
    if (remaining === 0 && timer.status === 'running' && navigator.onLine && !busy && time >= timerSyncAt) {
        busy = true;
        timerSyncAt = time + (stale ? 15_000 : 2000);
        void refresh(false).finally(() => { busy = false; });
    }
}
const field = (label, name, value = '', type = 'text', extra = '') => `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const area = (label, name, value = '', rows = 4) => `<label>${label}<textarea name="${name}" rows="${rows}">${esc(value)}</textarea></label>`;
const select = (label, name, options, value) => `<label>${label}<select name="${name}">${options.map(([v, t]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const check = (label, name, v) => `<label class="check-label"><input type="checkbox" name="${name}" ${v ? 'checked' : ''}>${label}</label>`;
function categoryField(value) {
    const options = categoryOptions([...state.tasks, ...state.events]);
    const existing = !value || options.includes(value);
    return select('カテゴリ', 'category-choice', [['category:', '未分類'], ...options.map((name) => ['category:' + name, name]), ['custom', '新しいカテゴリを入力']], existing ? 'category:' + value : 'custom')
        + `<div id="custom-category" ${existing ? 'hidden' : ''}>${field('新しいカテゴリ', 'category-custom', existing ? '' : value, 'text', `maxlength="100" ${existing ? 'disabled' : 'required'}`)}</div>`;
}
function taskSelect(id) { return select('関連タスク', 'task_id', [['', 'なし'], ...state.tasks.map(t => [t.id, t.title])], id || ''); }
function editor(table, id = '', date = '', task = '', defaultProject = '') {
    rich?.destroy();
    rich = undefined;
    const record = state[table].find(r => r.id === id);
    const linked = state.tasks.find(t => t.id === task);
    let html = field('タイトル', 'title', record?.title || linked?.title, 'text', 'required maxlength="200"');
    if (table === 'tasks') {
        const item = state.tasks.find(r => r.id === id);
        html += `<div class="form-grid">${select('状態', 'status', Object.entries(statusNames), item?.status || 'todo')}${select('優先度', 'priority', Object.entries(priorityNames), item?.priority || 'normal')}${field('期限', 'due_date', item?.due_date, 'date')}${field('予定工数（分）', 'estimate_minutes', item?.estimate_minutes || 0, 'number', 'min="0" max="100000"')}${categoryField(item?.category ?? categoryFilters[view]?.value ?? '')}</div>${area('説明', 'description', item?.description)}${taskPlanningFields(state.tasks, item)}`;
    }
    if (table === 'events') {
        const item = state.events.find(r => r.id === id);
        const a = date ? new Date(date + 'T09:00:00') : new Date();
        a.setSeconds(0, 0);
        const b = new Date(a.getTime() + (linked?.estimate_minutes || 60) * 60000);
        const all = !!item?.all_day;
        html += `${check('終日予定', 'all_day', all)}<div class="form-grid">${field('開始', 'start_at', item?.start_at ? (all ? item?.start_at : localInput(new Date(item.start_at))) : localInput(a), all ? 'date' : 'datetime-local', 'required')}${field('終了（終日ではこの日を含まない）', 'end_at', item?.end_at ? (all ? item?.end_at : localInput(new Date(item.end_at))) : localInput(b), all ? 'date' : 'datetime-local', 'required')}${select('色', 'color', [['blue', '青'], ['green', '緑'], ['purple', '紫'], ['orange', '橙'], ['red', '赤']], item?.color || 'blue')}${taskSelect(item?.task_id || task)}${categoryField(item?.category ?? linked?.category ?? categoryFilters[view]?.value ?? '')}${select('繰り返し（日本時間）', 'repeat_rule', [['none', 'なし'], ['daily', '毎日'], ['weekly', '毎週'], ['monthly', '毎月（同じ日）'], ['yearly', '毎年']], item?.repeat_rule || 'none')}${field('繰り返し終了日（任意・含む）', 'repeat_until', item?.repeat_until, 'date')}${field('予定通知（開始の何分前・空欄でなし）', 'reminder_minutes', item?.reminder_minutes ?? '', 'number', 'min="0" max="10080" step="1"')}</div>${item?.repeat_rule && item?.repeat_rule !== 'none' ? '<p class="muted">編集・削除は予定シリーズ全体に適用します。</p>' : ''}${area('説明', 'description', item?.description)}`;
    }
    if (table === 'notes') {
        const item = state.notes.find(r => r.id === id);
        html += `<div class="form-grid">${field('フォルダ（例：仕事/会議）', 'folder', item?.folder ?? noteFolder ?? '', 'text', 'maxlength="100"')}${field('タグ（カンマ区切り）', 'tags', item?.tags, 'text', 'maxlength="300"')}${taskSelect(item?.task_id)}${check('ピン留め', 'pinned', item?.pinned)}</div><div class="row editor-tools">${button('Markdown', 'source-mode')}${button('リッチテキスト', 'rich-mode')}${button('太字', 'md-format', 'bold')}${button('見出し', 'md-format', 'heading')}${button('表', 'md-format', 'table')}${button('Mermaid', 'md-format', 'mermaid')}${button('数式', 'md-format', 'math')}</div><div id="rich-editor" hidden></div><div class="markdown-editor" id="source-editor">${area('Markdown本文', 'content', item?.content, 12)}<div><label>プレビュー</label><div class="markdown preview" id="md-preview">${markdown(item?.content || '')}</div></div></div><input type="hidden" name="version" value="${item?.version || 1}">${id ? `<section class="attachment-section"><h3>添付ファイル</h3><label>ファイルを追加<input type="file" id="attachment-input" multiple></label><label>フォルダを追加<input type="file" id="folder-input" webkitdirectory multiple></label><small>1回最大5 GB（5,000,000,000バイト）。フォルダ内のファイルは相対パス付きで保存します。本文も保存してください。</small><p id="upload-status" role="status"></p><div id="attachments-list">読み込み中…</div></section>${button('編集履歴を見る', 'note-history', id)}` : '<p class="muted">添付ファイルはノートを初回保存した後に追加できます。</p>'}`;
    }
    html += projectPicker(state.projects, record ? record.project_id : defaultProject || linked?.project_id) + check('Kioskに表示する（端末に公開）', 'kiosk', record?.kiosk);
    dialog.innerHTML = `<form id="edit-form" data-table="${table}" data-id="${esc(id)}"><div class="dialog-head"><h2>${id ? '編集' : '新規作成'} / ${table === 'tasks' ? 'タスク' : table === 'events' ? '予定' : 'ノート'}</h2><button type="button" class="ghost" data-act="close-dialog" aria-label="閉じる">✕</button></div><div class="dialog-body">${html}</div><div class="dialog-actions">${id ? `<button type="button" class="danger" data-act="delete-item" data-id="${esc(id)}">${table === 'notes' ? 'ゴミ箱に移動' : '削除'}</button>` : ''}<span class="grow"></span><button type="button" class="secondary" data-act="close-dialog">キャンセル</button><button type="submit" class="primary">保存</button></div></form>`;
    dialog.showModal();
    if (table === 'notes') {
        syncEditorScroll(dialog.querySelector('[name=content]'), dialog.querySelector('#md-preview'));
        void vendor?.enhance(dialog);
        if (id)
            void loadAttachments(id);
    }
}
async function mutate(path, method, data) { await api(path, method, data); await refresh(); }
async function navigate(next) {
    if (windowView)
        return;
    if (next === 'search') {
        globalSearch.open();
        return;
    }
    mobileMenuOpen = false;
    if (view !== next)
        window.scrollTo(0, 0);
    view = next;
    closeTrash();
    filter = 'all';
    search = '';
    renderApp();
    if (view === 'kiosk')
        await loadDevices();
    if (view === 'projects')
        await loadEffort();
    if (view === 'settings')
        await loadNotifications();
}
function openWorkspaceWindow(destination) {
    const params = new URLSearchParams({ window: destination });
    if (destination === 'notes' && view === 'notes') {
        const selected = app.querySelector('.note-row.chosen')?.dataset.id;
        if (selected)
            params.set('note', selected);
    }
    window.open('/?' + params, '_blank', 'popup,noopener,width=1000,height=760');
}
async function startPomodoro(taskId = null) {
    await mutate('/timer/start', 'POST', { task_id: taskId, mode: 'pomodoro' });
    timerStarted();
}
async function changeTimer(action) {
    const active = state.timer;
    if (!active)
        return;
    try {
        await mutate('/timer/action', 'POST', { action, id: active.id, revision: active.revision });
    }
    catch (error) {
        if (error instanceof ApiError && error.status === 409)
            await refresh();
        throw error;
    }
}
async function runWorkspaceAction(action, contextId = '') {
    if (action === 'command-palette')
        palette.open();
    else if (action === 'notes-window')
        openWorkspaceWindow('notes');
    else if (action === 'notes-viewonly') {
        location.assign(notesReaderUrl(view === 'notes' ? app.querySelector('.note-row.chosen')?.dataset.id : undefined));
    }
    else if (action === 'focus-window')
        openWorkspaceWindow('focus');
    else if (action === 'new-task')
        editor('tasks');
    else if (action === 'new-event')
        editor('events', '', contextId);
    else if (action === 'new-note')
        editor('notes');
    else if (action === 'goal-add') {
        dialog.innerHTML = goalForm();
        dialog.showModal();
    }
    else if (action === 'project-add') {
        const goal = view === 'goals' ? (state.goals.find(goal => goal.id === (contextId || selectedGoal)) ?? state.goals[0]) : undefined;
        dialog.innerHTML = projectForm(state.goals, undefined, goal?.id);
        dialog.showModal();
    }
    else if (action === 'timer-toggle') {
        void prepareTimerSound();
        if (state.timer)
            await changeTimer(primaryTimerAction(state.timer));
        else
            await startPomodoro();
    }
    else
        await navigate(action);
}
async function openSearchResult(kind, id) {
    if (kind !== 'tasks' && kind !== 'events' && kind !== 'notes' && kind !== 'projects' && kind !== 'goals')
        return;
    if (!state[kind].some(item => item.id === id))
        await refresh(false);
    if (!authenticated || !globalSearch.isOpen())
        return;
    if (!state[kind].some(item => item.id === id))
        throw Error('項目が見つかりません。もう一度検索してください');
    globalSearch.close();
    if (kind === 'tasks' || kind === 'events') {
        editor(kind, id);
        return;
    }
    view = kind;
    if (kind === 'notes') {
        closeTrash();
        noteId = id;
        noteFolder = null;
        missingNote = false;
        search = '';
    }
    else if (kind === 'projects') {
        selectedProject = id;
    }
    else {
        selectedGoal = id;
    }
    renderApp();
    if (kind === 'projects')
        await loadEffort();
}
narrowScreen.addEventListener('change', () => {
    mobileMenuOpen = false;
    syncSidebar();
    const sidebar = app.querySelector('.sidebar');
    if (sidebar)
        keepNavItemVisible(sidebar, sidebar.querySelector('[aria-current]'));
});
function closeMobileMenu() {
    mobileMenuOpen = false;
    syncSidebar();
    app.querySelector('#sidebar-toggle')?.focus();
}
document.addEventListener('keydown', async (event) => {
    if (kioskMode || readOnlyNotes || !authenticated || dialog.open || globalSearch.isOpen() || palette.isOpen())
        return;
    if (mobileMenuOpen && event.key === 'Escape') {
        closeMobileMenu();
        return;
    }
    const action = shortcuts.keydown(event, command => !windowView || command === (windowView === 'notes' ? 'new-note' : 'timer-toggle'));
    if (!action)
        return;
    try {
        await runWorkspaceAction(action);
    }
    catch (error) {
        flash(errorMessage(error), true);
    }
});
app.addEventListener('click', async (event) => {
    if (kioskMode)
        return;
    if (event.target instanceof HTMLElement && event.target.matches('.sidebar-backdrop')) {
        closeMobileMenu();
        return;
    }
    const target = event.target.closest('button');
    if (windowView !== 'notes' && event.isTrusted && target?.dataset.act !== 'preview-timer-sound')
        void prepareTimerSound();
    if (!authenticated)
        return;
    if (target?.dataset.act === 'preview-timer-sound') {
        const message = await previewTimerSound(target.dataset.id || '');
        if (message)
            flash(message, true);
        return;
    }
    if (target?.dataset.act === 'open-window') {
        if (view === 'notes' || view === 'focus')
            openWorkspaceWindow(view);
        return;
    }
    if (target?.dataset.act === 'clear-shortcut') {
        shortcuts.clear(target.dataset.id || '');
        return;
    }
    if (target?.id === 'sidebar-toggle') {
        if (narrowScreen.matches)
            mobileMenuOpen = !mobileMenuOpen;
        else {
            sidebarPreference = sidebarCollapsed() ? 'expanded' : 'collapsed';
            savePreference('sidebar', sidebarPreference);
        }
        syncSidebar();
        if (!sidebarCollapsed()) {
            const sidebar = app.querySelector('#workspace-sidebar');
            const active = sidebar.querySelector('[aria-current="page"]');
            keepNavItemVisible(sidebar, active);
            active?.focus({ preventScroll: true });
        }
    }
});
app.addEventListener('change', event => {
    const element = event.target;
    if (element.id === 'workspace-theme')
        changeTheme(element.value);
    if (element.name === 'note-sort' && Object.hasOwn(noteSortLabels, element.value)) {
        noteSort = element.value;
        savePreference('note-sort', noteSort);
        renderApp();
        app.querySelector('[name="note-sort"]')?.focus();
    }
    if (element.dataset.timerSound) {
        void setTimerSound(element.dataset.timerSound, element.value).catch(e => flash(errorMessage(e), true));
    }
});
document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-act]');
    if (!el || !el.dataset.act)
        return;
    const a = el.dataset.act, id = el.dataset.id || '';
    try {
        if (['unlock-note', 'set-note-lock', 'remove-note-lock', 'relock-note'].includes(a)) {
            const success = a === 'unlock-note' ? await unlock('notes', id) : await setRecordLock('notes', id, a === 'set-note-lock' ? 'set' : a === 'remove-note-lock' ? 'remove' : 'relock');
            if (success) {
                if (trashedNotes)
                    await loadTrash();
                await refresh();
            }
        }
        else if (['unlock-attachment', 'set-attachment-lock', 'remove-attachment-lock', 'relock-attachment'].includes(a)) {
            const [nid, aid] = id.split(':');
            const success = a === 'unlock-attachment' ? await unlock('attachments', aid) : await setRecordLock('attachments', aid, a === 'set-attachment-lock' ? 'set' : a === 'remove-attachment-lock' ? 'remove' : 'relock');
            if (success) {
                await loadAttachments(nid);
                const preview = dialog.querySelector('#md-preview');
                if (preview) {
                    preview.innerHTML = markdown(dialog.querySelector('[name=content]').value);
                    void vendor?.enhance(preview);
                }
            }
        }
        else if (a === 'board-mode') {
            boardMode = !boardMode;
            filter = 'all';
            renderApp();
        }
        else if (a === 'schedule-task') {
            editor('events', '', today(), id);
        }
        else if (a === 'rich-mode') {
            if (!vendor)
                throw Error('リッチエディタには npm ci と npm run build が必要です');
            if (!rich) {
                const source = dialog.querySelector('[name=content]');
                if (/```(?:mermaid|math)|\$/.test(source.value) && !confirm('数式・図などの特殊なMarkdownは変換で書式が変わる可能性があります。続けますか？'))
                    return;
                const host = dialog.querySelector('#rich-editor');
                host.hidden = false;
                rich = vendor.createEditor(host, source.value);
                dialog.querySelector('#source-editor').hidden = true;
            }
        }
        else if (a === 'source-mode') {
            syncRich();
        }
        else if (a === 'md-format') {
            syncRich();
            const el = dialog.querySelector('[name=content]');
            const picked = el.value.slice(el.selectionStart, el.selectionEnd);
            const samples = { bold: '**' + (picked || '太字') + '**', heading: '\n## ' + (picked || '見出し') + '\n', table: '\n| 項目 | 内容 |\n| --- | --- |\n| A | B |\n', mermaid: '\n```mermaid\nflowchart TD\n  A[開始] --> B[完了]\n```\n', math: '$' + (picked || 'E=mc^2') + '$' };
            el.setRangeText(samples[id], el.selectionStart, el.selectionEnd, 'end');
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.focus();
        }
        else if (a === 'open-note-history') {
            if (await unlock('notes', id)) {
                await refresh();
                await showHistory(id);
            }
        }
        else if (a === 'note-history') {
            if (!confirm('未保存の本文変更は破棄して履歴を開きますか？'))
                return;
            await showHistory(id);
        }
        else if (a === 'history-back') {
            dialog.close();
            editor('notes', id);
        }
        else if (a === 'restore-note') {
            const [nid, rev, version] = id.split(':');
            if (confirm('この履歴を新しいバージョンとして復元しますか？')) {
                await api(`/notes/${nid}/revisions/${rev}`, 'POST', { version: Number(version) });
                dialog.close();
                await refresh();
                flash('復元しました');
            }
        }
        else if (a === 'delete-attachment') {
            const [nid, aid] = id.split(':');
            if (await unlock('attachments', aid) && confirm('添付を削除しますか？ 履歴内のリンクも無効になります。')) {
                await api(`/notes/${nid}/attachments/${aid}`, 'DELETE');
                await loadAttachments(nid);
            }
        }
        else if (a === 'nav') {
            await navigate(id);
        }
        else if (a === 'goal-select') {
            selectedGoal = id;
            renderApp();
            app.querySelector('[data-act="goal-select"][aria-pressed="true"]')?.focus();
        }
        else if (a === 'goal-add') {
            await runWorkspaceAction(a);
        }
        else if (a === 'goal-edit') {
            const goal = state.goals.find(goal => goal.id === id);
            if (!goal)
                return;
            dialog.innerHTML = goalForm(goal);
            dialog.showModal();
        }
        else if (a === 'goal-remove') {
            if (!confirm('目標を削除しますか？ プロジェクトは未所属になります。'))
                return;
            await api('/goals/' + id, 'DELETE');
            dialog.close();
            await refresh();
        }
        else if (a === 'goal-open-project') {
            selectedProject = id;
            await navigate('projects');
        }
        else if (a === 'project-open-goal') {
            selectedGoal = id;
            await navigate('goals');
        }
        else if (a === 'project-select') {
            selectedProject = id;
            renderApp();
            app.querySelector('[data-act="project-select"][aria-pressed="true"]')?.focus();
        }
        else if (a === 'project-add') {
            await runWorkspaceAction(a, id);
        }
        else if (a === 'project-edit') {
            const project = state.projects.find(project => project.id === id);
            if (!project)
                return;
            dialog.innerHTML = projectForm(state.goals, project);
            dialog.showModal();
        }
        else if (a === 'project-remove') {
            if (!confirm('プロジェクトを削除しますか？ 関連データは未所属になります。'))
                return;
            await api('/projects/' + id, 'DELETE');
            dialog.close();
            selectedProject = '';
            await refresh();
        }
        else if (a === 'project-add-task') {
            editor('tasks', '', '', '', id);
        }
        else if (a === 'project-add-event') {
            editor('events', '', '', '', id);
        }
        else if (a === 'project-add-note') {
            editor('notes', '', '', '', id);
        }
        else if (a === 'project-view-note') {
            view = 'notes';
            closeTrash();
            search = '';
            pendingNote = id;
            openLinkedNote();
            renderApp();
        }
        else if (a === 'start-project-focus') {
            await mutate('/timer/start', 'POST', { project_id: id, mode: 'pomodoro' });
            timerStarted();
        }
        else if (a === 'open-timer-toast') {
            clearTimeout(toastTimer);
            toast.className = '';
            view = 'focus';
            renderApp();
            const heading = app.querySelector('h1');
            if (heading) {
                heading.tabIndex = -1;
                heading.focus();
            }
        }
        else if (a === 'edit-timer-preferences') {
            dialog.innerHTML = `<div class="dialog-head"><h2>ポモドーロ設定</h2>${button('閉じる', 'close-dialog')}</div><div class="dialog-body">${timerPreferencesForm()}</div>`;
            dialog.showModal();
        }
        else if (a === 'checklist-add') {
            const list = dialog.querySelector('#task-checklist');
            list?.insertAdjacentHTML('beforeend', checklistRow());
            list?.lastElementChild?.querySelector('[name=check-title]')?.focus();
        }
        else if (a === 'checklist-remove') {
            el.closest('.checklist-item')?.remove();
            dialog.querySelector('[data-act=checklist-add]')?.focus();
        }
        else if (a === 'series-add') {
            dialog.innerHTML = seriesForm(state.projects, todayInTokyo());
            dialog.showModal();
        }
        else if (a === 'series-history') {
            const series = state.task_series.find(item => item.id === id);
            if (!series)
                return;
            dialog.innerHTML = seriesHistory(series, state.tasks);
            dialog.showModal();
        }
        else if (a === 'series-edit-occurrence') {
            editor('tasks', id);
        }
        else if (a === 'series-toggle') {
            const series = state.task_series.find(item => item.id === id);
            if (series)
                await mutate('/task-series/' + id, 'PUT', { enabled: !series.enabled });
        }
        else if (a === 'refresh') {
            await refresh();
            if (view === 'notes' && trashedNotes)
                await loadTrash();
            if (view === 'kiosk')
                await loadDevices();
            if (view === 'settings')
                await loadNotifications();
        }
        else if (a === 'logout') {
            await logoutPush();
            logoutView();
        }
        else if (a === 'kiosk-logout') {
            await api('/kiosk/logout', 'POST', {});
            logoutView();
        }
        else if (a === 'fullscreen') {
            if (document.fullscreenElement)
                await document.exitFullscreen();
            else
                await document.documentElement.requestFullscreen();
        }
        else if (a === 'new-task' || a === 'new-event' || a === 'new-note')
            await runWorkspaceAction(a, id);
        else if (a === 'edit-task')
            editor('tasks', id);
        else if (a === 'edit-event')
            editor('events', id);
        else if (a === 'edit-note') {
            if (await unlock('notes', id)) {
                await refresh();
                editor('notes', id);
            }
        }
        else if (a === 'open-trash') {
            await loadTrash();
        }
        else if (a === 'close-trash') {
            closeTrash();
            renderApp();
            app.querySelector('[data-act="open-trash"]')?.focus();
        }
        else if (a === 'restore-trash') {
            if (!await unlock('notes', id))
                return;
            await api('/notes/' + id + '/restore', 'POST');
            if (trashedNotes)
                await loadTrash();
            await refresh();
            flash('ノートを復元しました');
        }
        else if (a === 'purge-note') {
            if (!await unlock('notes', id))
                return;
            if (!confirm('ノートと添付、編集履歴を完全に削除しますか？ この操作は取り消せません。'))
                return;
            await api('/notes/' + id + '/trash', 'DELETE');
            if (trashedNotes)
                await loadTrash();
            flash('ノートを完全に削除しました');
        }
        else if (a === 'folder-toggle' || a === 'folder-select' || a === 'folder-all') {
            if (a === 'folder-toggle') {
                if (!expandedFolders.delete(id))
                    expandedFolders.add(id);
            }
            else {
                missingNote = false;
                noteFolder = a === 'folder-all' ? null : id;
                expandFolder(id);
            }
            renderApp();
            Array.from(app.querySelectorAll('[data-act="' + a + '"]')).find(button => button.dataset.id === id)?.focus();
        }
        else if (a === 'select-note') {
            missingNote = false;
            noteId = id;
            renderApp();
            document.querySelector('.note-row.chosen')?.focus();
        }
        else if (a === 'close-dialog')
            dialog.close();
        else if (a === 'delete-item') {
            const table = dialog.querySelector('form').dataset.table;
            if (!confirm(table === 'notes' ? 'ノートをゴミ箱に移動しますか？' : '削除しますか？'))
                return;
            await api(`/${table}/${id}`, 'DELETE');
            dialog.close();
            await refresh();
            flash(table === 'notes' ? 'ゴミ箱に移動しました' : '削除しました');
        }
        else if (a === 'toggle-task') {
            const t = state.tasks.find(t => t.id === id);
            await mutate(`/tasks/${id}`, 'PUT', { ...t, status: t.status === 'done' ? 'todo' : 'done' });
        }
        else if (a === 'filter') {
            filter = id;
            renderApp();
        }
        else if (a.startsWith('month-')) {
            selectedDate = a === 'month-today' ? new Date() : new Date(selectedDate.getFullYear(), selectedDate.getMonth() + (a === 'month-prev' ? -1 : 1), 1);
            renderApp();
        }
        else if (a === 'start-task' || a === 'start-free')
            await startPomodoro(a === 'start-task' ? id : null);
        else if (a === 'timer-action')
            await changeTimer(id);
        else if (a === 'refresh-devices')
            await loadDevices();
        else if (a === 'revoke-device') {
            if (confirm('この端末の登録を解除しますか？')) {
                await api('/devices/' + id, 'DELETE');
                await loadDevices();
            }
        }
        else if (a === 'export') {
            const data = await api('/export');
            download('workspace-' + today() + '.json', JSON.stringify(data, null, 2), 'application/json');
        }
        else if (a === 'export-ics')
            exportIcs(state.events);
        else if (a === 'export-note') {
            const n = state.notes.find(n => n.id === id);
            download(n.title.replace(/[\\/:*?"<>|]/g, '_') + '.md', n.content, 'text/markdown;charset=utf-8');
        }
    }
    catch (e) {
        flash(errorMessage(e), true);
    }
});
document.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    if (f.id === 'login-form') {
        void submitLogin(f);
        return;
    }
    if (f.closest('#push-settings') || f.id === 'workspace-search-form' || f.dataset.pending)
        return;
    f.dataset.pending = '1';
    try {
        if (f.id === 'edit-form')
            syncRich();
        const data = {};
        for (const [key, value] of new FormData(f)) {
            if (typeof value === 'string')
                data[key] = value;
        }
        if (f.id === 'edit-form') {
            const table = f.dataset.table, id = f.dataset.id;
            const { 'category-choice': categoryChoice, 'category-custom': customCategory, ...fields } = data;
            const payload = { ...fields, kiosk: data.kiosk === 'on' };
            if (table === 'tasks')
                Object.assign(payload, taskPlanningInput(f));
            if (typeof categoryChoice === 'string')
                payload.category = categoryChoice === 'custom' ? String(customCategory ?? '').trim() : categoryChoice.slice('category:'.length);
            if (table === 'notes')
                payload.pinned = data.pinned === 'on';
            if (table === 'events') {
                payload.reminder_minutes = data.reminder_minutes === '' ? null : Number(data.reminder_minutes);
                payload.all_day = data.all_day === 'on';
                if (!payload.all_day) {
                    payload.start_at = new Date(String(payload.start_at)).toISOString();
                    payload.end_at = new Date(String(payload.end_at)).toISOString();
                }
            }
            const result = id ? { id } : await api('/' + table, 'POST', payload);
            if (id)
                await api('/' + table + '/' + id, 'PUT', payload);
            if (table === 'notes') {
                missingNote = false;
                noteId = id || result.id;
                const path = folderPath(String(data.folder ?? ''));
                if (noteFolder !== null && !inFolder(path, noteFolder))
                    noteFolder = path;
                expandFolder(path);
                search = '';
            }
            dialog.close();
            await refresh();
            flash('保存しました');
        }
        else if (f.id === 'project-form') {
            const id = f.dataset.id;
            if (id) {
                await api('/projects/' + id, 'PUT', data);
                selectedProject = id;
            }
            else {
                const created = await api('/projects', 'POST', data);
                selectedProject = created.id;
            }
            dialog.close();
            await refresh();
            flash('保存しました');
        }
        else if (f.id === 'goal-form') {
            const id = f.dataset.id;
            const payload = { ...data, due_date: data.due_date || null };
            if (id) {
                await api('/goals/' + id, 'PUT', payload);
                selectedGoal = id;
            }
            else {
                selectedGoal = (await api('/goals', 'POST', payload)).id;
            }
            dialog.close();
            await navigate('goals');
            await refresh();
            flash('保存しました');
        }
        else if (f.id === 'series-form') {
            await api('/task-series', 'POST', data);
            dialog.close();
            await refresh();
            flash('繰り返しタスクを追加しました');
        }
        else if (f.id === 'effort-form') {
            effortPeriod = data.period === 'month' ? 'month' : 'week';
            effortDate = data.date;
            await loadEffort();
        }
        else if (f.id === 'device-form') {
            const d = await api('/devices', 'POST', data);
            const el = document.querySelector('#pair-code');
            if (el)
                el.innerHTML = `<div class="pair"><span>登録コード（10分間有効）</span><strong>${esc(d.code)}</strong><p>別端末で /kiosk を開き、コードを入力してください。</p></div>`;
            f.reset();
            await loadDevices();
        }
        else if (f.id === 'timer-preferences') {
            await api('/timer/preferences', 'PUT', { ...data, auto_start_break: data.auto_start_break === 'on', auto_start_focus: data.auto_start_focus === 'on' });
            if (dialog.contains(f))
                dialog.close();
            await refresh();
            flash('ポモドーロ設定を保存しました');
        }
        else if (f.id === 'custom-timer') {
            await mutate('/timer/start', 'POST', { ...data, mode: data.mode === 'pomodoro' ? 'pomodoro' : 'single', kind: data.mode === 'single-break' ? 'break' : 'focus' });
            timerStarted();
        }
    }
    catch (e) {
        flash(errorMessage(e), true);
    }
    finally {
        delete f.dataset.pending;
    }
});
document.addEventListener('toggle', ev => { const details = ev.target; if (details.isConnected && details.matches('.calendar-tray'))
    calendarTrayOpen = details.open; }, true);
document.addEventListener('compositionend', ev => { const el = ev.target; if (el.id === 'search')
    el.dispatchEvent(new Event('input', { bubbles: true })); });
document.addEventListener('input', ev => { const el = ev.target; if (el.name !== 'mode' && el.form?.id === 'custom-timer' && Object.hasOwn(timerDraft, el.name))
    timerDraft[el.name] = el.value; if (el.id === 'search' && !ev.isComposing) {
    search = el.value;
    const pos = el.selectionStart;
    renderApp();
    const next = document.querySelector('#search');
    next?.focus();
    if (pos !== null)
        next?.setSelectionRange(pos, pos);
} if (el.name === 'content') {
    const p = document.querySelector('#md-preview');
    if (p) {
        p.innerHTML = markdown(el.value);
        void vendor?.enhance(p);
    }
} });
document.addEventListener('change', ev => { const el = ev.target; if (el.name === 'mode' && el.form?.id === 'custom-timer') {
    timerDraft.mode = el.value;
    timerDraft.minutes = el.value === 'pomodoro' ? '' : el.value === 'single-break' ? '5' : '25';
    renderApp();
    document.querySelector('#custom-timer [name=mode]')?.focus();
    return;
} if (el.name === 'category-filter') {
    const page = kioskMode ? 'kiosk' : view;
    categoryFilters[page] = el.value === 'all' ? null : { value: el.value.slice('category:'.length) };
    renderApp();
    document.querySelector('[name=category-filter]')?.focus();
    return;
} if (el.name === 'category-choice') {
    const wrap = dialog.querySelector('#custom-category'), custom = wrap.querySelector('input');
    wrap.hidden = custom.disabled = el.value !== 'custom';
    custom.required = !wrap.hidden;
    if (!wrap.hidden)
        custom.focus();
    return;
} if (el.id === 'attachment-input' || el.id === 'folder-input') {
    void uploadFiles(el);
    return;
} if (el.dataset.boardTask) {
    const t = state.tasks.find(t => t.id === el.dataset.boardTask);
    if (t)
        void mutate('/tasks/' + t.id, 'PUT', { ...t, status: el.value }).catch(e => flash(errorMessage(e), true));
    return;
} if (el.name === 'all_day') {
    const start = dialog.querySelector('[name=start_at]'), end = dialog.querySelector('[name=end_at]');
    const s = start.value.slice(0, 10), e = end.value.slice(0, 10);
    start.type = end.type = el.checked ? 'date' : 'datetime-local';
    if (el.checked) {
        start.value = s;
        const next = fromDay(s);
        next.setDate(next.getDate() + 1);
        end.value = e > s ? e : day(next);
    }
    else {
        start.value = s + 'T09:00';
        end.value = (e || s) + 'T10:00';
    }
} });
if (!kioskMode && !windowView)
    initializePwa(path => {
        view = linkedView(path);
        history.replaceState(null, '', path);
        if (authenticated) {
            renderApp();
            void refresh(false);
            if (view === 'settings')
                void loadNotifications();
        }
    }, flash);
window.addEventListener('online', () => { if (authenticated)
    void refresh(false);
else
    void refresh(); });
window.addEventListener('offline', updateClock);
document.addEventListener('visibilitychange', () => { if (authenticated && !document.hidden)
    void refresh(false); });
if (!kioskMode && windowView !== 'notes')
    setInterval(() => { if (authenticated)
        void pollCompletedTimers(); }, 3000);
void loadVendor().then(ok => { if (ok) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/assets/vendor/editor.css';
    document.head.append(link);
    if (authenticated && !dialog.open && view !== 'settings')
        renderApp();
} });
void fetch('/health').then(async (r) => { if (r.ok) {
    const h = await r.json();
    if (typeof h.version === 'string')
        version = h.version;
} }).catch(() => { }).then(() => refresh());
setInterval(updateClock, 1000);
setInterval(() => { if (authenticated && !dragging) {
    if (kioskMode)
        void refresh();
    else if (!dialog.open && !document.querySelector('#pair-code .pair') && view !== 'focus' && !document.querySelector('input:focus,textarea:focus,select:focus'))
        void refresh(false);
    else if (view === 'focus' && !dialog.open)
        void refresh(false);
} }, 15000);
function syncRich() { if (!rich)
    return; const source = dialog.querySelector('[name=content]'); if (source) {
    source.value = rich.getMarkdown();
    source.dispatchEvent(new Event('input', { bubbles: true }));
} rich.destroy(); rich = undefined; const host = dialog.querySelector('#rich-editor'); if (host)
    host.hidden = true; const pane = dialog.querySelector('#source-editor'); if (pane)
    pane.hidden = false; }
dialog.addEventListener('close', () => { rich?.destroy(); rich = undefined; });
function fileSize(bytes) {
    return bytes >= 1e9 ? (bytes / 1e9).toFixed(2) + ' GB' : bytes >= 1e6 ? (bytes / 1e6).toFixed(1) + ' MB' : bytes >= 1e3 ? (bytes / 1e3).toFixed(1) + ' KB' : bytes + ' B';
}
async function loadAttachments(id) {
    try {
        const data = await api(`/notes/${id}/attachments`);
        const target = dialog.querySelector('#attachments-list');
        if (!target || dialog.querySelector('form')?.dataset.id !== id)
            return;
        target.innerHTML = data.map(a => {
            const key = id + ':' + a.id;
            const lock = a.locked ? button('ロック解除', 'unlock-attachment', key) : a.password_protected ? button('再ロック', 'relock-attachment', key) + button('パスワード変更', 'set-attachment-lock', key) + button('ロック解除設定', 'remove-attachment-lock', key) : button('パスワード設定', 'set-attachment-lock', key);
            return `<div class="attachment-row"><a href="/api/attachments/${esc(a.id)}?download=1">${a.locked ? '🔒 ' : ''}${esc(a.relative_path || a.filename)}</a><small>${fileSize(a.size_bytes)}</small><div class="row attachment-actions">${lock}${button('削除', 'delete-attachment', key, 'danger')}</div></div>`;
        }).join('') || '<small>添付なし</small>';
    }
    catch (e) {
        flash(errorMessage(e), true);
    }
}
async function uploadFiles(input) {
    const form = dialog.querySelector('form');
    const id = form?.dataset.id;
    if (!id || !form)
        return;
    const files = Array.from(input.files || []);
    const total = files.reduce((size, file) => size + file.size, 0);
    const status = form.querySelector('#upload-status');
    if (total > 5_000_000_000) {
        flash('1回の添付は5 GBまでです', true);
        input.value = '';
        return;
    }
    const controls = Array.from(form.querySelectorAll('#attachment-input,#folder-input,button[type=submit]'));
    controls.forEach(control => control.disabled = true);
    let completed = 0, count = 0;
    try {
        for (const file of files) {
            if (!form.isConnected || !dialog.open)
                break;
            const params = new URLSearchParams({ filename: file.name, path: file.webkitRelativePath || '' });
            status.textContent = `${count + 1}/${files.length}：${file.webkitRelativePath || file.name}`;
            const a = await upload(`/notes/${id}/attachments?${params}`, file, loaded => {
                status.textContent = `${count + 1}/${files.length}：${fileSize(completed + loaded)} / ${fileSize(total)}`;
            });
            completed += file.size;
            count++;
            if (!form.isConnected || !dialog.open)
                break;
            syncRich();
            const source = form.querySelector('[name=content]');
            const label = (a.relative_path || a.filename).replace(/[\[\]\\]/g, '_');
            const image = a.mime.startsWith('image/');
            const link = '\n' + (image ? '!' : '') + `[${label}](${a.url}${image ? '' : '?download=1'})` + '\n';
            if (source.value.length + link.length <= 250000) {
                source.value += link;
                source.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }
        status.textContent = `${count}件を保存しました。本文も保存してください。`;
        flash(status.textContent);
    }
    catch (e) {
        status.textContent = `${count}件を保存しました。${errorMessage(e)}`;
        flash(status.textContent, true);
    }
    finally {
        controls.forEach(control => control.disabled = false);
        input.value = '';
        await loadAttachments(id);
    }
}
document.addEventListener('click', async (event) => {
    const target = event.target.closest('a[href^="/api/attachments/"],img[src^="/api/attachments/"]');
    if (!target || kioskMode)
        return;
    const path = target instanceof HTMLAnchorElement ? target.href : target.src;
    const id = new URL(path, location.origin).pathname.match(/^\/api\/attachments\/([a-f0-9-]+)$/)?.[1];
    if (!id)
        return;
    event.preventDefault();
    try {
        if (!await unlock('attachments', id))
            return;
        if (target instanceof HTMLAnchorElement)
            location.assign(path);
        else {
            target.src = '';
            target.src = path;
        }
    }
    catch (error) {
        flash(errorMessage(error), true);
    }
});
async function showHistory(id) { const n = state.notes.find(n => n.id === id); if (!n)
    return; const revisions = await api(`/notes/${id}/revisions`); if (dialog.open)
    dialog.close(); rich?.destroy(); rich = undefined; dialog.innerHTML = `<div class="dialog-head"><h2>編集履歴 / ${esc(n.title)}</h2>${button('戻る', 'history-back', id)}</div><div class="dialog-body"><p>現在 v${n.version}。復元は本文・タイトル・フォルダ・タグ・ピン留めに適用します。公開設定・関連タスク・添付は復元しません。</p>${revisions.map(r => `<details class="revision"><summary>v${r.version} ・ ${esc(new Date(r.updated_at).toLocaleString('ja-JP'))} ・ ${esc(r.title)}</summary><pre>${esc(r.content)}</pre>${button('この版を復元', 'restore-note', id + ':' + r.version + ':' + n.version)}</details>`).join('') || empty('履歴なし')}</div>`; dialog.showModal(); }
document.addEventListener('dragstart', ev => { const el = ev.target.closest('[data-task]'); if (!el || !ev.dataTransfer)
    return; dragging = true; ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', el.dataset.task || ''); });
document.addEventListener('dragend', () => { dragging = false; document.querySelectorAll('.drop-target').forEach(x => x.classList.remove('drop-target')); });
document.addEventListener('dragover', ev => { if (!dragging)
    return; const el = ev.target.closest('[data-drop-date],[data-drop-status]'); if (el) {
    ev.preventDefault();
    el.classList.add('drop-target');
} });
document.addEventListener('dragleave', ev => { const el = ev.target.closest('[data-drop-date],[data-drop-status]'); if (el && !el.contains(ev.relatedTarget))
    el.classList.remove('drop-target'); });
document.addEventListener('drop', ev => { const el = ev.target.closest('[data-drop-date],[data-drop-status]'); if (!el || !dragging)
    return; ev.preventDefault(); dragging = false; el.classList.remove('drop-target'); const t = state.tasks.find(t => t.id === ev.dataTransfer?.getData('text/plain')); if (!t)
    return; if (el.dataset.dropDate)
    editor('events', '', el.dataset.dropDate, t.id);
else if (el.dataset.dropStatus && t.status !== el.dataset.dropStatus)
    void mutate('/tasks/' + t.id, 'PUT', { ...t, status: el.dataset.dropStatus }).catch(e => flash(errorMessage(e), true)); });
