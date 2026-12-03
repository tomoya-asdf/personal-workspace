import { esc } from './format.js';
import { readPreference, savePreference } from './preferences.js';
const preference = 'shortcuts';
function shortcutKey(event) {
    const { key, ctrlKey, altKey, shiftKey, metaKey } = event;
    if (!key || (Array.from(key).length !== 1 && !/^F(?:[1-9]|1[0-2])$/.test(key)))
        return '';
    if (key === ' ' && !ctrlKey && !altKey && !metaKey)
        return '';
    const label = key === ' ' ? 'Space' : key === '+' ? 'Plus' : key.toUpperCase();
    return [ctrlKey ? 'Ctrl' : '', altKey ? 'Alt' : '', shiftKey ? 'Shift' : '', metaKey ? 'Meta' : '', label].filter(Boolean).join('+');
}
export function workspaceShortcuts(host, labels, defaults, report) {
    function readBindings() {
        try {
            const saved = JSON.parse(readPreference(preference) ?? '{}');
            if (saved && typeof saved === 'object') {
                return new Map(Object.entries(saved).filter(([action, key]) => Object.hasOwn(labels, action) && typeof key === 'string'));
            }
        }
        catch { /* Invalid saved preferences start with no shortcuts. */ }
        return new Map();
    }
    let bindings = readBindings();
    function commands() {
        const assigned = new Set(bindings.values());
        return Object.entries(labels).map(([action, label]) => {
            const defaultKey = defaults[action] ?? '';
            return { action, label, key: bindings.get(action) ?? (assigned.has(defaultKey) ? '' : defaultKey) };
        });
    }
    function updateFields() {
        const keys = new Map(commands().map(({ action, key }) => [action, key]));
        for (const input of host.querySelectorAll('input[data-shortcut]')) {
            input.value = keys.get(input.dataset.shortcut) ?? '';
            const clear = input.parentElement?.querySelector('button');
            if (clear)
                clear.disabled = !input.value;
        }
    }
    function save() {
        savePreference(preference, JSON.stringify(Object.fromEntries(bindings)));
        updateFields();
    }
    window.addEventListener('storage', event => {
        if (event.key !== null && event.key !== 'workspace.' + preference)
            return;
        bindings = readBindings();
        updateFields();
    });
    function render() {
        return `<section class="panel"><h2>ショートカットキー</h2>
      <p class="muted">設定欄を選び、登録したいキーを押してください。修飾キーとの組み合わせも設定できます。</p>
      <div class="shortcut-list">${commands().map(({ action, label, key }) => `<div class="shortcut-row">
        <label for="shortcut-${action}">${esc(label)}</label>
        <input id="shortcut-${action}" data-shortcut="${action}" value="${esc(key)}" placeholder="未設定" readonly>
        <button type="button" class="ghost" data-act="clear-shortcut" data-id="${action}" aria-label="${esc(label)}のショートカットを解除" ${key ? '' : 'disabled'}>解除</button>
      </div>`).join('')}</div></section>`;
    }
    function keydown(event, isAvailable) {
        if (event.defaultPrevented || event.repeat || event.isComposing || event.getModifierState('AltGraph'))
            return;
        const target = event.target;
        if (!(target instanceof HTMLElement))
            return;
        const action = target instanceof HTMLInputElement ? target.dataset.shortcut : undefined;
        if (!action && (target.isContentEditable || target.closest('input,textarea,select,[role="textbox"],[role="combobox"]')))
            return;
        const key = shortcutKey(event);
        if (!key)
            return;
        const match = commands().find(command => command.key === key)?.action;
        if (action) {
            event.preventDefault();
            if (match && match !== action) {
                report(`「${labels[match]}」に設定済みのキーです`, true);
                return;
            }
            bindings.set(action, key);
            save();
        }
        else if (match && isAvailable(match)) {
            event.preventDefault();
            return match;
        }
    }
    return { render, keydown, commands, clear(action) {
            if (Object.hasOwn(defaults, action))
                bindings.set(action, '');
            else if (!bindings.delete(action))
                return;
            host.querySelector('#shortcut-' + action)?.focus();
            save();
        } };
}
