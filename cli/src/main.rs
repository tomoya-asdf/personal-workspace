use anyhow::{anyhow, bail, Context, Result};
use chrono::{
    DateTime, Datelike, Duration, FixedOffset, Months, NaiveDate, NaiveDateTime, TimeZone, Utc,
};
use clap::{Parser, Subcommand};
use dialoguer::{theme::ColorfulTheme, Confirm, Input, Password, Select};
use reqwest::{
    blocking::{Client, Response},
    cookie::{CookieStore, Jar},
    Method, Url,
};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    env, fs,
    io::{self, Read, Write},
    path::Path,
    process::Command,
    sync::Arc,
    thread,
    time::Duration as Wait,
};

mod profile;
mod ui;
mod update;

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
    Watch,
    Tasks,
    Calendar,
    Notes,
    Timer,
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
        let client = Client::builder()
            .cookie_provider(cookies.clone())
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Wait::from_secs(20))
            .build()?;
        Ok(Self {
            base,
            client,
            cookies,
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
    fn call(&self, method: Method, path: &str, data: Option<Value>) -> Result<Value> {
        let mut req = self
            .client
            .request(method, self.endpoint(path)?)
            .header("X-Workspace", "1");
        if let Some(data) = data {
            req = req.json(&data);
        }
        Self::decode(req.send().context("サーバーに接続できません")?)
    }
    fn decode(res: Response) -> Result<Value> {
        let status = res.status();
        if !status.is_success() {
            let message = res
                .json::<Value>()
                .ok()
                .and_then(|value| value["error"].as_str().map(clean))
                .unwrap_or_else(|| "API エラー".into());
            return Err(anyhow!(ApiStatus(status))).context(message);
        }
        res.json().context("APIの応答がJSONではありません")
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
        let r = self
            .client
            .post(url)
            .header("X-Workspace", "1")
            .header("Content-Type", "application/octet-stream")
            .body(data)
            .send()
            .context("サーバーに接続できません")?;
        Self::decode(r)
    }
}

struct Connection {
    api: Api,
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
    let mut connection = Connection { api, remembered };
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
fn pick(prompt: &str, items: &[&str]) -> Result<usize> {
    Ok(Select::with_theme(&ColorfulTheme::default())
        .with_prompt(prompt)
        .items(items)
        .default(0)
        .interact()?)
}
fn input(prompt: &str, default: &str) -> Result<String> {
    let theme = ColorfulTheme::default();
    let mut p = Input::<String>::with_theme(&theme);
    p = p
        .with_prompt(prompt)
        .allow_empty(true)
        .with_initial_text(default.to_string());
    Ok(p.interact_text()?)
}

fn prompt_url(default: &str) -> Result<String> {
    Ok(Input::<String>::with_theme(&ColorfulTheme::default())
        .with_prompt("接続先URL")
        .default(default.to_owned())
        .interact_text()?)
}
fn choose_row<'a>(prompt: &str, items: &'a [Value]) -> Result<Option<&'a Value>> {
    if items.is_empty() {
        println!("データがありません");
        return Ok(None);
    }
    let labels: Vec<String> = items
        .iter()
        .map(|r| format!("{}  {}", clean(val(r, "title")), clean(val(r, "id"))))
        .collect();
    let mut options = vec!["← 戻る".to_string()];
    options.extend(labels);
    let idx = Select::with_theme(&ColorfulTheme::default())
        .with_prompt(prompt)
        .items(&options)
        .default(0)
        .interact()?;
    Ok(if idx == 0 {
        None
    } else {
        Some(&items[idx - 1])
    })
}
fn required(prompt: &str, default: &str) -> Result<String> {
    let v = input(prompt, default)?;
    if v.trim().is_empty() {
        bail!("必須項目です");
    }
    Ok(v)
}
fn boolean(prompt: &str, current: bool) -> Result<bool> {
    Ok(Confirm::with_theme(&ColorfulTheme::default())
        .with_prompt(prompt)
        .default(current)
        .interact()?)
}
fn field_choice(prompt: &str, options: &[&str], current: &str) -> Result<String> {
    let n = Select::with_theme(&ColorfulTheme::default())
        .with_prompt(prompt)
        .items(options)
        .default(options.iter().position(|x| *x == current).unwrap_or(0))
        .interact()?;
    Ok(options[n].to_string())
}
fn enabled(v: &Value, k: &str) -> bool {
    v[k].as_i64() == Some(1) || v[k].as_bool() == Some(true)
}
fn linked_task(state: &Value, current: &str) -> Result<Value> {
    let ts = rows(state, "tasks");
    let mut labels = vec!["なし".to_string()];
    labels.extend(ts.iter().map(|t| clean(val(t, "title"))));
    let i = Select::with_theme(&ColorfulTheme::default())
        .with_prompt("関連タスク")
        .items(&labels)
        .default(
            ts.iter()
                .position(|t| val(t, "id") == current)
                .map(|x| x + 1)
                .unwrap_or(0),
        )
        .interact()?;
    Ok(if i == 0 {
        Value::Null
    } else {
        ts[i - 1]["id"].clone()
    })
}
fn print_list(state: &Value, key: &str) {
    for r in rows(state, key) {
        println!(
            "{}  {}  {}  {}",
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
fn task_form(old: &Value) -> Result<Value> {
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
    let category = input("カテゴリ", val(old, "category"))?;
    let kiosk = boolean("Kioskに公開", enabled(old, "kiosk"))?;
    Ok(
        json!({"title":title,"description":description,"status":status,"priority":priority,"due_date":due,"estimate_minutes":estimate,"category":category,"kiosk":kiosk}),
    )
}
fn tasks(api: &Api) -> Result<()> {
    loop {
        let s = api.state()?;
        match pick(
            "タスク",
            &[
                "一覧 / 編集",
                "新規作成",
                "状態変更",
                "集中タイマー開始",
                "削除",
                "戻る",
            ],
        )? {
            0 => {
                if let Some(t) = choose_row("編集", rows(&s, "tasks"))? {
                    api.put(&format!("tasks/{}", val(t, "id")), task_form(t)?)?;
                }
            }
            1 => {
                api.post("tasks", task_form(&json!({}))?)?;
            }
            2 => {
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
            3 => {
                if let Some(t) = choose_row("集中対象", rows(&s, "tasks"))? {
                    start_timer(api, Some(val(t, "id")), "focus")?;
                }
            }
            4 => {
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
    let kiosk = boolean("Kioskに公開", enabled(old, "kiosk"))?;
    Ok(
        json!({"title":title,"all_day":all,"start_at":start_at,"end_at":end_at,"repeat_rule":repeat_rule,"repeat_until":repeat_until,"color":color,"description":description,"task_id":task_id,"kiosk":kiosk}),
    )
}
fn calendar(api: &Api) -> Result<()> {
    loop {
        let s = api.state()?;
        match pick(
            "カレンダー（シリーズ単位）",
            &["予定一覧 / 編集", "新規作成", "削除", "戻る"],
        )? {
            0 => {
                if let Some(e) = choose_row("予定", rows(&s, "events"))? {
                    println!(
                        "開始 {} / 繰り返し {}",
                        clean(&display_date(val(e, "start_at"), enabled(e, "all_day"))),
                        clean(val(e, "repeat_rule"))
                    );
                    api.put(&format!("events/{}", val(e, "id")), event_form(e, &s)?)?;
                }
            }
            1 => {
                api.post("events", event_form(&json!({}), &s)?)?;
            }
            2 => {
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
    let pinned = boolean("ピン留め", enabled(old, "pinned"))?;
    let kiosk = boolean("Kioskに公開", enabled(old, "kiosk"))?;
    Ok(
        json!({"title":title,"folder":folder,"tags":tags,"task_id":task_id,"pinned":pinned,"kiosk":kiosk,"content":val(old,"content"),"version":old["version"].as_i64().unwrap_or(1)}),
    )
}
fn notes(api: &Api) -> Result<()> {
    loop {
        let s = api.state()?;
        match pick(
            "ノート",
            &[
                "外部エディタで編集",
                "新規作成",
                "メタデータ編集",
                "履歴・復元",
                "ファイル添付",
                "削除",
                "戻る",
            ],
        )? {
            0 => {
                if let Some(n) = choose_row("編集対象", rows(&s, "notes"))? {
                    edit_file(api, n)?;
                }
            }
            1 => {
                let r = api.post("notes", note_metadata(&json!({}), &s)?)?;
                let next = api.state()?;
                if let Some(n) = rows(&next, "notes").iter().find(|n| n["id"] == r["id"]) {
                    edit_file(api, n)?;
                }
            }
            2 => {
                if let Some(n) = choose_row("編集対象", rows(&s, "notes"))? {
                    api.put(&format!("notes/{}", val(n, "id")), note_metadata(n, &s)?)?;
                }
            }
            3 => {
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
                    let idx = Select::with_theme(&ColorfulTheme::default())
                        .with_prompt("履歴")
                        .items(&labels)
                        .interact_opt()?;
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
            4 => {
                if let Some(n) = choose_row("添付対象", rows(&s, "notes"))? {
                    let nid = val(n, "id");
                    let path = required("ファイルのパス", "")?;
                    let a = api.upload(nid, Path::new(&path))?;
                    let filename =
                        val(&a, "filename").replace(|c: char| matches!(c, '[' | ']' | '\\'), "_");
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
            5 => {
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
fn start_timer(api: &Api, task: Option<&str>, kind: &str) -> Result<()> {
    let default = if kind == "focus" { "25" } else { "5" };
    let minutes = input("分", default)?.parse::<u32>()?;
    let t = api.post(
        "timer/start",
        json!({"minutes":minutes,"task_id":task,"kind":kind}),
    )?;
    println!("タイマー開始: {}分 ({})", minutes, clean(val(&t, "id")));
    Ok(())
}
fn timer(api: &Api) -> Result<()> {
    loop {
        let s = api.state()?;
        let t = &s["timer"];
        if t.is_null() {
            println!("待機中");
            match pick(
                "タイマー",
                &["集中開始", "休憩開始", "通知監視モード", "戻る"],
            )? {
                0 => start_timer(api, None, "focus")?,
                1 => start_timer(api, None, "break")?,
                2 => return watch(api),
                _ => return Ok(()),
            }
        } else {
            println!(
                "{} / {} 秒 / {}",
                clean(val(t, "task_title")),
                t["remaining_seconds"],
                clean(val(t, "status"))
            );
            match pick(
                "タイマー",
                &[
                    if val(t, "status") == "paused" {
                        "再開"
                    } else {
                        "一時停止"
                    },
                    "停止",
                    "通知監視モード",
                    "戻る",
                ],
            )? {
                0 => {
                    api.post("timer/action",json!({"id":t["id"],"action":if val(t,"status")=="paused"{"resume"}else{"pause"}}))?;
                }
                1 => {
                    api.post("timer/action", json!({"id":t["id"],"action":"stop"}))?;
                }
                2 => return watch(api),
                _ => return Ok(()),
            }
        }
    }
}
fn notify(title: &str, body: &str) {
    println!("\x07{}: {}", clean(title), clean(body));
    let _ = io::stdout().flush();
    #[cfg(windows)]
    {
        use tauri_winrt_notification::Toast;
        if let Err(e) = Toast::new(Toast::POWERSHELL_APP_ID)
            .title(&clean(title))
            .text1(&clean(body))
            .show()
        {
            eprintln!("Windows通知失敗: {e:?}");
        }
    }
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
fn watch(api: &Api) -> Result<()> {
    println!(
        "通知監視中（Ctrl+Cで終了）。5分以内の予定・期限到来タスク・タイマー完了を通知します。"
    );
    let since = Utc::now() - Duration::seconds(10);
    let mut seen = HashSet::<String>::new();
    loop {
        match api.get("watch") {
            Ok(s) => {
                let now = DateTime::parse_from_rfc3339(val(&s, "server_now"))
                    .map(|d| d.with_timezone(&Utc))
                    .unwrap_or_else(|_| Utc::now());
                let today = now.with_timezone(&jst()).format("%Y-%m-%d").to_string();
                for h in rows(&s, "history") {
                    if val(h, "status") == "completed"
                        && DateTime::parse_from_rfc3339(val(h, "ended_at"))
                            .map(|d| d.with_timezone(&Utc) >= since)
                            .unwrap_or(false)
                        && seen.insert(format!("timer:{}", val(h, "id")))
                    {
                        notify(
                            "ポモドーロ完了",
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
                        notify("タスク期限", val(t, "title"));
                    }
                }
                for e in rows(&s, "events") {
                    for at in next_occurrences(e, now) {
                        if seen.insert(format!("event:{}:{}", val(e, "id"), at.timestamp())) {
                            notify("5分以内の予定", val(e, "title"));
                        }
                    }
                }
            }
            Err(e) => {
                eprintln!("監視エラー: {e}");
                if unauthorized(&e) {
                    return Err(e).context("CLIを再起動してログインしてください");
                }
            }
        }
        thread::sleep(Wait::from_secs(5));
    }
}
enum MenuExit {
    Close,
    Switch(String),
    SignOut,
}

fn menu(api: &Api) -> Result<MenuExit> {
    const ITEMS: &[ui::Item<'_>] = &[
        ("タスク", "一覧・追加・進捗管理"),
        ("カレンダー", "予定と繰り返しの管理"),
        ("ノート", "閲覧・外部エディタで編集"),
        ("ポモドーロ", "集中・休憩タイマー"),
        ("通知監視", "Ctrl+C で停止"),
        ("JSON エクスポート", "予定・タスク・ノートを書き出し"),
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
        let Some(choice) = ui::dashboard(&detail, ITEMS, selected)? else {
            return Ok(MenuExit::Close);
        };
        selected = choice;
        let result = match choice {
            0 => tasks(api),
            1 => calendar(api),
            2 => notes(api),
            3 => timer(api),
            4 => watch(api),
            5 => (|| {
                let path = required("保存先", "workspace-export.json")?;
                if Path::new(&path).exists() && !boolean("上書きしますか", false)? {
                    return Ok(());
                }
                fs::write(path, serde_json::to_string_pretty(&api.get("export")?)?)?;
                status = Some("出力しました（添付本体はDBバックアップ対象）".into());
                Ok(())
            })(),
            6 => (|| {
                let devices = api.get("devices")?;
                for d in devices.as_array().into_iter().flatten() {
                    println!("{} / {}", clean(val(d, "name")), clean(val(d, "id")));
                }
                if boolean("登録コード発行", false)? {
                    let r = api.post("devices", json!({"name":required("端末名","")?}))?;
                    println!("コード: {}（10分有効）", val(&r, "code"));
                    pick("確認後に Enter", &["メニューに戻る"])?;
                }
                Ok(())
            })(),
            7 => {
                let url = prompt_url(api.base.as_str())?;
                if url.trim() != api.base.as_str() {
                    return Ok(MenuExit::Switch(url));
                }
                Ok(())
            }
            8 => (|| {
                update::check()?;
                pick("確認後に Enter", &["メニューに戻る"])?;
                Ok(())
            })(),
            9 => return Ok(MenuExit::SignOut),
            _ => return Ok(MenuExit::Close),
        };
        if let Err(e) = result {
            if unauthorized(&e) {
                return Err(e).context("CLIを再起動してログインしてください");
            }
            status = Some(format!("エラー  {e:#}"));
        }
    }
}

fn run_menu(url: Option<String>, profile: Option<&Profile>) -> Result<()> {
    println!("{}", ui::TITLE);
    let mut url = configured_url(url, profile);
    loop {
        let target = match url.take() {
            Some(url) => url,
            None => prompt_url(DEFAULT_URL)?,
        };
        let connection = match sign_in(&target, profile, true) {
            Ok(connection) => connection,
            Err(err) => {
                eprintln!("接続できません: {err:#}");
                if !boolean("接続先を確認してもう一度試しますか", true)? {
                    return Ok(());
                }
                url = Some(prompt_url(&target)?);
                continue;
            }
        };
        let api = &connection.api;
        let result = menu(api);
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
        Action::Menu => return run_menu(args.url, profile),
        Action::Update => return update::check(),
        Action::TestNotification => {
            notify("Personal Workspace", "通知テスト");
            return Ok(());
        }
        _ => {}
    }
    let url = configured_url(args.url, profile);
    let connection = sign_in(url.as_deref().unwrap_or(DEFAULT_URL), profile, false)?;
    let api = &connection.api;
    let result = (|| match command {
        Action::Watch => watch(api),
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
        Action::Timer => timer(api),
        Action::Edit { id } => {
            let state = api.state()?;
            let n = rows(&state, "notes")
                .iter()
                .find(|n| val(n, "id") == id)
                .ok_or_else(|| anyhow!("ノートがありません"))?;
            edit_file(api, n)
        }
        Action::Menu | Action::Update | Action::TestNotification => unreachable!(),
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
