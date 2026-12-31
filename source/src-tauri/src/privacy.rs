use crate::archive::replace_file;
use crate::crypto::{Envelope, Vault};
use crate::protection::{pack, unpack, unpack_local, MAX_IMPORT, TOO_LARGE};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::Path;
use std::sync::Mutex;
use zeroize::Zeroizing;

pub(crate) const LOCK_FILE: &str = "startup-lock.json";
const LOCKED: &str = "请先解锁应用";
const BAD_PASSWORD: &str = "启动密码不正确或锁文件已损坏";
const BAD_BACKUP: &str = "备份口令不正确或文件已损坏";
const SHORT: &str = "密码至少需要 8 个字符";
const LOCK_ERROR: &str = "无法读取或更新启动密码";
static ACCESS: Mutex<bool> = Mutex::new(false);

pub(crate) fn enabled(dir: &Path) -> Result<bool, String> {
    dir.join(LOCK_FILE)
        .try_exists()
        .map_err(|_| LOCK_ERROR.into())
}

pub(crate) fn require_access(dir: &Path) -> Result<(), String> {
    if !*ACCESS.lock().map_err(|_| LOCK_ERROR)? && enabled(dir)? {
        return Err(LOCKED.into());
    }
    Ok(())
}

fn verify(dir: &Path, password: &str) -> Result<(), String> {
    let raw = std::fs::read_to_string(dir.join(LOCK_FILE)).map_err(|_| LOCK_ERROR)?;
    let vault: Vault = serde_json::from_str(&unpack_local(raw)?).map_err(|_| BAD_PASSWORD)?;
    let result = vault.unlock(password);
    crate::crypto::forget_key();
    result.map(|_| ()).map_err(|_| BAD_PASSWORD.into())
}

#[tauri::command]
pub(crate) async fn unlock_startup(app: tauri::AppHandle, password: String) -> Result<(), String> {
    let dir = crate::app_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let password = Zeroizing::new(password);
        let mut access = ACCESS.lock().map_err(|_| LOCK_ERROR)?;
        verify(&dir, &password)?;
        *access = true;
        Ok(())
    })
    .await
    .map_err(|_| LOCK_ERROR)?
}

#[tauri::command]
pub(crate) async fn set_startup_password(
    app: tauri::AppHandle,
    password: String,
    enable: bool,
) -> Result<(), String> {
    let dir = crate::resolve_data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let password = Zeroizing::new(password);
        let mut access = ACCESS.lock().map_err(|_| LOCK_ERROR)?;
        let _lock = crate::archive::lock_archive(&dir)?;
        change_lock(&dir, &password, enable)?;
        *access = true;
        Ok(())
    })
    .await
    .map_err(|_| LOCK_ERROR)?
}

fn change_lock(dir: &Path, password: &str, enable: bool) -> Result<(), String> {
    let path = dir.join(LOCK_FILE);
    if enable {
        if enabled(dir)? {
            return Err(LOCK_ERROR.into());
        }
        if password.chars().count() < 8 {
            return Err(SHORT.into());
        }
        let (vault, _) = Vault::create(password)?;
        crate::crypto::forget_key();
        let serialized = serde_json::to_string(&vault).map_err(|_| LOCK_ERROR)?;
        replace_file(&path, &pack(&serialized)?).map_err(|_| LOCK_ERROR.into())
    } else {
        verify(dir, password)?;
        std::fs::remove_file(path).map_err(|_| LOCK_ERROR.into())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Backup {
    saltlog_backup: u8,
    vault: Vault,
    payload: Envelope,
}

pub(crate) fn prepare_export(text: String, password: Option<&str>) -> Result<String, String> {
    if text.len() > MAX_IMPORT {
        return Err(TOO_LARGE.into());
    }
    let Some(password) = password else {
        return Ok(text);
    };
    if password.chars().count() < 8 {
        return Err(SHORT.into());
    }
    let (vault, key) = Vault::create(password)?;
    crate::crypto::forget_key();
    // Manual exports can spend more time compressing than autosaves.
    let compressed = Zeroizing::new(miniz_oxide::deflate::compress_to_vec_zlib(
        text.as_bytes(),
        4,
    ));
    drop(text);
    let payload = Envelope::seal(&key, &vault.generation, "portable-backup", &compressed)?;
    let text = serde_json::to_string(&Backup {
        saltlog_backup: 1,
        vault,
        payload,
    })
    .map_err(|_| BAD_BACKUP)?;
    if text.len() > MAX_IMPORT {
        return Err(TOO_LARGE.into());
    }
    Ok(text)
}

fn open_backup(text: &str, password: &str) -> Result<String, String> {
    if text.len() > MAX_IMPORT {
        return Err(TOO_LARGE.into());
    }
    let b: Backup = serde_json::from_str(text).map_err(|_| BAD_BACKUP)?;
    if b.saltlog_backup != 1 {
        return Err(BAD_BACKUP.into());
    }
    let key = b.vault.unlock(password);
    crate::crypto::forget_key();
    let bytes = Zeroizing::new(
        b.payload
            .open(
                &key.map_err(|_| BAD_BACKUP)?,
                &b.vault.generation,
                "portable-backup",
            )
            .map_err(|_| BAD_BACKUP)?,
    );
    let raw = miniz_oxide::inflate::decompress_to_vec_zlib_with_limit(&bytes, MAX_IMPORT)
        .map_err(|_| BAD_BACKUP)?;
    String::from_utf8(raw).map_err(|_| BAD_BACKUP.into())
}

#[tauri::command]
pub(crate) async fn decrypt_backup(
    app: tauri::AppHandle,
    text: String,
    password: String,
) -> Result<String, String> {
    crate::resolve_data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || open_backup(&text, &Zeroizing::new(password)))
        .await
        .map_err(|_| BAD_BACKUP)?
}

pub(crate) fn read_import(file: impl Read) -> Result<String, String> {
    let mut buf = Vec::new();
    file.take(MAX_IMPORT as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取导入文件失败: {e}"))?;
    if buf.len() > MAX_IMPORT {
        return Err(TOO_LARGE.into());
    }
    unpack(
        String::from_utf8(buf).map_err(|_| "读取导入文件失败")?,
        MAX_IMPORT,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_lock_and_portable_backups_are_independent() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        change_lock(dir, "test-password", true).unwrap();
        assert!(require_access(dir).is_err());
        assert!(change_lock(dir, "other-password", false).is_err());
        assert!(change_lock(dir, "other-password", true).is_err());
        change_lock(dir, "test-password", false).unwrap();
        require_access(dir).unwrap();

        let content = r#"{"records":[],"note":"do not disclose"}"#;
        let packed = pack(content).unwrap();
        assert!(!packed.contains("disclose"));
        assert_eq!(read_import(packed.as_bytes()).unwrap(), content);
        assert!(unpack(packed, 8).is_err());
        let output = prepare_export(content.into(), Some("portable-secret")).unwrap();
        assert!(!output.contains("disclose") && !output.contains("portable-secret"));
        assert!(open_backup(&output, "test-password").is_err());
        assert_eq!(open_backup(&output, "portable-secret").unwrap(), content);
        assert!(open_backup(
            &output.replace("portable-backup", "other"),
            "portable-secret"
        )
        .is_err());
    }
    #[test]
    fn bounded_reader_rejects_excess_bytes() {
        assert_eq!(read_import(std::io::repeat(0)).unwrap_err(), TOO_LARGE);
    }
}
