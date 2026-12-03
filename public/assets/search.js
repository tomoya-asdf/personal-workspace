import { api, errorMessage } from './api.js';
import { esc } from './format.js';
const labels = { tasks: 'タスク', events: '予定', notes: 'ノート', projects: 'プロジェクト' };
export function workspaceSearch(host, active) {
    let query = '', kind = 'all', request = 0;
    let status = '';
    let result;
    function renderResults() {
        const hits = result?.results || [];
        return `<p role="status">${esc(status)}</p>${hits.length ? `<ul class="workspace-search-results">${hits.map(hit => `
      <li><button type="button" class="secondary" data-act="search-result" data-kind="${hit.kind}" data-id="${esc(hit.id)}">
        <strong>${esc(hit.title)}</strong><small>${labels[hit.kind]}</small>
        ${hit.excerpt ? `<span>${esc(hit.excerpt)}</span>` : ''}
      </button></li>`).join('')}</ul>` : ''}`;
    }
    function render() {
        return `<section class="panel"><form id="workspace-search-form" class="workspace-search-form" role="search">
      <label>検索語<input type="search" name="q" maxlength="120" required value="${esc(query)}"></label>
      <label>種類<select name="kind"><option value="all">すべて</option>${Object.entries(labels).map(([key, label]) => `<option value="${key}"${key === kind ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
      <button class="primary">検索</button>
    </form><div id="workspace-search-results">${renderResults()}</div></section>`;
    }
    function draw() {
        const results = host.querySelector('#workspace-search-results');
        if (active() && results)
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
    return { render, reset() {
            request++;
            query = '';
            kind = 'all';
            result = undefined;
            status = '';
        } };
}
