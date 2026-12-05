use crate::{boolean, clean, input, required, rows, select_index, ui, val, Api};
use anyhow::{bail, Context, Result};
use chrono::NaiveDate;
use serde_json::{json, Value};

#[derive(Clone, Copy, clap::ValueEnum)]
pub(crate) enum Period {
    Week,
    Month,
}

impl Period {
    fn as_str(self) -> &'static str {
        match self {
            Self::Week => "week",
            Self::Month => "month",
        }
    }
}

pub(crate) fn select(state: &Value, current: &str) -> Result<Value> {
    let projects = rows(state, "projects");
    if projects.is_empty() {
        return Ok(if current.is_empty() {
            Value::Null
        } else {
            json!(current)
        });
    }
    let labels: Vec<_> = std::iter::once("未所属".into())
        .chain(projects.iter().map(|project| clean(val(project, "name"))))
        .collect();
    let selected = projects
        .iter()
        .position(|project| val(project, "id") == current)
        .map_or(0, |index| index + 1);
    let index = select_index("プロジェクト", &labels, selected)?.unwrap_or(selected);
    Ok(index
        .checked_sub(1)
        .map(|index| json!(val(&projects[index], "id")))
        .unwrap_or(Value::Null))
}

pub(crate) fn label(state: &Value, record: &Value) -> Option<String> {
    let id = val(record, "project_id");
    rows(state, "projects")
        .iter()
        .find(|project| val(project, "id") == id)
        .map(|project| clean(val(project, "name")))
}

fn project_entries(project: &Value, state: &Value) -> Vec<String> {
    let mut entries = Vec::new();
    if let Some(goal) = rows(state, "goals")
        .iter()
        .find(|goal| val(goal, "id") == val(project, "goal_id"))
    {
        entries.push(format!("上位目標  {}", clean(val(goal, "title"))));
    }
    if let Some(description) = project["description"].as_str().filter(|s| !s.is_empty()) {
        entries.push(clean(description));
    }
    let id = val(project, "id");
    for (key, kind) in [("tasks", "タスク"), ("events", "予定"), ("notes", "ノート")] {
        let mut matches = rows(state, key)
            .iter()
            .filter(|row| val(row, "project_id") == id)
            .peekable();
        if matches.peek().is_none() {
            continue;
        }
        entries.push(format!("── {kind} ──"));
        for row in matches {
            let title = clean(val(row, "title"));
            let detail = match key {
                "tasks" => format!(
                    "{}%  予定 {}分",
                    row["progress"].as_u64().unwrap_or_default(),
                    row["estimate_minutes"].as_u64().unwrap_or_default()
                ),
                "events" => {
                    crate::display_date(val(row, "start_at"), crate::enabled(row, "all_day"))
                }
                _ => clean(val(row, "folder")),
            };
            entries.push(format!("{title}  {detail}"));
        }
    }
    let history = rows(state, "history")
        .iter()
        .filter(|row| val(row, "project_id") == id && val(row, "kind") == "focus")
        .take(10);
    for session in history {
        let seconds = session["elapsed_seconds"].as_u64().unwrap_or_default();
        entries.push(format!(
            "作業  {}  {}分{}秒  {}",
            crate::display_date(val(session, "ended_at"), false),
            seconds / 60,
            seconds % 60,
            clean(val(session, "task_title"))
        ));
    }
    if entries.is_empty() {
        entries.push("関連データはありません".into());
    }
    entries
}

pub(crate) fn print(state: &Value, id: Option<&str>) -> Result<()> {
    if !state["projects"].is_array() {
        bail!("プロジェクト管理にはサーバー v0.2.4 以降が必要です");
    }
    let projects = rows(state, "projects");
    if let Some(id) = id {
        let project = projects
            .iter()
            .find(|project| val(project, "id") == id)
            .context("プロジェクトがありません")?;
        println!("{}", clean(val(project, "name")));
        for entry in project_entries(project, state) {
            println!("{entry}");
        }
    } else if projects.is_empty() {
        println!("プロジェクトはありません");
    } else {
        for project in projects {
            println!(
                "{}  {}",
                clean(val(project, "name")),
                clean(val(project, "id"))
            );
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_details_use_links_and_show_focus_history() {
        let state = json!({
            "projects": [{"id":"p","name":"案件"}],
            "tasks": [
                {"id":"a","title":"関連タスク","project_id":"p","progress":50,"estimate_minutes":30},
                {"id":"b","title":"別案件のタスク","project_id":"other"},
            ],
            "events": [{"title":"関連予定","project_id":"p","all_day":1,"start_at":"2026-12-02"}],
            "notes": [{"title":"関連ノート","project_id":"p"}],
            "history":[
                {"task_title":"実作業","project_id":"p","kind":"focus","elapsed_seconds":125,"ended_at":"2026-12-02T12:00:00Z"},
                {"task_title":"休憩","project_id":"p","kind":"break","elapsed_seconds":60},
            ],
        });
        let result = project_entries(&state["projects"][0], &state).join("\n");
        for expected in [
            "関連タスク  50%  予定 30分",
            "関連予定",
            "関連ノート",
            "2分5秒  実作業",
        ] {
            assert!(result.contains(expected), "{expected}");
        }
        assert!(!result.contains("別案件のタスク"));
        assert!(!result.contains("休憩"));
    }
}

fn report_entries(api: &Api, period: Period, date: Option<&str>) -> Result<Vec<String>> {
    let mut endpoint = format!("effort?period={}", period.as_str());
    if let Some(date) = date.filter(|value| !value.is_empty()) {
        let date = NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .context("基準日は YYYY-MM-DD を指定してください")?;
        endpoint.push_str(&format!("&date={date}"));
    }
    let report = api.get(&endpoint)?;
    let mut output = vec![format!(
        "{} 〜 {}（終了日を含まない・日本時間）",
        clean(val(&report, "start_date")),
        clean(val(&report, "end_date"))
    )];
    for row in rows(&report, "rows") {
        let planned = row["planned_minutes"].as_f64().unwrap_or_default() / 60.0;
        let actual = row["actual_seconds"].as_f64().unwrap_or_default() / 3600.0;
        output.push(format!(
            "{}  予定 {planned:.2}h  実績 {actual:.2}h  差 {:+.2}h  完了 {}件",
            clean(row["project_name"].as_str().unwrap_or("未所属")),
            actual - planned,
            row["completed_tasks"].as_u64().unwrap_or_default()
        ));
    }
    Ok(output)
}

pub(crate) fn print_effort(api: &Api, period: Period, date: Option<&str>) -> Result<()> {
    for entry in report_entries(api, period, date)? {
        println!("{entry}");
    }
    Ok(())
}

fn form(project: &Value) -> Result<Value> {
    let name = required("プロジェクト名", val(project, "name"))?;
    let description = input("説明（1行）", val(project, "description"))?;
    Ok(json!({"name":name,"description":description}))
}

pub(crate) fn create_for_goal(api: &Api, goal_id: &str) -> Result<()> {
    let mut data = form(&Value::Null)?;
    data["goal_id"] = json!(goal_id);
    api.post("projects", data)?;
    Ok(())
}

pub(crate) fn show(api: &Api, state: &Value, project: &Value) -> Result<()> {
    let items = [
        ("関連ノートを閲覧", "閲覧専用画面で開く"),
        ("集中開始", "プロジェクトの集中時間を計測"),
        ("戻る", ""),
    ];
    let entries = project_entries(project, state);
    let project_id = val(project, "id");
    let notes: Vec<_> = rows(state, "notes")
        .iter()
        .filter(|note| val(note, "project_id") == project_id)
        .cloned()
        .collect();
    loop {
        match ui::page(
            &clean(val(project, "name")),
            &items,
            0,
            &entries,
            Some(&api.notices),
        )? {
            Some(0) => {
                if let Some(note) = crate::choose_row("関連ノート", &notes)? {
                    crate::view_note(api, note)?;
                }
            }
            Some(1) => {
                crate::timer::start_timer(api, None, "focus", Some(project_id))?;
                return crate::timer::run(api);
            }
            _ => return Ok(()),
        }
    }
}

fn choose(state: &Value) -> Result<Option<&Value>> {
    let projects = rows(state, "projects");
    if projects.is_empty() {
        bail!("プロジェクトがありません");
    }
    let labels: Vec<_> = projects
        .iter()
        .map(|project| clean(val(project, "name")))
        .collect();
    Ok(select_index("プロジェクト", &labels, 0)?.map(|index| &projects[index]))
}

pub(crate) fn menu(api: &Api) -> Result<()> {
    let items = [
        ("詳細", "タスク・予定・ノート・作業履歴"),
        ("新規作成", "プロジェクトを登録"),
        ("編集", "名前・説明・上位目標を変更"),
        ("集中開始", "プロジェクトの集中時間を計測"),
        ("工数レポート", "週・月単位で比較"),
        ("削除", "関連データを未所属に変更"),
        ("上位目標を開く", "関連プロジェクトと進捗を確認"),
        ("メニューに戻る", ""),
    ];
    loop {
        let state = api.state()?;
        if !state["projects"].is_array() {
            bail!("プロジェクト管理にはサーバー v0.2.4 以降が必要です");
        }
        let list = crate::list_entries(&state, "projects", |project| clean(val(project, "name")));
        match ui::page("プロジェクト", &items, 0, &list, Some(&api.notices))? {
            Some(0) => {
                if let Some(project) = choose(&state)? {
                    show(api, &state, project)?;
                }
            }
            Some(1) => {
                let mut data = form(&Value::Null)?;
                if state["goals"].is_array() {
                    data["goal_id"] = crate::goals::select(&state, "")?;
                }
                api.post("projects", data)?;
            }
            Some(2) => {
                if let Some(project) = choose(&state)? {
                    let mut data = form(project)?;
                    if state["goals"].is_array() {
                        data["goal_id"] = crate::goals::select(&state, val(project, "goal_id"))?;
                    }
                    api.put(&format!("projects/{}", val(project, "id")), data)?;
                }
            }
            Some(3) => {
                if let Some(project) = choose(&state)? {
                    crate::timer::start_timer(api, None, "focus", Some(val(project, "id")))?;
                    crate::timer::run(api)?;
                }
            }
            Some(4) => {
                let selection = select_index("集計期間", &["週".into(), "月".into()], 0)?;
                if let Some(index) = selection {
                    let date = input("基準日 YYYY-MM-DD（空欄は今日）", "")?;
                    let report = report_entries(
                        api,
                        if index == 0 {
                            Period::Week
                        } else {
                            Period::Month
                        },
                        Some(&date),
                    )?;
                    ui::page(
                        "工数レポート",
                        &[("戻る", "")],
                        0,
                        &report,
                        Some(&api.notices),
                    )?;
                }
            }
            Some(5) => {
                if let Some(project) = choose(&state)? {
                    if boolean("所属を解除してプロジェクトを削除しますか", false)?
                    {
                        api.delete(&format!("projects/{}", val(project, "id")))?;
                    }
                }
            }
            Some(6) => {
                if let Some(project) = choose(&state)? {
                    let goal_id = val(project, "goal_id");
                    if goal_id.is_empty() {
                        crate::pick("上位目標はありません", &["戻る"])?;
                    } else {
                        crate::goals::show(api, goal_id)?;
                    }
                }
            }
            _ => return Ok(()),
        }
    }
}
