import { api, errorMessage } from './api.js';
import { button, esc } from './format.js';
const labels = { 'focus-ended': '集中終了', 'break-ended': '休憩終了', 'cycle-ended': 'ポモドーロ完了', 'calendar-reminder': 'カレンダー予定' };
let registration;
let activeWorker;
let browserSubscription;
let installPrompt;
let settings;
let currentId;
let settingsError = '';
let request = 0;
function standalone() {
    return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}
export function initializePwa(onNotification, flash) {
    if (isSecureContext && 'serviceWorker' in navigator) {
        registration = navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => undefined);
        void navigator.serviceWorker.ready.then(worker => { activeWorker = worker; });
        navigator.serviceWorker.addEventListener('message', event => {
            if (event.source !== navigator.serviceWorker.controller || event.data?.type !== 'workspace-notification')
                return;
            if (['/?view=focus', '/?view=settings', '/?view=calendar'].includes(event.data.path))
                onNotification(event.data.path);
        });
    }
    window.addEventListener('beforeinstallprompt', event => {
        event.preventDefault();
        installPrompt = event;
        renderInstall();
    });
    window.addEventListener('appinstalled', () => { installPrompt = undefined; renderInstall(); });
    document.addEventListener('click', async (event) => {
        const control = event.target.closest('#push-settings button[data-act]');
        if (!control || control.disabled)
            return;
        const id = control.dataset.id;
        const action = control.dataset.act;
        if (!['pwa-install', 'push-refresh', 'push-test', 'push-delete'].includes(action || ''))
            return;
        control.disabled = true;
        try {
            if (action === 'pwa-install' && installPrompt) {
                const prompt = installPrompt;
                installPrompt = undefined;
                await prompt.prompt();
                renderInstall();
            }
            if (action === 'push-refresh')
                await loadNotifications();
            if (action === 'push-test' && id) {
                await api(`/notifications/devices/${id}/test`, 'POST', {});
                flash('テスト通知を送信キューに登録しました');
            }
            if (action === 'push-delete' && id && confirm('この端末の通知登録を削除しますか？')) {
                await api(`/notifications/devices/${id}`, 'DELETE');
                if (currentId === id)
                    await (await localSubscription())?.unsubscribe().catch(() => false);
                await loadNotifications();
            }
        }
        catch (error) {
            flash(errorMessage(error), true);
        }
        finally {
            control.disabled = false;
        }
    });
    document.addEventListener('submit', async (event) => {
        const form = event.target;
        if (!form.matches('#push-settings form') || form.dataset.saving)
            return;
        event.preventDefault();
        form.dataset.saving = '1';
        const submit = form.querySelector('button');
        if (submit)
            submit.disabled = true;
        const fields = new FormData(form);
        try {
            if (form.id === 'push-enroll') {
                await enroll(String(fields.get('name') || ''));
                flash('この端末に通知を登録しました');
            }
            else {
                const preferences = Object.fromEntries(Object.keys(labels).map(kind => [kind, fields.has(kind)]));
                if (form.dataset.device)
                    await api(`/notifications/devices/${form.dataset.device}`, 'PUT', {
                        name: fields.get('name'), enabled: fields.has('enabled'), preferences,
                    });
                else
                    await api('/notifications', 'PUT', { preferences });
                flash('通知設定を保存しました');
            }
            await loadNotifications();
        }
        catch (error) {
            flash(errorMessage(error), true);
        }
        finally {
            delete form.dataset.saving;
            if (submit)
                submit.disabled = false;
        }
    });
}
function supported() {
    return isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
async function localSubscription() {
    const worker = activeWorker ?? await registration;
    return worker?.pushManager?.getSubscription().catch(() => null);
}
export async function logoutPush() {
    const subscription = await localSubscription();
    await api('/logout', 'POST', subscription ? { push_endpoint: subscription.endpoint } : {});
    await subscription?.unsubscribe().catch(() => false);
}
export function clearNotifications() {
    request++;
    settings = undefined;
    browserSubscription = undefined;
    currentId = undefined;
    settingsError = '';
}
export async function loadNotifications() {
    const seq = ++request;
    try {
        const [next, subscription] = await Promise.all([api('/notifications'), localSubscription()]);
        let endpointHash;
        if (subscription) {
            const endpoint = new URL(subscription.endpoint).href;
            const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
            endpointHash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
        }
        if (seq !== request)
            return;
        settings = next;
        browserSubscription = subscription;
        currentId = next.devices.find(device => device.endpoint_hash === endpointHash)?.id;
        settingsError = '';
    }
    catch (error) {
        if (seq !== request)
            return;
        settingsError = errorMessage(error);
    }
    renderNotifications();
}
function publicKeyBytes(key) {
    return Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), byte => byte.charCodeAt(0));
}
async function enroll(name) {
    const publicKey = settings?.public_key;
    if (!publicKey || !supported())
        throw Error('この端末では通知を登録できません');
    const worker = activeWorker;
    if (!worker?.active)
        throw Error('アプリの準備中です。少し待ってから再試行してください');
    const key = publicKeyBytes(publicKey);
    if (browserSubscription) {
        const oldKey = new Uint8Array(browserSubscription.options?.applicationServerKey ?? new ArrayBuffer(0));
        const stale = settings?.devices.some(device => device.id === currentId && device.needs_registration);
        if (stale || (oldKey.length && oldKey.some((byte, index) => byte !== key[index])))
            await browserSubscription.unsubscribe();
    }
    // With no prior subscription, call subscribe from the user gesture so Safari can prompt.
    const subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    try {
        await api('/notifications/devices', 'POST', { name, public_key: publicKey, subscription: subscription.toJSON() });
    }
    catch (error) {
        throw new Error(`通知の登録を完了できませんでした。${errorMessage(error)}`);
    }
}
function renderInstall() {
    const element = document.querySelector('#push-settings .pwa-install');
    if (!element)
        return;
    element.innerHTML = standalone() ? '<p class="muted">インストール済みのアプリで開いています。</p>'
        : installPrompt ? button('アプリをインストール', 'pwa-install', '', 'primary')
            : '<p class="muted">iPhone・iPad は Safari の共有メニューから「ホーム画面に追加」。Android はブラウザのメニューから「アプリをインストール」または「ホーム画面に追加」。</p>';
}
export function renderNotifications() {
    const element = document.querySelector('#push-settings');
    if (!element)
        return;
    const permission = supported() ? Notification.permission : 'unavailable';
    const registered = settings?.devices.find(device => device.id === currentId && !device.needs_registration);
    const enrollment = !settings?.public_key ? '<p class="muted">サーバーの Web Push が有効になると、ここで端末を登録できます。</p>'
        : permission === 'unavailable' ? '<p class="muted">通知には HTTPS と対応ブラウザが必要です。iPhone・iPad は iOS・iPadOS 16.4 以降で、ホーム画面からアプリを開いてください。</p>'
            : permission === 'denied' ? '<p class="muted">ブラウザまたは OS の設定で通知を許可してから、更新してください。</p>'
                : registered ? '<p class="muted">このブラウザは登録済みです。下の端末一覧から通知を変更できます。</p>'
                    : `<form id="push-enroll" class="inline-form"><label>この端末の名前<input name="name" maxlength="80" required placeholder="例：スマートフォン"></label><button class="primary">この端末を登録</button></form>`;
    const controls = (preferences) => Object.entries(labels).map(([kind, label]) => `<label class="check-label"><input type="checkbox" name="${kind}" ${preferences[kind] ? 'checked' : ''}>${label}</label>`).join('');
    const devices = settings?.devices.map(device => `<article class="push-device">
    <h3>${esc(device.name)}${device.id === currentId ? '（このブラウザ）' : ''}</h3>
    ${device.needs_registration ? '<p class="muted">通知鍵が変更されました。この端末で再登録してください。</p>' : ''}
    ${device.last_accepted_at ? `<p class="muted small">配信サービスの最終受理 ${esc(new Date(device.last_accepted_at).toLocaleString('ja-JP'))}</p>` : ''}
    <form data-device="${esc(device.id)}">
      <label>端末名<input name="name" maxlength="80" value="${esc(device.name)}" required></label>
      <div class="row push-controls"><label class="check-label"><input type="checkbox" name="enabled" ${device.enabled ? 'checked' : ''}>この端末の通知</label>${controls(device.preferences)}</div>
      <div class="row push-controls"><button>保存</button>
        ${device.enabled && settings?.public_key && !device.needs_registration ? button('テスト通知', 'push-test', device.id) : ''}
        ${button('登録を削除', 'push-delete', device.id, 'danger')}</div>
    </form></article>`).join('') || '<p class="muted">登録済みの通知端末はありません。</p>';
    element.innerHTML = `<h2>ホーム画面に追加</h2><div class="pwa-install"></div>
    <div class="panel-head"><h2>プッシュ通知</h2>${button('更新', 'push-refresh')}</div>
    ${settingsError ? `<p role="status">${esc(settingsError)}</p>` : ''}
    ${settings ? `${enrollment}<form class="push-global"><h3>全端末の通知種別</h3><div class="row push-controls">${controls(settings.preferences)}<button>保存</button></div></form>
    <h3>通知端末</h3><div class="push-devices">${devices}</div>` : settingsError ? '' : '<p class="muted">通知設定を読み込み中…</p>'}`;
    renderInstall();
}
