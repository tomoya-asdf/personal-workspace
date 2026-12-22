import type { Queries } from '../database/connection.ts';
import type { Event } from '../shared/models.js';
import { occurrences } from '../client/recurrence.ts';
import { enqueueNotification } from './notifications.ts';
import { tokyoDate, tokyoStart, addDays, isoDay } from './planning-dates.ts';

export async function advanceCalendarReminders(db:Queries,time=Date.now()){
  const events=await db.all<Event>('SELECT * FROM events WHERE reminder_minutes IS NOT NULL');
  for(const event of events){
    const minutes=event.reminder_minutes!;
    const start=time+minutes*60_000;
    const from=new Date(start-300_000),to=new Date(start+1);
    const fromDay=tokyoDate(from.getTime()),toDay=isoDay(addDays(tokyoDate(to.getTime()),1));
    for(const instance of occurrences([event],from,to,{from:fromDay,to:toDay})){
      const occurrenceStart=instance.all_day?tokyoStart(instance.start_at):instance.start_at;
      const due=Date.parse(occurrenceStart)-minutes*60_000;
      if(due>time||due<=time-300_000)continue;
      const inserted=await db.run(`INSERT INTO calendar_reminders (event_id,occurrence_start,reminder_minutes,notified_at)
        VALUES (?,?,?,?) ON CONFLICT (event_id,occurrence_start,reminder_minutes) DO NOTHING`,
        [event.id,occurrenceStart,minutes,new Date(time).toISOString()]);
      if(inserted)await enqueueNotification(db,'calendar-reminder',`calendar:${event.id}:${occurrenceStart}:${minutes}`,due,time,undefined,
        `${event.title}（${minutes?minutes+'分前':'開始時刻'}）`);
    }
  }
}
