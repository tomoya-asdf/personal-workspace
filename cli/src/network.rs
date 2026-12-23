use anyhow::{bail, Context, Result};
use reqwest::{
    blocking::{Client, ClientBuilder, RequestBuilder, Response},
    Certificate, NoProxy, Proxy, StatusCode, Url,
};
use std::{env, fs, time::Duration};

pub(crate) struct Credentials(String, String);

fn credentials(user: &str, password: &str) -> Result<Option<Credentials>> {
    match (env::var(user).ok(), env::var(password).ok()) {
        (None, None) => Ok(None),
        (Some(user), Some(password)) if !user.is_empty() && !user.contains(':') => {
            Ok(Some(Credentials(user, password)))
        }
        _ => bail!("{user} と {password} に有効なBasic認証情報を設定してください"),
    }
}

impl Credentials {
    pub(crate) fn for_server(base: &Url) -> Result<Option<Self>> {
        let Some(auth) = credentials("WORKSPACE_HTTP_USER", "WORKSPACE_HTTP_PASSWORD")? else {
            return Ok(None);
        };
        let address = env::var("WORKSPACE_HTTP_ORIGIN")
            .context("接続先のBasic認証には WORKSPACE_HTTP_ORIGIN を指定してください")?;
        let url = Url::parse(&address)
            .map_err(|_| anyhow::anyhow!("WORKSPACE_HTTP_ORIGIN が無効です"))?;
        if url.scheme() != "https"
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.path() != "/"
            || url.query().is_some()
            || url.fragment().is_some()
        {
            bail!("WORKSPACE_HTTP_ORIGIN には認証先のHTTPSルートURLを指定してください");
        }
        Ok((url.origin() == base.origin()).then_some(auth))
    }

    pub(crate) fn apply(&self, request: RequestBuilder) -> RequestBuilder {
        request.basic_auth(&self.0, Some(&self.1))
    }
}

fn explicit_proxy(address: &str, auth: Option<Credentials>) -> Result<Proxy> {
    let url = Url::parse(address).map_err(|_| anyhow::anyhow!("WORKSPACE_PROXY_URL が無効です"))?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        bail!("WORKSPACE_PROXY_URL には認証情報を含まないHTTPまたはHTTPSのプロキシURLを指定してください");
    }
    let proxy = Proxy::all(url)?.no_proxy(NoProxy::from_env());
    Ok(match auth {
        Some(Credentials(user, password)) => proxy.basic_auth(&user, &password),
        None => proxy,
    })
}

pub(crate) fn client(timeout: Duration) -> Result<ClientBuilder> {
    let mut builder = Client::builder()
        .user_agent(concat!(
            "personal-workspace-cli/",
            env!("CARGO_PKG_VERSION")
        ))
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout);
    let auth = credentials("WORKSPACE_PROXY_USER", "WORKSPACE_PROXY_PASSWORD")?;
    if let Ok(address) = env::var("WORKSPACE_PROXY_URL") {
        builder = builder.proxy(explicit_proxy(&address, auth)?);
    } else if auth.is_some() {
        bail!("プロキシ認証を設定する場合は WORKSPACE_PROXY_URL を指定してください");
    }
    if let Some(path) = env::var_os("WORKSPACE_CA_BUNDLE") {
        let pem = fs::read(path).context("WORKSPACE_CA_BUNDLE の読み込みに失敗しました")?;
        let roots = Certificate::from_pem_bundle(&pem).context("社内CAのPEMが無効です")?;
        if roots.is_empty() {
            bail!("WORKSPACE_CA_BUNDLE にPEM形式のCA証明書がありません");
        }
        for certificate in roots {
            builder = builder.add_root_certificate(certificate);
        }
    }
    Ok(builder)
}

// Keep the safe user-facing diagnostic while retaining retry classification.
#[derive(Debug)]
pub(crate) struct RetryableTransport(&'static str);

impl std::fmt::Display for RetryableTransport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

impl std::error::Error for RetryableTransport {}

pub(crate) fn send(request: RequestBuilder) -> Result<Response> {
    let response = request.send().map_err(|error| {
        let mut cause = std::error::Error::source(&error);
        let mut diagnostic = String::new();
        while let Some(error) = cause {
            diagnostic.push_str(&error.to_string().to_ascii_lowercase());
            cause = error.source();
        }
        if diagnostic.contains("proxy authentication") || diagnostic.contains("proxy authorization required") {
            anyhow::anyhow!("プロキシ認証が必要です。WORKSPACE_PROXY_URL と認証設定を確認してください (HTTP 407)")
        } else if diagnostic.contains("certificate") {
            anyhow::anyhow!("TLS証明書を検証できません。OSの証明書ストアや WORKSPACE_CA_BUNDLE を確認してください")
        } else if error.is_timeout() {
            anyhow::Error::new(RetryableTransport("通信がタイムアウトしました。接続先と社内プロキシの設定を確認してください"))
        } else if error.is_connect() || error.is_body() || error.is_request() {
            anyhow::Error::new(RetryableTransport("通信に失敗しました。接続先と社内プロキシの設定を確認してください"))
        } else {
            anyhow::anyhow!("通信に失敗しました。接続先と社内プロキシの設定を確認してください")
        }
    })?;
    if response.status() == StatusCode::PROXY_AUTHENTICATION_REQUIRED {
        bail!(
            "プロキシ認証が必要です。WORKSPACE_PROXY_URL と認証設定を確認してください (HTTP 407)"
        );
    }
    if response.status().is_redirection() {
        bail!("HTTP {} のリダイレクトを受信しました。接続先URLまたは認証ゲートウェイの設定を確認してください",response.status().as_u16());
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        thread,
    };

    fn check_proxy_auth(target: &str, request_line: &'static str) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let proxy_url = format!("http://{}", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let lines: Vec<_> = BufReader::new(&mut stream)
                .lines()
                .map(Result::unwrap)
                .take_while(|line| !line.is_empty())
                .collect();
            assert!(lines[0].starts_with(request_line));
            assert!(lines
                .iter()
                .any(|line| line.eq_ignore_ascii_case("proxy-authorization: Basic dXNlcjpwYXNz")));
            assert!(lines
                .iter()
                .all(|line| !line.to_ascii_lowercase().starts_with("authorization:")));
            stream
                .write_all(
                    b"HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n",
                )
                .unwrap();
        });
        let client = Client::builder()
            .timeout(Duration::from_secs(5))
            .proxy(
                explicit_proxy(&proxy_url, Some(Credentials("user".into(), "pass".into())))
                    .unwrap()
                    .no_proxy(None),
            )
            .build()
            .unwrap();
        let error = send(client.get(target)).unwrap_err();
        assert!(error.to_string().contains("407"));
        server.join().unwrap();
    }

    #[test]
    fn forwards_basic_credentials_to_proxy_and_reports_407() {
        check_proxy_auth("http://workspace.example/", "GET http://workspace.example/");
    }

    #[test]
    fn forwards_proxy_credentials_in_https_connect() {
        check_proxy_auth(
            "https://workspace.example/",
            "CONNECT workspace.example:443 ",
        );
    }

    #[test]
    fn rejects_credentials_embedded_in_project_proxy_url() {
        let error = explicit_proxy("http://user:secret@proxy.example:3128", None).unwrap_err();
        assert!(!error.to_string().contains("secret"));
    }
}
