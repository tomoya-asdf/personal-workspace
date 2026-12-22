use super::{clean, enabled, jst, rows, timer_audio, unauthorized, val, Api};
use anyhow::Result;
use chrono::{DateTime, Datelike, Duration, Months, NaiveDate, TimeZone, Utc};
use serde_json::Value;
use std::{
    collections::HashSet,
    sync::{mpsc, Arc},
    thread,
    time::{Duration as Wait, Instant},
};

fn notify(api: &Api, title: &str, body: &str, silent: bool) {
    api.notices
        .show(format!("{}  {}", clean(title), clean(body)));
    let _ = show_desktop_notification(title, body, silent);
}
pub(crate) fn desktop_notification(title: &str, body: &str) -> Result<()> {
    show_desktop_notification(title, body, false)
}

fn show_desktop_notification(_title: &str, _body: &str, _silent: bool) -> Result<()> {
    #[cfg(windows)]
    {
        use tauri_winrt_notification::Toast;
        let toast = Toast::new(Toast::POWERSHELL_APP_ID)
            .title(&clean(_title))
            .text1(&clean(_body));
        let toast = if _silent { toast.sound(None) } else { toast };
        toast
            .show()
            .map_err(|e| anyhow::anyhow!("Windows通知失敗: {e:?}"))?;
    }
    Ok(())
}

fn next_occurrences(e: &Value, now: DateTime<Utc>) -> Vec<DateTime<Utc>> {
    let lead = match e.get("reminder_minutes") {
        None => 5,
        Some(value) => match value.as_i64() {
            Some(minutes @ 0..=10080) => minutes,
            _ => return vec![],
        },
    };
    let origin = if enabled(e, "all_day") {
        if e.get("reminder_minutes").is_none() {
            return vec![];
        }
        NaiveDate::parse_from_str(val(e, "start_at"), "%Y-%m-%d")
            .ok()
            .and_then(|date| date.and_hms_opt(0, 0, 0))
            .and_then(|date| jst().from_local_datetime(&date).single())
    } else {
        DateTime::parse_from_rfc3339(val(e, "start_at"))
            .ok()
            .map(|date| date.with_timezone(&jst()))
    };
    let Some(origin) = origin else {
        return vec![];
    };
    let upper = now + Duration::minutes(lead);
    let lower = if e.get("reminder_minutes").is_some() {
        upper - Duration::minutes(5)
    } else {
        now
    };
    let current = lower.with_timezone(&jst());
    let rule = val(e, "repeat_rule");
    let diff = (current.date_naive() - origin.date_naive())
        .num_days()
        .max(0);
    let md = ((current.year() - origin.year()) * 12 + current.month() as i32
        - origin.month() as i32)
        .max(0) as u32;
    let start = match rule {
        "daily" => diff as u32,
        "weekly" => (diff / 7) as u32,
        "monthly" => md,
        "yearly" => md / 12,
        _ => 0,
    };
    let count = if rule == "none" || rule.is_empty() {
        1
    } else {
        3
    };
    let mut out = vec![];
    for i in start..start + count {
        let d = match rule {
            "daily" => origin.checked_add_signed(Duration::days(i as i64)),
            "weekly" => origin.checked_add_signed(Duration::days(i as i64 * 7)),
            "monthly" => origin
                .checked_add_months(Months::new(i))
                .filter(|d| d.day() == origin.day()),
            "yearly" => origin
                .checked_add_months(Months::new(i * 12))
                .filter(|d| d.day() == origin.day()),
            _ => Some(origin),
        };
        if let Some(d) = d {
            let until = val(e, "repeat_until");
            if !until.is_empty() && d.format("%Y-%m-%d").to_string().as_str() > until {
                continue;
            }
            let t = d.with_timezone(&Utc);
            if t >= lower && t <= upper {
                out.push(t);
            }
        }
    }
    out
}
pub(crate) enum WatchSignal {
    Refresh,
    Stop,
}

pub(crate) struct WatchWorker {
    signal: mpsc::Sender<WatchSignal>,
    thread: Option<thread::JoinHandle<()>>,
}

impl WatchWorker {
    pub(crate) fn start(api: Arc<Api>) -> Self {
        let (signal, receiver) = mpsc::channel();
        *api.watch_signal.lock().unwrap() = Some(signal.clone());
        let thread = thread::spawn(move || {
            let (audio, updates) = mpsc::channel();
            thread::scope(|scope| {
                scope.spawn(|| timer_audio::run(updates, &api.notices));
                watch(&api, receiver, audio);
            });
        });
        Self {
            signal,
            thread: Some(thread),
        }
    }
}

impl Drop for WatchWorker {
    fn drop(&mut self) {
        let _ = self.signal.send(WatchSignal::Stop);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn watch(api: &Api, signal: mpsc::Receiver<WatchSignal>, audio: mpsc::Sender<timer_audio::Update>) {
    let since = Utc::now() - Duration::seconds(10);
    let mut seen = HashSet::<String>::new();
    let mut disconnected = false;
    loop {
        let mut delay = Wait::from_secs(5);
        match api.get("watch") {
            Ok(s) => {
                let snapshot = crate::timer::Snapshot::from_state(&s);
                if let Some(snapshot) = &snapshot {
                    *api.timer_watch.lock().unwrap() = Some(snapshot.clone());
                    if snapshot.segment().is_some() {
                        delay = Wait::from_secs(snapshot.remaining_at(Instant::now()).clamp(1, 5));
                    }
                }
                if disconnected {
                    api.notices.show("通知の接続が復旧しました".into());
                    disconnected = false;
                }
                let now = DateTime::parse_from_rfc3339(val(&s, "server_now"))
                    .map(|d| d.with_timezone(&Utc))
                    .unwrap_or_else(|_| Utc::now());
                let today = now.with_timezone(&jst()).format("%Y-%m-%d").to_string();
                let mut completion = None;
                for h in rows(&s, "history") {
                    if val(h, "status") == "completed"
                        && DateTime::parse_from_rfc3339(val(h, "ended_at"))
                            .map(|d| {
                                let ended = d.with_timezone(&Utc);
                                ended >= since && ended >= now - Duration::minutes(5)
                            })
                            .unwrap_or(false)
                        && seen.insert(format!("timer:{}", val(h, "id")))
                    {
                        let last_focus = h["cycle_round"].as_u64().is_some()
                            && h["cycle_round"] == h["cycle_rounds"];
                        let title = match (val(h, "kind"), last_focus) {
                            ("break", _) => "休憩終了",
                            (_, true) => "ポモドーロ完了",
                            _ => "集中終了",
                        };
                        let phase = match (val(h, "kind"), val(h, "break_type")) {
                            ("break", "long") => "long",
                            ("break", _) => "short",
                            _ => "focus",
                        };
                        if completion.is_none()
                            && matches!(val(&s["timer_sounds"], phase), "bell" | "chime")
                            && DateTime::parse_from_rfc3339(val(h, "ended_at")).is_ok_and(|ended| {
                                (0..=20_000)
                                    .contains(&(now.timestamp_millis() - ended.timestamp_millis()))
                            })
                        {
                            completion = Some(phase);
                        }
                        notify(
                            api,
                            title,
                            if val(h, "task_title").is_empty() {
                                "タイマーが完了しました"
                            } else {
                                val(h, "task_title")
                            },
                            true,
                        );
                    }
                }
                if let Some(snapshot) = snapshot {
                    let _ = audio.send(timer_audio::Update {
                        snapshot,
                        preferences: s["timer_sounds"].clone(),
                        completion,
                    });
                }
                for t in rows(&s, "tasks") {
                    let due = val(t, "due_date");
                    if val(t, "status") != "done"
                        && !due.is_empty()
                        && due <= today.as_str()
                        && seen.insert(format!("task:{}:{today}", val(t, "id")))
                    {
                        notify(api, "タスク期限", val(t, "title"), false);
                    }
                }
                for e in rows(&s, "events") {
                    for at in next_occurrences(e, now) {
                        if seen.insert(format!("event:{}:{}", val(e, "id"), at.timestamp())) {
                            notify(api, "予定通知", val(e, "title"), false);
                        }
                    }
                }
            }
            Err(e) if unauthorized(&e) => {
                api.notices
                    .show("ログインが切れました。再ログインしてください".into());
                break;
            }
            Err(_) if !disconnected => {
                api.notices
                    .show("通知の接続が切れました。自動で再接続します".into());
                disconnected = true;
            }
            Err(_) => {}
        }
        match signal.recv_timeout(delay) {
            Ok(WatchSignal::Refresh) | Err(mpsc::RecvTimeoutError::Timeout) => {}
            Ok(WatchSignal::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn repeated_jst_event() {
        let now = DateTime::parse_from_rfc3339("2026-12-31T15:26:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let e = json!({"start_at":"2026-11-30T15:30:00Z","all_day":0,"repeat_rule":"monthly","repeat_until":"2027-01-01"});
        assert_eq!(next_occurrences(&e, now).len(), 1);
    }
    #[test]
    fn no_ended_series_notification() {
        let now = DateTime::parse_from_rfc3339("2026-12-31T15:26:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let e = json!({"start_at":"2026-11-30T15:30:00Z","all_day":0,"repeat_rule":"monthly","repeat_until":"2026-12-31"});
        assert!(next_occurrences(&e, now).is_empty());
    }
}
