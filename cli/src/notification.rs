use super::{clean, enabled, jst, rows, unauthorized, val, Api};
use anyhow::Result;
use chrono::{DateTime, Datelike, Duration, Months, Utc};
use serde_json::Value;
use std::{
    collections::HashSet,
    sync::{mpsc, Arc},
    thread,
    time::Duration as Wait,
};

fn notify(api: &Api, title: &str, body: &str) {
    api.notices
        .show(format!("{}  {}", clean(title), clean(body)));
    let _ = desktop_notification(title, body);
}
pub(crate) fn desktop_notification(_title: &str, _body: &str) -> Result<()> {
    #[cfg(windows)]
    {
        use tauri_winrt_notification::Toast;
        Toast::new(Toast::POWERSHELL_APP_ID)
            .title(&clean(_title))
            .text1(&clean(_body))
            .show()
            .map_err(|e| anyhow::anyhow!("Windows通知失敗: {e:?}"))?;
    }
    Ok(())
}

fn next_occurrences(e: &Value, now: DateTime<Utc>) -> Vec<DateTime<Utc>> {
    if enabled(e, "all_day") {
        return vec![];
    }
    let Ok(origin) = DateTime::parse_from_rfc3339(val(e, "start_at")) else {
        return vec![];
    };
    let origin = origin.with_timezone(&jst());
    let current = now.with_timezone(&jst());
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
            if t >= now && t <= now + Duration::minutes(5) {
                out.push(t);
            }
        }
    }
    out
}
pub(crate) struct WatchWorker {
    stop: Option<mpsc::Sender<()>>,
    thread: Option<thread::JoinHandle<()>>,
}

impl WatchWorker {
    pub(crate) fn start(api: Arc<Api>) -> Self {
        let (stop, receiver) = mpsc::channel();
        let thread = thread::spawn(move || watch(&api, receiver));
        Self {
            stop: Some(stop),
            thread: Some(thread),
        }
    }
}

impl Drop for WatchWorker {
    fn drop(&mut self) {
        drop(self.stop.take());
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn watch(api: &Api, stop: mpsc::Receiver<()>) {
    let since = Utc::now() - Duration::seconds(10);
    let mut seen = HashSet::<String>::new();
    let mut disconnected = false;
    loop {
        if !matches!(stop.try_recv(), Err(mpsc::TryRecvError::Empty)) {
            break;
        }
        match api.get("watch") {
            Ok(s) => {
                if let Some(snapshot) = crate::timer::Snapshot::from_state(&s) {
                    *api.timer_watch.lock().unwrap() = Some(snapshot);
                }
                if disconnected {
                    api.notices.show("通知の接続が復旧しました".into());
                    disconnected = false;
                }
                let now = DateTime::parse_from_rfc3339(val(&s, "server_now"))
                    .map(|d| d.with_timezone(&Utc))
                    .unwrap_or_else(|_| Utc::now());
                let today = now.with_timezone(&jst()).format("%Y-%m-%d").to_string();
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
                        notify(
                            api,
                            title,
                            if val(h, "task_title").is_empty() {
                                "タイマーが完了しました"
                            } else {
                                val(h, "task_title")
                            },
                        );
                    }
                }
                for t in rows(&s, "tasks") {
                    let due = val(t, "due_date");
                    if val(t, "status") != "done"
                        && !due.is_empty()
                        && due <= today.as_str()
                        && seen.insert(format!("task:{}:{today}", val(t, "id")))
                    {
                        notify(api, "タスク期限", val(t, "title"));
                    }
                }
                for e in rows(&s, "events") {
                    for at in next_occurrences(e, now) {
                        if seen.insert(format!("event:{}:{}", val(e, "id"), at.timestamp())) {
                            notify(api, "5分以内の予定", val(e, "title"));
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
        if !matches!(
            stop.recv_timeout(Wait::from_secs(5)),
            Err(mpsc::RecvTimeoutError::Timeout)
        ) {
            break;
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
