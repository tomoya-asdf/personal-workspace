use super::{boolean, clean, input, projects, ui, val, Api, ApiStatus};
use anyhow::{Context, Result};
use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};
use std::time::Instant;
use ui::{PageChoice, PageUpdate};

#[derive(Clone)]
pub(crate) struct Snapshot {
    timer: Value,
    recorded: Option<u64>,
    server_time: DateTime<FixedOffset>,
    observed: Instant,
}

impl Snapshot {
    pub(crate) fn from_state(state: &Value) -> Option<Self> {
        Some(Self {
            timer: state.get("timer")?.clone(),
            recorded: state["recorded_focus_seconds"].as_u64(),
            server_time: DateTime::parse_from_rfc3339(val(state, "server_now")).ok()?,
            observed: Instant::now(),
        })
    }

    fn same_phase(&self, other: &Self) -> bool {
        ["id", "status", "revision"]
            .iter()
            .all(|key| self.timer[*key] == other.timer[*key])
    }

    pub(crate) fn remaining_at(&self, now: Instant) -> u64 {
        let remaining = self.timer["remaining_seconds"].as_u64().unwrap_or_default();
        if val(&self.timer, "status") != "running" {
            return remaining;
        }
        let since_observed = now.saturating_duration_since(self.observed);
        let Ok(start) = DateTime::parse_from_rfc3339(val(&self.timer, "segment_started_at")) else {
            return remaining.saturating_sub(since_observed.as_secs());
        };
        let duration = self.timer["duration_seconds"].as_u64().unwrap_or(remaining) * 1000;
        let stored = self.timer["elapsed_milliseconds"]
            .as_u64()
            .unwrap_or_else(|| self.timer["elapsed_seconds"].as_u64().unwrap_or_default() * 1000);
        let running = self
            .server_time
            .signed_duration_since(start)
            .num_milliseconds()
            .max(0) as u64;
        let spent = stored
            .saturating_add(running)
            .saturating_add(since_observed.as_millis() as u64);
        duration.saturating_sub(spent).div_ceil(1000)
    }

    pub(crate) fn segment(&self) -> Option<(&str, &str)> {
        if val(&self.timer, "status") != "running" {
            return None;
        }
        Some((
            self.timer["id"].as_str()?,
            self.timer["segment_started_at"].as_str()?,
        ))
    }

    pub(crate) fn just_started(&self) -> bool {
        self.segment().is_some_and(|(_, start)| {
            self.timer["elapsed_seconds"].as_u64().unwrap_or(0) == 0
                && self.timer["elapsed_milliseconds"].as_u64().unwrap_or(0) == 0
                && DateTime::parse_from_rfc3339(start).is_ok_and(|start| {
                    let age = (self.server_time - start).num_milliseconds();
                    (0..=20_000).contains(&age)
                })
        })
    }
}

pub(crate) fn start_timer(
    api: &Api,
    task: Option<&str>,
    kind: &str,
    project: Option<&str>,
) -> Result<()> {
    let default = if kind == "focus" { "25" } else { "5" };
    let minutes = input("分", default)?.parse::<u32>()?;
    let t = api.post(
        "timer/start",
        json!({"minutes":minutes,"task_id":task,"kind":kind,"project_id":project}),
    )?;
    println!("タイマー開始: {}分 ({})", minutes, clean(val(&t, "id")));
    Ok(())
}
pub(crate) fn start_pomodoro(
    api: &Api,
    task: Option<&str>,
    project: Option<&str>,
    prefs: &Value,
) -> Result<()> {
    let minutes = timer_minutes(prefs, "focus_minutes", "集中の分数", 25)?;
    let break_minutes = timer_minutes(prefs, "short_break_minutes", "短休憩の分数", 5)?;
    api.post(
        "timer/start",
        json!({"mode":"pomodoro","minutes":minutes,"break_minutes":break_minutes,
            "task_id":task,"project_id":project}),
    )?;
    Ok(())
}

fn timer_minutes(prefs: &Value, key: &str, prompt: &str, fallback: u64) -> Result<u32> {
    let value = prefs[key].as_u64().unwrap_or(fallback).to_string();
    Ok(input(prompt, &value)?.parse()?)
}

fn configure_timer(api: &Api, prefs: &Value) -> Result<()> {
    let focus = timer_minutes(prefs, "focus_minutes", "集中の分数", 25)?;
    let short_break = timer_minutes(prefs, "short_break_minutes", "短休憩の分数", 5)?;
    let long_break = timer_minutes(prefs, "long_break_minutes", "長休憩の分数", 15)?;
    let auto_break = boolean(
        "休憩を自動開始しますか",
        prefs["auto_start_break"].as_bool().unwrap_or(true),
    )?;
    let auto_focus = boolean(
        "集中を自動開始しますか",
        prefs["auto_start_focus"].as_bool().unwrap_or(false),
    )?;
    api.put("timer/preferences", json!({"focus_minutes":focus,"short_break_minutes":short_break,
        "long_break_minutes":long_break,"auto_start_break":auto_break,"auto_start_focus":auto_focus}))?;
    Ok(())
}

fn phase_name(phase: &str) -> &str {
    match phase {
        "focus" => "集中",
        "short-break" => "短休憩",
        "long-break" => "長休憩",
        "single-break" | "break" => "休憩",
        _ => "サイクル終了",
    }
}

fn timer_clock(seconds: u64) -> String {
    format!("{:02}:{:02}", seconds / 60, seconds % 60)
}

fn timer_action(api: &Api, timer: &Value, action: &str) -> Result<()> {
    let result = api.post(
        "timer/action",
        json!({"id":timer["id"],"revision":timer["revision"],"action":action}),
    );
    match result {
        Err(error)
            if error
                .downcast_ref::<ApiStatus>()
                .is_some_and(|status| status.0 == reqwest::StatusCode::CONFLICT) =>
        {
            api.notices
                .show("タイマーの最新の状態を取得しました".into());
            Ok(())
        }
        _ => result.map(|_| ()),
    }
}

pub(crate) fn run(api: &Api) -> Result<()> {
    loop {
        let s = api.state()?;
        let snapshot = Snapshot::from_state(&s).context("タイマーの状態を読み込めません")?;
        let t = &snapshot.timer;
        if t.is_null() {
            let items = [
                ("ポモドーロ開始", "集中4回と休憩"),
                ("単発の集中", "既定 25分"),
                ("単発の休憩", "既定 5分"),
                ("ポモドーロ設定", "集中・短休憩・長休憩と自動開始"),
                ("メニューに戻る", ""),
            ];
            match timer_page(api, &s, &snapshot, &items)? {
                PageChoice::Selected(0) => {
                    let project = projects::select(&s, "")?;
                    start_pomodoro(api, None, project.as_str(), &s["timer_preferences"])?;
                }
                PageChoice::Selected(1) => {
                    let project = projects::select(&s, "")?;
                    start_timer(api, None, "focus", project.as_str())?;
                }
                PageChoice::Selected(2) => start_timer(api, None, "break", None)?,
                PageChoice::Selected(3) => configure_timer(api, &s["timer_preferences"])?,
                PageChoice::Reload => continue,
                _ => return Ok(()),
            }
        } else {
            let paused = val(t, "status") == "paused";
            let waiting = t["awaiting_start"].as_u64() == Some(1);
            let (label, action) = if waiting {
                ("開始", "start")
            } else if paused {
                ("再開", "resume")
            } else {
                ("一時停止", "pause")
            };
            let items = [
                (label, ""),
                ("途中終了", "タイマーを終了"),
                ("スキップ", "次のフェーズへ"),
                ("リセット", "現在のフェーズを開始待ちに戻す"),
                ("更新", "残り時間を取得"),
                ("メニューに戻る", ""),
            ];
            match timer_page(api, &s, &snapshot, &items)? {
                PageChoice::Selected(0) => timer_action(api, t, action)?,
                PageChoice::Selected(1) => timer_action(api, t, "stop")?,
                PageChoice::Selected(2) => timer_action(api, t, "skip")?,
                PageChoice::Selected(3) => timer_action(api, t, "reset")?,
                PageChoice::Selected(4) | PageChoice::Reload => continue,
                _ => return Ok(()),
            }
        }
    }
}

fn timer_page(
    api: &Api,
    state: &Value,
    initial: &Snapshot,
    items: &[ui::Item<'_>],
) -> Result<PageChoice> {
    let mut displayed = initial.clone();
    let (detail, entries) = timer_content(state, initial);
    let mut last = (detail.clone(), entries.clone());
    ui::live_page(&detail, items, &entries, &api.notices, &mut || {
        {
            let watch = api.timer_watch.lock().unwrap();
            if let Some(latest) = watch
                .as_ref()
                .filter(|latest| latest.server_time > displayed.server_time)
            {
                if !initial.same_phase(latest) {
                    return PageUpdate::Reload;
                }
                displayed = latest.clone();
            }
        }
        let next = timer_content(state, &displayed);
        if next == last {
            return PageUpdate::Unchanged;
        }
        last = next.clone();
        PageUpdate::Redraw(next.0, next.1)
    })
}

fn timer_content(state: &Value, snapshot: &Snapshot) -> (String, Vec<String>) {
    let t = &snapshot.timer;
    let recorded = snapshot
        .recorded
        .or_else(|| state["recorded_focus_seconds"].as_u64())
        .unwrap_or_default();
    if t.is_null() {
        return (
            format!(
                "集中タイマー / 待機中 / 累計集中時間 {}",
                timer_clock(recorded)
            ),
            Vec::new(),
        );
    }
    let remaining = snapshot.remaining_at(Instant::now());
    let phase = t["phase"].as_str().unwrap_or_else(|| val(t, "kind"));
    let duration = t["duration_seconds"].as_u64().unwrap_or_default();
    let spent = duration.saturating_sub(remaining);
    let focus = if val(t, "kind") == "focus" { spent } else { 0 };
    let mode = match (t["cycle_round"].as_u64(), t["cycle_rounds"].as_u64()) {
        (Some(round), Some(total)) => format!("ポモドーロ {round}/{total}"),
        _ => "単発タイマー".into(),
    };
    let status = if t["awaiting_start"].as_u64() == Some(1) {
        "開始待ち"
    } else if val(t, "status") == "paused" {
        "一時停止"
    } else if remaining == 0 {
        "終了確認待ち"
    } else {
        "実行中"
    };
    let detail = format!(
        "{mode} / {} / {status} / {}",
        phase_name(phase),
        timer_clock(remaining)
    );
    let mut entries = vec![format!(
        "進捗 {} / {} ・ 累計集中時間 {}",
        timer_clock(spent),
        timer_clock(duration),
        timer_clock(recorded + focus)
    )];
    if let Some(total) = t["cycle_rounds"].as_u64() {
        let completed = t["completed_focus_rounds"].as_u64().unwrap_or_default();
        let prior = t["prior_focus_seconds"].as_u64().unwrap_or_default();
        entries.push(format!(
            "集中完了 {completed}/{total} ・ 次 {} ・ サイクルの集中時間 {}",
            phase_name(val(t, "next_phase")),
            timer_clock(prior + focus)
        ));
    }
    let title = clean(val(t, "task_title"));
    let project = projects::label(state, t).map_or_else(String::new, |name| format!("  {name}"));
    if !title.is_empty() || !project.is_empty() {
        entries.push(format!("{title}{project}"));
    }
    (detail, entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn counts_down_from_the_servers_clock_but_never_advances_a_phase_locally() {
        let state = json!({"server_now":"2026-12-03T01:00:01.250Z","timer":{
            "id":"first","revision":1,"status":"running","duration_seconds":60,"remaining_seconds":59,
            "elapsed_milliseconds":500,"segment_started_at":"2026-12-03T01:00:00Z"
        }});
        let running = Snapshot::from_state(&state).unwrap();
        assert_eq!(
            running.remaining_at(running.observed + Duration::from_millis(250)),
            58
        );
        assert_eq!(
            running.remaining_at(running.observed + Duration::from_secs(100)),
            0
        );
        let mut paused = running.clone();
        paused.timer["status"] = json!("paused");
        assert_eq!(
            paused.remaining_at(paused.observed + Duration::from_secs(100)),
            59
        );
        assert!(!running.same_phase(&paused));
    }
}
