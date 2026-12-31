//! Only GitHub release metadata and installers cross this boundary. Never reuse WebDAV credentials.
use serde_json::Value;
use std::{sync::LazyLock, time::Duration};
use tauri_plugin_opener::OpenerExt;

static RELEASES: LazyLock<String> = LazyLock::new(|| {
    let config: Value = serde_json::from_str(include_str!("../release.json")).unwrap();
    format!(
        "https://github.com/{}/releases",
        config["repository"].as_str().unwrap()
    )
});
const WINDOWS: &str = "Saltlog-windows-x64-setup.exe";
const ANDROID: &str = "Saltlog-android-arm64.apk";

fn version_code(version: &str) -> Result<u32, ()> {
    let mut parts = version.split('.');
    let mut code = 0u32;
    for limit in [2099, 999, 999] {
        let part = parts.next().ok_or(())?;
        let n: u32 = part.parse().map_err(|_| ())?;
        if n > limit || n.to_string() != part {
            return Err(());
        }
        code = code * 1000 + n;
    }
    (parts.next().is_none() && code != 0)
        .then_some(code)
        .ok_or(())
}

fn asset(version: &str, name: &str) -> String {
    format!("{}/download/v{version}/{name}", *RELEASES)
}

fn fetch(url: &str, limit: u64, timeout: u64) -> Result<Vec<u8>, ()> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .max_redirects(5)
        .timeout_connect(Some(Duration::from_secs(8)))
        .timeout_global(Some(Duration::from_secs(timeout)))
        .build()
        .into();
    let response = agent
        .get(url)
        .header("User-Agent", "Saltlog-Updater")
        .call()
        .map_err(|_| ())?;
    if response.status() != 200 {
        return Err(());
    }
    response
        .into_body()
        .with_config()
        .limit(limit)
        .read_to_vec()
        .map_err(|_| ())
}

fn latest_url() -> String {
    format!("{}/latest/download/latest.json", *RELEASES)
}

fn latest() -> Result<Value, ()> {
    serde_json::from_slice(&fetch(&latest_url(), 64 * 1024, 18)?).map_err(|_| ())
}

fn available<'a>(manifest: &'a Value, current: &str, android: bool) -> Result<Option<&'a str>, ()> {
    let version = manifest["version"].as_str().ok_or(())?;
    if version_code(version)? <= version_code(current)? {
        return Ok(None);
    }
    let win = &manifest["platforms"]["windows-x86_64"];
    if android {
        if manifest["android"]["url"] != asset(version, ANDROID) {
            return Err(());
        }
    } else if win["url"] != asset(version, WINDOWS)
        || win["signature"]
            .as_str()
            .is_none_or(|s| s.trim().is_empty())
    {
        return Err(());
    }
    Ok(Some(version))
}

#[tauri::command]
pub(crate) async fn check_update() -> Result<Option<String>, ()> {
    tauri::async_runtime::spawn_blocking(|| {
        let manifest = latest()?;
        Ok(available(
            &manifest,
            env!("CARGO_PKG_VERSION"),
            cfg!(target_os = "android"),
        )?
        .map(str::to_owned))
    })
    .await
    .map_err(|_| ())?
}

#[tauri::command]
pub(crate) fn open_releases(app: tauri::AppHandle) -> Result<(), ()> {
    app.opener()
        .open_url(format!("{}/latest", *RELEASES), None::<&str>)
        .map_err(|_| ())
}

#[cfg(target_os = "android")]
#[tauri::command]
pub(crate) fn download_apk(app: tauri::AppHandle, version: String) -> Result<(), ()> {
    if version_code(&version)? <= version_code(env!("CARGO_PKG_VERSION"))? {
        return Err(());
    }
    // The browser downloads the APK. PackageInstaller enforces the installed signing identity.
    app.opener()
        .open_url(asset(&version, ANDROID), None::<&str>)
        .map_err(|_| ())
}

#[cfg(windows)]
#[derive(Default)]
pub(crate) struct Pending(std::sync::Mutex<Option<(tauri_plugin_updater::Update, Vec<u8>)>>);

#[cfg(windows)]
#[tauri::command]
pub(crate) async fn download_update(app: tauri::AppHandle, version: String) -> Result<(), ()> {
    use tauri::Manager;
    use tauri_plugin_updater::UpdaterExt;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Pending>();
        let mut pending = state.0.try_lock().map_err(|_| ())?;
        *pending = None;
        let manifest = latest()?;
        if available(&manifest, env!("CARGO_PKG_VERSION"), false)? != Some(version.as_str()) {
            return Err(());
        }
        let update = app
            .updater_builder()
            .endpoints(vec![url::Url::parse(&latest_url()).map_err(|_| ())?])
            .map_err(|_| ())?
            .build()
            .map_err(|_| ())?
            .restore_update(manifest)
            .map_err(|_| ())?
            .ok_or(())?;
        if update.download_url.as_str() != asset(&version, WINDOWS) {
            return Err(());
        }
        let bytes = fetch(update.download_url.as_str(), 64 * 1024 * 1024, 300)?;
        update.verify(&bytes).map_err(|_| ())?;
        *pending = Some((update, bytes));
        Ok(())
    })
    .await
    .map_err(|_| ())?
}

#[cfg(windows)]
#[tauri::command]
pub(crate) fn install_update(
    pending: tauri::State<'_, Pending>,
    version: String,
) -> Result<(), ()> {
    let (update, bytes) = pending.0.try_lock().map_err(|_| ())?.take().ok_or(())?;
    if update.version != version {
        return Err(());
    }
    // The plugin verifies the signature and its signed version again before starting NSIS.
    update.install(bytes).map_err(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_new_stable_versions_of_the_expected_platform_are_offered() {
        let mut doc = json!({
            "version":"1.10.0",
            "platforms":{"windows-x86_64":{"url": asset("1.10.0", WINDOWS), "signature":"test"}},
            "android":{"url": asset("1.10.0", ANDROID)}
        });
        for android in [true, false] {
            assert_eq!(available(&doc, "1.9.99", android), Ok(Some("1.10.0")));
            assert_eq!(available(&doc, "1.10.0", android), Ok(None));
            assert_eq!(available(&doc, "2.0.0", android), Ok(None));
        }
        doc["android"]["url"] = json!("https://example.org/app.apk");
        doc["platforms"]["windows-x86_64"]["signature"] = json!("");
        assert!(available(&doc, "1.0.0", true).is_err());
        assert!(available(&doc, "1.0.0", false).is_err());
        for invalid in [
            "1.1",
            "01.1.0",
            "1.0.0-beta",
            "1.1000.0",
            "1.2.3/..",
            "0.0.0",
            "1.2.3.4",
        ] {
            assert!(version_code(invalid).is_err());
        }
        assert_eq!(version_code("1.2.3"), Ok(1_002_003));
    }
}
