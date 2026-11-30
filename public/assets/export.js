export function download(filename, content, type) { const u = URL.createObjectURL(new Blob([content], { type })); const a = document.createElement('a'); a.href = u; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
function icsText(s) { return s.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,'); }
export function exportIcs(events) { const dt = (v) => v.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'); const jst = (s) => new Date(Date.parse(s) + 9 * 3600000).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, ''); const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Personal Workspace//JA', 'CALSCALE:GREGORIAN', 'BEGIN:VTIMEZONE', 'TZID:Asia/Tokyo', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:JST', 'END:STANDARD', 'END:VTIMEZONE']; for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.id}@personal-workspace`, `DTSTAMP:${dt(new Date().toISOString())}`, `SUMMARY:${icsText(e.title)}`, ...(e.category ? [`CATEGORIES:${icsText(e.category)}`] : []), `DESCRIPTION:${icsText(e.description || '')}`, e.all_day ? `DTSTART;VALUE=DATE:${e.start_at.replace(/-/g, '')}` : `DTSTART;TZID=Asia/Tokyo:${jst(e.start_at)}`, e.all_day ? `DTEND;VALUE=DATE:${e.end_at.replace(/-/g, '')}` : `DTEND;TZID=Asia/Tokyo:${jst(e.end_at)}`, ...(e.repeat_rule && e.repeat_rule !== 'none' ? [`RRULE:FREQ=${e.repeat_rule.toUpperCase()}${e.repeat_until ? ';UNTIL=' + (e.all_day ? e.repeat_until.replace(/-/g, '') : dt(new Date(e.repeat_until + 'T23:59:59+09:00').toISOString())) : ''}`] : []), 'END:VEVENT');
} lines.push('END:VCALENDAR'); const fold = (line) => { let out = '', len = 0; for (const c of line) {
    const n = new TextEncoder().encode(c).length;
    if (len + n > 75) {
        out += '\r\n ';
        len = 1;
    }
    out += c;
    len += n;
} return out; }; download('calendar.ics', lines.map(fold).join('\r\n') + '\r\n', 'text/calendar;charset=utf-8'); }
