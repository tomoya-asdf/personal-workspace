const DAY = 86400000, JST = 9 * 3600000;
export function occurrences(events, from, to, allDayRange) {
    const allDayFrom = allDayRange ? Date.parse(allDayRange.from) : Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
    const allDayTo = allDayRange ? Date.parse(allDayRange.to) : Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
    const result = [];
    for (const e of events) {
        if (!e.repeat_rule || e.repeat_rule === 'none') {
            result.push(e);
            continue;
        }
        const start = Date.parse(e.start_at), end = Date.parse(e.end_at), duration = end - start, offset = e.all_day ? 0 : JST;
        if (!Number.isFinite(start) || duration <= 0)
            continue;
        const fromMs = e.all_day ? allDayFrom : from.getTime(), toMs = e.all_day ? allDayTo : to.getTime();
        const origin = new Date(start + offset), lower = new Date(fromMs - duration + offset), upper = toMs + offset;
        const rule = e.repeat_rule, days = rule === 'weekly' ? 7 : 1;
        let index = rule === 'daily' || rule === 'weekly' ? Math.max(0, Math.floor((lower.getTime() - origin.getTime()) / (DAY * days))) : rule === 'monthly' ? Math.max(0, (lower.getUTCFullYear() - origin.getUTCFullYear()) * 12 + lower.getUTCMonth() - origin.getUTCMonth() - 1) : Math.max(0, lower.getUTCFullYear() - origin.getUTCFullYear() - 1);
        for (let count = 0; count < 5000; count++, index++) {
            const d = new Date(origin);
            if (rule === 'daily' || rule === 'weekly')
                d.setUTCDate(d.getUTCDate() + index * days);
            else if (rule === 'monthly') {
                d.setUTCDate(1);
                d.setUTCMonth(d.getUTCMonth() + index);
                const target = d.getUTCMonth();
                d.setUTCDate(origin.getUTCDate());
                if (d.getUTCMonth() !== target) {
                    if (d.getTime() > upper)
                        break;
                    continue;
                }
            }
            else if (rule === 'yearly') {
                d.setUTCFullYear(origin.getUTCFullYear() + index);
                if (d.getUTCMonth() !== origin.getUTCMonth()) {
                    if (d.getTime() > upper)
                        break;
                    continue;
                }
            }
            else
                break;
            if (d.getTime() >= upper)
                break;
            if (e.repeat_until && d.toISOString().slice(0, 10) > e.repeat_until)
                break;
            const s = d.getTime() - offset, finish = s + duration;
            // Date-only events are compared against the local calendar dates.
            const lo = e.all_day ? allDayFrom : from.getTime();
            const hi = e.all_day ? allDayTo : to.getTime();
            if (s < hi && finish > lo)
                result.push({ ...e, start_at: new Date(s).toISOString().slice(0, e.all_day ? 10 : 24), end_at: new Date(finish).toISOString().slice(0, e.all_day ? 10 : 24), occurrence: true });
        }
    }
    return result.sort((a, b) => a.start_at.localeCompare(b.start_at));
}
