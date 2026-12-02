use anyhow::{anyhow, bail, Context, Result};
use chrono::{DateTime, Duration, FixedOffset, NaiveDate, NaiveDateTime, TimeZone, Utc};
use clap::{Parser, Subcommand};
use dialoguer::{theme::ColorfulTheme, Password};
use reqwest::{
    blocking::{Client, Response},
    cookie::{CookieStore, Jar},
    Method, Url,
};
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    env, fs,
    io::{self, Read, Write},
    path::Path,
    process::Command,
    sync::Arc,
    time::Duration as Wait,
};

mod browser;
mod network;
mod notification;
mod profile;
mod projects;
mod ui;
mod update;

use notification::{desktop_notification, WatchWorker};
use profile::Profile;

const DEFAULT_URL: &str = "http://127.0.0.1:8080";

#[derive(Parser)]
#[command(
    name = "workspace",
    version,
    about = "Personal Workspace 対話型クライアント"
)]
struct Args {
    /// 接続先URL。省略時は保存済みURL、WORKSPACE_URLの順で参照
    #[arg(long)]
    url: Option<String>,
    #[command(subcommand)]
    command: Option<Action>,
}
#[derive(Subcommand)]
enum Action {
    Menu,
    Tasks,
    Calendar,
    Notes,
    /// プロジェクト一覧、またはIDで指定したプロジェクトの詳細
    Projects {
        id: Option<String>,
    },
    /// プロジェクト別の予定工数と実績工数
    Effort {
        #[arg(value_enum, default_value_t = projects::Period::Week)]
        period: projects::Period,
        #[arg(long)]
        date: Option<String>,
    },
    Timer,
    View {
        id: String,
    },
    Edit {
        id: String,
    },
    TestNotification,
    /// GitHub Releases で新しいバージョンを確認
    Update,
}
#[derive(Debug)]
struct ApiStatus(reqwest::StatusCode);
impl std::fmt::Display for ApiStatus {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "HTTP {}", self.0.as_u16())
    }
}
impl std::error::Error for ApiStatus {}

fn unauthorized(error: &anyhow::Error) -> bool {
    error
        .downcast_ref::<ApiStatus>()
        .is_some_and(|status| status.0 == reqwest::StatusCode::UNAUTHORIZED)
}

struct Api {
    base: Url,
    client: Client,
    cookies: Arc<Jar>,
    origin_auth: Option<network::Credentials>,
    notices: ui::Notices,
}
impl Api {
    fn new(url: &str) -> Result<Self> {
        let mut base = Url::parse(url.trim()).context("接続先URLが無効です")?;
        if !matches!(base.scheme(), "http" | "https")
            || base.host_str().is_none()
            || !base.username().is_empty()
            || base.password().is_some()
            || base.query().is_some()
            || base.fragment().is_some()
            || base.path() != "/"
        {
            bail!("サーバーのルートURLを指定してください");
        }
        let local = matches!(base.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
        if base.scheme() == "http" && !local {
            bail!("別端末への接続はHTTPSを使用してください");
        }
        base.set_path("/");
        let cookies = Arc::new(Jar::default());
        let origin_auth = network::Credentials::for_server(&base)?;
        let client = network::client(Wait::from_secs(20))?
            .cookie_provider(cookies.clone())
            .build()?;
        Ok(Self {
            base,
            client,
            cookies,
            origin_auth,
            notices: ui::Notices::default(),
        })
    }
    fn set_session(&self, value: &str, attributes: &str) {
        self.cookies.add_cookie_str(
            &format!("ws_session={value}; Path=/{attributes}"),
            &self.base,
        );
    }
    fn session_token(&self) -> Option<String> {
        let cookies = self.cookies.cookies(&self.base)?;
        cookies.to_str().ok()?.split(';').find_map(|cookie| {
            let token = cookie.trim().strip_prefix("ws_session=")?;
            profile::valid_token(token).then(|| token.to_owned())
        })
    }
    fn endpoint(&self, path: &str) -> Result<Url> {
        Ok(self.base.join(&format!("api/{path}"))?)
    }
    fn request(&self, method: Method, url: Url) -> reqwest::blocking::RequestBuilder {
        let request = self.client.request(method, url).header("X-Workspace", "1");
        if let Some(auth) = &self.origin_auth {
            auth.apply(request)
        } else {
            request
        }
    }
    fn call(&self, method: Method, path: &str, data: Option<Value>) -> Result<Value> {
        let mut req = self.request(method, self.endpoint(path)?);
        if path == "watch" {
            req = req.timeout(Wait::from_secs(3));
        }
        if let Some(data) = data {
            req = req.json(&data);
        }
        Self::decode(network::send(req)?)
    }
    fn decode(res: Response) -> Result<Value> {
        let status = res.status();
        if status == reqwest::StatusCode::UNAUTHORIZED
            && res
                .headers()
                .contains_key(reqwest::header::WWW_AUTHENTICATE)
        {
            bail!("接続先のHTTP認証が必要です。Basic認証の場合は WORKSPACE_HTTP_ORIGIN と認証情報を確認してください (HTTP 401)");
        }
        if !status.is_success() {
            let message = res
                .json::<Value>()
                .ok()
                .and_then(|value| value["error"].as_str().map(clean))
                .unwrap_or_else(|| {
                    if status == reqwest::StatusCode::FORBIDDEN {
                        "接続が拒否されました。接続先と社内ネットワークのアクセス許可を確認してください".into()
                    } else {
                        "API エラー".into()
                    }
                });
            return Err(anyhow!(ApiStatus(status))).context(message);
        }
        res.json()
            .context("APIの応答がJSONではありません。接続先URLと認証ゲートウェイを確認してください")
    }
    fn state(&self) -> Result<Value> {
        self.call(Method::GET, "state", None)
    }
    fn get(&self, path: &str) -> Result<Value> {
        self.call(Method::GET, path, None)
    }
    fn post(&self, path: &str, data: Value) -> Result<Value> {
        self.call(Method::POST, path, Some(data))
    }
    fn put(&self, path: &str, data: Value) -> Result<Value> {
        self.call(Method::PUT, path, Some(data))
    }
    fn delete(&self, path: &str) -> Result<Value> {
        self.call(Method::DELETE, path, None)
    }
    fn logout(&self) -> Result<()> {
        self.post("logout", json!({})).map(|_| ())
    }
    fn upload(&self, nid: &str, path: &Path) -> Result<Value> {
        let filename = path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or_else(|| anyhow!("無効なファイル名"))?;
        const MAX_ATTACHMENT: u64 = 10 * 1024 * 1024;
        let metadata = fs::metadata(path)?;
        if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_ATTACHMENT {
            bail!("添付は1バイト以上10 MiB以下の通常ファイルを指定してください");
        }
        let mut data = Vec::new();
        fs::File::open(path)?
            .take(MAX_ATTACHMENT + 1)
            .read_to_end(&mut data)?;
        if data.is_empty() || data.len() as u64 > MAX_ATTACHMENT {
            bail!("添付は1バイト以上10 MiB以下です");
        }
        let mut url = self.endpoint(&format!("notes/{nid}/attachments"))?;
        url.query_pairs_mut().append_pair("filename", filename);
        let request = self
            .request(Method::POST, url)
            .header("Content-Type", "application/octet-stream")
            .body(data);
        Self::decode(network::send(request)?)
    }
}

struct Connection {
    api: Arc<Api>,
    remembered: bool,
}

fn load_setting<T>(result: Result<Option<T>>) -> Option<T> {
    result.unwrap_or_else(|err| {
        eprintln!("保存済みの設定を読み込めません: {err:#}");
        None
    })
}

fn sign_in(url: &str, profile: Option<&Profile>, interactive: bool) -> Result<Connection> {
    let api = Api::new(url)?;
    let mut remembered = false;
    let cached = profile.and_then(|p| load_setting(p.session(&api.base, Utc::now().timestamp())));
    if let Some(token) = cached {
        let secure = if api.base.scheme() == "https" {
            "; Secure"
        } else {
            ""
        };
        api.set_session(&token, secure);
        match api.get("devices") {
            Ok(_) => remembered = true,
            Err(err) if unauthorized(&err) => api.set_session("", "; Max-Age=0"),
            Err(err) => return Err(err),
        }
    }
    if !remembered {
        if interactive {
            println!("接続先 {}", api.base);
        }
        let password = Password::with_theme(&ColorfulTheme::default())
            .with_prompt("Workspace パスワード")
            .interact()?;
        api.post("login", json!({"password": password}))?;
        if api.session_token().is_none() {
            bail!("ログインセッションを取得できません。接続先URLを確認してください");
        }
    }
    let mut connection = Connection {
        api: Arc::new(api),
        remembered,
    };
    if let Some(profile) = profile.filter(|_| interactive) {
        if let Err(err) = remember_settings(&mut connection, profile) {
            if !connection.remembered {
                let _ = connection.api.logout();
            }
            return Err(err);
        }
    }
    Ok(connection)
}

fn remember_settings(connection: &mut Connection, profile: &Profile) -> Result<()> {
    let api = &connection.api;
    let stored = load_setting(profile.server());
    if stored.as_deref() != Some(api.base.as_str())
        && boolean("このURLを次回の接続先として保存しますか", true)?
    {
        if let Err(err) = profile.save_server(&api.base) {
            eprintln!("接続先を保存できません: {err:#}");
        }
    }
    if !connection.remembered {
        let question = format!(
            "この端末でログインを{}日間保持しますか",
            profile::SESSION_DAYS
        );
        if boolean(&question, false)? {
            if let Some(token) = api.session_token() {
                match profile.save_session(&api.base, &token, Utc::now().timestamp()) {
                    Ok(()) => connection.remembered = true,
                    Err(err) => eprintln!("ログインを保持できません: {err:#}"),
                }
            }
        }
    }
    Ok(())
}

fn clean(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}
fn val<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("")
}
fn rows<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v[key].as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn pick(prompt: &str, labels: &[&str]) -> Result<usize> {
    let items: Vec<_> = labels.iter().map(|&label| (label, "")).collect();
    ui::dashboard(prompt, &items, 0)?.ok_or_else(|| ui::BackToMenu.into())
}
fn input(prompt: &str, default: &str) -> Result<String> {
    ui::input(prompt, default)
}
fn prompt_url(default: &str) -> Result<String> {
    required("接続先URL", default)
}
fn select_index(prompt: &str, labels: &[String], selected: usize) -> Result<Option<usize>> {
    let items: Vec<_> = labels.iter().map(|label| (label.as_str(), "")).collect();
    ui::dashboard(prompt, &items, selected)
}

fn choose_row<'a>(prompt: &str, items: &'a [Value]) -> Result<Option<&'a Value>> {
    if items.is_empty() {
        pick("データがありません", &["戻る"])?;
        return Ok(None);
    }
    let choices: Vec<_> = items
        .iter()
        .map(|row| {
            let detail = if !val(row, "start_at").is_empty() {
                display_date(val(row, "start_at"), enabled(row, "all_day"))
            } else if row.get("folder").is_some() {
                clean(val(row, "folder"))
            } else {
                clean(val(row, "due_date"))
            };
            (clean(val(row, "title")), detail)
        })
        .collect();
    let labels: Vec<_> = choices
        .iter()
        .map(|(title, detail)| (title.as_str(), detail.as_str()))
        .collect();
    Ok(ui::dashboard(prompt, &labels, 0)?.map(|idx| &items[idx]))
}
fn required(prompt: &str, default: &str) -> Result<String> {
    let v = input(prompt, default)?;
    if v.trim().is_empty() {
        bail!("必須項目です");
    }
    Ok(v)
}
fn boolean(prompt: &str, current: bool) -> Result<bool> {
    let selection = ui::dashboard(
        prompt,
        &[("はい", ""), ("いいえ", "")],
        usize::from(!current),
    )?;
    selection
        .map(|i| i == 0)
        .ok_or_else(|| ui::BackToMenu.into())
}
fn field_choice(prompt: &str, options: &[&str], current: &str) -> Result<String> {
    let items: Vec<_> = options.iter().map(|&option| (option, "")).collect();
    let selected = options
        .iter()
        .position(|&option| option == current)
        .unwrap_or(0);
    let n = ui::dashboard(prompt, &items, selected)?.ok_or(ui::BackToMenu)?;
    Ok(options[n].to_string())
}
fn category(state: &Value, current: &str) -> Result<String> {
    let categories: BTreeSet<_> = rows(state, "tasks")
        .iter()
        .chain(rows(state, "events"))
        .map(|row| val(row, "category"))
        .filter(|name| !name.is_empty())
        .collect();
    let mut names = vec![""];
    names.extend(categories);
    let mut options: Vec<_> = names
        .iter()
        .map(|&name| {
            if name.is_empty() {
                "未分類".into()
            } else {
                clean(name)
            }
        })
        .collect();
    options.push("新しいカテゴリを入力".into());
    let default = names.iter().position(|&name| name == current).unwrap_or(0);
    let selected = select_index("カテゴリ", &options, default)?.ok_or(ui::BackToMenu)?;
    if selected == names.len() {
        Ok(required("新しいカテゴリ", "")?.trim().to_owned())
    } else {
        Ok(names[selected].to_owned())
    }
}
fn enabled(v: &Value, k: &str) -> bool {
    v[k].as_i64() == Some(1) || v[k].as_bool() == Some(true)
}
fn linked_task(state: &Value, current: &str) -> Result<Value> {
    let tasks = rows(state, "tasks");
    let mut labels = vec!["なし".to_string()];
    labels.extend(tasks.iter().map(|task| clean(val(task, "title"))));
    let default = tasks
        .iter()
        .position(|task| val(task, "id") == current)
        .map_or(0, |i| i + 1);
    let selected = select_index("関連タスク", &labels, default)?.ok_or(ui::BackToMenu)?;
    Ok(if selected == 0 {
        Value::Null
    } else {
        tasks[selected - 1]["id"].clone()
    })
}
fn category_label(row: &Value) -> String {
    let category = val(row, "category");
    if category.is_empty() {
        "未分類".into()
    } else {
        clean(category)
    }
}
fn list_entries(state: &Value, key: &str, format: impl Fn(&Value) -> String) -> Vec<String> {
    let mut entries: Vec<_> = rows(state, key).iter().map(format).collect();
    if entries.is_empty() {
        entries.push("登録なし".into());
    }
    entries
}
fn print_list(state: &Value, key: &str) {
    for r in rows(state, key) {
        let project =
            projects::label(state, r).map_or_else(String::new, |name| format!("  {name}"));
        println!(
            "{}  {}  {}  {}{project}",
            clean(val(r, "title")),
            clean(val(r, "status")),
            clean(if key == "events" {
                val(r, "start_at")
            } else {
                val(r, "due_date")
            }),
            clean(val(r, "id"))
        );
    }
}
fn task_form(old: &Value, state: &Value) -> Result<Value> {
    let title = required("タイトル", val(old, "title"))?;
    let description = input("説明（1行）", val(old, "description"))?;
    let status = field_choice("状態", &["todo", "doing", "done"], val(old, "status"))?;
    let priority = field_choice(
        "優先度",
        &["low", "normal", "high"],
        if val(old, "priority").is_empty() {
            "normal"
        } else {
            val(old, "priority")
        },
    )?;
    let due = input("期限 YYYY-MM-DD（空欄可）", val(old, "due_date"))?;
    let estimate = input(
        "見積分",
        &old["estimate_minutes"].as_i64().unwrap_or(0).to_string(),
    )?
    .parse::<u32>()?;
    let category = category(state, val(old, "category"))?;
    let project = projects::select(state, val(old, "project_id"))?;
    let kiosk = boolean("Kioskに公開", enabled(old, "kiosk"))?;
    Ok(
        json!({"title":title,"description":description,"status":status,"priority":priority,"due_date":due,"estimate_minutes":estimate,"category":category,"project_id":project,"kiosk":kiosk}),
    )
}
fn tasks(api: &Api) -> Result<()> {
    loop {
        let s = api.state()?;
        let entries = list_entries(&s, "tasks", |task| {
            let status = match val(task, "status") {
                "doing" => "進行中",
                "done" => "完了",
                _ => "未着手",
            };
            let project =
                projects::label(&s, task).map_or_else(String::new, |name| format!("  {name}"));
            format!(
                "{status}  {}  {}  {}{project}",
                clean(val(task, "due_date")),
                clean(val(task, "title")),
                category_label(task)
            )
        });
        let items = [
            ("編集", "既存タスクを更新"),
            ("新規作成", "タイトル・期限・カテゴリを登録"),
            ("状態変更", "未着手・進行中・完了"),
            ("集中タイマー開始", "タスクを選択"),
            ("削除", "タスクを選択"),
            ("メニューに戻る", ""),
        ];
        match ui::page("タスク", &items, 0, &entries, Some(&api.notices))? {
            Some(0) => {
                if let Some(t) = choose_row("編集", rows(&s, "tasks"))? {
                    api.put(&format!("tasks/{}", val(t, "id")), task_form(t, &s)?)?;
                }
            }
            Some(1) => {
                api.post("tasks", task_form(&json!({}), &s)?)?;
            }
            Some(2) => {
                if let Some(t) = choose_row("状態変更", rows(&s, "tasks"))? {
                    let mut data = t.clone();
                    data["status"] = json!(field_choice(
                        "状態",
                        &["todo", "doing", "done"],
                        val(t, "status")
                    )?);
                    api.put(&format!("tasks/{}", val(t, "id")), data)?;
                }
            }
            Some(3) => {
                if let Some(t) = choose_row("集中対象", rows(&s, "tasks"))? {
                    let task = Some(val(t, "id"));
                    match pick("集中タイマー", &["ポモドーロ", "単発の集中"])? {
                        0 => start_pomodoro(api, task, None, &s["timer_preferences"])?,
                        1 => start_timer(api, task, "focus", None)?,
                        _ => {}
                    }
                }
            }
            Some(4) => {
                if let Some(t) = choose_row("削除対象", rows(&s, "tasks"))? {
                    if boolean("削除しますか", false)? {
                        api.delete(&format!("tasks/{}", val(t, "id")))?;
                    }
                }
            }
            _ => return Ok(()),
        }
    }
}
fn jst() -> FixedOffset {
    FixedOffset::east_opt(9 * 3600).unwrap()
}
fn display_date(s: &str, all: bool) -> String {
    if all {
        s.to_string()
    } else {
        DateTime::parse_from_rfc3339(s)
            .map(|d| d.with_timezone(&jst()).format("%Y-%m-%d %H:%M").to_string())
            .unwrap_or_default()
    }
}
fn parse_date(s: &str, all: bool) -> Result<String> {
    if all {
        Ok(NaiveDate::parse_from_str(s, "%Y-%m-%d")?.to_string())
    } else {
        let d = NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M")?;
        Ok(jst()
            .from_local_datetime(&d)
            .single()
            .ok_or_else(|| anyhow!("日時が無効"))?
            .to_rfc3339())
    }
}
fn event_form(old: &Value, state: &Value) -> Result<Value> {
    let title = required("予定名", val(old, "title"))?;
    let all = boolean("終日予定", enabled(old, "all_day"))?;
    let now = Utc::now().with_timezone(&jst());
    let fmt = if all { "%Y-%m-%d" } else { "%Y-%m-%d %H:%M" };
    let start = if val(old, "start_at").is_empty() || all != enabled(old, "all_day") {
        now.format(fmt).to_string()
    } else {
        display_date(val(old, "start_at"), all)
    };
    let end = if val(old, "end_at").is_empty() || all != enabled(old, "all_day") {
        (now + if all {
            Duration::days(1)
        } else {
            Duration::hours(1)
        })
        .format(fmt)
        .to_string()
    } else {
        display_date(val(old, "end_at"), all)
    };
    let start_at = parse_date(&required("開始（日本時間）", &start)?, all)?;
    let end_at = parse_date(&required("終了（終日は終了日を含まない）", &end)?, all)?;
    let repeat_rule = field_choice(
        "繰り返し",
        &["none", "daily", "weekly", "monthly", "yearly"],
        val(old, "repeat_rule"),
    )?;
    let repeat_until = if repeat_rule == "none" {
        String::new()
    } else {
        input(
            "繰り返し終了日 YYYY-MM-DD（空欄可）",
            val(old, "repeat_until"),
        )?
    };
    let color = field_choice(
        "色",
        &["blue", "green", "purple", "orange", "red"],
        val(old, "color"),
    )?;
    let description = input("説明（1行）", val(old, "description"))?;
    let task_id = linked_task(state, val(old, "task_id"))?;
    let category = category(state, val(old, "category"))?;
    let project = projects::select(state, val(old, "project_id"))?;
    let kiosk = boolean("Kioskに公開", enabled(old, "kiosk"))?;
    Ok(
        json!({"title":title,"all_day":all,"start_at":start_at,"end_at":end_at,"repeat_rule":repeat_rule,"repeat_until":repeat_until,"color":color,"category":category,"description":description,"task_id":task_id,"project_id":project,"kiosk":kiosk}),
    )
}
fn calendar(api: &Api) -> Result<()> {
    loop {
        let s = api.state()?;
        let entries = list_entries(&s, "events", |event| {
            let all = enabled(event, "all_day");
            let repeat = matches!(
                val(event, "repeat_rule"),
                "daily" | "weekly" | "monthly" | "yearly"
            );
            format!(
                "{}{}  {}{}  {}",
                display_date(val(event, "start_at"), all),
                if all { " 終日" } else { "" },
                if repeat { "↻ " } else { "" },
                clean(val(event, "title")),
                category_label(event)
            )
        });
        let items = [
            ("編集", "予定シリーズを選択"),
            ("新規作成", "日時・繰り返し・カテゴリを登録"),
            ("削除", "シリーズ全体を削除"),
            ("メニューに戻る", ""),
        ];
        match ui::page("カレンダー", &items, 0, &entries, Some(&api.notices))? {
            Some(0) => {
                if let Some(e) = choose_row("予定", rows(&s, "events"))? {
                    println!(
                        "開始 {} / 繰り返し {}",
                        clean(&display_date(val(e, "start_at"), enabled(e, "all_day"))),
                        clean(val(e, "repeat_rule"))
                    );
                    api.put(&format!("events/{}", val(e, "id")), event_form(e, &s)?)?;
                }
            }
            Some(1) => {
                api.post("events", event_form(&json!({}), &s)?)?;
            }
            Some(2) => {
                if let Some(e) = choose_row("削除対象（シリーズ全体）", rows(&s, "events"))?
                {
                    if boolean("削除しますか", false)? {
                        api.delete(&format!("events/{}", val(e, "id")))?;
                    }
                }
            }
            _ => return Ok(()),
        }
    }
}
fn view_note(api: &Api, note: &Value) -> Result<()> {
    let url = browser::note_url(&api.base, val(note, "id"));
    browser::open_browser(url.as_str())
}
fn editor_command() -> Result<Vec<String>> {
    if let Ok(exe) = env::var("WORKSPACE_EDITOR") {
        if !exe.is_empty() {
            let mut args = vec![exe];
            if let Ok(extra) = env::var("WORKSPACE_EDITOR_ARGS") {
                args.extend(shell_words::split(&extra)?);
            }
            return Ok(args);
        }
    }
    let cmd = env::var("VISUAL")
        .or_else(|_| env::var("EDITOR"))
        .unwrap_or_else(|_| {
            if cfg!(windows) {
                "notepad.exe".into()
            } else {
                "vi".into()
            }
        });
    let parts = shell_words::split(&cmd)?;
    if parts.is_empty() {
        bail!("エディタを設定してください");
    }
    Ok(parts)
}
fn edit_file(api: &Api, note: &Value) -> Result<()> {
    let id = val(note, "id");
    let tmp = tempfile::Builder::new()
        .prefix("workspace-note-")
        .tempdir()?;
    let path = tmp.path().join("note.md");
    fs::write(&path, val(note, "content"))?;
    let command = editor_command()?;
    let edited = (|| -> Result<()> {
        let status = Command::new(&command[0])
            .args(&command[1..])
            .arg(&path)
            .status()
            .context("外部エディタを起動できません")?;
        if !status.success() {
            bail!("エディタが正常終了しませんでした");
        }
        let content = fs::read_to_string(&path).context("UTF-8のMarkdownとして読めません")?;
        if content == val(note, "content") {
            println!("変更なし");
            return Ok(());
        }
        if !boolean("サーバーに保存しますか", true)? {
            println!("保存をキャンセルしました");
            bail!("未保存の編集内容があります");
        }
        let mut payload = note.clone();
        payload["content"] = json!(content);
        api.put(&format!("notes/{id}"), payload)?;
        println!("保存しました");
        Ok(())
    })();
    if let Err(e) = edited {
        let retained = tmp.keep();
        eprintln!(
            "編集ファイルを保持しました: {}",
            retained.join("note.md").display()
        );
        return Err(e);
    }
    Ok(())
}
fn note_metadata(old: &Value, state: &Value) -> Result<Value> {
    let title = required("タイトル", val(old, "title"))?;
    let folder = input("フォルダ", val(old, "folder"))?;
    let tags = input("タグ（カンマ区切り）", val(old, "tags"))?;
    let task_id = linked_task(state, val(old, "task_id"))?;
    let project = projects::select(state, val(old, "project_id"))?;
    let pinned = boolean("ピン留め", enabled(old, "pinned"))?;
    let kiosk = boolean("Kioskに公開", enabled(old, "kiosk"))?;
    Ok(
        json!({"title":title,"folder":folder,"tags":tags,"task_id":task_id,"project_id":project,"pinned":pinned,"kiosk":kiosk,"content":val(old,"content"),"version":old["version"].as_i64().unwrap_or(1)}),
    )
}
fn notes(api: &Api) -> Result<()> {
    loop {
        let s = api.state()?;
        let entries = list_entries(&s, "notes", |note| {
            let folder = val(note, "folder");
            format!(
                "{}  {}",
                clean(val(note, "title")),
                if folder.is_empty() {
                    "未分類".into()
                } else {
                    clean(folder)
                }
            )
        });
        let items = [
            ("ノートを閲覧", "ブラウザーでプレビュー"),
            ("外部エディタで編集", "Markdown本文を更新"),
            ("新規作成", "フォルダにノートを追加"),
            ("メタデータ編集", "タイトル・フォルダ・タグ"),
            ("履歴・復元", "以前の版を確認"),
            ("ファイル添付", "ノートを選択"),
            ("削除", "ノートを選択"),
            ("メニューに戻る", ""),
        ];
        match ui::page("ノート", &items, 0, &entries, Some(&api.notices))? {
            Some(0) => {
                if let Some(note) = choose_row("閲覧するノート", rows(&s, "notes"))? {
                    view_note(api, note)?;
                }
            }
            Some(1) => {
                if let Some(n) = choose_row("編集対象", rows(&s, "notes"))? {
                    edit_file(api, n)?;
                }
            }
            Some(2) => {
                let r = api.post("notes", note_metadata(&json!({}), &s)?)?;
                let next = api.state()?;
                if let Some(n) = rows(&next, "notes").iter().find(|n| n["id"] == r["id"]) {
                    edit_file(api, n)?;
                }
            }
            Some(3) => {
                if let Some(n) = choose_row("編集対象", rows(&s, "notes"))? {
                    api.put(&format!("notes/{}", val(n, "id")), note_metadata(n, &s)?)?;
                }
            }
            Some(4) => {
                if let Some(n) = choose_row("履歴対象", rows(&s, "notes"))? {
                    let nid = val(n, "id");
                    let revs = api.get(&format!("notes/{nid}/revisions"))?;
                    let revs = revs.as_array().ok_or_else(|| anyhow!("履歴応答エラー"))?;
                    if revs.is_empty() {
                        println!("履歴なし");
                        continue;
                    }
                    let labels: Vec<String> = revs
                        .iter()
                        .map(|r| {
                            format!(
                                "v{} {} {}",
                                r["version"],
                                clean(val(r, "updated_at")),
                                clean(val(r, "title"))
                            )
                        })
                        .collect();
                    let idx = select_index("履歴", &labels, 0)?;
                    if let Some(idx) = idx {
                        let r = &revs[idx];
                        println!("{}", clean(val(r, "content")));
                        if boolean("この版を復元（新バージョンを作成）", false)? {
                            api.post(
                                &format!("notes/{nid}/revisions/{}", r["version"]),
                                json!({"version":n["version"]}),
                            )?;
                        }
                    }
                }
            }
            Some(5) => {
                if let Some(n) = choose_row("添付対象", rows(&s, "notes"))? {
                    let nid = val(n, "id");
                    let path = required("ファイルのパス", "")?;
                    let a = api.upload(nid, Path::new(&path))?;
                    let filename = val(&a, "filename").replace(['[', ']', '\\'], "_");
                    let img = val(&a, "mime").starts_with("image/");
                    let link = format!(
                        "{}[{}]({}{})",
                        if img { "!" } else { "" },
                        filename,
                        val(&a, "url"),
                        if img { "" } else { "?download=1" }
                    );
                    println!("{}", clean(&link));
                    let mut data = n.clone();
                    data["content"] = json!(format!("{}\n{}\n", val(n, "content"), link));
                    api.put(&format!("notes/{nid}"), data).context(
                        "ファイルは保存済み。本文との関連付けはWebの添付一覧から確認してください",
                    )?;
                }
            }
            Some(6) => {
                if let Some(n) = choose_row("削除対象", rows(&s, "notes"))? {
                    if boolean("ノート・履歴・添付を削除しますか", false)? {
                        api.delete(&format!("notes/{}", val(n, "id")))?;
                    }
                }
            }
            _ => return Ok(()),
        }
    }
}
fn start_timer(api: &Api, task: Option<&str>, kind: &str, project: Option<&str>) -> Result<()> {
    let default = if kind == "focus" { "25" } else { "5" };
    let minutes = input("分", default)?.parse::<u32>()?;
    let t = api.post(
        "timer/start",
        json!({"minutes":minutes,"task_id":task,"kind":kind,"project_id":project}),
    )?;
    println!("タイマー開始: {}分 ({})", minutes, clean(val(&t, "id")));
    Ok(())
}
fn start_pomodoro(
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

fn timer(api: &Api) -> Result<()> {
    loop {
        let s = api.state()?;
        let t = &s["timer"];
        let recorded = s["recorded_focus_seconds"].as_u64().unwrap_or_default();
        if t.is_null() {
            let items = [
                ("ポモドーロ開始", "集中4回と休憩"),
                ("単発の集中", "既定 25分"),
                ("単発の休憩", "既定 5分"),
                ("ポモドーロ設定", "集中・短休憩・長休憩と自動開始"),
                ("メニューに戻る", ""),
            ];
            let detail = format!(
                "集中タイマー / 待機中 / 累計集中時間 {}",
                timer_clock(recorded)
            );
            match ui::page(&detail, &items, 0, &[], Some(&api.notices))? {
                Some(0) => {
                    let project = projects::select(&s, "")?;
                    start_pomodoro(api, None, project.as_str(), &s["timer_preferences"])?;
                }
                Some(1) => {
                    let project = projects::select(&s, "")?;
                    start_timer(api, None, "focus", project.as_str())?;
                }
                Some(2) => start_timer(api, None, "break", None)?,
                Some(3) => configure_timer(api, &s["timer_preferences"])?,
                _ => return Ok(()),
            }
        } else {
            let paused = val(t, "status") == "paused";
            let waiting = t["awaiting_start"].as_u64() == Some(1);
            let remaining = t["remaining_seconds"].as_u64().unwrap_or_default();
            let phase = t["phase"].as_str().unwrap_or_else(|| val(t, "kind"));
            let kind = phase_name(phase);
            let duration = t["duration_seconds"].as_u64().unwrap_or_default();
            let spent = duration.saturating_sub(remaining);
            let active_focus = if val(t, "kind") == "focus" { spent } else { 0 };
            let title = clean(val(t, "task_title"));
            let project =
                projects::label(&s, t).map_or_else(String::new, |name| format!("  {name}"));
            let mode = match (t["cycle_round"].as_u64(), t["cycle_rounds"].as_u64()) {
                (Some(round), Some(total)) => format!("ポモドーロ {round}/{total}"),
                _ => "単発タイマー".into(),
            };
            let detail = format!(
                "{mode} / {kind} / {} / {}",
                if waiting {
                    "開始待ち"
                } else if paused {
                    "一時停止"
                } else {
                    "実行中"
                },
                timer_clock(remaining)
            );
            let mut entries = vec![format!(
                "進捗 {} / {} ・ 累計集中時間 {}",
                timer_clock(spent),
                timer_clock(duration),
                timer_clock(recorded + active_focus)
            )];
            if let Some(total) = t["cycle_rounds"].as_u64() {
                let completed = t["completed_focus_rounds"].as_u64().unwrap_or_default();
                let prior = t["prior_focus_seconds"].as_u64().unwrap_or_default();
                entries.push(format!(
                    "集中完了 {completed}/{total} ・ 次 {} ・ サイクルの集中時間 {}",
                    phase_name(val(t, "next_phase")),
                    timer_clock(prior + active_focus)
                ));
            }
            if !title.is_empty() || !project.is_empty() {
                entries.push(format!("{title}{project}"));
            }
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
            match ui::page(&detail, &items, 0, &entries, Some(&api.notices))? {
                Some(0) => timer_action(api, t, action)?,
                Some(1) => timer_action(api, t, "stop")?,
                Some(2) => timer_action(api, t, "skip")?,
                Some(3) => timer_action(api, t, "reset")?,
                Some(4) => {}
                _ => return Ok(()),
            }
        }
    }
}
fn devices(api: &Api) -> Result<()> {
    loop {
        let devices = api.get("devices")?;
        let entries: Vec<_> = devices
            .as_array()
            .into_iter()
            .flatten()
            .map(|device| {
                let status = if !device["revoked_at"].is_null() {
                    "解除済み"
                } else if !device["paired_at"].is_null() {
                    "登録済み"
                } else {
                    "登録待ち"
                };
                format!("{status}  {}", clean(val(device, "name")))
            })
            .collect();
        let items = [
            ("登録コードを発行", "新しいKiosk端末を登録"),
            ("メニューに戻る", ""),
        ];
        if ui::page("Kiosk端末", &items, 0, &entries, Some(&api.notices))? != Some(0) {
            return Ok(());
        }
        let result = api.post("devices", json!({"name":required("端末名","")?}))?;
        let code = format!("登録コード（10分有効）  {}", clean(val(&result, "code")));
        pick(&code, &["閉じる"])?;
    }
}

enum MenuExit {
    Close,
    Switch(String),
    SignOut,
}

fn menu(api: &Api, mut open_timer: bool) -> Result<MenuExit> {
    const ITEMS: &[ui::Item<'_>] = &[
        ("カレンダー", "予定と繰り返しの管理"),
        ("タスク", "一覧・追加・進捗管理"),
        ("ノート", "閲覧・外部エディタで編集"),
        ("集中タイマー", "ポモドーロ・単発の集中と休憩"),
        ("JSON エクスポート", "予定・タスク・ノートを書き出し"),
        ("Kiosk 端末", "端末一覧と登録コード"),
        ("接続先を変更", "別のサーバーでログイン"),
        ("アップデートを確認", "GitHub Releases"),
        ("プロジェクト", "関連データと工数レポート"),
        ("ログアウト", "この接続先のログイン保持を解除"),
        ("終了", "ウィンドウを閉じる"),
    ];
    let mut selected = 0;
    let mut status = None;
    loop {
        let detail = status
            .take()
            .unwrap_or_else(|| format!("接続先  {}", api.base));
        let choice = if std::mem::take(&mut open_timer) {
            3
        } else {
            match ui::menu(&detail, ITEMS, selected, &api.notices) {
                Ok(Some(choice)) => choice,
                Ok(None) => return Ok(MenuExit::Close),
                Err(e) if e.is::<ui::BackToMenu>() => return Ok(MenuExit::Close),
                Err(e) => return Err(e),
            }
        };
        selected = choice;
        let result = match choice {
            0 => calendar(api),
            1 => tasks(api),
            2 => notes(api),
            3 => timer(api),
            4 => (|| {
                let path = required("保存先", "workspace-export.json")?;
                if Path::new(&path).exists() && !boolean("上書きしますか", false)? {
                    return Ok(());
                }
                fs::write(path, serde_json::to_string_pretty(&api.get("export")?)?)?;
                status = Some("出力しました（添付本体はDBバックアップ対象）".into());
                Ok(())
            })(),
            5 => devices(api),
            6 => match prompt_url(api.base.as_str()) {
                Ok(url) if url.trim() != api.base.as_str() => return Ok(MenuExit::Switch(url)),
                Ok(_) => Ok(()),
                Err(e) => Err(e),
            },
            7 => (|| {
                update::check()?;
                pick("更新確認", &["メニューに戻る"])?;
                Ok(())
            })(),
            8 => projects::menu(api),
            9 => return Ok(MenuExit::SignOut),
            _ => return Ok(MenuExit::Close),
        };
        if let Err(e) = result {
            if e.is::<ui::BackToMenu>() {
                continue;
            }
            if unauthorized(&e) {
                return Err(e).context("CLIを再起動してログインしてください");
            }
            status = Some(format!("エラー  {e:#}"));
        }
    }
}

fn run_menu(url: Option<String>, profile: Option<&Profile>, mut open_timer: bool) -> Result<()> {
    println!("{}", ui::TITLE);
    let mut url = configured_url(url, profile);
    loop {
        let target = match url.take() {
            Some(url) => url,
            None => match prompt_url(DEFAULT_URL) {
                Ok(url) => url,
                Err(e) if e.is::<ui::BackToMenu>() => return Ok(()),
                Err(e) => return Err(e),
            },
        };
        let connection = match sign_in(&target, profile, true) {
            Ok(connection) => connection,
            Err(err) if err.is::<ui::BackToMenu>() => return Ok(()),
            Err(err) => {
                eprintln!("接続できません: {err:#}");
                if !confirm_retry(|| boolean("接続先を確認してもう一度試しますか", true))?
                {
                    return Ok(());
                }
                url = match prompt_url(&target) {
                    Ok(url) => Some(url),
                    Err(e) if e.is::<ui::BackToMenu>() => return Ok(()),
                    Err(e) => return Err(e),
                };
                continue;
            }
        };
        let api = &connection.api;
        let watcher = WatchWorker::start(Arc::clone(api));
        let result = menu(api, std::mem::take(&mut open_timer));
        drop(watcher);
        if matches!(result, Ok(MenuExit::SignOut)) {
            let revoke = api.logout();
            if let Some(profile) = profile {
                profile.forget_session(&api.base)?;
            }
            return revoke;
        }
        if !connection.remembered {
            let _ = api.logout();
        }
        match result? {
            MenuExit::Close => return Ok(()),
            MenuExit::Switch(next) => url = Some(next),
            MenuExit::SignOut => unreachable!(),
        }
    }
}

fn confirm_retry(action: impl FnOnce() -> Result<bool>) -> Result<bool> {
    match action() {
        Err(e) if e.is::<ui::BackToMenu>() => Ok(false),
        result => result,
    }
}

fn configured_url(url: Option<String>, profile: Option<&Profile>) -> Option<String> {
    url.or_else(|| profile.and_then(|p| load_setting(p.server())))
        .or_else(|| env::var("WORKSPACE_URL").ok())
}

fn main() -> Result<()> {
    let args = Args::parse();
    let profile = Profile::discover();
    let profile = profile.as_ref();
    let command = args.command.unwrap_or(Action::Menu);
    match command {
        Action::Menu | Action::Timer => {
            return run_menu(args.url, profile, matches!(command, Action::Timer))
        }
        Action::Update => return update::check(),
        Action::TestNotification => {
            println!("\x07Personal Workspace  通知テスト");
            let _ = io::stdout().flush();
            return desktop_notification("Personal Workspace", "通知テスト");
        }
        _ => {}
    }
    let url = configured_url(args.url, profile);
    let connection = sign_in(url.as_deref().unwrap_or(DEFAULT_URL), profile, false)?;
    let api = &connection.api;
    let result = (|| match command {
        Action::Tasks => {
            print_list(&api.state()?, "tasks");
            Ok(())
        }
        Action::Calendar => {
            print_list(&api.state()?, "events");
            Ok(())
        }
        Action::Notes => {
            print_list(&api.state()?, "notes");
            Ok(())
        }
        Action::Projects { ref id } => projects::print(&api.state()?, id.as_deref()),
        Action::Effort { period, ref date } => projects::print_effort(api, period, date.as_deref()),
        Action::Edit { ref id } | Action::View { ref id } => {
            let state = api.state()?;
            let n = rows(&state, "notes")
                .iter()
                .find(|n| val(n, "id") == *id)
                .ok_or_else(|| anyhow!("ノートがありません"))?;
            if matches!(command, Action::View { .. }) {
                view_note(api, n)
            } else {
                let _watcher = WatchWorker::start(Arc::clone(api));
                edit_file(api, n)
            }
        }
        Action::Menu | Action::Timer | Action::Update | Action::TestNotification => unreachable!(),
    })();
    if !connection.remembered {
        let _ = api.logout();
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn jst_date() {
        assert_eq!(
            parse_date("2026-12-01 00:30", false).unwrap(),
            "2026-12-01T00:30:00+09:00"
        );
    }
}
