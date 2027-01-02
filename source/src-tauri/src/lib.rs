mod archive;
mod crypto;
mod custom_status;
mod privacy;
mod protection;
use custom_status::Statuses;
#[cfg(not(target_os = "android"))]
mod desktop_window;
mod local_preferences;
mod sync;
mod updates;
mod webdav;
use archive::*;
use serde_json::Value;
use std::fs;
#[cfg(not(target_os = "android"))]
use std::io;
#[cfg(target_os = "android")]
use std::io::Write;
use std::path::{Path, PathBuf};
#[cfg(not(target_os = "android"))]
use std::process::Command;
use tauri::Manager;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveSnapshot {
    version: u64,
    revision: String,
    records: Vec<Value>,
    custom_statuses: Statuses,
    data_dir: String,
    platform: &'static str,
    startup_locked: bool,
    backup_error: Option<String>,
}

fn resolve_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app_dir(app)?;
    privacy::require_access(&dir)?;
    Ok(dir)
}

fn app_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("无法获取存档目录: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建存档目录: {e}"))?;
    Ok(dir)
}

#[tauri::command]
async fn load_records(
    app: tauri::AppHandle,
    known_revision: Option<String>,
) -> Result<Option<ArchiveSnapshot>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = resolve_data_dir(&app)?;
        let Some(snapshot) = load_archive_if_changed(&dir, known_revision.as_deref())? else {
            return Ok(None);
        };
        Ok(Some(ArchiveSnapshot {
            version: ARCHIVE_VERSION,
            records: snapshot.records,
            custom_statuses: snapshot.custom_statuses,
            revision: snapshot.revision,
            data_dir: dir.to_string_lossy().into_owned(),
            startup_locked: privacy::enabled(&dir)?,
            backup_error: snapshot.backup_error,
            platform: if cfg!(target_os = "android") {
                "android"
            } else {
                "desktop"
            },
        }))
    })
    .await
    .map_err(|e| format!("读取存档失败: {e}"))?
}

#[tauri::command]
async fn add_record(
    app: tauri::AppHandle,
    record: Value,
    day: Option<String>,
) -> Result<MutationResult, String> {
    let dir = resolve_data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || op_add(&dir, record, day.as_deref()))
        .await
        .map_err(|e| format!("保存任务失败: {e}"))?
}

#[tauri::command]
async fn move_record(
    app: tauri::AppHandle,
    id: String,
    ts: i64,
    previous_revision: String,
    revision: String,
    day: Option<String>,
) -> Result<MutationResult, String> {
    let dir = resolve_data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        op_move(&dir, &id, ts, &previous_revision, &revision, day.as_deref())
    })
    .await
    .map_err(|e| format!("保存任务失败: {e}"))?
}

#[tauri::command]
async fn delete_record(
    app: tauri::AppHandle,
    id: String,
    day: Option<String>,
) -> Result<MutationResult, String> {
    let dir = resolve_data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || op_delete(&dir, &id, day.as_deref()))
        .await
        .map_err(|e| format!("删除任务失败: {e}"))?
}

#[tauri::command]
async fn merge_records(
    app: tauri::AppHandle,
    records: Vec<Value>,
    day: Option<String>,
    legacy: Option<bool>,
    custom_statuses: Option<Statuses>,
) -> Result<MutationResult, String> {
    let dir = resolve_data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        op_merge(
            &dir,
            records,
            custom_statuses.unwrap_or_default(),
            day.as_deref(),
            legacy.unwrap_or(false),
        )
    })
    .await
    .map_err(|e| format!("导入任务失败: {e}"))?
}

#[tauri::command]
#[cfg(not(target_os = "android"))]
fn open_data_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = resolve_data_dir(&app)?;
    let opener = if cfg!(target_os = "windows") {
        "explorer"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    Command::new(opener)
        .arg(&dir)
        .spawn()
        .map_err(|e| format!("无法打开文件夹: {e}"))?;
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
#[cfg(target_os = "android")]
fn open_data_dir() -> Result<String, String> {
    Err("Android 存档位于应用私有目录，请使用导出数据保存 JSON 备份".into())
}

#[cfg(not(target_os = "android"))]
fn canonical_path_if_exists(path: &Path) -> io::Result<Option<PathBuf>> {
    match path.canonicalize() {
        Ok(path) => Ok(Some(path)),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err),
    }
}

#[cfg(not(target_os = "android"))]
fn same_path(first: &Path, second: &Path) -> bool {
    #[cfg(windows)]
    {
        first.as_os_str().eq_ignore_ascii_case(second.as_os_str())
    }
    #[cfg(not(windows))]
    {
        first == second
    }
}

#[cfg(not(target_os = "android"))]
fn is_managed_archive_path(dir: &Path, path: &Path) -> io::Result<bool> {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name().and_then(|n| n.to_str()))
    else {
        return Ok(false);
    };
    #[cfg(windows)]
    let normalized_name = name.trim_end_matches([' ', '.']).to_ascii_lowercase();
    #[cfg(windows)]
    let name = normalized_name.as_str();

    if [
        DATA_FILE,
        PREVIOUS_FILE,
        MIGRATION_FILE,
        LOCK_FILE,
        "sync-config.json",
        "sync-state.json",
        sync::DEVICE_IDS,
        "sync.lock",
        local_preferences::FILE,
        local_preferences::LOCK,
        desktop_window::FILE,
        privacy::LOCK_FILE,
    ]
    .contains(&name)
    {
        return Ok(same_path(parent, dir));
    }
    if name != LATEST_BACKUP_FILE && !is_daily_backup_name(name) {
        return Ok(false);
    }

    let backups = dir.join(BACKUP_DIR);
    if same_path(parent, &backups) {
        return Ok(true);
    }
    let resolved = canonical_path_if_exists(&backups)?;
    Ok(resolved.is_some_and(|backup_dir| same_path(parent, &backup_dir)))
}

#[cfg(not(target_os = "android"))]
fn write_export(dir: &Path, path: &Path, content: &str) -> io::Result<()> {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "无效的导出路径",
        ));
    };
    let dir = dir.canonicalize()?;
    let selected = parent.canonicalize()?.join(name);
    let resolved = canonical_path_if_exists(path)?;
    // Inspect the selected entry as well as its resolved path to cover filesystem aliases.
    for candidate in std::iter::once(&selected).chain(resolved.as_ref()) {
        if is_managed_archive_path(&dir, candidate)? {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "请选择其他文件。导出文件不能覆盖应用存档或备份。",
            ));
        }
    }
    replace_file(path, content)
}

#[tauri::command]
async fn export_records(
    app: tauri::AppHandle,
    default_name: String,
    exported_at: String,
    passphrase: Option<String>,
    title: Option<String>,
) -> Result<Option<String>, String> {
    let dir = resolve_data_dir(&app)?;
    let read_dir = dir.clone();
    let content = tauri::async_runtime::spawn_blocking(move || {
        let passphrase = passphrase.map(zeroize::Zeroizing::new);
        let content = export_content(&read_dir, &exported_at)?;
        privacy::prepare_export(content, passphrase.as_ref().map(|p| p.as_str()))
    })
    .await
    .map_err(|e| format!("导出任务失败: {e}"))??;
    save_export(app, dir, default_name, content, title).await
}

fn export_content(dir: &Path, exported_at: &str) -> Result<String, String> {
    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Export<'a> {
        version: u64,
        exported_at: &'a str,
        records: Vec<Value>,
        custom_statuses: Statuses,
    }

    let snapshot = load_archive(dir)?;
    let payload = Export {
        version: ARCHIVE_VERSION,
        exported_at,
        records: snapshot.records,
        custom_statuses: snapshot.custom_statuses,
    };
    serde_json::to_string(&payload).map_err(|e| format!("导出序列化失败: {e}"))
}

#[cfg(not(target_os = "android"))]
async fn save_export(
    app: tauri::AppHandle,
    dir: PathBuf,
    default_name: String,
    content: String,
    title: Option<String>,
) -> Result<Option<String>, String> {
    let paths = app.path();
    let mut dialog = rfd::AsyncFileDialog::new();
    if let Some(directory) = [paths.document_dir(), paths.download_dir(), paths.home_dir()]
        .into_iter()
        .flatten()
        .find(|path| path.is_dir())
    {
        dialog = dialog.set_directory(directory);
    }
    let file = dialog
        .set_title(title.as_deref().unwrap_or("导出状态记录"))
        .set_file_name(&default_name)
        .add_filter("JSON", &["json"])
        .save_file()
        .await;

    let Some(handle) = file else {
        return Ok(None);
    };
    let path = handle.path().to_path_buf();
    let written = path.to_string_lossy().into_owned();
    tauri::async_runtime::spawn_blocking(move || {
        write_export(&dir, &path, &content).map_err(|e| format!("导出写入失败: {e}"))
    })
    .await
    .map_err(|e| format!("导出任务失败: {e}"))??;
    Ok(Some(written))
}

#[tauri::command]
#[cfg(not(target_os = "android"))]
async fn import_records(
    app: tauri::AppHandle,
    title: Option<String>,
) -> Result<Option<String>, String> {
    resolve_data_dir(&app)?;
    let file = rfd::AsyncFileDialog::new()
        .set_title(title.as_deref().unwrap_or("导入状态记录"))
        .add_filter("JSON", &["json"])
        .pick_file()
        .await;

    let Some(handle) = file else {
        return Ok(None);
    };
    let path = handle.path().to_path_buf();
    let text = tauri::async_runtime::spawn_blocking(move || {
        let file = fs::File::open(path).map_err(|e| format!("读取导入文件失败: {e}"))?;
        privacy::read_import(file)
    })
    .await
    .map_err(|e| format!("导入任务失败: {e}"))??;
    Ok(Some(text))
}

#[cfg(target_os = "android")]
async fn save_export(
    app: tauri::AppHandle,
    _dir: PathBuf,
    default_name: String,
    content: String,
    title: Option<String>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    use tauri_plugin_fs::{FsExt, OpenOptions};
    tauri::async_runtime::spawn_blocking(move || {
        let Some(uri) = app
            .dialog()
            .file()
            .set_title(title.as_deref().unwrap_or("导出状态记录"))
            .set_file_name(&default_name)
            .add_filter("JSON", &["json"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        // SAF returns content:// URIs. Let the plugin open the content resolver's
        // descriptor, and close it before reporting success to the UI.
        {
            let mut options = OpenOptions::new();
            options.write(true).truncate(true);
            let mut file = app
                .fs()
                .open(uri.clone(), options)
                .map_err(|e| format!("无法打开导出文件: {e}"))?;
            file.write_all(content.as_bytes())
                .map_err(|e| format!("导出写入失败: {e}"))?;
            file.flush().map_err(|e| format!("导出刷新失败: {e}"))?;
        }
        Ok(Some(uri.to_string()))
    })
    .await
    .map_err(|e| format!("导出任务失败: {e}"))?
}

#[tauri::command]
#[cfg(target_os = "android")]
async fn import_records(
    app: tauri::AppHandle,
    title: Option<String>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    use tauri_plugin_fs::{FsExt, OpenOptions};
    resolve_data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(uri) = app
            .dialog()
            .file()
            .set_title(title.as_deref().unwrap_or("导入状态记录"))
            .add_filter(
                "JSON",
                &["application/json", "text/plain", "application/octet-stream"],
            )
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let mut options = OpenOptions::new();
        options.read(true);
        let file = app
            .fs()
            .open(uri, options)
            .map_err(|e| format!("读取导入文件失败: {e}"))?;
        privacy::read_import(file).map(Some)
    })
    .await
    .map_err(|e| format!("导入任务失败: {e}"))?
}

#[cfg(desktop)]
#[tauri::command]
fn reset_window_size(app: tauri::AppHandle) -> Result<(), String> {
    desktop_window::reset(&app)
}

#[cfg(windows)]
#[tauri::command]
fn set_window_title_theme(
    window: tauri::Window,
    theme: String,
    follow_system: bool,
) -> Result<(), String> {
    desktop_window::set_title_theme(&window, &theme, follow_system).map_err(|err| err.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(not(target_os = "android"))]
    let (context, show_main_window) = {
        let mut context = context;
        // Tauri creates configured windows before running the setup callback.
        let show_main_window = context
            .config_mut()
            .app
            .windows
            .iter_mut()
            .find(|window| window.label == "main")
            .is_some_and(|window| std::mem::replace(&mut window.visible, false));
        (context, show_main_window)
    };
    let builder = tauri::Builder::default().plugin(
        tauri_plugin_opener::Builder::new()
            .open_js_links_on_click(false)
            .build(),
    );
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(any(windows, target_os = "android"))]
    let builder = builder.manage(updates::Pending::default());
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            updates::cleanup_stale_files(app.handle().clone());
            Ok(())
        });
    #[cfg(not(target_os = "android"))]
    let builder = builder
        .manage(desktop_window::LastWindowSize::default())
        .setup(move |app| {
            desktop_window::restore_and_show(app.handle(), show_main_window)?;
            updates::cleanup_stale_files(app.handle().clone());
            Ok(())
        })
        .on_window_event(desktop_window::track);
    builder
        .invoke_handler(tauri::generate_handler![
            load_records,
            updates::check_update,
            updates::open_releases,
            #[cfg(any(windows, target_os = "android"))]
            updates::download_update,
            #[cfg(any(windows, target_os = "android"))]
            updates::install_update,
            local_preferences::load_ui_preferences,
            local_preferences::save_ui_preferences,
            #[cfg(desktop)]
            reset_window_size,
            #[cfg(windows)]
            set_window_title_theme,
            add_record,
            move_record,
            delete_record,
            merge_records,
            open_data_dir,
            export_records,
            import_records,
            privacy::decrypt_backup,
            privacy::unlock_startup,
            privacy::set_startup_password,
            sync::get_sync_config,
            sync::save_sync_config,
            sync::clear_sync_config,
            sync::delete_all_data,
            sync::sync_now,
            sync::list_sync_devices,
            sync::remove_sync_device,
            sync::change_sync_passphrase
        ])
        .run(context)
        .expect("启动状态记录应用失败");
}
