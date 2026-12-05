use anyhow::{bail, Context, Result};
use reqwest::Url;

pub(crate) fn note_url(base: &Url, id: &str) -> Url {
    let mut url = base.clone();
    url.set_path("/window=notes-viewonly");
    url.query_pairs_mut().append_pair("note", id);
    url
}

pub(crate) fn open_browser(url: &str) -> Result<()> {
    let url = Url::parse(url).context("ブラウザーで開くURLが無効です")?;
    if !matches!(url.scheme(), "http" | "https") {
        bail!("ブラウザーで開くURLにはHTTPまたはHTTPSを指定してください");
    }
    open_default(url.as_str())
}

#[cfg(windows)]
fn open_default(url: &str) -> Result<()> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

    let operation: Vec<u16> = "open".encode_utf16().chain([0]).collect();
    let target: Vec<u16> = url.encode_utf16().chain([0]).collect();
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            operation.as_ptr(),
            target.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        )
    } as isize;
    if result <= 32 {
        bail!("ブラウザーを開けません (ShellExecuteW: {result})");
    }
    Ok(())
}

#[cfg(not(windows))]
fn open_default(url: &str) -> Result<()> {
    use std::process::{Command, Stdio};

    let program = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    Command::new(program)
        .arg(url)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .context("ブラウザーを開けません")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn note_url_encodes_the_id_as_a_query_value() {
        let base = Url::parse("https://workspace.example/").unwrap();
        let url = note_url(&base, "note&other=value");
        assert_eq!(
            url.as_str(),
            "https://workspace.example/window=notes-viewonly?note=note%26other%3Dvalue"
        );
    }
}
