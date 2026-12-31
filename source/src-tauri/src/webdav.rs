use base64::{engine::general_purpose::STANDARD, Engine};
use std::borrow::Cow;
use std::collections::BTreeMap;
use std::sync::LazyLock;
use std::time::Duration;
use url::Url;
use zeroize::Zeroizing;

const MAX_RESPONSE_BYTES: u64 = 32 * 1024 * 1024;
pub(crate) const PARALLEL_REQUESTS: usize = 4;
static AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(0)
        .allow_non_standard_methods(true)
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_global(Some(Duration::from_secs(30)))
        .max_idle_connections_per_host(PARALLEL_REQUESTS)
        .max_idle_age(Duration::from_secs(35))
        .build()
        .into()
});
pub type DeviceTags = BTreeMap<String, Option<String>>;

pub struct Dav {
    agent: ureq::Agent,
    base: Url,
    auth: Zeroizing<String>,
}
pub struct Reply {
    pub status: u16,
    pub etag: Option<String>,
    pub body: String,
}
impl Reply {
    pub fn require(self, statuses: &[u16]) -> Result<Self, String> {
        if statuses.contains(&self.status) {
            return Ok(self);
        }
        Err(match self.status {
            401 | 403 => "WebDAV 账号或应用密码无效，或没有访问权限".into(),
            409 => "WebDAV 目录的上级路径不存在或当前路径冲突".into(),
            412 => "云端文件已变化，请重新同步".into(),
            429 | 503 => format!("HTTP {}，稍后自动重试", self.status),
            code => format!("WebDAV 返回 HTTP {code}"),
        })
    }
}
impl Dav {
    #[cfg(test)]
    pub(crate) fn loopback(base: Url) -> Self {
        assert_eq!(base.host_str(), Some("127.0.0.1"));
        Self {
            agent: ureq::Agent::config_builder()
                .proxy(None)
                .http_status_as_error(false)
                .allow_non_standard_methods(true)
                .build()
                .into(),
            base,
            auth: Zeroizing::new("Basic test".into()),
        }
    }
    pub fn new(server: &str, folder: &str, account: &str, password: &str) -> Result<Self, String> {
        let mut base = Url::parse(server).map_err(|_| "服务器地址无效")?;
        if base.scheme() != "https"
            || base.host().is_none()
            || !base.username().is_empty()
            || base.password().is_some()
            || base.query().is_some()
            || base.fragment().is_some()
        {
            return Err("请输入不含账号和查询参数的 HTTPS 地址".into());
        }
        if folder.trim().is_empty()
            || folder == "."
            || folder == ".."
            || folder.contains(['/', '\\'])
            || account.contains(':')
            || account.trim().is_empty()
            || password.is_empty()
        {
            return Err("请检查目录名、账号和应用密码".into());
        }
        base.path_segments_mut()
            .map_err(|_| "服务器地址无效")?
            .pop_if_empty()
            .push(folder)
            .push("");
        let credentials = Zeroizing::new(format!("{account}:{password}"));
        Ok(Self {
            agent: AGENT.clone(),
            base,
            auth: Zeroizing::new(format!("Basic {}", STANDARD.encode(credentials.as_bytes()))),
        })
    }
    pub fn request(
        &self,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: &str,
    ) -> Result<Reply, String> {
        if body.len() as u64 > MAX_RESPONSE_BYTES {
            return Err("同步快照超过 32 MiB，已暂停上传".into());
        }
        let url = self.base.join(path).map_err(|_| "云端路径无效")?;
        if url.origin() != self.base.origin() || !url.path().starts_with(self.base.path()) {
            return Err("云端路径越界".into());
        }
        let mut builder = ureq::http::Request::builder()
            .method(method)
            .uri(url.as_str())
            .header("Authorization", self.auth.as_str());
        for (name, value) in headers {
            builder = builder.header(*name, *value);
        }
        let response = if body.is_empty() {
            self.agent
                .run(builder.body(()).map_err(|_| "请求参数无效")?)
        } else {
            self.agent
                .run(builder.body(body).map_err(|_| "请求参数无效")?)
        }
        .map_err(|_| "无法连接同步服务器或请求超时")?;
        let status = response.status().as_u16();
        let etag = response
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        let body = response
            .into_body()
            .with_config()
            .limit(MAX_RESPONSE_BYTES)
            .read_to_string()
            .map_err(|error| match error {
                ureq::Error::Io(_) | ureq::Error::Timeout(_) => "无法连接同步服务器或请求超时",
                _ => "云端响应读取失败或文件过大",
            })?;
        Ok(Reply { status, etag, body })
    }
    pub fn mkdir(&self, path: &str) -> Result<(), String> {
        self.request("MKCOL", path, &[], "")?.require(&[201, 405])?;
        Ok(())
    }
    pub fn get(&self, path: &str) -> Result<Reply, String> {
        self.request("GET", path, &[], "")?.require(&[200, 404])
    }
    pub fn put(
        &self,
        path: &str,
        body: &str,
        condition: (&str, &str),
    ) -> Result<Option<String>, String> {
        let reply = self
            .request(
                "PUT",
                path,
                &[("Content-Type", "application/json"), condition],
                body,
            )?
            .require(&[200, 201, 204])?;
        Ok(reply.etag)
    }
    pub fn devices(&self, path: &str) -> Result<DeviceTags, String> {
        self.list(path)?
            .ok_or_else(|| "云端设备目录不存在，请在设置中重新连接".into())
    }
    pub fn list(&self, path: &str) -> Result<Option<DeviceTags>, String> {
        self.list_entries(path, false)
    }
    pub fn generations(&self) -> Result<Vec<String>, String> {
        Ok(self
            .list_entries("devices/", true)?
            .unwrap_or_default()
            .into_keys()
            .collect())
    }
    fn list_entries(&self, path: &str, generations: bool) -> Result<Option<DeviceTags>, String> {
        let r = self
            .request(
                "PROPFIND",
                path,
                &[("Depth", "1"), ("Content-Type", "application/xml")],
                r#"<D:propfind xmlns:D="DAV:"><D:prop><D:getetag/></D:prop></D:propfind>"#,
            )?
            .require(&[207, 404])?;
        if r.status == 404 {
            return Ok(None);
        }
        parse_list(
            &r.body,
            &self.base.join(path).map_err(|_| "目录无效")?,
            generations,
        )
        .map(Some)
    }
}
pub fn valid_device(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.bytes().all(|v| v.is_ascii_alphanumeric() || v == b'-')
}
fn normalize_percent_case(path: &str) -> Cow<'_, str> {
    if !path.contains('%') {
        return Cow::Borrowed(path);
    }
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && bytes[i + 1].is_ascii_hexdigit()
            && bytes[i + 2].is_ascii_hexdigit()
        {
            out.push(b'%');
            out.push(bytes[i + 1].to_ascii_uppercase());
            out.push(bytes[i + 2].to_ascii_uppercase());
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    // Replacing ASCII hex letters preserves valid UTF-8.
    Cow::Owned(String::from_utf8(out).unwrap())
}

fn parse_list(xml: &str, dir: &Url, generations: bool) -> Result<DeviceTags, String> {
    let doc = roxmltree::Document::parse(xml).map_err(|_| "WebDAV 目录响应无效")?;
    if !doc.root_element().has_tag_name(("DAV:", "multistatus")) {
        return Err("WebDAV 目录格式异常".into());
    }
    let dir_path = normalize_percent_case(dir.path());
    let mut out = BTreeMap::new();
    for resp in doc
        .root_element()
        .children()
        .filter(|n| n.has_tag_name(("DAV:", "response")))
    {
        let href = resp
            .children()
            .find(|n| n.has_tag_name(("DAV:", "href")))
            .and_then(|n| n.text())
            .ok_or("目录项缺少路径")?;
        let url = dir.join(href).map_err(|_| "无效的设备路径")?;
        if url.origin() != dir.origin() {
            return Err("设备路径与同步服务器不符".into());
        }
        let url_path = normalize_percent_case(url.path());
        let Some(name) = url_path.strip_prefix(dir_path.as_ref()) else {
            continue;
        };
        if generations {
            let generation = name.trim_end_matches('/');
            if crate::crypto::valid_generation(generation) {
                out.insert(generation.to_owned(), None);
            }
            continue;
        }
        let Some(id) = name.strip_suffix(".sync.json") else {
            continue;
        };
        if !valid_device(id) {
            return Err("设备编号格式异常".into());
        }
        let tag = resp
            .children()
            .filter(|n| n.has_tag_name(("DAV:", "propstat")))
            .find_map(|p| {
                let ok = p.children().any(|s| {
                    s.has_tag_name(("DAV:", "status"))
                        && s.text().and_then(|v| v.split_ascii_whitespace().nth(1)) == Some("200")
                });
                ok.then(|| {
                    p.descendants()
                        .find(|v| v.has_tag_name(("DAV:", "getetag")))
                        .and_then(|n| n.text())
                        .map(str::to_owned)
                })
                .flatten()
            });
        out.insert(id.into(), tag);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_list_matches_lowercase_percent_encoded_non_ascii_folder() {
        let dir = Url::parse("https://dav.example.com/dav/%E7%9B%90%E8%AE%B0/devices/0123456789abcdef0123456789abcdef/").unwrap();
        let xml = r#"<D:multistatus xmlns:D="DAV:">
            <D:response>
                <D:href>/dav/%e7%9b%90%e8%ae%b0/devices/0123456789abcdef0123456789abcdef/pc-1.sync.json</D:href>
                <D:propstat>
                    <D:prop><D:getetag>"tag-1"</D:getetag></D:prop>
                    <D:status>HTTP/1.1 200 OK</D:status>
                </D:propstat>
            </D:response>
        </D:multistatus>"#;
        let devices = parse_list(xml, &dir, false).unwrap();
        assert_eq!(devices.get("pc-1"), Some(&Some("\"tag-1\"".to_owned())));
    }
}
