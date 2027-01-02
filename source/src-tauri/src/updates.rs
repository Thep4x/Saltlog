//! Only GitHub release metadata and installers cross this boundary. Never reuse WebDAV credentials.
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::LazyLock,
    time::{Duration, SystemTime},
};
use tauri_plugin_opener::OpenerExt;

static RELEASE_CONFIG: LazyLock<(String, String)> = LazyLock::new(|| {
    let config: Value = serde_json::from_str(include_str!("../release.json")).unwrap();
    let repo = config["repository"].as_str().unwrap();
    let cert = config["androidCertificate"]
        .as_str()
        .unwrap()
        .to_ascii_lowercase();
    (format!("https://github.com/{repo}/releases"), cert)
});
const WINDOWS: &str = "Saltlog-windows-x64-setup.exe";
const ANDROID: &str = "Saltlog-android-arm64.apk";
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
const CHECKSUMS: &str = "SHA256SUMS.txt";
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
const UPDATE_CACHE_DIR: &str = "updates";
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
const ANDROID_STAGED_APK: &str = "Saltlog-update.apk";

fn releases_base() -> &'static str {
    &RELEASE_CONFIG.0
}

fn android_cert() -> &'static str {
    &RELEASE_CONFIG.1
}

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
    format!("{}/download/v{version}/{name}", releases_base())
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
    format!("{}/latest/download/latest.json", releases_base())
}

fn latest() -> Result<Value, ()> {
    serde_json::from_slice(&fetch(&latest_url(), 64 * 1024, 18)?).map_err(|_| ())
}

fn available<'a>(manifest: &'a Value, current: &str, android: bool) -> Result<Option<&'a str>, ()> {
    let version = manifest["version"].as_str().ok_or(())?;
    let next_code = version_code(version)?;
    if next_code <= version_code(current)? {
        return Ok(None);
    }
    let win = &manifest["platforms"]["windows-x86_64"];
    if android {
        let android_meta = &manifest["android"];
        if android_meta["url"] != asset(version, ANDROID)
            || android_meta["versionCode"].as_u64() != Some(u64::from(next_code))
            || !android_meta["certificateSha256"]
                .as_str()
                .is_some_and(|cert| cert.eq_ignore_ascii_case(android_cert()))
        {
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

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(digest.len() * 2);
    const HEX: &[u8; 16] = b"0123456789abcdef";
    for byte in digest {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn parse_sha256sum(content: &str, filename: &str) -> Option<String> {
    for raw_line in content.lines() {
        let line = raw_line.trim_end_matches('\r');
        let Some((hash, name)) = line.split_once("  ") else {
            continue;
        };
        if name == filename
            && hash.len() == 64
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn write_update_file(dir: &Path, filename: &str, bytes: &[u8]) -> Result<PathBuf, ()> {
    let _ = fs::remove_dir_all(dir);
    fs::create_dir_all(dir).map_err(|_| ())?;
    let temp = dir.join(".download.tmp");
    let target = dir.join(filename);
    let write_res = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        Ok(())
    })();
    if write_res.is_err() {
        let _ = fs::remove_file(&temp);
        return Err(());
    }
    if fs::rename(&temp, &target).is_err() {
        let _ = fs::remove_file(&temp);
        return Err(());
    }
    Ok(target)
}

#[cfg_attr(not(windows), allow(dead_code))]
fn parse_windows_updater_temp_version(name: &str) -> Option<u32> {
    let prefix = name.get(..8)?;
    if !prefix.eq_ignore_ascii_case("saltlog-") {
        return None;
    }
    let rest = &name[8..];
    let (ver, suffix) = rest.split_once("-updater-")?;
    if suffix.is_empty()
        || suffix.len() > 32
        || !suffix
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return None;
    }
    version_code(ver).ok()
}

#[cfg_attr(not(windows), allow(dead_code))]
fn cleanup_windows_temp_dirs_in(base: &Path, current_version: u32, now: SystemTime) {
    let Ok(entries) = fs::read_dir(base) else {
        return;
    };
    let stale_age = Duration::from_secs(3600);
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() || !file_type.is_dir() {
            continue;
        }
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        let Some(dir_version) = parse_windows_updater_temp_version(name_str) else {
            continue;
        };
        let is_older_or_current = dir_version <= current_version;
        let is_stale = entry
            .metadata()
            .ok()
            .and_then(|meta| meta.modified().ok())
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age >= stale_age);
        if is_older_or_current || is_stale {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

pub(crate) fn cleanup_stale_files(app: tauri::AppHandle) {
    #[cfg(windows)]
    {
        let _ = app;
        if let Ok(current_code) = version_code(env!("CARGO_PKG_VERSION")) {
            std::thread::spawn(move || {
                // Allow NSIS to finish exiting after relaunching the updated binary.
                std::thread::sleep(Duration::from_secs(4));
                cleanup_windows_temp_dirs_in(&std::env::temp_dir(), current_code, SystemTime::now());
            });
        }
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        std::thread::spawn(move || {
            let state = app.state::<Pending>();
            let Ok(pending) = state.0.try_lock() else {
                return;
            };
            if pending.is_none() {
                if let Ok(cache_dir) = app.path().app_cache_dir() {
                    let _ = fs::remove_dir_all(cache_dir.join(UPDATE_CACHE_DIR));
                }
                android_jni::cleanup_stale_updates();
            }
        });
    }
    #[cfg(not(any(windows, target_os = "android")))]
    {
        let _ = app;
    }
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
        .open_url(format!("{}/latest", releases_base()), None::<&str>)
        .map_err(|_| ())
}

#[cfg(target_os = "android")]
mod android_jni {
    use jni::{
        objects::{JClass, JObject, JString, JValue},
        JavaVM,
    };

    fn load_updater_class<'local, 'obj>(
        env: &mut jni::JNIEnv<'local>,
        app: &JObject<'obj>,
    ) -> jni::errors::Result<JClass<'local>> {
        let loader = env
            .call_method(app, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?
            .l()?;
        let name = env.new_string("com.statelog.desktop.AppUpdater")?;
        Ok(JClass::from(
            env.call_method(
                loader,
                "loadClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[JValue::Object(&name)],
            )?
            .l()?,
        ))
    }

    fn call_apk_method(
        method: &str,
        apk_path: &str,
        expected_version_code: u32,
        expected_cert: &str,
    ) -> Result<String, ()> {
        let context = ndk_context::android_context();
        let vm = unsafe { JavaVM::from_raw(context.vm().cast()) }.map_err(|_| ())?;
        let mut env = vm.attach_current_thread().map_err(|_| ())?;
        let app = unsafe { JObject::from_raw(context.context().cast()) };
        let result = env.with_local_frame(16, |env| -> jni::errors::Result<String> {
            let class = load_updater_class(env, &app)?;
            let path = env.new_string(apk_path)?;
            let cert = env.new_string(expected_cert)?;
            let output = env
                .call_static_method(
                    class,
                    method,
                    "(Landroid/content/Context;Ljava/lang/String;JLjava/lang/String;)Ljava/lang/String;",
                    &[
                        JValue::Object(&app),
                        JValue::Object(&path),
                        JValue::Long(i64::from(expected_version_code)),
                        JValue::Object(&cert),
                    ],
                )?
                .l()?;
            let jstr = JString::from(output);
            let text: String = env.get_string(&jstr)?.into();
            Ok(text)
        });
        if result.is_err() {
            let _ = env.exception_clear();
        }
        result.map_err(|_| ())
    }

    pub(super) fn verify_apk(
        apk_path: &str,
        expected_version_code: u32,
        expected_cert: &str,
    ) -> Result<String, ()> {
        call_apk_method("verifyApk", apk_path, expected_version_code, expected_cert)
    }

    pub(super) fn install_apk(
        apk_path: &str,
        expected_version_code: u32,
        expected_cert: &str,
    ) -> Result<String, ()> {
        call_apk_method("installApk", apk_path, expected_version_code, expected_cert)
    }

    pub(super) fn cleanup_stale_updates() {
        let context = ndk_context::android_context();
        let Ok(vm) = (unsafe { JavaVM::from_raw(context.vm().cast()) }) else {
            return;
        };
        let Ok(mut env) = vm.attach_current_thread() else {
            return;
        };
        let app = unsafe { JObject::from_raw(context.context().cast()) };
        let result = env.with_local_frame(12, |env| -> jni::errors::Result<()> {
            let class = load_updater_class(env, &app)?;
            env.call_static_method(
                class,
                "cleanupStaleUpdates",
                "(Landroid/content/Context;)V",
                &[JValue::Object(&app)],
            )?;
            Ok(())
        });
        if result.is_err() {
            let _ = env.exception_clear();
        }
    }
}

#[cfg(target_os = "android")]
#[derive(Default)]
pub(crate) struct Pending(std::sync::Mutex<Option<(String, u32, PathBuf)>>);

#[cfg(target_os = "android")]
#[tauri::command]
pub(crate) async fn download_update(app: tauri::AppHandle, version: String) -> Result<(), String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Pending>();
        let mut pending = state.0.try_lock().map_err(|_| "failed".to_string())?;
        *pending = None;

        let manifest = latest().map_err(|_| "failed".to_string())?;
        if available(&manifest, env!("CARGO_PKG_VERSION"), true).map_err(|_| "failed".to_string())?
            != Some(version.as_str())
        {
            return Err("failed".into());
        }
        let expected_code = version_code(&version).map_err(|_| "failed".to_string())?;
        let checksum_bytes =
            fetch(&asset(&version, CHECKSUMS), 16 * 1024, 18).map_err(|_| "failed".to_string())?;
        let checksum_text =
            std::str::from_utf8(&checksum_bytes).map_err(|_| "failed".to_string())?;
        let expected_sha256 =
            parse_sha256sum(checksum_text, ANDROID).ok_or_else(|| "failed".to_string())?;

        let apk_bytes = fetch(&asset(&version, ANDROID), 64 * 1024 * 1024, 300)
            .map_err(|_| "failed".to_string())?;
        if sha256_hex(&apk_bytes) != expected_sha256 {
            return Err("failed".into());
        }

        let cache_dir = app
            .path()
            .app_cache_dir()
            .map_err(|_| "failed".to_string())?;
        let update_dir = cache_dir.join(UPDATE_CACHE_DIR);
        let apk_path = write_update_file(&update_dir, ANDROID_STAGED_APK, &apk_bytes)
            .map_err(|_| "failed".to_string())?;
        let apk_path_str = apk_path.to_str().ok_or_else(|| {
            let _ = fs::remove_dir_all(&update_dir);
            "failed".to_string()
        })?;

        match android_jni::verify_apk(apk_path_str, expected_code, android_cert()) {
            Ok(status) if status == "ok" => {
                *pending = Some((version, expected_code, apk_path));
                Ok(())
            }
            Ok(status) if status == "mismatch" => {
                let _ = fs::remove_dir_all(&update_dir);
                Err("mismatch".into())
            }
            _ => {
                let _ = fs::remove_dir_all(&update_dir);
                Err("failed".into())
            }
        }
    })
    .await
    .map_err(|_| "failed".to_string())?
}

#[cfg(target_os = "android")]
#[tauri::command]
pub(crate) async fn install_update(
    app: tauri::AppHandle,
    version: String,
) -> Result<String, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let (expected_code, apk_path) = {
            let state = app.state::<Pending>();
            let pending = state.0.try_lock().map_err(|_| "failed".to_string())?;
            let (pending_ver, code, path) =
                pending.as_ref().ok_or_else(|| "failed".to_string())?;
            if pending_ver.as_str() != version.as_str() || !path.is_file() {
                return Err("failed".into());
            }
            (*code, path.clone())
        };
        let apk_path_str = apk_path.to_str().ok_or_else(|| "failed".to_string())?;
        match android_jni::install_apk(apk_path_str, expected_code, android_cert()) {
            Ok(status) if status == "installing" || status == "permission" => Ok(status),
            Ok(status) if status == "mismatch" => {
                let state = app.state::<Pending>();
                if let Ok(mut pending) = state.0.lock() {
                    *pending = None;
                }
                if let Ok(cache_dir) = app.path().app_cache_dir() {
                    let _ = fs::remove_dir_all(cache_dir.join(UPDATE_CACHE_DIR));
                }
                Err("mismatch".into())
            }
            _ => Err("failed".into()),
        }
    })
    .await
    .map_err(|_| "failed".to_string())?
}

#[cfg(windows)]
#[derive(Default)]
pub(crate) struct Pending(std::sync::Mutex<Option<(tauri_plugin_updater::Update, Vec<u8>)>>);

#[cfg(windows)]
#[tauri::command]
pub(crate) async fn download_update(app: tauri::AppHandle, version: String) -> Result<(), String> {
    use tauri::Manager;
    use tauri_plugin_updater::UpdaterExt;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Pending>();
        let mut pending = state.0.try_lock().map_err(|_| "failed".to_string())?;
        *pending = None;
        let manifest = latest().map_err(|_| "failed".to_string())?;
        if available(&manifest, env!("CARGO_PKG_VERSION"), false)
            .map_err(|_| "failed".to_string())?
            != Some(version.as_str())
        {
            return Err("failed".into());
        }
        let update = app
            .updater_builder()
            .endpoints(vec![
                url::Url::parse(&latest_url()).map_err(|_| "failed".to_string())?,
            ])
            .map_err(|_| "failed".to_string())?
            .build()
            .map_err(|_| "failed".to_string())?
            .restore_update(manifest)
            .map_err(|_| "failed".to_string())?
            .ok_or_else(|| "failed".to_string())?;
        if update.download_url.as_str() != asset(&version, WINDOWS) {
            return Err("failed".into());
        }
        let bytes = fetch(update.download_url.as_str(), 64 * 1024 * 1024, 300)
            .map_err(|_| "failed".to_string())?;
        update.verify(&bytes).map_err(|_| "failed".to_string())?;
        *pending = Some((update, bytes));
        Ok(())
    })
    .await
    .map_err(|_| "failed".to_string())?
}

#[cfg(windows)]
#[tauri::command]
pub(crate) fn install_update(
    pending: tauri::State<'_, Pending>,
    version: String,
) -> Result<String, String> {
    let (update, bytes) = pending
        .0
        .try_lock()
        .map_err(|_| "failed".to_string())?
        .take()
        .ok_or_else(|| "failed".to_string())?;
    if update.version != version {
        return Err("failed".into());
    }
    // The plugin verifies the signature and its signed version again before starting NSIS.
    update.install(bytes).map_err(|_| "failed".to_string())?;
    Ok("installing".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_new_stable_versions_of_the_expected_platform_are_offered() {
        let mut doc = json!({
            "version": "1.10.0",
            "platforms": {"windows-x86_64": {"url": asset("1.10.0", WINDOWS), "signature": "test"}},
            "android": {
                "url": asset("1.10.0", ANDROID),
                "versionCode": 1_010_000,
                "certificateSha256": android_cert()
            }
        });
        for android in [true, false] {
            assert_eq!(available(&doc, "1.9.99", android), Ok(Some("1.10.0")));
            assert_eq!(available(&doc, "1.10.0", android), Ok(None));
            assert_eq!(available(&doc, "2.0.0", android), Ok(None));
        }

        let mut bad_code = doc.clone();
        bad_code["android"]["versionCode"] = json!(1_009_000);
        assert!(available(&bad_code, "1.0.0", true).is_err());

        let mut bad_cert = doc.clone();
        bad_cert["android"]["certificateSha256"] = json!("0".repeat(64));
        assert!(available(&bad_cert, "1.0.0", true).is_err());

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

    #[test]
    fn checksum_parsing_and_staged_update_writes_replace_previous_files() {
        let digest = sha256_hex(b"saltlog-apk-bytes");
        assert_eq!(digest.len(), 64);
        let sums = format!(
            "{}  {WINDOWS}\r\n{}  {ANDROID}\n",
            "a".repeat(64),
            digest.to_uppercase()
        );
        assert_eq!(parse_sha256sum(&sums, ANDROID), Some(digest));
        assert_eq!(parse_sha256sum("not-a-hash  Saltlog-android-arm64.apk\n", ANDROID), None);
        assert_eq!(parse_sha256sum(&sums, "other.apk"), None);

        let dir = tempfile::tempdir().unwrap();
        let update_dir = dir.path().join(UPDATE_CACHE_DIR);
        fs::create_dir_all(&update_dir).unwrap();
        fs::write(update_dir.join("stale.apk"), b"old").unwrap();

        let staged = write_update_file(&update_dir, ANDROID_STAGED_APK, b"new-apk").unwrap();
        assert_eq!(fs::read(&staged).unwrap(), b"new-apk");
        let names: Vec<_> = fs::read_dir(&update_dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec![ANDROID_STAGED_APK]);
    }

    #[test]
    fn windows_updater_temp_cleanup_only_removes_matching_directories() {
        assert_eq!(
            parse_windows_updater_temp_version("Saltlog-1.0.2-updater-aB12cD"),
            Some(1_000_002)
        );
        assert_eq!(
            parse_windows_updater_temp_version("saltlog-1.0.3-updater-xyz987"),
            Some(1_000_003)
        );
        assert_eq!(parse_windows_updater_temp_version("Saltlog-1.0-updater-abc"), None);
        assert_eq!(parse_windows_updater_temp_version("OtherApp-1.0.2-updater-abc"), None);
        assert_eq!(parse_windows_updater_temp_version("Saltlog-1.0.2-updater-"), None);

        let root = tempfile::tempdir().unwrap();
        let old_dir = root.path().join("Saltlog-1.0.2-updater-old111");
        let cur_dir = root.path().join("saltlog-1.0.3-updater-cur222");
        let future_dir = root.path().join("Saltlog-1.0.4-updater-new333");
        let unrelated_dir = root.path().join("Saltlog-backup");
        let file_with_name = root.path().join("Saltlog-1.0.2-updater-file44");
        for dir in [&old_dir, &cur_dir, &future_dir, &unrelated_dir] {
            fs::create_dir_all(dir).unwrap();
            fs::write(dir.join("payload.bin"), b"data").unwrap();
        }
        fs::write(&file_with_name, b"keep").unwrap();

        cleanup_windows_temp_dirs_in(root.path(), 1_000_003, SystemTime::now());
        assert!(!old_dir.exists());
        assert!(!cur_dir.exists());
        assert!(future_dir.exists());
        assert!(unrelated_dir.exists());
        assert!(file_with_name.exists());

        // A future-version temp dir older than 1 hour is also reclaimed as stale.
        cleanup_windows_temp_dirs_in(
            root.path(),
            1_000_003,
            SystemTime::now() + Duration::from_secs(7200),
        );
        assert!(!future_dir.exists());
        assert!(unrelated_dir.exists());
        assert!(file_with_name.exists());
    }
}
