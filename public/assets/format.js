export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromDay = (s) => new Date(s + 'T00:00:00');
export const today = () => day(new Date());
export const localTime = (s) => new Date(s).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
export const localInput = (d) => day(d) + 'T' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
export const dateLabel = (s) => s ? new Date(s).toLocaleDateString('ja-JP') : '—';
export const empty = (s) => `<div class="empty">${s}</div>`;
export const button = (title, act, id = '', cls = 'secondary') => `<button type="button" class="${cls}" data-act="${act}" data-id="${esc(id)}">${title}</button>`;
