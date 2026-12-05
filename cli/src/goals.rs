use crate::{
    boolean, choose_row, clean, input, projects, required, rows, select_index, ui, val, Api,
};
use anyhow::{Context, Result};
use serde_json::{json, Value};

const STATUSES: &[(&str, &str)] = &[("todo", "未着手"), ("doing", "進行中"), ("done", "達成")];

fn goals(state: &Value) -> Result<&[Value]> {
    state["goals"]
        .as_array()
        .map(Vec::as_slice)
        .context("目標管理に対応したサーバーが必要です")
}

fn summary(goal: &Value) -> String {
    let status = STATUSES
        .iter()
        .find(|(value, _)| *value == val(goal, "status"))
        .map_or("", |(_, label)| *label);
    let due = val(goal, "due_date");
    if due.is_empty() {
        format!("{}  {status}", clean(val(goal, "title")))
    } else {
        format!(
            "{}  {status}  期限 {}",
            clean(val(goal, "title")),
            clean(due)
        )
    }
}

fn related_projects<'a>(state: &'a Value, goal_id: &str) -> Vec<&'a Value> {
    rows(state, "projects")
        .iter()
        .filter(|project| val(project, "goal_id") == goal_id)
        .collect()
}

fn details(state: &Value, goal: &Value) -> Vec<String> {
    let mut entries = vec![summary(goal)];
    let description = val(goal, "description");
    if !description.is_empty() {
        entries.push(clean(description));
    }
    let projects = related_projects(state, val(goal, "id"));
    let ids: std::collections::HashSet<_> = projects.iter().map(|p| val(p, "id")).collect();
    let mut total = 0;
    let mut done = 0;
    for task in rows(state, "tasks")
        .iter()
        .filter(|t| ids.contains(val(t, "project_id")))
    {
        total += 1;
        done += usize::from(val(task, "status") == "done");
    }
    if total > 0 {
        entries.push(format!("完了タスク {done} / {total} 件"));
    }
    if projects.is_empty() {
        entries.push("関連プロジェクトはありません".into());
    } else {
        entries.push("── 関連プロジェクト ──".into());
        entries.extend(
            projects
                .iter()
                .map(|p| format!("{}  {}", clean(val(p, "name")), clean(val(p, "id")))),
        );
    }
    entries
}

pub(crate) fn print(state: &Value, id: Option<&str>) -> Result<()> {
    let list = goals(state)?;
    if let Some(id) = id {
        let goal = list
            .iter()
            .find(|g| val(g, "id") == id)
            .context("目標がありません")?;
        for line in details(state, goal) {
            println!("{line}");
        }
    } else if list.is_empty() {
        println!("目標はありません");
    } else {
        for goal in list {
            println!("{}  {}", summary(goal), clean(val(goal, "id")));
        }
    }
    Ok(())
}

pub(crate) fn select(state: &Value, current: &str) -> Result<Value> {
    let list = rows(state, "goals");
    if list.is_empty() {
        return Ok(Value::Null);
    }
    let labels: Vec<_> = std::iter::once("未所属".into())
        .chain(list.iter().map(|goal| clean(val(goal, "title"))))
        .collect();
    let selected = list
        .iter()
        .position(|goal| val(goal, "id") == current)
        .map_or(0, |i| i + 1);
    let index = select_index("上位目標", &labels, selected)?.ok_or(ui::BackToMenu)?;
    Ok(index
        .checked_sub(1)
        .map_or(Value::Null, |i| json!(val(&list[i], "id"))))
}

fn form(goal: &Value) -> Result<Value> {
    let title = required("目標名", val(goal, "title"))?;
    let description = input("説明", val(goal, "description"))?;
    let due_date = input("期限 YYYY-MM-DD（空欄は期限なし）", val(goal, "due_date"))?;
    let labels: Vec<_> = STATUSES.iter().map(|(_, label)| (*label).into()).collect();
    let current = STATUSES
        .iter()
        .position(|(value, _)| *value == val(goal, "status"))
        .unwrap_or(0);
    let status = select_index("状態", &labels, current)?.ok_or(ui::BackToMenu)?;
    Ok(
        json!({"title":title,"description":description,"due_date":due_date,"status":STATUSES[status].0}),
    )
}

pub(crate) fn show(api: &Api, goal_id: &str) -> Result<()> {
    let items = [
        (
            "関連プロジェクトを開く",
            "タスク・予定・ノート・集中タイマー",
        ),
        (
            "関連プロジェクトを追加",
            "この目標に所属するプロジェクトを作成",
        ),
        ("戻る", ""),
    ];
    loop {
        let state = api.state()?;
        let goal = goals(&state)?
            .iter()
            .find(|g| val(g, "id") == goal_id)
            .context("目標がありません")?;
        match ui::page(
            "目標の詳細",
            &items,
            0,
            &details(&state, goal),
            Some(&api.notices),
        )? {
            Some(0) => {
                let projects = related_projects(&state, goal_id);
                if projects.is_empty() {
                    crate::pick("関連プロジェクトはありません", &["戻る"])?;
                    continue;
                }
                let labels: Vec<_> = projects.iter().map(|p| clean(val(p, "name"))).collect();
                if let Some(index) = select_index("関連プロジェクト", &labels, 0)? {
                    projects::show(api, &state, projects[index])?;
                }
            }
            Some(1) => projects::create_for_goal(api, goal_id)?,
            _ => return Ok(()),
        }
    }
}

pub(crate) fn menu(api: &Api) -> Result<()> {
    let items = [
        ("詳細", "進捗と関連プロジェクト"),
        ("新規作成", "目標を登録"),
        ("編集", "目標の期限・状態を変更"),
        ("削除", "関連プロジェクトの所属を解除"),
        ("メニューに戻る", ""),
    ];
    loop {
        let state = api.state()?;
        let goals = goals(&state)?;
        let list = crate::list_entries(&state, "goals", summary);
        match ui::page("目標", &items, 0, &list, Some(&api.notices))? {
            Some(0) => {
                if let Some(goal) = choose_row("目標", goals)? {
                    show(api, val(goal, "id"))?;
                }
            }
            Some(1) => {
                api.post("goals", form(&Value::Null)?)?;
            }
            Some(2) => {
                if let Some(goal) = choose_row("編集する目標", goals)? {
                    api.put(&format!("goals/{}", val(goal, "id")), form(goal)?)?;
                }
            }
            Some(3) => {
                if let Some(goal) = choose_row("削除する目標", goals)? {
                    if boolean("目標を削除しますか？ プロジェクトは未所属になります", false)?
                    {
                        api.delete(&format!("goals/{}", val(goal, "id")))?;
                    }
                }
            }
            _ => return Ok(()),
        }
    }
}
