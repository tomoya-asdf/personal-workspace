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
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
    time::Duration as Wait,
};

mod browser;
mod goals;
mod network;
mod notification;
mod profile;
mod projects;
mod timer;
mod timer_audio;
mod ui;
mod update;

use notification::{desktop_notification, WatchWorker};
use profile::Profile;

const DEFAULT_URL: &str = "http://127.0.0.1:8080";
const MAX_ATTACHMENT: u64 = 5_000_000_000;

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
    /// 目標一覧、またはIDで指定した目標の詳細
    Goals {
        id: Option<String>,
    },
    /// プロジェクト一覧、またはIDで指定したプロジェクトの詳細
    Projects {
        id: Option<String>,
    },
    Tasks,
    Calendar,
    Notes,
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
    timer_watch: Mutex<Option<timer::Snapshot>>,
    watch_signal: Mutex<Option<std::sync::mpsc::Sender<notification::WatchSignal>>>,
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
            timer_watch: Mutex::new(None),
            watch_signal: Mutex::new(None),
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
        let result = self.call(Method::POST, path, Some(data));
        if result.is_ok() && matches!(path, "timer/start" | "timer/action") {
            if let Some(signal) = self.watch_signal.lock().unwrap().as_ref() {
                let _ = signal.send(notification::WatchSignal::Refresh);
            }
        }
        result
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
    fn upload(&self, nid: &str, path: &Path, relative_path: &str) -> Result<Value> {
        let filename = path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or_else(|| anyhow!("無効なファイル名"))?;
        let mut file = fs::File::open(path)?;
        let metadata = file.metadata()?;
        if !metadata.is_file() || metadata.len() > MAX_ATTACHMENT {
            bail!("添付は5 GB以下の通常ファイルを指定してください");
        }
        // The existing ring dependency provides random IDs and SHA-256.
        use ring::rand::SecureRandom;
        fn hex(bytes: &[u8]) -> String {
            bytes
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<Vec<_>>()
                .join("")
        }
        fn retry<T>(mut send: impl FnMut() -> Result<T>) -> Result<T> {
            for attempt in 0..4 {
                match send() {
                    Ok(value) => return Ok(value),
                    Err(error) => {
                        let transient = error.downcast_ref::<ApiStatus>().map_or_else(
                            || {
                                error.is::<network::RetryableTransport>()
                                    || error.chain().any(|e| {
                                        e.downcast_ref::<reqwest::Error>().is_some_and(|r| {
                                            r.is_timeout() || r.is_connect() || r.is_body() || r.is_request() || r.is_decode()
                                        })
                                    })
                            },
                            |s| s.0.is_server_error() || matches!(s.0.as_u16(), 408 | 429),
                        );
                        if attempt == 3 || !transient {
                            return Err(error);
                        }
                        std::thread::sleep(Wait::from_millis(500 * (1 << attempt)));
                    }
                }
            }
            unreachable!()
        }
        let mut random = [0_u8; 16];
        ring::rand::SystemRandom::new()
            .fill(&mut random)
            .map_err(|_| anyhow!("乱数生成に失敗しました"))?;
        random[6] = (random[6] & 15) | 64;
        random[8] = (random[8] & 63) | 128;
        let id = format!(
            "{}-{}-{}-{}-{}",
            hex(&random[..4]),
            hex(&random[4..6]),
            hex(&random[6..8]),
            hex(&random[8..10]),
            hex(&random[10..])
        );
        let base = format!("notes/{nid}/attachment-uploads/{id}");
        let total = metadata.len();
        let state = retry(|| {
            self.post(
                &base,
                json!({"filename":filename,"relative_path":relative_path,"size_bytes":total}),
            )
        })?;
        let unit = state["chunk_bytes"]
            .as_u64()
            .filter(|n| (1_048_576..=33_554_432).contains(n) && n % 1_048_576 == 0)
            .ok_or_else(|| anyhow!("無効なチャンクサイズ"))?;
        let mut sent = 0_u64;
        let mut index = 0_u64;
        let transfer = (|| -> Result<()> {
            while sent < total {
                let size = unit.min(total - sent) as usize;
                let mut bytes = vec![0_u8; size];
                file.read_exact(&mut bytes)?;
                let digest = hex(ring::digest::digest(&ring::digest::SHA256, &bytes).as_ref());
                let url = self.endpoint(&format!("{base}/{index}?sha256={digest}"))?;
                retry(|| {
                    let request = self
                        .request(Method::PUT, url.clone())
                        .header("Content-Type", "application/octet-stream")
                        .timeout(Wait::from_secs(120))
                        .body(bytes.clone());
                    Self::decode(network::send(request)?)
                })?;
                sent += size as u64;
                index += 1;
                eprintln!("添付: {sent}/{total} bytes");
            }
            if file.metadata()?.len() != total || file.metadata()?.modified()? != metadata.modified()? {
                bail!("送信中にファイルが変更されました");
            }
            Ok(())
        })();
        if let Err(error) = transfer {
            let _ = self.delete(&base);
            return Err(error);
        }
        // Do not cancel on an ambiguous completion response; the server may have committed.
        retry(|| self.post(&format!("{base}/complete"), json!({})))
            .with_context(|| format!("保存結果を添付一覧で確認してください (upload ID: {id})"))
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
                        0 => timer::start_pomodoro(api, task, None, &s["timer_preferences"])?,
                        1 => timer::start_timer(api, task, "focus", None)?,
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
    let reminder_default = old["reminder_minutes"]
        .as_u64()
        .map(|n| n.to_string())
        .unwrap_or_default();
    let reminder = input("予定通知（開始の何分前・空欄でなし）", &reminder_default)?;
    let reminder_minutes = if reminder.trim().is_empty() {
        None
    } else {
        let minutes = reminder.trim().parse::<u32>()?;
        if minutes > 10080 {
            bail!("予定通知は0〜10080分で設定してください");
        }
        Some(minutes)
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
        json!({"title":title,"all_day":all,"start_at":start_at,"end_at":end_at,"repeat_rule":repeat_rule,"repeat_until":repeat_until,"reminder_minutes":reminder_minutes,"color":color,"category":category,"description":description,"task_id":task_id,"project_id":project,"kiosk":kiosk}),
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
fn unlocked_note(api: &Api, note: &Value) -> Result<Value> {
    if !enabled(note, "locked") {
        return Ok(note.clone());
    }
    let id = val(note, "id");
    let password = Password::with_theme(&ColorfulTheme::default())
        .with_prompt("ノートのパスワード")
        .interact()?;
    api.post(&format!("notes/{id}/unlock"), json!({"password":password}))?;
    let state = api.state()?;
    rows(&state, "notes")
        .iter()
        .find(|item| val(item, "id") == id)
        .cloned()
        .ok_or_else(|| anyhow!("ノートがありません"))
}

fn attachment_files(path: &Path) -> Result<Vec<(PathBuf, String)>> {
    fn collect(
        path: &Path,
        root: &Path,
        files: &mut Vec<(PathBuf, String)>,
        total: &mut u64,
    ) -> Result<()> {
        let metadata = fs::symlink_metadata(path)?;
        if metadata.is_dir() {
            for entry in fs::read_dir(path)? {
                collect(&entry?.path(), root, files, total)?;
            }
        } else if metadata.is_file() {
            *total = total
                .checked_add(metadata.len())
                .ok_or_else(|| anyhow!("添付容量が大きすぎます"))?;
            if *total > MAX_ATTACHMENT {
                bail!("1回の添付は5 GBまでです");
            }
            let relative = path
                .strip_prefix(root)?
                .components()
                .map(|part| {
                    part.as_os_str()
                        .to_str()
                        .ok_or_else(|| anyhow!("無効なファイル名"))
                })
                .collect::<Result<Vec<_>>>()?
                .join("/");
            files.push((path.to_owned(), relative));
        } else {
            bail!("通常ファイルまたはフォルダを指定してください");
        }
        Ok(())
    }
    if fs::symlink_metadata(path)?.is_file() {
        return Ok(vec![(path.to_owned(), String::new())]);
    }
    let path = path.canonicalize()?;
    let root = path
        .parent()
        .ok_or_else(|| anyhow!("フォルダを指定してください"))?;
    let mut files = Vec::new();
    collect(&path, root, &mut files, &mut 0)?;
    if files.is_empty() {
        bail!("フォルダにファイルがありません");
    }
    Ok(files)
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
            ("ファイル・フォルダ添付", "最大5 GB"),
            ("削除", "ノートを選択"),
            ("パスワードロック", "設定・変更・解除"),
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
                    edit_file(api, &unlocked_note(api, n)?)?;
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
                    api.put(
                        &format!("notes/{}", val(n, "id")),
                        note_metadata(&unlocked_note(api, n)?, &s)?,
                    )?;
                }
            }
            Some(4) => {
                if let Some(n) = choose_row("履歴対象", rows(&s, "notes"))? {
                    let n = unlocked_note(api, n)?;
                    let nid = val(&n, "id");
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
                    let mut data = unlocked_note(api, n)?;
                    let nid = val(n, "id");
                    let path = required("ファイルまたはフォルダのパス", "")?;
                    let mut content = val(&data, "content").to_owned();
                    for (file, relative) in attachment_files(Path::new(&path))? {
                        let a = api.upload(nid, &file, &relative)?;
                        let label = if relative.is_empty() {
                            val(&a, "filename")
                        } else {
                            &relative
                        };
                        let filename = label.replace(['[', ']', '\\'], "_");
                        let img = val(&a, "mime").starts_with("image/");
                        let link = format!(
                            "{}[{}]({}{})",
                            if img { "!" } else { "" },
                            filename,
                            val(&a, "url"),
                            if img { "" } else { "?download=1" }
                        );
                        println!("{}", clean(&link));
                        if content.encode_utf16().count() + link.encode_utf16().count() + 2
                            <= 250000
                        {
                            content.push_str(&format!("\n{link}\n"));
                        }
                    }
                    data["content"] = json!(content);
                    api.put(&format!("notes/{nid}"), data).context(
                        "ファイルは保存済み。本文との関連付けはWebの添付一覧から確認してください",
                    )?;
                }
            }
            Some(6) => {
                if let Some(n) = choose_row("削除対象", rows(&s, "notes"))? {
                    unlocked_note(api, n)?;
                    if boolean("ノート・履歴・添付を削除しますか", false)? {
                        api.delete(&format!("notes/{}", val(n, "id")))?;
                    }
                }
            }
            Some(7) => {
                if let Some(n) = choose_row("パスワードロック対象", rows(&s, "notes"))? {
                    let id = val(n, "id");
                    let action = pick(
                        "パスワードロック",
                        &["設定・変更", "ロック設定を解除", "再ロック", "戻る"],
                    )?;
                    if action == 0 {
                        unlocked_note(api, n)?;
                        let password = Password::with_theme(&ColorfulTheme::default())
                            .with_prompt("新しいパスワード（8文字以上）")
                            .with_confirmation("確認", "パスワードが一致しません")
                            .interact()?;
                        api.post(&format!("notes/{id}/lock"), json!({"password":password}))?;
                    } else if action == 1 {
                        unlocked_note(api, n)?;
                        api.post(&format!("notes/{id}/lock"), json!({"password":null}))?;
                    } else if action == 2 {
                        api.post(&format!("notes/{id}/lock"), json!({}))?;
                    }
                }
            }
            _ => return Ok(()),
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
    const TIMER_ITEM: usize = 5;
    const ITEMS: &[ui::Item<'_>] = &[
        ("目標", "進捗と関連プロジェクト"),
        ("プロジェクト", "関連データと工数レポート"),
        ("カレンダー", "予定と繰り返しの管理"),
        ("タスク", "一覧・追加・進捗管理"),
        ("ノート", "閲覧・外部エディタで編集"),
        ("集中タイマー", "ポモドーロ・単発の集中と休憩"),
        (
            "JSON エクスポート",
            "目標・プロジェクト・予定・タスク・ノートを書き出し",
        ),
        ("Kiosk 端末", "端末一覧と登録コード"),
        ("接続先を変更", "別のサーバーでログイン"),
        ("アップデートを確認", "GitHub Releases"),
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
            TIMER_ITEM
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
            0 => goals::menu(api),
            1 => projects::menu(api),
            2 => calendar(api),
            3 => tasks(api),
            4 => notes(api),
            TIMER_ITEM => timer::run(api),
            6 => (|| {
                let path = required("保存先", "workspace-export.json")?;
                if Path::new(&path).exists() && !boolean("上書きしますか", false)? {
                    return Ok(());
                }
                fs::write(path, serde_json::to_string_pretty(&api.get("export")?)?)?;
                status = Some("出力しました（添付本体はDBバックアップ対象）".into());
                Ok(())
            })(),
            7 => devices(api),
            8 => match prompt_url(api.base.as_str()) {
                Ok(url) if url.trim() != api.base.as_str() => return Ok(MenuExit::Switch(url)),
                Ok(_) => Ok(()),
                Err(e) => Err(e),
            },
            9 => (|| {
                update::check()?;
                pick("更新確認", &["メニューに戻る"])?;
                Ok(())
            })(),
            10 => return Ok(MenuExit::SignOut),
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
        Action::Goals { ref id } => goals::print(&api.state()?, id.as_deref()),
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
