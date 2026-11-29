use anyhow::{anyhow, Context, Result};
use reqwest::{blocking::Client, StatusCode};
use serde::Deserialize;
use std::{process::Command, time::Duration};

const PAGE: &str = "https://github.com/tomoya-asdf/personal-workspace/releases";
const LATEST: &str = "https://api.github.com/repos/tomoya-asdf/personal-workspace/releases/latest";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
}

pub fn check() -> Result<()> {
    let response = Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent(concat!(
            "personal-workspace-cli/",
            env!("CARGO_PKG_VERSION")
        ))
        .redirect(reqwest::redirect::Policy::none())
        .build()?
        .get(LATEST)
        .header("Accept", "application/vnd.github+json")
        .send()
        .context("GitHub Releases に接続できません")?;

    let current = env!("CARGO_PKG_VERSION");
    let url = if response.status() == StatusCode::NOT_FOUND {
        println!("公開版を取得できませんでした。GitHub Releases を開いて確認できます。");
        PAGE.into()
    } else {
        let latest: Release = response.error_for_status()?.json()?;
        let version = latest
            .tag_name
            .strip_prefix('v')
            .and_then(version_parts)
            .ok_or_else(|| anyhow!("GitHub のリリースタグが無効です"))?;
        if Some(version) <= version_parts(current) {
            println!("現在の v{current} は最新です。");
            return Ok(());
        }
        println!(
            "新しいバージョンがあります。v{current} → {}",
            latest.tag_name
        );
        format!("{PAGE}/tag/{}", latest.tag_name)
    };
    println!("{url}");
    if super::boolean("ブラウザーで開きますか", true)? {
        #[cfg(windows)]
        let program = "explorer.exe";
        #[cfg(not(windows))]
        let program = "xdg-open";
        Command::new(program)
            .arg(url)
            .spawn()
            .context("ブラウザーを開けません")?;
    }
    Ok(())
}

fn version_parts(version: &str) -> Option<[u64; 3]> {
    let parts: Vec<&str> = version.split('.').collect();
    let [major, minor, patch] = parts.as_slice() else {
        return None;
    };
    if parts
        .iter()
        .any(|part| !part.bytes().all(|byte| byte.is_ascii_digit()))
    {
        return None;
    }
    Some([
        major.parse().ok()?,
        minor.parse().ok()?,
        patch.parse().ok()?,
    ])
}
