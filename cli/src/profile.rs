use anyhow::{anyhow, Context, Result};
use reqwest::Url;
use ring::digest::{digest, SHA256};
use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

pub const SESSION_DAYS: i64 = 7;

pub struct Profile(PathBuf);

#[derive(Deserialize, Serialize)]
struct SavedSession {
    origin: String,
    token: String,
    expires_at: i64,
}

impl Profile {
    pub fn discover() -> Option<Self> {
        #[cfg(windows)]
        let root = env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)?
            .join("PersonalWorkspace");
        #[cfg(not(windows))]
        let root = env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))?
            .join("personal-workspace");
        Some(Self(root))
    }

    pub fn server(&self) -> Result<Option<String>> {
        read(&self.0.join("server-url"))?
            .map(|raw| Ok(String::from_utf8(raw)?.trim().to_owned()))
            .transpose()
    }

    pub fn save_server(&self, url: &Url) -> Result<()> {
        write(&self.0.join("server-url"), url.as_str().as_bytes())
    }

    fn session_path(&self, url: &Url) -> PathBuf {
        let hash = digest(&SHA256, url.origin().ascii_serialization().as_bytes());
        let name: String = hash.as_ref().iter().map(|b| format!("{b:02x}")).collect();
        self.0.join(format!("session-{name}"))
    }

    pub fn session(&self, url: &Url, now: i64) -> Result<Option<String>> {
        let Some(raw) = read(&self.session_path(url))? else {
            return Ok(None);
        };
        let session: SavedSession = serde_json::from_slice(&protect(&raw, false)?)?;
        Ok((session.origin == url.origin().ascii_serialization()
            && session.expires_at > now
            && valid_token(&session.token))
        .then_some(session.token))
    }

    pub fn save_session(&self, url: &Url, token: &str, now: i64) -> Result<()> {
        let encoded = serde_json::to_vec(&SavedSession {
            origin: url.origin().ascii_serialization(),
            token: token.into(),
            expires_at: now + SESSION_DAYS * 24 * 60 * 60,
        })?;
        write(&self.session_path(url), &protect(&encoded, true)?)
    }

    pub fn forget_session(&self, url: &Url) -> Result<()> {
        match fs::remove_file(self.session_path(url)) {
            Ok(_) => Ok(()),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err.into()),
        }
    }
}

pub fn valid_token(token: &str) -> bool {
    token.len() == 43
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn read(path: &Path) -> Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Ok(raw) => Ok(Some(raw)),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err).with_context(|| path.display().to_string()),
    }
}

fn write(path: &Path, data: &[u8]) -> Result<()> {
    let parent = path.parent().ok_or_else(|| anyhow!("保存先が無効です"))?;
    let mut dirs = fs::DirBuilder::new();
    dirs.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        dirs.mode(0o700);
    }
    dirs.create(parent)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(data)?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|err| err.error)?;
    Ok(())
}

#[cfg(windows)]
fn protect(raw: &[u8], encrypt: bool) -> Result<Vec<u8>> {
    use std::{ptr, slice};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: raw.len().try_into()?,
        pbData: raw.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    // DPAPI reads the input blob and allocates the output with LocalAlloc.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error())
                .context("セッションの保護データを処理できません");
        }
        let data = if output.cbData > 0 {
            slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec()
        } else {
            Vec::new()
        };
        LocalFree(output.pbData.cast());
        Ok(data)
    }
}

#[cfg(not(windows))]
fn protect(raw: &[u8], _encrypt: bool) -> Result<Vec<u8>> {
    Ok(raw.to_vec())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_session_is_bound_to_origin_and_expires() {
        let dir = tempfile::tempdir().unwrap();
        let profile = Profile(dir.path().into());
        let url = Url::parse("https://example.test/").unwrap();
        let other = Url::parse("https://example.test:8000/").unwrap();
        let token = "A".repeat(43);
        profile.save_server(&url).unwrap();
        assert_eq!(profile.server().unwrap().as_deref(), Some(url.as_str()));
        profile.save_session(&url, &token, 1).unwrap();
        assert_eq!(profile.session(&url, 2).unwrap(), Some(token));
        assert_eq!(profile.session(&other, 2).unwrap(), None);
        assert_eq!(profile.session(&url, 1 + 7 * 86400).unwrap(), None);
        profile.forget_session(&url).unwrap();
        assert_eq!(profile.session(&url, 2).unwrap(), None);
    }
}
