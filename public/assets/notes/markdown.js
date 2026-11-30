import { esc } from '../format.js';
import { vendor } from '../enhancements.js';
function inlineMd(s) { return esc(s).replace(/(!?)\[([^\]]*)\]\((\/api\/attachments\/[a-f0-9-]+(?:\?download=1)?)\)/g, (_m, img, label, url) => img ? `<img src="${url}" alt="${label}">` : `<a href="${url}">${label}</a>`).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>'); }
export function markdown(md) { if (vendor)
    return vendor.renderMarkdown(md); let out = '', code = false, buffer = [], list = false; const close = () => { if (list) {
    out += '</ul>';
    list = false;
} }; const lines = md.split(/\r?\n/); for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) {
        if (code) {
            out += '<pre><code>' + esc(buffer.join('\n')) + '</code></pre>';
            buffer = [];
        }
        else
            close();
        code = !code;
        continue;
    }
    if (code) {
        buffer.push(line);
        continue;
    }
    if (line.includes('|') && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] || '') && (lines[i + 1] || '').includes('|')) {
        close();
        const cells = (v) => v.trim().replace(/^\||\|$/g, '').split('|').map(x => inlineMd(x.trim()));
        out += '<table><thead><tr>' + cells(line).map(x => '<th>' + x + '</th>').join('') + '</tr></thead><tbody>';
        i++;
        while (i + 1 < lines.length && lines[i + 1].includes('|') && lines[i + 1].trim()) {
            i++;
            out += '<tr>' + cells(lines[i]).map(x => '<td>' + x + '</td>').join('') + '</tr>';
        }
        out += '</tbody></table>';
        continue;
    }
    const h = line.match(/^(#{1,6})\s+(.+)/), li = line.match(/^\s*[-*]\s+(.*)/);
    if (li) {
        if (!list) {
            out += '<ul>';
            list = true;
        }
        const item = li[1].match(/^\[([ xX])\]\s+(.*)/);
        out += '<li>' + (item ? (item[1] === ' ' ? '☐ ' : '☑ ') + inlineMd(item[2]) : inlineMd(li[1])) + '</li>';
        continue;
    }
    close();
    if (h) {
        const level = Math.min(6, h[1].length);
        out += `<h${level}>${inlineMd(h[2])}</h${level}>`;
    }
    else if (/^>\s?/.test(line))
        out += '<blockquote>' + inlineMd(line.replace(/^>\s?/, '')) + '</blockquote>';
    else if (line.trim())
        out += '<p>' + inlineMd(line) + '</p>';
} close(); if (code)
    out += '<pre><code>' + esc(buffer.join('\n')) + '</code></pre>'; return out || '<p class="muted">本文なし</p>'; }
