import { api, errorMessage } from './api.js';
import { esc } from './format.js';

type Tool = {name: string; description: string; permission: string};
type Token = {id: string; label: string; tools: string[]};
type Entry = {at: string; credential: string; tool: string; status: number};
type Settings = {enabled: boolean; maxItems: number; disabledTools: string[]};
type Overview = {settings: Settings; tools: Tool[]; tokens: Token[]; log: Entry[]};

export function installMcpSettings(host: HTMLElement) {
    let overview: Overview | undefined;
    let pending = false;
    let secret = '';
    const endpoint = location.origin + '/mcp';
    const snippet = '[mcp_servers.personal_workspace]\nurl = "' + endpoint + '"\nbearer_token_env_var = "PERSONAL_WORKSPACE_MCP_TOKEN"';
    const render = () => {
        if (!overview)
            return;
        const { settings, tools, tokens, log } = overview;
        const checkboxes = (name: string, selected: (tool: Tool) => boolean) => tools.map(tool =>
            `<label title="${esc(tool.description)}"><input type="checkbox" name="${name}" value="${esc(tool.name)}" ${selected(tool) ? 'checked' : ''}> ${esc(tool.name)} · ${esc(tool.permission)}</label>`).join('');
        host.innerHTML = `<h2>MCP Server</h2><p data-mcp-status role="status"></p>
      <label>エンドポイント<input readonly value="${esc(endpoint)}"></label>
      <button type="button" data-mcp="copy-url">URL をコピー</button>
      <details><summary>Codex の接続設定例</summary><pre>${esc(snippet)}</pre><button type="button" data-mcp="copy-config">設定をコピー</button></details>
      <form data-mcp-form="settings">
        <label><input type="checkbox" name="enabled" ${settings.enabled ? 'checked' : ''}> MCP Server を有効にする</label>
        <label>ページの最大取得件数<input type="number" name="maxItems" min="1" max="100" value="${settings.maxItems}" required></label>
        <details><summary>サーバー全体で有効にするツール</summary>${checkboxes('enabledTools', tool => !settings.disabledTools.includes(tool.name))}</details>
        <button type="submit" class="primary">保存</button>
      </form>
      <form data-mcp-form="token"><h3>接続トークンを発行</h3>
        <label>名前<input name="label" maxlength="80" required></label>
        <details><summary>トークンに許可するツール</summary>${checkboxes('tools', tool => tool.permission === 'read')}</details>
        <button type="submit">発行</button>
      </form>
      ${secret ? `<label>発行したトークン（この画面でのみ表示）<input value="${esc(secret)}" readonly></label>
        <button type="button" data-mcp="copy-token">コピー</button> <button type="button" data-mcp="close-token">閉じる</button>` : ''}
      <h3>発行済みトークン</h3>
      <ul>${tokens.map(item => `<li><strong>${esc(item.label)}</strong> <small>${esc(item.id)} · ${esc(item.tools.join(', '))}</small>
        <button type="button" data-mcp="revoke" data-key="${esc(item.id)}">失効</button></li>`).join('') || '<li>発行済みのトークンはありません。</li>'}</ul>
      <details><summary>直近50件の実行ログ</summary><button type="button" data-mcp="refresh">更新</button>
        <ul>${log.map(item => `<li>${esc(item.at)} · ${esc(item.tool)} · ${item.status} · ${esc(item.credential)}</li>`).join('') || '<li>実行履歴はありません。</li>'}</ul>
      </details>`;
    };
    async function load() {
        overview = await api<Overview>('/mcp');
        render();
    }
    async function act(work: () => Promise<void>) {
        if (pending)
            return;
        pending = true;
        try {
            await work();
        }
        catch (error) {
            show(errorMessage(error));
        }
        finally {
            pending = false;
        }
    }
    function show(message: string) {
        const item = host.querySelector('[data-mcp-status]');
        if (item)
            item.textContent = message;
    }
    host.innerHTML = '<h2>MCP Server</h2><p data-mcp-status role="status"></p><button type="button" data-mcp="refresh">MCP 設定を開く</button>';
    host.addEventListener('submit', event => {
        const form = event.target;
        if (!(form instanceof HTMLFormElement) || !form.dataset.mcpForm)
            return;
        event.preventDefault();
        event.stopPropagation();
        const fields = new FormData(form);
        void act(async () => {
            if (form.dataset.mcpForm === 'settings' && overview) {
                const selected = fields.getAll('enabledTools');
                const disabledTools = overview.tools.filter(tool => !selected.includes(tool.name)).map(tool => tool.name);
                await api('/mcp', 'PUT', {
                    enabled: fields.has('enabled'), maxItems: Number(fields.get('maxItems')), disabledTools,
                });
                await load();
                show('MCP 設定を保存しました');
            }
            else {
                const result = await api<{token: string}>('/mcp/tokens', 'POST', { label: fields.get('label'), tools: fields.getAll('tools') });
                secret = result.token;
                render();
                await load();
            }
        });
    });
    host.addEventListener('click', event => {
        const target = event.target instanceof HTMLElement ? event.target.closest<HTMLButtonElement>('[data-mcp]') : null;
        if (!target)
            return;
        void act(async () => {
            switch (target.dataset.mcp) {
                case 'refresh':
                    await load();
                    break;
                case 'copy-url':
                    await navigator.clipboard.writeText(endpoint);
                    show('URL をコピーしました');
                    break;
                case 'copy-config':
                    await navigator.clipboard.writeText(snippet);
                    show('設定をコピーしました');
                    break;
                case 'copy-token':
                    await navigator.clipboard.writeText(secret);
                    show('トークンをコピーしました');
                    break;
                case 'close-token':
                    secret = '';
                    render();
                    break;
                case 'revoke':
                    if (confirm('このトークンを失効しますか？')) {
                        await api('/mcp/tokens/' + target.dataset.key, 'DELETE');
                        secret = '';
                        await load();
                    }
            }
        });
    });
}
