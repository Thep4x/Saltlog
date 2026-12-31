use crate::archive::{
    apply_sync, needs_confirm, now_ms, replace_file, Snapshot, SyncChanges, ARCHIVE_VERSION,
};
use crate::crypto::{self, Envelope, Key, Vault};
use crate::protection::protect;
use crate::webdav::{valid_device, Dav, DeviceTags, Reply, PARALLEL_REQUESTS};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::thread;
use zeroize::Zeroizing;

mod erase;

const CONFIG: &str = "sync-config.json";
const STATE: &str = "sync-state.json";
pub(crate) const DEVICE_IDS: &str = "sync-device-ids.json";
const VAULT: &str = "vault.json";
const ERASING: &str = "正在删除云端数据，请在原设备重试删除全部数据";
const SPACE_CHANGED: &str = "同步空间已变化，请重新操作";
const SYNC_TIME_PERSIST_INTERVAL_MS: u64 = 30_000;
static LAST_SYNC: Mutex<Option<(PathBuf, String, String, u64)>> = Mutex::new(None);

#[derive(Serialize, Deserialize)]
struct Config {
    server: String,
    folder: String,
    account: String,
    device: String,
    auto: bool,
    secrets: String,
}
#[derive(Deserialize)]
pub(crate) struct Input {
    server: String,
    folder: String,
    account: String,
    password: String,
    passphrase: String,
    auto: bool,
}
#[derive(Default, PartialEq, Serialize, Deserialize)]
struct State {
    #[serde(default)]
    archive_version: u64,
    #[serde(default)]
    checkpoint: String,
    generation: String,
    device: String,
    last_hash: String,
    synced_at: u64,
    seen: BTreeMap<String, String>,
}
#[derive(Default, Serialize, Deserialize)]
struct Secrets {
    password: String,
    passphrase: String,
}
impl Drop for Secrets {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.password.zeroize();
        self.passphrase.zeroize();
    }
}

fn json_text<T: Serialize>(v: &T) -> Result<String, String> {
    serde_json::to_string(v).map_err(|_| "序列化失败".into())
}
fn decode<T: DeserializeOwned>(s: &str) -> Result<T, String> {
    serde_json::from_str(s).map_err(|_| "配置或同步文件格式无效".into())
}
fn read<T: DeserializeOwned>(dir: &Path, name: &str) -> Result<Option<T>, String> {
    read_local_json(dir, name)?
        .transpose()
        .map_err(|_| "配置或同步文件格式无效".into())
}
fn read_local_json<T: DeserializeOwned>(
    dir: &Path,
    name: &str,
) -> Result<Option<serde_json::Result<T>>, String> {
    match fs::read(dir.join(name)) {
        Ok(raw) => Ok(Some(serde_json::from_slice(&raw))),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("无法读取 {name}：{e}")),
    }
}
fn read_state(dir: &Path) -> Result<State, String> {
    Ok(read_local_json::<State>(dir, STATE)?
        .and_then(Result::ok)
        .unwrap_or_default())
}
fn save<T: Serialize>(dir: &Path, name: &str, data: &T) -> Result<(), String> {
    replace_file(&dir.join(name), &json_text(data)?).map_err(|e| format!("无法保存 {name}：{e}"))
}

impl Config {
    fn secrets(&self) -> Result<Secrets, String> {
        let encoded = self
            .secrets
            .strip_prefix("v2:")
            .ok_or("请重新输入同步凭据")?;
        let blob = STANDARD.decode(encoded).map_err(|_| "凭据格式无效")?;
        let raw = Zeroizing::new(protect(&blob, false)?);
        let (target, secrets): (String, Secrets) =
            serde_json::from_slice(&raw).map_err(|_| "请重新输入同步凭据")?;
        if target != self.destination()? {
            return Err("请重新输入同步凭据".into());
        }
        Ok(secrets)
    }
    fn set_secrets(&mut self, s: &Secrets) -> Result<(), String> {
        let raw = Zeroizing::new(
            serde_json::to_vec(&(self.destination()?, s)).map_err(|_| "凭据序列化失败")?,
        );
        self.secrets = format!("v2:{}", STANDARD.encode(protect(&raw, true)?));
        Ok(())
    }
    fn dav(&self, s: &Secrets) -> Result<Dav, String> {
        Dav::new(&self.server, &self.folder, &self.account, &s.password)
    }
    fn destination(&self) -> Result<String, String> {
        let server = url::Url::parse(&self.server).map_err(|_| "服务器地址无效")?;
        json_hash(&(server.as_str(), &self.folder, &self.account))
    }
    fn remember_device(&self, dir: &Path) -> Result<(), String> {
        let Ok(destination) = self.destination() else {
            return Ok(());
        };
        if !valid_device(&self.device) {
            return Ok(());
        }
        let mut devices = remembered_devices(dir)?;
        if devices.get(&destination) != Some(&self.device) {
            devices.insert(destination, self.device.clone());
            save(dir, DEVICE_IDS, &devices)?;
        }
        Ok(())
    }
    fn select_device(&mut self, dir: &Path, previous: Option<&Config>) -> Result<(), String> {
        if let Some(previous) = previous.filter(|c| valid_device(&c.device)) {
            self.device.clone_from(&previous.device);
            return Ok(());
        }
        let devices = remembered_devices(dir)?;
        self.device = match devices.get(&self.destination()?) {
            Some(id) => id.clone(),
            None => format!(
                "{}-{}",
                if cfg!(target_os = "android") {
                    "android"
                } else {
                    "pc"
                },
                crypto::random_id()?
            ),
        };
        Ok(())
    }
}
fn remembered_devices(dir: &Path) -> Result<BTreeMap<String, String>, String> {
    Ok(read_local_json::<BTreeMap<String, Value>>(dir, DEVICE_IDS)?
        .and_then(Result::ok)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(destination, id)| {
            let id = id.as_str().filter(|id| valid_device(id))?;
            Some((destination, id.to_owned()))
        })
        .collect())
}
fn configured(dir: &Path) -> Result<Config, String> {
    read(dir, CONFIG)?.ok_or_else(|| "请先配置同步".into())
}

fn try_lock(dir: &Path) -> Result<Option<File>, String> {
    let f = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("sync.lock"))
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "android")]
    {
        use std::os::fd::AsRawFd;
        loop {
            if unsafe { libc::flock(f.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
                return Ok(Some(f));
            }
            let e = io::Error::last_os_error();
            match e.kind() {
                io::ErrorKind::WouldBlock => return Ok(None),
                io::ErrorKind::Interrupted => continue,
                _ => return Err(e.to_string()),
            }
        }
    }
    #[cfg(not(target_os = "android"))]
    match f.try_lock() {
        Ok(()) => Ok(Some(f)),
        Err(fs::TryLockError::WouldBlock) => Ok(None),
        Err(fs::TryLockError::Error(e)) => Err(e.to_string()),
    }
}
async fn job<T: Send + 'static>(
    app: tauri::AppHandle,
    f: impl FnOnce(PathBuf) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let dir = crate::resolve_data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || f(dir))
        .await
        .map_err(|_| "同步任务中断")?
}
fn exclusive(dir: &Path) -> Result<File, String> {
    try_lock(dir)?.ok_or_else(|| "另一项同步操作正在进行，请稍后再试".into())
}

fn space(v: &Vault) -> String {
    format!("devices/{}/", v.generation)
}
fn device_file(v: &Vault, id: &str) -> String {
    format!("{}{id}.sync.json", space(v))
}
fn read_vault(d: &Dav, secret: &Secrets) -> Result<(Vault, Key, Option<String>), String> {
    open_vault(d.get(VAULT)?, secret)
}
fn open_vault(r: Reply, secret: &Secrets) -> Result<(Vault, Key, Option<String>), String> {
    if r.status == 404 || r.body == erase::EMPTY_VAULT {
        return Err("云端空间已不存在。请在设置中重新连接并确认创建".into());
    }
    let v: Vault = decode(&r.body)?;
    let k = v.unlock(&secret.passphrase)?;
    if v.rotation.as_deref() == Some("delete") {
        return Err(ERASING.into());
    }
    if v.rotation.is_some() {
        return Err("云端正在更换口令。如果操作已中断，可在设置中保存并测试以恢复".into());
    }
    Ok((v, k, r.etag))
}
fn strong(tag: Option<&str>) -> Option<&str> {
    tag.map(str::trim).filter(|t| {
        if let Some(quoted) = t.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
            return !quoted.is_empty()
                && quoted
                    .bytes()
                    .all(|b| b == b'!' || (b'#'..=b'~').contains(&b));
        }
        // Nutstore returns and compares these entity tags without quotes.
        !t.is_empty()
            && !t.starts_with("W/")
            && !t.starts_with("w/")
            && t.bytes()
                .all(|b| b.is_ascii_graphic() && !matches!(b, b'"' | b'*' | b','))
    })
}
fn verify_upload_generation(
    d: &Dav,
    secret: &Secrets,
    generation: &str,
    tag: Option<&str>,
) -> Result<(), String> {
    // A passphrase rotation freezes the old vault before merging its snapshots.
    // Check the fence after the upload, letting unchanged vaults reply without a body.
    let r = if let Some(tag) = strong(tag) {
        let reply = d.request("GET", VAULT, &[("If-None-Match", tag)], "")?;
        match reply.status {
            304 => return Ok(()),
            // A server can accept literal bare tags for writes but reject them on GET.
            400 | 412 => d.get(VAULT)?,
            _ => reply.require(&[200, 404])?,
        }
    } else {
        d.get(VAULT)?
    };
    let (current, _, _) = open_vault(r, secret)?;
    if current.generation != generation {
        return Err("云端口令已变更，请重新连接".into());
    }
    Ok(())
}
fn json_hash<T: Serialize>(v: &T) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    // Legacy/imported JSON may order identical record fields differently on each device.
    let mut canonical = serde_json::to_value(v).map_err(|_| "无法计算快照摘要")?;
    canonical.sort_all_objects();
    // Stream canonical JSON into the digest without a second full snapshot string.
    let mut writer = io::BufWriter::new(Sha256::new());
    serde_json::to_writer(&mut writer, &canonical).map_err(|_| "无法计算快照摘要")?;
    let digest = writer.into_inner().map_err(|_| "无法计算快照摘要")?;
    Ok(format!("{:x}", digest.finalize()))
}

// An isolated, random probe verifies create-only PUT before touching shared metadata.
fn check_conditions(d: &Dav) -> Result<(), String> {
    let p = format!(".saltlog-{}.tmp", crypto::random_id()?);
    d.put(&p, "{}", ("If-None-Match", "*"))?;
    let duplicate = d.request("PUT", &p, &[("If-None-Match", "*")], "{}")?;
    let stale = d.request("PUT", &p, &[("If-Match", r#""invalid-saltlog-tag""#)], "{}")?;
    d.request("DELETE", &p, &[], "")?.require(&[200, 204])?;
    if duplicate.status != 412 || stale.status != 412 {
        return Err("服务器不支持条件写入，无法安全创建或更换同步空间".into());
    }
    Ok(())
}
fn prepare_generation(d: &Dav, v: &Vault) -> Result<(), String> {
    d.mkdir("devices/")?;
    d.mkdir(&space(v))
}
fn info(dir: &Path) -> Result<Value, String> {
    let c = match read_local_json::<Config>(dir, CONFIG)? {
        None => return Ok(json!({"configured":false,"auto":true})),
        Some(Ok(c)) if valid_device(&c.device) && c.destination().is_ok() => c,
        Some(_) => {
            return Ok(json!({"configured":false,"auto":true,"configInvalid":true}));
        }
    };
    if !c.secrets.starts_with("v2:") {
        // Old Android configs contained only base64. Rewrap them in place, but
        // never transmit credentials that weren't bound to a verified target.
        #[cfg(target_os = "android")]
        if !c.secrets.starts_with("retired:") && !c.secrets.is_empty() {
            if let Some(_lock) = try_lock(dir)? {
                if let Some(mut old) = read::<Config>(dir, CONFIG)? {
                    if old.secrets == c.secrets {
                        old.secrets = format!(
                            "retired:{}",
                            STANDARD.encode(protect(old.secrets.as_bytes(), true)?)
                        );
                        save(dir, CONFIG, &old)?;
                    }
                }
            }
        }
        return Ok(
            json!({"configured": false, "configInvalid":true, "needsCredentials":true,
            "server":c.server, "account":c.account, "folder":c.folder, "auto":c.auto}),
        );
    }
    let state = read_state(dir)?;
    let synced_at = if state.device == c.device {
        LAST_SYNC
            .lock()
            .ok()
            .and_then(|last| {
                last.as_ref()
                    .filter(|(path, device, generation, _)| {
                        path == dir && device == &c.device && generation == &state.generation
                    })
                    .map(|(_, _, _, time)| *time)
            })
            .unwrap_or(0)
            .max(state.synced_at)
    } else {
        0
    };
    Ok(json!({
        "configured": true,
        "deleteTarget": erase::target(&c, &state)?,
        "server": c.server,
        "folder": c.folder,
        "account": c.account,
        "device": c.device,
        "auto": c.auto,
        "hasPassword": true,
        "hasPassphrase": true,
        "syncedAt": synced_at
    }))
}
#[tauri::command]
pub(crate) async fn get_sync_config(app: tauri::AppHandle) -> Result<Value, String> {
    job(app, |dir| info(&dir)).await
}

#[tauri::command]
pub(crate) async fn save_sync_config(
    app: tauri::AppHandle,
    input: Input,
    create: bool,
    recovery: Option<String>,
) -> Result<Value, String> {
    job(app, move |dir| {
        save_sync_config_with(&dir, input, create, recovery, Config::dav)
    })
    .await
}

fn save_sync_config_with(
    dir: &Path,
    input: Input,
    create: bool,
    recovery: Option<String>,
    make_dav: impl FnOnce(&Config, &Secrets) -> Result<Dav, String>,
) -> Result<Value, String> {
    let _lock = exclusive(dir)?;
    let old = read_local_json::<Config>(dir, CONFIG)?.and_then(Result::ok);
    let server = input.server.trim().trim_end_matches('/').to_string();
    let folder = input.folder.trim().to_string();
    let account = input.account.trim().to_string();
    let same = old
        .as_ref()
        .filter(|c| c.server == server && c.folder == folder && c.account == account);
    let mut secret = same
        .filter(|_| input.password.is_empty() || input.passphrase.is_empty())
        .and_then(|c| c.secrets().ok())
        .unwrap_or_default();
    if !input.password.is_empty() {
        secret.password = input.password;
    }
    if !input.passphrase.is_empty() {
        secret.passphrase = input.passphrase;
    }
    if secret.password.is_empty() || secret.passphrase.is_empty() {
        return Err("请重新输入同步凭据".into());
    }
    let mut c = Config {
        server,
        folder,
        account,
        auto: input.auto,
        secrets: String::new(),
        device: String::new(),
    };
    c.select_device(dir, same)?;
    c.set_secrets(&secret)?;
    let d = make_dav(&c, &secret)?;
    // Some WebDAV servers return 409 when a child is requested below a
    // collection that has not been created yet. In this initial probe,
    // both 404 and 409 mean that the sync space still needs creation.
    let r = d
        .request("GET", VAULT, &[], "")?
        .require(&[200, 404, 409])?;
    let generation = if r.status == 200 && r.body == erase::EMPTY_VAULT {
        if !create {
            return Ok(json!({"needsCreate":true}));
        }
        let tag = strong(r.etag.as_deref()).ok_or(SPACE_CHANGED)?;
        erase::check_erase_conditions(&d, tag)?;
        let (v, _) = Vault::create(&secret.passphrase)?;
        prepare_generation(&d, &v)?;
        d.put(VAULT, &json_text(&v)?, ("If-Match", tag))?;
        v.generation
    } else if matches!(r.status, 404 | 409) {
        if !create {
            return Ok(json!({"needsCreate":true}));
        }
        let created = d
            .request("MKCOL", "", &[], "")?
            .require(&[201, 405])?
            .status
            == 201;
        // Only the client which atomically created an absent collection may initialize it without CAS.
        // For a pre-existing directory, verify create-only/conditional writes before publishing a vault.
        if !created {
            check_conditions(&d)?;
        }
        let (v, _) = Vault::create(&secret.passphrase)?;
        prepare_generation(&d, &v)?;
        d.put(VAULT, &json_text(&v)?, ("If-None-Match", "*"))?;
        v.generation
    } else {
        let mut v: Vault = decode(&r.body)?;
        v.unlock(&secret.passphrase)?;
        if let Some(token) = &v.rotation {
            if token == "delete" {
                return Err(ERASING.into());
            }
            if !create || recovery.as_ref() != Some(token) {
                return Ok(json!({"needsCreate":true,"rotation":token}));
            }
            recover_rotation(&d, &mut v, r.etag.as_deref())?;
        }
        let devices = d.list(&space(&v))?;
        let previous = read_state(dir)?;
        let emptied = devices.as_ref().is_some_and(BTreeMap::is_empty)
            && previous.generation == v.generation
            && previous.device == c.device
            && previous.synced_at != 0;
        if devices.is_none() || emptied {
            if !create {
                return Ok(json!({"needsCreate":true,"recovery":true}));
            }
            if devices.is_none() {
                prepare_generation(&d, &v)?;
            }
            save(dir, STATE, &State::default())?;
        }
        v.generation
    };
    // Keep identities for destinations even when switching or disconnecting.
    if let Some(old) = old {
        old.remember_device(dir)?;
    }
    c.remember_device(dir)?;
    remember_generation(dir, &c, generation)?;
    save(dir, CONFIG, &c)?;
    info(dir)
}

// Only an explicit connection or a successful rotation may join a replacement vault.
fn remember_generation(dir: &Path, c: &Config, generation: String) -> Result<(), String> {
    let state = read_state(dir)?;
    if state.device != c.device || state.generation != generation {
        save(
            dir,
            STATE,
            &State {
                device: c.device.clone(),
                generation,
                ..Default::default()
            },
        )?;
    }
    Ok(())
}
fn recover_rotation(d: &Dav, v: &mut Vault, tag: Option<&str>) -> Result<(), String> {
    let tag = strong(tag).ok_or("服务器未提供强 ETag，无法恢复")?;
    v.rotation = None;
    d.put(VAULT, &json_text(v)?, ("If-Match", tag))?;
    Ok(())
}

fn disconnect(dir: &Path) -> Result<(), String> {
    if let Some(Ok(c)) = read_local_json::<Config>(dir, CONFIG)? {
        c.remember_device(dir)?;
    }
    for name in [CONFIG, STATE] {
        match fs::remove_file(dir.join(name)) {
            Ok(()) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e.to_string()),
        }
    }
    if let Ok(mut last) = LAST_SYNC.lock() {
        if last.as_ref().is_some_and(|(path, _, _, _)| path == dir) {
            *last = None;
        }
    }
    crypto::forget_key();
    Ok(())
}

#[tauri::command]
pub(crate) async fn clear_sync_config(app: tauri::AppHandle) -> Result<(), String> {
    job(app, |dir| {
        let _lock = exclusive(&dir)?;
        disconnect(&dir)
    })
    .await
}

#[tauri::command]
pub(crate) async fn delete_all_data(
    app: tauri::AppHandle,
    confirmation: String,
    known_revision: String,
    target: Option<String>,
) -> Result<crate::archive::MutationResult, String> {
    job(app, move |dir| {
        erase::delete_all(
            &dir,
            &confirmation,
            &known_revision,
            target.as_deref(),
            Config::dav,
        )
    })
    .await
}

fn fetch_snapshot(
    d: &Dav,
    v: &Vault,
    k: &Key,
    id: &str,
) -> Result<(Snapshot, Option<String>, bool), String> {
    let r = d.get(&device_file(v, id))?.require(&[200])?;
    let (snap, _, migrated) = decode_snapshot(&r.body, v, k, id)?;
    Ok((snap, r.etag, migrated))
}
fn decode_snapshot(
    body: &str,
    v: &Vault,
    k: &Key,
    id: &str,
) -> Result<(Snapshot, u64, bool), String> {
    let env: Envelope = decode(body)?;
    let raw = env
        .open(k, &v.generation, id)
        .map_err(|_| format!("设备 {id} 的同步文件无法解密"))?;
    let s: Snapshot =
        serde_json::from_slice(&raw).map_err(|_| format!("设备 {id} 的记录格式无效"))?;
    Ok((s.merge(&[])?, env.updated_at, s.version < ARCHIVE_VERSION))
}
fn upload(
    d: &Dav,
    v: &Vault,
    k: &Key,
    id: &str,
    s: &Snapshot,
    condition: (&str, &str),
) -> Result<Option<String>, String> {
    let env = Envelope::seal(k, &v.generation, id, json_text(s)?.as_bytes())?;
    d.put(&device_file(v, id), &json_text(&env)?, condition)
}
fn synchronize(
    dir: &Path,
    c: &Config,
    secret: &Secrets,
    confirmation: Option<&str>,
    day: Option<&str>,
) -> Result<Value, String> {
    synchronize_with(&c.dav(secret)?, dir, c, secret, confirmation, day)
}

fn vault_and_devices(
    d: &Dav,
    secret: &Secrets,
    cached_generation: &str,
) -> Result<(Vault, Key, Option<String>, DeviceTags), String> {
    if !crypto::valid_generation(cached_generation) {
        let (v, k, tag) = read_vault(d, secret)?;
        let listing = d.devices(&space(&v))?;
        return Ok((v, k, tag, listing));
    }
    let (v, k, tag, listing) = thread::scope(|scope| {
        let list = thread::Builder::new()
            .spawn_scoped(scope, || {
                d.devices(&format!("devices/{cached_generation}/"))
            })
            .map_err(|_| "无法启动同步请求")?;
        let vault = read_vault(d, secret);
        let listing = list.join().map_err(|_| "同步请求中断")?;
        let (v, k, tag) = vault?;
        Ok::<_, String>((v, k, tag, listing))
    })?;
    let listing = if v.generation == cached_generation {
        listing?
    } else {
        d.devices(&space(&v))?
    };
    Ok((v, k, tag, listing))
}

fn fetch_devices<'a, T: Send>(
    ids: &[&'a str],
    fetch: impl Fn(&str) -> Result<T, String> + Sync,
) -> Result<Vec<(&'a str, T)>, String> {
    let mut output = Vec::with_capacity(ids.len());
    for batch in ids.chunks(PARALLEL_REQUESTS) {
        if let [id] = batch {
            output.push((*id, fetch(id)?));
            continue;
        }
        thread::scope(|scope| {
            let fetch = &fetch;
            let jobs = batch
                .iter()
                .map(|&id| {
                    let task = thread::Builder::new()
                        .spawn_scoped(scope, move || fetch(id))
                        .map_err(|_| "无法启动同步请求")?;
                    Ok((id, task))
                })
                .collect::<Result<Vec<_>, String>>()?;
            for (id, task) in jobs {
                output.push((id, task.join().map_err(|_| "同步请求中断")??));
            }
            Ok::<(), String>(())
        })?;
    }
    Ok(output)
}

fn synchronize_with(
    d: &Dav,
    dir: &Path,
    c: &Config,
    secret: &Secrets,
    confirmation: Option<&str>,
    day: Option<&str>,
) -> Result<Value, String> {
    let state = read_state(dir)?;
    let cached_generation = if state.device == c.device {
        &state.generation
    } else {
        ""
    };
    let (v, k, vault_tag, listing) = vault_and_devices(d, secret, cached_generation)?;
    if !cached_generation.is_empty() && cached_generation != v.generation {
        return Err("云端空间已更换，请检查本机数据后重新连接".into());
    }
    if listing.is_empty()
        && state.device == c.device
        && state.generation == v.generation
        && state.synced_at != 0
    {
        return Err("云端设备目录已清空，请在设置中重新连接并确认恢复".into());
    }
    let (snap, checkpoint) = Snapshot::load_checkpoint(dir)?;
    let local = snap.into_normalized()?;
    let local_hash = json_hash(&local)?;
    let cached = state.archive_version == ARCHIVE_VERSION
        && state.device == c.device
        && state.generation == v.generation
        && (state.last_hash == local_hash
            || checkpoint.as_deref() == Some(state.checkpoint.as_str()));
    let mut seen = BTreeMap::new();
    let mut own_hash = None;
    let mut own_tag = None;
    let mut pending = Vec::new();
    let mut peers = Vec::new();
    for (id, listed) in &listing {
        let tag = strong(listed.as_deref());
        let known = strong(state.seen.get(id).map(String::as_str));
        let cached_tag = known.filter(|known| {
            cached && tag.is_some_and(|tag| tag.trim_matches('"') == known.trim_matches('"'))
        });
        if let Some(cached_tag) = cached_tag {
            seen.insert(id.clone(), cached_tag.into());
            if *id == c.device {
                own_hash = Some(state.last_hash.clone());
                own_tag = Some(cached_tag.to_owned());
            }
        } else {
            pending.push(id.as_str());
        }
    }
    for (id, (snap, actual, migrated)) in
        fetch_devices(&pending, |id| fetch_snapshot(d, &v, &k, id))?
    {
        if let Some(t) = strong(actual.as_deref()) {
            seen.insert(id.to_owned(), t.into());
        }
        if id == c.device {
            if !migrated {
                own_hash = Some(json_hash(&snap)?);
            }
            own_tag = actual;
        }
        peers.push(snap);
    }
    let next = (!peers.is_empty())
        .then(|| local.merge(&peers))
        .transpose()?;
    let mut allowed = None;
    let merged = next.as_ref().unwrap_or(&local);
    if next.is_some() {
        let removed = local.removed_ids(merged);
        if needs_confirm(removed.len(), local.records.len()) {
            let token = json_hash(&(&v.generation, &c.device, &removed))?;
            if confirmation != Some(&token) {
                return Ok(json!({"needsConfirm":true,"count":removed.len(),"token":token}));
            }
            allowed = Some(removed);
        }
    }
    let next_hash = next
        .as_ref()
        .map(json_hash)
        .transpose()?
        .unwrap_or_else(|| local_hash.clone());
    let pushed = own_hash.as_deref() != Some(next_hash.as_str());
    if pushed {
        let cond = if listing.contains_key(&c.device) {
            ("If-Match", strong(own_tag.as_deref()).unwrap_or("*"))
        } else {
            ("If-None-Match", "*")
        };
        let etag = upload(d, &v, &k, &c.device, merged, cond)?;
        // Lost-response retries download our actual envelope before deciding to PUT again.
        seen.remove(&c.device);
        if let Some(etag) = strong(etag.as_deref()) {
            seen.insert(c.device.clone(), etag.to_owned());
        }
        verify_upload_generation(d, secret, &v.generation, vault_tag.as_deref())?;
    }
    // Re-read inside data.lock. Concurrent local additions/deletions survive and get pushed on the next pass.
    // Persist the merge checkpoint alongside the archive. A restored older backup forces a fresh pull.
    let next_checkpoint = json_hash(&(&v.generation, &c.device, &next_hash))?;
    let applied = if next_hash == local_hash && checkpoint.as_deref() == Some(&next_checkpoint) {
        SyncChanges::default()
    } else {
        apply_sync(dir, day, merged, allowed.as_deref(), Some(&next_checkpoint))?
    };
    let mut synced_at = now_ms();
    let mut next_state = State {
        archive_version: ARCHIVE_VERSION,
        checkpoint: next_checkpoint,
        generation: v.generation,
        device: c.device.clone(),
        seen,
        last_hash: next_hash,
        synced_at: state.synced_at,
    };
    if next_state.device == state.device && next_state.generation == state.generation {
        synced_at = synced_at.max(state.synced_at);
    }
    // Bound the restart timestamp lag without fsyncing every unchanged poll.
    if next_state != state
        || synced_at.saturating_sub(state.synced_at) >= SYNC_TIME_PERSIST_INTERVAL_MS
    {
        next_state.synced_at = synced_at;
        save(dir, STATE, &next_state)?;
    }
    if let Ok(mut last) = LAST_SYNC.lock() {
        *last = Some((
            dir.to_owned(),
            c.device.clone(),
            next_state.generation,
            synced_at,
        ));
    }
    Ok(json!({
        "syncedAt": synced_at,
        "pushed": pushed,
        "pulledDeleted": applied.removed,
        "pulledAdded": applied.added,
        "recordsChanged": applied.records_changed,
        "backupError": applied.backup_error
    }))
}
#[tauri::command]
pub(crate) async fn sync_now(
    app: tauri::AppHandle,
    confirmation: Option<String>,
    day: Option<String>,
) -> Result<Value, String> {
    job(app, move |dir| {
        let Some(_lock) = try_lock(&dir)? else {
            return Ok(json!({"skipped":true}));
        };
        let c = configured(&dir)?;
        synchronize(
            &dir,
            &c,
            &c.secrets()?,
            confirmation.as_deref(),
            day.as_deref(),
        )
    })
    .await
}

#[tauri::command]
pub(crate) async fn list_sync_devices(app: tauri::AppHandle) -> Result<Value, String> {
    job(app, |dir| {
        let _lock = exclusive(&dir)?;
        let c = configured(&dir)?;
        let secret = c.secrets()?;
        let d = c.dav(&secret)?;
        let (v, k, _) = read_vault(&d, &secret)?;
        let mut devices = Vec::new();
        let listing = d.devices(&space(&v))?;
        let ids: Vec<_> = listing.keys().map(String::as_str).collect();
        for (id, reply) in fetch_devices(&ids, |id| d.get(&device_file(&v, id))?.require(&[200]))? {
            let updated = decode_snapshot(&reply.body, &v, &k, id)
                .ok()
                .map(|(_, time, _)| time);
            let fingerprint = crypto::hash(reply.body.as_bytes());
            devices.push(json!({
                "id":id,"own":id==c.device,"updatedAt":updated,
                "fingerprint":fingerprint,"generation":v.generation
            }));
        }
        Ok(json!(devices))
    })
    .await
}
#[tauri::command]
pub(crate) async fn remove_sync_device(
    app: tauri::AppHandle,
    id: String,
    generation: String,
    fingerprint: String,
    discard: bool,
) -> Result<(), String> {
    job(app, move |dir| {
        let _lock = exclusive(&dir)?;
        let c = configured(&dir)?;
        let secret = c.secrets()?;
        let d = c.dav(&secret)?;
        remove_device_with(
            &d,
            &dir,
            &c,
            &secret,
            &id,
            (&generation, &fingerprint),
            discard,
        )
    })
    .await
}

fn remove_device_with(
    d: &Dav,
    dir: &Path,
    c: &Config,
    secret: &Secrets,
    id: &str,
    (generation, fingerprint): (&str, &str),
    discard: bool,
) -> Result<(), String> {
    if id == c.device || !valid_device(id) {
        return Err("不能移除本机或无效的设备".into());
    }
    let (v, k, _) = read_vault(d, secret)?;
    if v.generation != generation {
        return Err("设备文件已变化，请刷新列表".into());
    }
    let path = device_file(&v, id);
    let r = d.get(&path)?.require(&[200])?;
    if crypto::hash(r.body.as_bytes()) != fingerprint {
        return Err("设备文件已变化，请刷新列表".into());
    }
    match decode_snapshot(&r.body, &v, &k, id) {
        Ok((remote, _, _)) => {
            let local = Snapshot::load(dir)?.into_normalized()?;
            if local.merge(&[remote])? != local {
                return Err("请先完成同步再移除该设备".into());
            }
        }
        Err(e) if !discard => return Err(e),
        Err(_) => (),
    }
    let tag = strong(r.etag.as_deref()).ok_or("服务器未提供强 ETag，无法安全移除设备")?;
    d.request("DELETE", &path, &[("If-Match", tag)], "")?
        .require(&[200, 204])?;
    Ok(())
}

// Freeze ordinary writers before changing the vault or deleting its snapshots.
fn freeze_vault(d: &Dav, vault: &mut Vault, tag: &str, marker: String) -> Result<String, String> {
    vault.rotation = Some(marker);
    let tagged = d.put(VAULT, &json_text(vault)?, ("If-Match", tag))?;
    if let Some(tag) = strong(tagged.as_deref()) {
        return Ok(tag.to_owned());
    }
    let frozen = d.get(VAULT)?.require(&[200])?;
    let actual: Vault = decode(&frozen.body)?;
    if actual.generation != vault.generation || actual.rotation != vault.rotation {
        return Err(SPACE_CHANGED.into());
    }
    Ok(strong(frozen.etag.as_deref())
        .ok_or("服务器未提供轮换标记的 ETag")?
        .to_owned())
}

fn rotate_passphrase(
    d: &Dav,
    dir: &Path,
    c: &Config,
    secret: &Secrets,
    passphrase: &str,
    day: Option<&str>,
) -> Result<(), String> {
    let result = synchronize_with(d, dir, c, secret, None, day)?;
    if result["needsConfirm"] == true {
        return Err("请先完成同步并确认删除".into());
    }
    check_conditions(d)?;
    let (mut old, old_key, tag) = read_vault(d, secret)?;
    let tag = strong(tag.as_deref()).ok_or("服务器未提供强 ETag，无法安全更换口令")?;
    let original = json_text(&old)?;
    let fence = freeze_vault(d, &mut old, tag, crypto::random_id()?)?;
    // The upload revalidates the vault. Old-generation writers racing the fence
    // keep their local changes for retry unless the rotation could read them.
    let publish = (|| -> Result<(), String> {
        let listing = d.devices(&space(&old))?;
        let ids: Vec<_> = listing.keys().map(String::as_str).collect();
        let peers: Vec<_> = fetch_devices(&ids, |id| {
            fetch_snapshot(d, &old, &old_key, id).map(|(snapshot, _, _)| snapshot)
        })?
        .into_iter()
        .map(|(_, snapshot)| snapshot)
        .collect();
        let local = Snapshot::load(dir)?;
        let snap = local.merge(&peers)?;
        if needs_confirm(local.removed_ids(&snap).len(), local.records.len()) {
            return Err("轮换期间发现批量删除，请先完成同步确认".into());
        }
        let (v, k) = Vault::create(passphrase)?;
        prepare_generation(d, &v)?;
        upload(d, &v, &k, &c.device, &snap, ("If-None-Match", "*"))?;
        if fetch_snapshot(d, &v, &k, &c.device)?.0 != snap {
            return Err("新空间校验失败".into());
        }
        let document = json_text(&v)?;
        if let Err(error) = d.put(VAULT, &document, ("If-Match", &fence)) {
            // The server may have published successfully before losing the response.
            if !d
                .get(VAULT)
                .is_ok_and(|r| r.status == 200 && r.body == document)
            {
                return Err(error);
            }
        }
        remember_generation(dir, c, v.generation)
    })();
    if publish.is_err() {
        // If publication succeeded, this stale condition cannot revert it.
        let _ = d.put(VAULT, &original, ("If-Match", &fence));
    }
    publish
}

#[tauri::command]
pub(crate) async fn change_sync_passphrase(
    app: tauri::AppHandle,
    passphrase: String,
    day: Option<String>,
) -> Result<(), String> {
    job(app, move |dir| {
        let _lock = exclusive(&dir)?;
        let mut c = configured(&dir)?;
        let mut secret = c.secrets()?;
        if passphrase.is_empty() || passphrase == secret.passphrase {
            return Err("请输入不同的新口令".into());
        }
        let d = c.dav(&secret)?;
        rotate_passphrase(&d, &dir, &c, &secret, &passphrase, day.as_deref())?;
        secret.passphrase = passphrase;
        c.set_secrets(&secret)?;
        save(&dir, CONFIG, &c)?;
        Ok(())
    })
    .await
}

#[cfg(test)]
#[path = "sync_tests.rs"]
mod tests;
