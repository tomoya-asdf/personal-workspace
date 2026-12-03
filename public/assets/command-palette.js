import { errorMessage } from './api.js';
import { esc } from './format.js';
export function workspaceCommandPalette(getCommands, run, report) {
    const dialog = document.createElement('dialog');
    dialog.id = 'command-palette';
    dialog.setAttribute('aria-labelledby', 'command-palette-title');
    dialog.innerHTML = `<div class="dialog-head"><h2 id="command-palette-title">コマンドパレット</h2>
    <button type="button" class="ghost" data-palette-close aria-label="閉じる">✕</button></div>
    <div class="dialog-body">
      <input type="search" role="combobox" aria-label="コマンドを検索" aria-controls="command-options"
        aria-autocomplete="list" aria-expanded="false" placeholder="機能名やキーで検索" autofocus>
      <ul id="command-options" class="command-options" role="listbox" aria-label="コマンド"></ul>
      <p class="muted" role="status" hidden>該当するコマンドがありません</p>
    </div>`;
    document.body.append(dialog);
    const query = dialog.querySelector('input');
    const options = dialog.querySelector('ul');
    const empty = dialog.querySelector('[role="status"]');
    let matches = [];
    let selected = 0;
    function highlight(scroll = false) {
        options.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
        const option = options.children[selected];
        if (!option) {
            query.removeAttribute('aria-activedescendant');
            return;
        }
        option.setAttribute('aria-selected', 'true');
        query.setAttribute('aria-activedescendant', option.id);
        if (scroll)
            option.scrollIntoView({ block: 'nearest' });
    }
    function filter() {
        const terms = query.value.trim().toLowerCase().split(/\s+/);
        matches = getCommands().filter(({ label, key }) => terms.every(term => (label + ' ' + key).toLowerCase().includes(term)));
        selected = 0;
        options.innerHTML = matches.map(({ action, label, key }) => `<li id="command-${action}" role="option" aria-selected="false"
      data-command="${action}"><span>${esc(label)}</span>${key ? `<kbd>${esc(key)}</kbd>` : ''}</li>`).join('');
        options.hidden = !matches.length;
        empty.hidden = !!matches.length;
        query.setAttribute('aria-expanded', String(!!matches.length));
        highlight();
        options.scrollTop = 0;
    }
    async function execute(action) {
        dialog.close();
        try {
            await run(action);
        }
        catch (error) {
            report(errorMessage(error), true);
        }
    }
    query.addEventListener('input', filter);
    query.addEventListener('keydown', event => {
        if (event.isComposing || !matches.length)
            return;
        if (event.key === 'Enter') {
            event.preventDefault();
            void execute(matches[selected].action);
        }
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const direction = event.key === 'ArrowDown' ? 1 : -1;
            selected = (selected + direction + matches.length) % matches.length;
            highlight(true);
        }
    });
    dialog.addEventListener('click', event => {
        const target = event.target;
        if (target === dialog || target.closest('[data-palette-close]'))
            dialog.close();
        const action = target.closest('[data-command]')?.dataset.command;
        if (action)
            void execute(action);
    });
    return { open() {
            if (dialog.open)
                return;
            query.value = '';
            filter();
            dialog.showModal();
        }, isOpen: () => dialog.open, close: () => dialog.close() };
}
