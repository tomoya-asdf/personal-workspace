import { api, errorMessage } from './api.js';
import { esc } from './format.js';
const labels = { goals: '目標', projects: 'プロジェクト', tasks: 'タスク', events: '予定', notes: 'ノート' };
export function workspaceSearch(openResult, openPalette) {
    const host = document.createElement('dialog');
    host.id = 'workspace-search';
    host.setAttribute('aria-labelledby', 'workspace-search-title');
    document.body.append(host);
    let query = '', kind = 'all', request = 0;
    let status = '';
    let result;
    function renderResults() {
        const hits = result?.results || [];
        return `<p role="status">${esc(status)}</p>${hits.length ? `<ul class="workspace-search-results">${hits.map(hit => `
      <li><button type="button" class="secondary" data-search-kind="${hit.kind}" data-id="${esc(hit.id)}">
        <strong>${esc(hit.title)}</strong><small>${labels[hit.kind]}</small>
        ${hit.excerpt ? `<span>${esc(hit.excerpt)}</span>` : ''}
      </button></li>`).join('')}</ul>` : ''}`;
    }
    function render() {
        return `<div class="dialog-head"><h2 id="workspace-search-title">横断検索</h2>
      <div class="row"><button type="button" data-search-palette aria-haspopup="dialog" aria-controls="command-palette">コマンドパレット</button>
      <button type="button" class="ghost" data-search-close aria-label="閉じる">✕</button></div></div>
      <div class="dialog-body"><form id="workspace-search-form" class="workspace-search-form" role="search">
      <label>検索語<input type="search" name="q" maxlength="120" required autofocus value="${esc(query)}"></label>
      <label>種類<select name="kind"><option value="all">すべて</option>${Object.entries(labels).map(([key, label]) => `<option value="${key}"${key === kind ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <button class="primary">検索</button>
    </form><div id="workspace-search-results">${renderResults()}</div></div>`;
    }
    function draw() {
        const results = host.querySelector('#workspace-search-results');
        if (host.open && results)
            results.innerHTML = renderResults();
    }
    function saveDraft(event) {
        const field = event.target;
        if ((field instanceof HTMLInputElement || field instanceof HTMLSelectElement) && field.form?.id === 'workspace-search-form') {
            if (field.name === 'q')
                query = field.value;
            if (field.name === 'kind')
                kind = field.value;
        }
    }
    host.addEventListener('input', saveDraft);
    host.addEventListener('change', saveDraft);
    host.addEventListener('click', async (event) => {
        const button = event.target.closest('button');
        if (event.target === host || button?.hasAttribute('data-search-close'))
            host.close();
        if (button?.hasAttribute('data-search-palette'))
            openPalette();
        if (!button?.dataset.searchKind)
            return;
        try {
            await openResult(button.dataset.searchKind, button.dataset.id || '');
        }
        catch (error) {
            status = errorMessage(error);
            draw();
        }
    });
    host.addEventListener('submit', async (event) => {
        const form = event.target;
        if (!(form instanceof HTMLFormElement) || form.id !== 'workspace-search-form')
            return;
        event.preventDefault();
        const fields = new FormData(form);
        query = String(fields.get('q') || '');
        kind = String(fields.get('kind') || 'all');
        const current = ++request;
        result = undefined;
        status = '検索中…';
        draw();
        try {
            const params = new URLSearchParams({ q: query.trim(), kind });
            const response = await api('/search?' + params);
            if (current !== request)
                return;
            result = response;
            status = result.has_more ? '上位40件を表示しています。検索語や種類で絞り込めます。'
                : result.results.length ? `${result.results.length}件` : '見つかりませんでした';
        }
        catch (error) {
            if (current !== request)
                return;
            status = errorMessage(error);
        }
        draw();
    });
    return { open() {
            if (host.open)
                return;
            host.innerHTML = render();
            host.showModal();
        }, isOpen: () => host.open, close: () => host.close(), reset() {
            host.close();
            request++;
            query = '';
            kind = 'all';
            result = undefined;
            status = '';
        } };
}
