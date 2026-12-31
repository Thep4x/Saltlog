use crate::custom_status::{
    merge_statuses, purge_deleted_answers, read_statuses, valid_id, validate_answers, Statuses,
};
use crate::protection::{pack, sealed, unpack_local};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::time::Duration;

pub(crate) const DATA_FILE: &str = "data.json";
pub(crate) const MIGRATION_FILE: &str = "data.pre-upgrade.json";
pub(crate) const PREVIOUS_FILE: &str = "data.previous.json";
pub(crate) const LOCK_FILE: &str = "data.lock";
pub(crate) const BACKUP_DIR: &str = "backups";
pub(crate) const LATEST_BACKUP_FILE: &str = "data-latest.json";
pub(crate) const ARCHIVE_VERSION: u64 = 6;
const MAX_BACKUPS: usize = 3;
const MAX_RECORD_TS: i64 = 253_402_300_799_999; // 9999-12-31T23:59:59.999Z
const MAX_SAFE_INT: i64 = 9_007_199_254_740_991;
const METRIC_KEYS: [&str; 6] = ["mental", "physical", "anxiety", "work", "study", "free"];

#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MutationResult {
    pub(crate) records: Vec<Value>,
    pub(crate) custom_statuses: Statuses,
    pub(crate) revision: String,
    count: i64,
    skipped: usize,
    restored: usize,
    changed: bool,
    pub(crate) backup_error: Option<String>,
}

fn is_retryable_replace_error(err: &io::Error) -> bool {
    if err.kind() == io::ErrorKind::PermissionDenied {
        return true;
    }
    #[cfg(target_os = "windows")]
    if matches!(err.raw_os_error(), Some(5 | 32 | 33)) {
        return true;
    }
    false
}

pub(crate) fn replace_file(path: &Path, content: &str) -> io::Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "无效的目标文件路径"))?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(content.as_bytes())?;
    file.as_file().sync_all()?;

    let mut retries_left = 2;
    loop {
        match file.persist(path) {
            Ok(_) => return Ok(()),
            Err(err) if retries_left > 0 && is_retryable_replace_error(&err.error) => {
                file = err.file;
                retries_left -= 1;
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(err) => return Err(err.error),
        }
    }
}

fn is_valid_ymd(date: &str) -> bool {
    let b = date.as_bytes();
    if b.len() != 10
        || !b.iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
    {
        return false;
    }
    let (Ok(year), Ok(month), Ok(day)) = (
        date[0..4].parse::<u32>(),
        date[5..7].parse::<u32>(),
        date[8..10].parse::<u32>(),
    ) else {
        return false;
    };
    if !(1970..=9999).contains(&year) || !(1..=12).contains(&month) || day == 0 {
        return false;
    }
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        _ => return false,
    };
    day <= max_day
}

fn to_base36(mut n: u64) -> String {
    if n == 0 {
        return "0".into();
    }
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut buf = Vec::new();
    while n > 0 {
        buf.push(DIGITS[(n % 36) as usize]);
        n /= 36;
    }
    buf.reverse();
    String::from_utf8(buf).unwrap()
}

fn safe_integer(value: &Value) -> Option<i64> {
    let n = value.as_f64()?;
    (n.fract() == 0.0 && n.abs() <= MAX_SAFE_INT as f64).then_some(n as i64)
}

fn blank_id(id: &str) -> bool {
    // ECMAScript String.trim includes U+FEFF and excludes U+0085.
    id.chars()
        .all(|c| c == '\u{feff}' || (c != '\u{0085}' && c.is_whitespace()))
}

fn normalize_integer(value: &mut Value, range: std::ops::RangeInclusive<i64>) -> Option<i64> {
    let n = safe_integer(value).filter(|n| range.contains(n))?;
    // Legacy archives can spell integers as decimals or in scientific notation.
    if value.is_f64() {
        *value = Value::from(n);
    }
    Some(n)
}

fn normalize_record(mut raw: Value) -> Option<(Value, String, bool)> {
    let obj = raw.as_object_mut()?;
    let ts = normalize_integer(obj.get_mut("ts")?, 0..=MAX_RECORD_TS)?;
    if let Some(recorded_at) = obj.get_mut("recordedAt") {
        normalize_integer(recorded_at, 0..=MAX_RECORD_TS)?;
    }
    if let Some(revision) = obj.get("dateRevision") {
        if !valid_id(revision.as_str()?) || !obj.contains_key("recordedAt") {
            return None;
        }
    }

    let mut digits = [0; METRIC_KEYS.len()];
    for (digit, key) in digits.iter_mut().zip(METRIC_KEYS) {
        let v = normalize_integer(obj.get_mut(key)?, 1..=5)?;
        *digit = b'0' + v as u8;
    }

    let (mut id, generated) = match obj.get("id") {
        Some(Value::String(s)) if !s.is_empty() => {
            if blank_id(s) {
                return None;
            }
            let id = s.clone();
            return Some((raw, id, false));
        }
        Some(value @ Value::Number(_)) => (safe_integer(value)?.to_string(), false),
        None | Some(Value::Null | Value::String(_)) => {
            let mut id = format!("{}-imp-", to_base36(ts as u64));
            id.extend(digits.map(char::from));
            (id, true)
        }
        _ => return None,
    };
    if generated {
        if let Some(answers) = obj.get("customAnswers") {
            let ordered: BTreeMap<_, _> = answers.as_object()?.iter().collect();
            for (key, answer) in ordered {
                id.push_str(&format!("-{key}-{}", answer.as_str()?));
            }
        }
    }
    obj.insert("id".into(), Value::String(id.clone()));
    Some((raw, id, generated))
}

fn record_id(v: &Value) -> &str {
    v.get("id").and_then(Value::as_str).unwrap_or("")
}

fn date_revision(row: &Value) -> &str {
    row.get("dateRevision")
        .and_then(Value::as_str)
        .unwrap_or("")
}

fn set_record_date(row: &mut Value, ts: i64, revision: &str) {
    if row.get("recordedAt").is_none() {
        row["recordedAt"] = row["ts"].clone();
    }
    row["ts"] = json!(ts);
    row["dateRevision"] = json!(revision);
}

fn same_answers_and_metrics(a: &Value, b: &Value) -> bool {
    a.get("customAnswers") == b.get("customAnswers")
        && METRIC_KEYS.iter().all(|k| a.get(*k) == b.get(*k))
}

pub(crate) fn read_archive_raw(dir: &Path) -> Result<Option<String>, String> {
    read_disk(dir)?.map(unpack_local).transpose()
}

fn read_disk(dir: &Path) -> Result<Option<String>, String> {
    let path = dir.join(DATA_FILE);
    match fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("读取存档失败: {e}")),
    }
}

fn legacy_version() -> u64 {
    2
}

fn migrate_score(record: &mut Value) {
    // Only called after normalize_record validates each of the six scores.
    record["anxiety"] = json!(6 - record["anxiety"].as_i64().unwrap());
}

struct ParsedArchive {
    metadata: Map<String, Value>,
    records: Vec<Value>,
    deleted: Deleted,
    migrated: bool,
}

// Fix BOM-only IDs before consuming the list, so even later rows reserve their original IDs.
fn recover_blank_ids(list: &mut [Value], legacy: bool) -> Result<(), String> {
    let mut legacy_ids = HashSet::new();
    for index in 0..list.len() {
        let id = record_id(&list[index]);
        if !id.contains('\u{feff}') || !blank_id(id) {
            continue;
        }
        if !legacy_ids.insert(id.to_owned()) {
            if legacy {
                continue; // The unchanged blank ID is skipped during legacy validation.
            }
            return Err("记录内容或编号异常".into());
        }
        let mut replacement = format!("recovered-{}", index + 1);
        while list.iter().any(|r| record_id(r) == replacement) {
            replacement.push('-');
        }
        list[index]["id"] = Value::String(replacement);
    }
    Ok(())
}

fn parse_archive_doc(raw: Option<&str>) -> Result<ParsedArchive, String> {
    let Some(text) = raw else {
        return Ok(ParsedArchive {
            metadata: Map::from_iter([("version".into(), json!(ARCHIVE_VERSION))]),
            records: Vec::new(),
            deleted: Deleted::new(),
            migrated: false,
        });
    };
    let clean = text.strip_prefix('\u{feff}').unwrap_or(text);
    let parsed: Value = serde_json::from_str(clean).map_err(|e| format!("存档解析失败: {e}"))?;
    let mut doc = match parsed {
        Value::Object(doc) => doc,
        Value::Array(rows) => Map::from_iter([("records".into(), Value::Array(rows))]),
        _ => return Err("存档格式不正确".into()),
    };
    if !doc.contains_key("records")
        || doc.contains_key("saltlogLocal")
        || doc.contains_key("saltlogBackup")
    {
        return Err("存档格式不正确".into());
    }
    let version = match doc.get("version") {
        None => legacy_version(),
        Some(value) => safe_integer(value)
            .and_then(|n| u64::try_from(n).ok())
            .filter(|&v| v <= ARCHIVE_VERSION)
            .ok_or("不支持此存档版本")?,
    };
    let migrated = version < ARCHIVE_VERSION;
    let legacy = version < 3;
    let list = doc.remove("records");
    let deleted = match doc.remove("deleted") {
        Some(value) => serde_json::from_value(value),
        None => Ok(Deleted::new()),
    };
    if legacy && (!matches!(list, Some(Value::Array(_))) || deleted.is_err()) {
        return Ok(ParsedArchive {
            metadata: Map::from_iter([("version".into(), json!(ARCHIVE_VERSION))]),
            records: Vec::new(),
            deleted: deleted.unwrap_or_default(),
            migrated: true,
        });
    }
    let deleted = deleted.map_err(|_| "删除标记格式不正确")?;
    let Some(Value::Array(mut list)) = list else {
        return Err("记录列表格式不正确".into());
    };

    recover_blank_ids(&mut list, legacy)?;
    let mut seen = HashSet::with_capacity(list.len());
    let mut records = Vec::with_capacity(list.len());
    for item in list {
        let Some((mut norm, id, _)) = normalize_record(item) else {
            if legacy {
                continue;
            }
            return Err("记录内容或编号异常".into());
        };
        if !seen.insert(id) {
            if legacy {
                continue;
            }
            return Err("记录内容或编号异常".into());
        }
        if deleted.contains_key(record_id(&norm)) {
            continue;
        }
        if legacy {
            migrate_score(&mut norm);
        }
        records.push(norm);
    }
    doc.insert("version".into(), json!(ARCHIVE_VERSION));
    Ok(ParsedArchive {
        metadata: doc,
        records,
        deleted,
        migrated,
    })
}

pub(crate) fn is_daily_backup_name(name: &str) -> bool {
    name.strip_prefix("data-")
        .and_then(|n| n.strip_suffix(".json"))
        .is_some_and(is_valid_ymd)
}

fn write_daily_backup(dir: &Path, content: &str, day: Option<&str>) -> io::Result<()> {
    let backup_dir = dir.join(BACKUP_DIR);
    fs::create_dir_all(&backup_dir)?;
    check_backup_dir(dir, &backup_dir)?;
    let filename = match day.filter(|d| is_valid_ymd(d)) {
        Some(ymd) => format!("data-{ymd}.json"),
        None => LATEST_BACKUP_FILE.into(),
    };
    replace_file(&backup_dir.join(&filename), content)?;
    trim_backups(dir, Some(&filename), false)
}

fn check_backup_dir(dir: &Path, backups: &Path) -> io::Result<()> {
    if !backups.symlink_metadata()?.is_dir()
        || backups.canonicalize()? != dir.canonicalize()?.join(BACKUP_DIR)
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(())
}

fn protect_existing(path: &Path) -> io::Result<()> {
    if !path.try_exists()? || !path.symlink_metadata()?.is_file() {
        return Ok(());
    }
    use std::io::Read;
    let mut file = fs::File::open(path)?;
    let mut prefix = [0u8; 64];
    let n = file.read(&mut prefix)?;
    if std::str::from_utf8(&prefix[..n]).is_ok_and(sealed) {
        return Ok(());
    }
    drop(file);
    let text = fs::read_to_string(path)?;
    if !sealed(&text) && parse_archive_doc(Some(&text)).is_ok() {
        replace_file(path, &pack(&text).map_err(io::Error::other)?)?;
    }
    Ok(())
}

fn trim_backups(dir: &Path, current: Option<&str>, migrate: bool) -> io::Result<()> {
    let backups = dir.join(BACKUP_DIR);
    if migrate {
        protect_existing(&dir.join(PREVIOUS_FILE))?;
    }
    if !backups.try_exists()? {
        return Ok(());
    }
    check_backup_dir(dir, &backups)?;
    let mut files = Vec::new();
    for entry in fs::read_dir(&backups)? {
        let entry = entry?;
        let name = entry.file_name();
        if entry.file_type()?.is_file()
            && name
                .to_str()
                .is_some_and(|s| s == LATEST_BACKUP_FILE || is_daily_backup_name(s))
        {
            files.push(name);
        }
    }
    // Always keep today's write even if the device clock moved backwards.
    files.sort_by(|a, b| {
        let rank = |name: &std::ffi::OsString| {
            if name.to_str() == current {
                2
            } else if name == LATEST_BACKUP_FILE {
                0
            } else {
                1
            }
        };
        rank(b).cmp(&rank(a)).then_with(|| b.cmp(a))
    });
    for (i, name) in files.into_iter().enumerate() {
        let path = backups.join(name);
        if i >= MAX_BACKUPS {
            fs::remove_file(path)?;
        } else if migrate {
            protect_existing(&path)?;
        }
    }
    Ok(())
}

#[cfg(not(target_os = "android"))]
pub(crate) fn lock_file(file: &fs::File) -> io::Result<()> {
    file.lock()
}

#[cfg(target_os = "android")]
pub(crate) fn lock_file(file: &fs::File) -> io::Result<()> {
    use std::os::fd::AsRawFd;

    // Rust's File::lock is unsupported on Android. Bionic exposes flock directly.
    // The File owns the descriptor and releases the lock when it is dropped.
    loop {
        if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) } == 0 {
            return Ok(());
        }
        let error = io::Error::last_os_error();
        if error.kind() != io::ErrorKind::Interrupted {
            return Err(error);
        }
    }
}

pub(crate) type Deleted = BTreeMap<String, u64>;

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

pub(crate) fn lock_archive(dir: &Path) -> Result<fs::File, String> {
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join(LOCK_FILE))
        .map_err(|e| format!("无法打开存档锁: {e}"))?;
    lock_file(&lock).map_err(|e| format!("无法锁定存档: {e}"))?;
    Ok(lock)
}

fn archive_revision(raw: Option<&str>) -> String {
    raw.map_or_else(
        || "missing".to_owned(),
        |text| crate::crypto::hash(text.as_bytes()),
    )
}

fn remove_backups(dir: &Path) -> io::Result<()> {
    let backups = dir.join(BACKUP_DIR);
    if backups.try_exists()? {
        // Never follow a redirected backups directory when removing files.
        check_backup_dir(dir, &backups)?;
        for entry in fs::read_dir(backups)? {
            let entry = entry?;
            if entry.file_type()?.is_file()
                && entry
                    .file_name()
                    .to_str()
                    .is_some_and(|name| name == LATEST_BACKUP_FILE || is_daily_backup_name(name))
            {
                fs::remove_file(entry.path())?;
            }
        }
    }
    for file in [PREVIOUS_FILE, MIGRATION_FILE] {
        match fs::remove_file(dir.join(file)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => (),
        }
    }
    Ok(())
}

pub(crate) fn erase_archive(
    dir: &Path,
    revision: &str,
    erase_remote: impl FnOnce() -> Result<(), String>,
) -> Result<MutationResult, String> {
    let _lock = lock_archive(dir)?;
    if archive_revision(read_disk(dir)?.as_deref()) != revision {
        return Err("存档已变化，请重新确认删除".into());
    }
    // Confirm device protection is available before erasing any remote or local copy.
    let empty = pack(&serde_json::to_string(&Snapshot::default()).map_err(|_| "序列化失败")?)?;
    erase_remote()?;
    // Bypass update_locked so deletion cannot create a fresh copy of the old archive.
    remove_backups(dir).map_err(|e| format!("清理自动备份失败: {e}"))?;
    replace_file(&dir.join(DATA_FILE), &empty).map_err(|e| format!("写入存档失败: {e}"))?;
    Ok(MutationResult {
        records: vec![],
        custom_statuses: Statuses::new(),
        revision: archive_revision(Some(&empty)),
        count: 0,
        skipped: 0,
        restored: 0,
        changed: true,
        backup_error: None,
    })
}

fn mutate_archive<F>(
    dir: &Path,
    day: Option<&str>,
    checkpoint: Option<&str>,
    op: F,
) -> Result<MutationResult, String>
where
    F: FnOnce(
        &mut Vec<Value>,
        &mut Deleted,
        &mut Statuses,
    ) -> Result<(i64, usize, usize, bool), String>,
{
    let _lock = lock_archive(dir)?;
    let prev_raw = read_disk(dir)?;
    update_locked(dir, day, checkpoint, prev_raw, op)
}

// Serialize borrowed rows so the command can return them without copying the entire history.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveFile<'a> {
    #[serde(flatten)]
    metadata: Map<String, Value>,
    records: &'a [Value],
    custom_statuses: &'a Statuses,
    deleted: &'a Deleted,
}

fn update_locked<F>(
    dir: &Path,
    day: Option<&str>,
    checkpoint: Option<&str>,
    mut prev_raw: Option<String>,
    op: F,
) -> Result<MutationResult, String>
where
    F: FnOnce(
        &mut Vec<Value>,
        &mut Deleted,
        &mut Statuses,
    ) -> Result<(i64, usize, usize, bool), String>,
{
    let plaintext = prev_raw.as_ref().is_some_and(|s| !sealed(s));
    let decoded = prev_raw
        .as_deref()
        .map(crate::protection::decoded_archive)
        .transpose()?
        .flatten();
    let ParsedArchive {
        metadata: mut doc,
        mut records,
        mut deleted,
        migrated,
    } = parse_archive_doc(decoded.as_deref().or(prev_raw.as_deref()))?;
    drop(decoded);
    let mut custom_statuses = read_statuses(doc.remove("customStatuses").as_ref())?;
    for row in &mut records {
        validate_answers(row, &custom_statuses)?;
        purge_deleted_answers(row, &custom_statuses);
    }
    let (count, skipped, restored, changed) = op(&mut records, &mut deleted, &mut custom_statuses)?;

    let checkpoint_changed =
        checkpoint.is_some_and(|c| doc.get("syncCheckpoint").and_then(Value::as_str) != Some(c));
    if plaintext {
        let previous = pack(prev_raw.as_deref().unwrap())?;
        if !changed && !checkpoint_changed && !migrated {
            replace_file(&dir.join(DATA_FILE), &previous)
                .map_err(|e| format!("写入存档失败: {e}"))?;
        }
        prev_raw = Some(previous);
    }
    if !changed && !checkpoint_changed && !migrated {
        return Ok(MutationResult {
            records,
            custom_statuses,
            revision: archive_revision(prev_raw.as_deref()),
            count,
            skipped,
            restored,
            changed: false,
            backup_error: None,
        });
    }

    if let Some(c) = checkpoint {
        doc.insert("syncCheckpoint".into(), json!(c));
    }
    let content = serde_json::to_string(&ArchiveFile {
        metadata: doc,
        records: &records,
        deleted: &deleted,
        custom_statuses: &custom_statuses,
    })
    .map_err(|e| format!("序列化失败: {e}"))?;
    let content = pack(&content)?;
    if let Some(prev) = prev_raw.as_deref().filter(|_| migrated) {
        // Keep the last schema migration recoverable across subsequent normal saves.
        replace_file(&dir.join(MIGRATION_FILE), prev)
            .map_err(|e| format!("上一版备份失败: {e}"))?;
        replace_file(&dir.join(PREVIOUS_FILE), prev).map_err(|e| format!("上一版备份失败: {e}"))?;
    }
    replace_file(&dir.join(DATA_FILE), &content).map_err(|e| format!("写入存档失败: {e}"))?;

    let mut backup_errors = Vec::new();
    if let Some(prev) = prev_raw.filter(|_| changed && !migrated) {
        if let Err(e) = replace_file(&dir.join(PREVIOUS_FILE), &prev) {
            backup_errors.push(format!("上一版备份失败: {e}"));
        }
    }
    if changed || migrated {
        if let Err(e) = write_daily_backup(dir, &content, day) {
            backup_errors.push(format!("按日备份失败: {e}"));
        }
    }
    let backup_error = (!backup_errors.is_empty()).then(|| backup_errors.join("；"));
    Ok(MutationResult {
        records,
        custom_statuses,
        revision: archive_revision(Some(&content)),
        count,
        skipped,
        restored,
        changed: true,
        backup_error,
    })
}

pub(crate) fn load_archive_if_changed(
    dir: &Path,
    known_revision: Option<&str>,
) -> Result<Option<MutationResult>, String> {
    let _lock = lock_archive(dir)?;
    let raw = read_disk(dir)?;
    if known_revision.is_some_and(|known| known == archive_revision(raw.as_deref())) {
        return Ok(None);
    }
    let mut snapshot = update_locked(dir, None, None, raw, |_, _, _| Ok((0, 0, 0, false)))?;
    if known_revision.is_none() {
        if let Err(e) = trim_backups(dir, None, true) {
            snapshot.backup_error = Some(format!("按日备份失败: {e}"));
        }
    }
    Ok(Some(snapshot))
}

pub(crate) fn load_archive(dir: &Path) -> Result<MutationResult, String> {
    mutate_archive(dir, None, None, |_, _, _| Ok((0, 0, 0, false)))
}

#[cfg(test)]
pub(crate) fn load_archive_records(dir: &Path) -> Result<Vec<Value>, String> {
    Ok(load_archive(dir)?.records)
}

pub(crate) fn op_add(dir: &Path, raw: Value, day: Option<&str>) -> Result<MutationResult, String> {
    mutate_archive(dir, day, None, |records, deleted, statuses| {
        validate_answers(&raw, statuses)?;
        let Some((mut norm, id, _)) = normalize_record(raw) else {
            return Err("记录内容或编号异常".into());
        };
        if deleted.contains_key(&id) || records.iter().any(|r| record_id(r) == id) {
            return Err("记录编号重复，请重试".into());
        }
        purge_deleted_answers(&mut norm, statuses);
        records.push(norm);
        Ok((1, 0, 0, true))
    })
}

pub(crate) fn op_move(
    dir: &Path,
    id: &str,
    ts: i64,
    previous_revision: &str,
    revision: &str,
    day: Option<&str>,
) -> Result<MutationResult, String> {
    if !(0..=MAX_RECORD_TS).contains(&ts) || !valid_id(revision) || revision <= previous_revision {
        return Err("记录内容或编号异常".into());
    }
    mutate_archive(dir, day, None, |records, _, _| {
        let Some(row) = records.iter_mut().find(|r| record_id(r) == id) else {
            return Ok((0, 0, 0, false));
        };
        if date_revision(row) != previous_revision || row["ts"] == ts {
            return Ok((0, 0, 0, false));
        }
        set_record_date(row, ts, revision);
        Ok((1, 0, 0, true))
    })
}

pub(crate) fn op_delete(dir: &Path, id: &str, day: Option<&str>) -> Result<MutationResult, String> {
    mutate_archive(dir, day, None, |records, deleted, _| {
        let before = records.len();
        records.retain(|r| record_id(r) != id);
        let removed = before - records.len();
        if removed > 0 {
            deleted.insert(id.into(), now_ms());
        }
        Ok((-(removed as i64), 0, 0, removed > 0))
    })
}

pub(crate) fn op_merge(
    dir: &Path,
    incoming: Vec<Value>,
    incoming_statuses: Statuses,
    day: Option<&str>,
    legacy: bool,
) -> Result<MutationResult, String> {
    let total = incoming.len();
    mutate_archive(dir, day, None, |records, deleted, statuses| {
        let definitions_changed = merge_statuses(statuses, &incoming_statuses)?;
        if definitions_changed && incoming_statuses.values().any(Option::is_none) {
            for row in records.iter_mut() {
                purge_deleted_answers(row, statuses);
            }
        }
        if incoming.is_empty() {
            return Ok((0, 0, 0, definitions_changed));
        }
        let mut known: HashMap<String, usize> = records
            .iter()
            .enumerate()
            .map(|(i, r)| (record_id(r).to_string(), i))
            .collect();
        let mut added = 0usize;
        let mut restored = 0usize;
        let mut updated = 0usize;
        // Only build the timestamp index when importing a previously deleted ID.
        let mut by_time: Option<HashMap<i64, Vec<usize>>> = None;
        for raw in incoming {
            validate_answers(&raw, statuses)?;
            let Some((mut norm, mut id, generated)) = normalize_record(raw) else {
                continue;
            };
            purge_deleted_answers(&mut norm, statuses);
            if legacy {
                migrate_score(&mut norm);
            }
            let ts = norm["ts"].as_i64().unwrap();
            if let Some(&index) = known.get(&id) {
                let old = &mut records[index];
                if date_revision(&norm) > date_revision(old)
                    && &norm["recordedAt"] == old.get("recordedAt").unwrap_or(&old["ts"])
                    && same_answers_and_metrics(old, &norm)
                {
                    if let Some(times) = &mut by_time {
                        let previous = old["ts"].as_i64().unwrap();
                        if let Some(bucket) = times.get_mut(&previous) {
                            bucket.retain(|&i| i != index);
                        }
                        times.entry(ts).or_default().push(index);
                    }
                    set_record_date(old, ts, date_revision(&norm));
                    updated += 1;
                }
                continue;
            }
            if generated {
                let legacy_id = format!("{}-imp", to_base36(ts as u64));
                if known
                    .get(&legacy_id)
                    .is_some_and(|&i| same_answers_and_metrics(&records[i], &norm))
                {
                    continue;
                }
            }
            if deleted.contains_key(&id) {
                let times = by_time.get_or_insert_with(|| {
                    let mut times = HashMap::<i64, Vec<usize>>::with_capacity(records.len());
                    for (i, row) in records.iter().enumerate() {
                        times
                            .entry(row["ts"].as_i64().unwrap())
                            .or_default()
                            .push(i);
                    }
                    times
                });
                if times.get(&ts).is_some_and(|bucket| {
                    bucket
                        .iter()
                        .any(|&i| same_answers_and_metrics(&records[i], &norm))
                }) {
                    continue;
                }
                loop {
                    let candidate = format!(
                        "{id}-r{}",
                        to_base36(u64::from_le_bytes(crate::crypto::random()?))
                    );
                    if !deleted.contains_key(&candidate) && !known.contains_key(&candidate) {
                        id = candidate;
                        break;
                    }
                }
                norm["id"] = json!(id);
                restored += 1;
            }
            known.insert(id, records.len());
            if let Some(times) = &mut by_time {
                times.entry(ts).or_default().push(records.len());
            }
            records.push(norm);
            added += 1;
        }
        Ok((
            added as i64,
            total - added - updated,
            restored,
            added > 0 || updated > 0 || definitions_changed,
        ))
    })
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize, PartialEq)]
pub(crate) struct Snapshot {
    #[serde(default = "legacy_version")]
    pub version: u64,
    pub records: Vec<Value>,
    #[serde(default, rename = "customStatuses")]
    pub custom_statuses: Statuses,
    pub deleted: Deleted,
}
impl Default for Snapshot {
    fn default() -> Self {
        Self {
            version: ARCHIVE_VERSION,
            records: Vec::new(),
            custom_statuses: Statuses::new(),
            deleted: Deleted::new(),
        }
    }
}
impl Snapshot {
    pub fn load(dir: &Path) -> Result<Self, String> {
        Ok(Self::load_checkpoint(dir)?.0)
    }
    pub fn load_checkpoint(dir: &Path) -> Result<(Self, Option<String>), String> {
        let parsed = parse_archive_doc(read_archive_raw(dir)?.as_deref())?;
        let checkpoint = parsed
            .metadata
            .get("syncCheckpoint")
            .and_then(Value::as_str)
            .map(str::to_owned);
        Ok((
            Self {
                version: ARCHIVE_VERSION,
                records: parsed.records,
                custom_statuses: read_statuses(parsed.metadata.get("customStatuses"))?,
                deleted: parsed.deleted,
            },
            checkpoint,
        ))
    }

    pub fn into_normalized(mut self) -> Result<Self, String> {
        if self.deleted.keys().any(|id| blank_id(id)) {
            return Err("删除标记编号无效".into());
        }
        for row in &mut self.records {
            purge_deleted_answers(row, &self.custom_statuses);
            validate_answers(row, &self.custom_statuses)?;
        }
        self.records
            .sort_unstable_by(|a, b| record_id(a).cmp(record_id(b)));
        Ok(self)
    }

    pub fn merge(&self, others: &[Self]) -> Result<Self, String> {
        let mut deleted = Deleted::new();
        let mut rows = BTreeMap::<String, Value>::new();
        let mut custom_statuses = Statuses::new();
        for snap in std::iter::once(self).chain(others) {
            if snap.version > ARCHIVE_VERSION {
                return Err("不支持此存档版本".into());
            }
            merge_statuses(&mut custom_statuses, &snap.custom_statuses)?;
            for (id, ts) in &snap.deleted {
                if blank_id(id) {
                    return Err("删除标记编号无效".into());
                }
                let current = deleted.entry(id.clone()).or_default();
                *current = (*current).max(*ts);
            }
        }
        // Apply every deletion before comparing copies of the same record.
        for snap in std::iter::once(self).chain(others) {
            for item in &snap.records {
                let (mut row, id, generated) =
                    normalize_record(item.clone()).ok_or("同步记录格式无效")?;
                if generated {
                    return Err("同步记录缺少编号".into());
                }
                if snap.version < 3 {
                    migrate_score(&mut row);
                }
                purge_deleted_answers(&mut row, &custom_statuses);
                if deleted.contains_key(&id) {
                    continue;
                }
                if let Some(prev) = rows.get_mut(&id) {
                    // Only a dated correction may differ. Preserve strict checks for the
                    // original submission time, scores, answers and all unknown fields.
                    match date_revision(prev).cmp(date_revision(&row)) {
                        std::cmp::Ordering::Less => {
                            set_record_date(prev, row["ts"].as_i64().unwrap(), date_revision(&row));
                        }
                        std::cmp::Ordering::Greater => {
                            set_record_date(
                                &mut row,
                                prev["ts"].as_i64().unwrap(),
                                date_revision(prev),
                            );
                        }
                        std::cmp::Ordering::Equal => {}
                    }
                    if *prev != row {
                        return Err("不同记录使用了相同编号，同步已暂停".into());
                    }
                } else {
                    rows.insert(id, row);
                }
            }
        }
        for row in rows.values() {
            validate_answers(row, &custom_statuses)?;
        }
        Ok(Self {
            version: ARCHIVE_VERSION,
            records: rows.into_values().collect(),
            custom_statuses,
            deleted,
        })
    }

    pub fn removed_ids(&self, next: &Self) -> Vec<String> {
        let mut ids: Vec<_> = self
            .records
            .iter()
            .map(record_id)
            .filter(|id| next.deleted.contains_key(*id))
            .map(str::to_owned)
            .collect();
        ids.sort();
        ids
    }
}

#[derive(Default)]
pub(crate) struct SyncChanges {
    pub added: usize,
    pub records_changed: bool,
    pub removed: usize,
    pub backup_error: Option<String>,
}

pub(crate) fn apply_sync(
    dir: &Path,
    day: Option<&str>,
    remote: &Snapshot,
    allowed: Option<&[String]>,
    checkpoint: Option<&str>,
) -> Result<SyncChanges, String> {
    let mut changes = SyncChanges::default();
    let result = mutate_archive(dir, day, checkpoint, |rows, deleted, statuses| {
        let mut local = Snapshot {
            version: ARCHIVE_VERSION,
            records: std::mem::take(rows),
            custom_statuses: std::mem::take(statuses),
            deleted: std::mem::take(deleted),
        };
        local
            .records
            .sort_unstable_by(|a, b| record_id(a).cmp(record_id(b)));
        let merged = local.merge(std::slice::from_ref(remote))?;
        let removed = local.removed_ids(&merged);
        if needs_confirm(removed.len(), local.records.len()) && Some(removed.as_slice()) != allowed
        {
            return Err("待删除的记录已变化，请重新同步确认".into());
        }
        changes.added = merged.records.len() + removed.len() - local.records.len();
        changes.removed = removed.len();
        changes.records_changed =
            local.records != merged.records || local.custom_statuses != merged.custom_statuses;
        let changed = changes.records_changed || local.deleted != merged.deleted;
        *rows = merged.records;
        *deleted = merged.deleted;
        *statuses = merged.custom_statuses;
        Ok((0, 0, 0, changed))
    })?;
    changes.backup_error = result.backup_error;
    Ok(changes)
}
pub(crate) fn needs_confirm(removed: usize, total: usize) -> bool {
    removed > 20 || (removed >= 2 && removed.saturating_mul(100) > total.saturating_mul(30))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(not(target_os = "android"))]
    use crate::write_export;

    #[test]
    fn conditional_load_tracks_writes_external_edits_and_missing_archives() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let load = |known: Option<&str>| load_archive_if_changed(dir, known).unwrap();
        let missing = load(None).unwrap().revision;
        assert!(load(Some(&missing)).is_none());
        let saved = op_add(dir, sample(Some("a"), 100, 3), None).unwrap();
        assert!(load(Some(&saved.revision)).is_none());

        let path = dir.join(DATA_FILE);
        let raw = read_archive_raw(dir).unwrap().unwrap();
        let changed = raw.replace("\"mental\":3", "\"mental\":4");
        assert_eq!(changed.len(), raw.len());
        fs::write(&path, changed).unwrap();
        let edited = load(Some(&saved.revision)).unwrap();
        assert_eq!(edited.records[0]["mental"], 4);
        assert!(load(Some(&edited.revision)).is_none());

        fs::write(&path, "").unwrap();
        assert!(load_archive_if_changed(dir, Some(&missing)).is_err());
        fs::remove_file(&path).unwrap();
        assert!(load(Some(&edited.revision)).unwrap().records.is_empty());
    }

    fn sample(id: Option<&str>, ts: i64, score: i64) -> Value {
        let mut obj = Map::new();
        if let Some(id) = id {
            obj.insert("id".into(), json!(id));
        }
        obj.insert("ts".into(), json!(ts));
        for key in METRIC_KEYS {
            obj.insert(key.into(), json!(score));
        }
        Value::Object(obj)
    }

    #[cfg(not(target_os = "android"))]
    #[test]
    fn export_protects_managed_archive_files_and_allows_ordinary_destinations() {
        let fixture = tempfile::tempdir().unwrap();
        let dir = fixture.path().join("archive");
        fs::create_dir(&dir).unwrap();
        let main = dir.join(DATA_FILE);
        let backups = dir.join(BACKUP_DIR);
        let day = "2026-11-25";
        let original = op_add(&dir, sample(Some("before-export"), 1, 3), Some(day)).unwrap();
        assert_eq!(original.backup_error, None);
        let snapshot = fs::read_to_string(&main).unwrap();
        let newer = op_add(&dir, sample(Some("during-export"), 2, 3), None).unwrap();
        assert_eq!(newer.backup_error, None);

        let protected = [
            main.clone(),
            dir.join(PREVIOUS_FILE),
            dir.join(MIGRATION_FILE),
            dir.join(LOCK_FILE),
            dir.join(crate::sync::DEVICE_IDS),
            dir.join(crate::privacy::LOCK_FILE),
            backups.join(format!("data-{day}.json")),
            backups.join(LATEST_BACKUP_FILE),
            backups.join("data-2026-11-26.json"),
            backups.join("..").join(DATA_FILE),
            #[cfg(windows)]
            dir.join("DATA.JSON."),
        ];
        for path in protected {
            let before = fs::read(&path).ok();
            let err = write_export(&dir, &path, &snapshot).unwrap_err();
            assert_eq!(err.kind(), io::ErrorKind::PermissionDenied, "{path:?}");
            assert_eq!(fs::read(path).ok(), before);
        }
        let raw = read_archive_raw(&dir).unwrap().unwrap();
        assert_eq!(
            parse_archive_doc(Some(&raw)).unwrap().records,
            newer.records
        );

        for path in [
            fixture.path().join(DATA_FILE),
            dir.join("export.json"),
            backups.join("export.json"),
        ] {
            write_export(&dir, &path, "{}").unwrap();
            write_export(&dir, &path, &snapshot).unwrap();
            assert_eq!(fs::read_to_string(path).unwrap(), snapshot);
        }
    }

    #[test]
    fn deleting_and_restoring_preserves_the_tombstone_across_merges() {
        let f = tempfile::tempdir().unwrap();
        let dir = f.path();
        let original = sample(Some("initial"), 10, 4);
        op_add(dir, original.clone(), None).unwrap();
        let offline = Snapshot::load(dir).unwrap();
        op_delete(dir, "initial", None).unwrap();
        let gone = Snapshot::load(dir).unwrap();
        assert!(gone.deleted.contains_key("initial"));
        assert!(offline.merge(&[gone]).unwrap().records.is_empty());
        let r = op_merge(
            dir,
            vec![original.clone(), original.clone()],
            Statuses::new(),
            None,
            false,
        )
        .unwrap();
        assert_eq!((r.count, r.restored, r.skipped), (1, 1, 1));
        assert_ne!(record_id(&r.records[0]), "initial");
        assert!(
            !op_merge(dir, vec![original], Statuses::new(), None, false)
                .unwrap()
                .changed
        );
        let restored = Snapshot::load(dir).unwrap();
        assert_eq!(restored.merge(&[offline]).unwrap(), restored);
    }

    #[test]
    fn restore_index_tracks_date_corrections_and_new_rows() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let mut moving = sample(Some("moving"), 100, 3);
        let doc = json!({
            "version": ARCHIVE_VERSION, "records": [moving],
            "deleted": {"first":1, "old":1, "new":1, "duplicate":1}
        });
        fs::write(dir.join(DATA_FILE), doc.to_string()).unwrap();
        set_record_date(&mut moving, 200, &"1".repeat(32));
        let incoming = vec![
            sample(Some("first"), 100, 2),
            moving,
            sample(Some("old"), 100, 3),
            sample(Some("new"), 200, 3),
            sample(Some("first"), 100, 2),
            sample(Some("added"), 300, 4),
            sample(Some("duplicate"), 300, 4),
        ];
        let result = op_merge(dir, incoming, Statuses::new(), None, false).unwrap();
        assert_eq!((result.count, result.restored, result.skipped), (3, 2, 3));
        let rows: Vec<_> = result
            .records
            .iter()
            .map(|r| (r["ts"].as_i64().unwrap(), r["mental"].as_i64().unwrap()))
            .collect();
        assert_eq!(rows, [(200, 3), (100, 2), (100, 3), (300, 4)]);
    }

    #[test]
    fn confirmation_threshold_is_strict_and_scoped_to_ids() {
        for total in 1..=3 {
            assert!(!needs_confirm(1, total));
        }
        assert!(needs_confirm(2, 3));
        assert!(!needs_confirm(3, 10));
        assert!(needs_confirm(4, 10));
        assert!(!needs_confirm(20, 100));
        assert!(needs_confirm(21, 100));
        let f = tempfile::tempdir().unwrap();
        op_add(f.path(), sample(Some("r"), 1, 2), None).unwrap();
        op_add(f.path(), sample(Some("s"), 2, 2), None).unwrap();
        let remote = Snapshot {
            deleted: BTreeMap::from([("r".into(), 3), ("s".into(), 3)]),
            ..Default::default()
        };
        assert!(apply_sync(f.path(), None, &remote, None, None).is_err());
        assert!(apply_sync(f.path(), None, &remote, Some(&["other".into()]), None).is_err());
        let result = apply_sync(
            f.path(),
            None,
            &remote,
            Some(&["r".into(), "s".into()]),
            None,
        )
        .unwrap();
        assert_eq!((result.added, result.removed), (0, 2));
    }
    #[test]
    fn startup_converts_plain_backups_and_trims_only_managed_files() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let backups = dir.join(BACKUP_DIR);
        fs::create_dir(&backups).unwrap();
        let rows: Vec<_> = (0..1825)
            .map(|i| sample(Some(&format!("record-{i}")), 1700000000000 + i * 1000, 3))
            .collect();
        let text = json!({"version":6, "records":rows}).to_string();
        fs::write(dir.join(DATA_FILE), &text).unwrap();
        fs::write(dir.join(PREVIOUS_FILE), &text).unwrap();
        for day in 1..=4 {
            fs::write(backups.join(format!("data-2026-04-0{day}.json")), &text).unwrap();
        }
        fs::write(backups.join("notes.json"), "untouched").unwrap();
        let loaded = load_archive_if_changed(dir, None).unwrap().unwrap();
        assert_eq!(loaded.records.len(), 1825);
        assert!(loaded.backup_error.is_none());
        assert!(!backups.join("data-2026-04-01.json").exists());
        assert_eq!(
            fs::read_to_string(backups.join("notes.json")).unwrap(),
            "untouched"
        );
        for path in [
            dir.join(DATA_FILE),
            dir.join(PREVIOUS_FILE),
            backups.join("data-2026-04-02.json"),
            backups.join("data-2026-04-03.json"),
            backups.join("data-2026-04-04.json"),
        ] {
            let protected = fs::read_to_string(&path).unwrap();
            assert!(sealed(&protected) && protected.len() < text.len());
            assert_eq!(unpack_local(protected).unwrap(), text);
        }
        assert!(load_archive_if_changed(dir, Some(&loaded.revision))
            .unwrap()
            .is_none());
        let corrupted = r#"{"saltlogLocal":1,"version":7,"sealed":"invalid"}"#;
        fs::write(dir.join(DATA_FILE), corrupted).unwrap();
        assert!(op_add(dir, sample(Some("x"), 100, 3), None).is_err());
        assert_eq!(fs::read_to_string(dir.join(DATA_FILE)).unwrap(), corrupted);
    }

    #[test]
    fn repeated_adds_maintain_previous_version_and_rotate_daily_backups() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let backups = dir.join(BACKUP_DIR);
        fs::create_dir(&backups).unwrap();
        for day in 1..=30 {
            fs::write(backups.join(format!("data-2000-01-{day:02}.json")), "old").unwrap();
        }
        fs::write(backups.join("data-notes.json"), "notes").unwrap();

        let mut prev_content = None;
        for n in 1..=5 {
            let res = op_add(
                dir,
                sample(Some(&format!("r{n}")), 1000 * n, 3),
                Some("2026-11-25"),
            )
            .unwrap();
            assert_eq!(res.count, 1);
            assert!(res.changed);
            assert_eq!(res.backup_error, None);
            assert_eq!(res.records.len(), n as usize);

            let current = fs::read_to_string(dir.join(DATA_FILE)).unwrap();
            assert!(!current.contains('\n'), "主存档应使用紧凑 JSON");
            if let Some(prev) = prev_content {
                assert_eq!(fs::read_to_string(dir.join(PREVIOUS_FILE)).unwrap(), prev);
            } else {
                assert!(!dir.join(PREVIOUS_FILE).exists());
            }
            assert_eq!(
                fs::read_to_string(backups.join("data-2026-11-25.json")).unwrap(),
                current
            );
            prev_content = Some(current);
        }

        assert!(!backups.join("data-2000-01-01.json").exists());
        assert!(!backups.join("data-2000-01-28.json").exists());
        assert!(backups.join("data-2000-01-29.json").exists());
        assert!(backups.join("data-2000-01-30.json").exists());
        assert_eq!(MAX_BACKUPS, 3);
        assert!(!prev_content.unwrap().contains("mental"));
        assert!(backups.join("data-notes.json").exists());
        assert_eq!(fs::read_dir(&backups).unwrap().count(), MAX_BACKUPS + 1);
    }

    #[test]
    fn validates_records_preserves_extra_fields_and_blocks_damaged_archive() {
        assert!(is_valid_ymd("2024-02-29"));
        assert!(!is_valid_ymd("2023-02-29"));
        assert!(!is_valid_ymd("../evil-01"));

        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        fs::write(
            dir.join(DATA_FILE),
            "\u{feff}{\"version\":2,\"notes\":\"preserve\",\"records\":[]}",
        )
        .unwrap();

        let added = op_add(dir, sample(Some("a1"), 12345, 4), Some("../../bad")).unwrap();
        assert_eq!(added.records.len(), 1);
        assert!(dir.join(BACKUP_DIR).join("data-latest.json").exists());

        let doc: Value = serde_json::from_str(&read_archive_raw(dir).unwrap().unwrap()).unwrap();
        assert_eq!(doc["notes"], "preserve");

        // Duplicate add & invalid record rejected
        assert!(op_add(dir, sample(Some("a1"), 12345, 4), Some("2026-11-25")).is_err());
        assert!(op_add(dir, sample(Some("bad"), -1, 3), Some("2026-11-25")).is_err());
        assert!(op_add(dir, sample(Some("   "), 100, 3), Some("2026-11-25")).is_err());
        assert!(op_add(dir, sample(Some("oob"), 100, 6), Some("2026-11-25")).is_err());

        // Delete works and idempotent re-delete does not rewrite
        let del = op_delete(dir, "a1", Some("2026-11-25")).unwrap();
        assert_eq!(del.count, -1);
        assert!(del.changed);
        let del2 = op_delete(dir, "a1", Some("2026-11-25")).unwrap();
        assert_eq!(del2.count, 0);
        assert!(!del2.changed);

        // Damaged archive on disk refuses writes
        fs::write(dir.join(DATA_FILE), "{broken").unwrap();
        assert!(op_add(dir, sample(Some("x"), 100, 3), Some("2026-11-25")).is_err());
        assert_eq!(fs::read_to_string(dir.join(DATA_FILE)).unwrap(), "{broken");
    }

    #[test]
    fn legacy_archive_upgrades_once_and_preserves_ids_metadata_and_original_bytes() {
        let folder = tempfile::tempdir().unwrap();
        let dir = folder.path();
        let old = sample(None, 10, 1);
        let generated = normalize_record(old.clone()).unwrap().1;
        let original =
            json!({"version":2, "notes":"keep", "records":[old, sample(Some("gone"),11,4)],
            "deleted":{"gone":10}})
            .to_string();
        fs::write(dir.join(DATA_FILE), &original).unwrap();
        let records = load_archive_records(dir).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0]["id"], generated);
        assert_eq!(records[0]["anxiety"], 5);
        assert_eq!(load_archive_records(dir).unwrap(), records);
        let doc: Value = serde_json::from_str(&read_archive_raw(dir).unwrap().unwrap()).unwrap();
        assert_eq!(doc["version"], ARCHIVE_VERSION);
        assert_eq!(doc["notes"], "keep");
        assert_eq!(doc["deleted"]["gone"], 10);
        assert_eq!(doc["records"], json!(records));
        assert_eq!(
            unpack_local(fs::read_to_string(dir.join(PREVIOUS_FILE)).unwrap()).unwrap(),
            original
        );
    }

    #[test]
    fn migration_backup_is_sealed_survives_saves_and_is_erased_with_data() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let old = r#"{"version":5,"records":[]}"#;
        let path = dir.join(MIGRATION_FILE);
        fs::write(dir.join(DATA_FILE), old).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(load_archive(dir).is_err());
        assert_eq!(fs::read_to_string(dir.join(DATA_FILE)).unwrap(), old);
        fs::remove_dir(&path).unwrap();
        load_archive(dir).unwrap();
        let saved = op_add(dir, sample(Some("new"), 100, 3), None).unwrap();
        let backup = fs::read_to_string(&path).unwrap();
        assert!(sealed(&backup));
        assert_eq!(unpack_local(backup).unwrap(), old);
        erase_archive(dir, &saved.revision, || Ok(())).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn legacy_import_keeps_idless_identity_and_skips_only_matching_old_ids() {
        let folder = tempfile::tempdir().unwrap();
        let dir = folder.path();
        let row = sample(None, 10, 2);
        let result = op_merge(dir, vec![row.clone()], Statuses::new(), None, true).unwrap();
        assert_eq!(result.records[0]["anxiety"], 4);
        assert_eq!(result.records[0]["id"], "a-imp-222222");
        assert!(
            !op_merge(dir, vec![row.clone()], Statuses::new(), None, true)
                .unwrap()
                .changed
        );
        assert!(
            !op_merge(dir, result.records, Statuses::new(), None, false)
                .unwrap()
                .changed
        );

        let folder = tempfile::tempdir().unwrap();
        let dir = folder.path();
        let mut older = row.clone();
        older["id"] = json!("a-imp");
        older["anxiety"] = json!(4);
        op_add(dir, older, None).unwrap();
        let mut distinct = row.clone();
        distinct["id"] = json!("a-imp-independent");
        let imported = op_merge(dir, vec![row, distinct], Statuses::new(), None, true).unwrap();
        assert_eq!((imported.count, imported.skipped), (1, 1));
        assert_eq!(imported.records[1]["id"], "a-imp-independent");
    }

    #[test]
    fn legacy_json_numbers_round_trip_as_integers() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let raw = r#"{"records":[{"id":8.0,"ts":1.2345e4,"mental":3.0,"physical":3,"anxiety":3,"work":3,"study":3,"free":3,"note":"keep"}]}"#;
        fs::write(dir.join(DATA_FILE), raw).unwrap();
        let rows = parse_archive_doc(Some(raw)).unwrap().records;
        assert_eq!(record_id(&rows[0]), "8");
        assert_eq!(rows[0]["ts"].as_i64(), Some(12345));
        assert_eq!(rows[0]["mental"].as_i64(), Some(3));
        assert_eq!(rows[0]["note"], "keep");
        let result = op_add(dir, sample(Some("new"), 20000, 4), None).unwrap();
        let saved = read_archive_raw(dir).unwrap().unwrap();
        assert_eq!(
            parse_archive_doc(Some(&saved)).unwrap().records,
            result.records
        );
        assert_eq!(
            unpack_local(fs::read_to_string(dir.join(PREVIOUS_FILE)).unwrap()).unwrap(),
            raw
        );

        let mut bad = sample(None, 12345, 3);
        for id in [json!(i64::MIN), json!(MAX_SAFE_INT + 1), json!(2.5)] {
            bad["id"] = id;
            assert!(normalize_record(bad.clone()).is_none());
        }
        bad["id"] = json!(MAX_SAFE_INT);
        assert_eq!(
            normalize_record(bad.clone()).unwrap().1,
            MAX_SAFE_INT.to_string()
        );
        bad["mental"] = json!(2.5);
        assert!(normalize_record(bad).is_none());
    }

    #[test]
    fn deletion_markers_preserve_validation_and_legacy_recovery() {
        let row = sample(Some("gone"), 100, 2);
        let mut doc = json!({
            "version": ARCHIVE_VERSION, "records": [row], "deleted": {"gone": 200}
        });
        let parsed = parse_archive_doc(Some(&doc.to_string())).unwrap();
        assert!(parsed.records.is_empty());
        assert_eq!(parsed.deleted["gone"], 200);
        assert!(!parsed.metadata.contains_key("deleted"));

        // A deletion must not mask an invalid duplicate in a modern archive.
        doc["records"] = json!([row, row]);
        assert!(parse_archive_doc(Some(&doc.to_string())).is_err());
        doc["records"] = json!([row]);
        doc["deleted"] = json!({"gone": -1});
        assert!(parse_archive_doc(Some(&doc.to_string())).is_err());
        doc["version"] = json!(2);
        let recovered = parse_archive_doc(Some(&doc.to_string())).unwrap();
        assert!(recovered.migrated && recovered.records.is_empty() && recovered.deleted.is_empty());
    }

    #[test]
    fn import_skips_blank_ids_and_reopens_previously_written_records() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let legacy = sample(Some(" \u{feff}"), 1000, 1);
        let original =
            json!({"records": [legacy, sample(Some("recovered-1"), 1000, 1)]}).to_string();
        fs::write(dir.join(DATA_FILE), &original).unwrap();
        let rows = parse_archive_doc(Some(&original)).unwrap().records;
        assert_eq!(record_id(&rows[0]), "recovered-1-");
        assert_eq!(fs::read_to_string(dir.join(DATA_FILE)).unwrap(), original);
        let result = op_merge(
            dir,
            vec![
                sample(Some("\u{feff}"), 2000, 2),
                sample(Some("\u{0085}"), 2000, 2),
                sample(Some("\u{feff}x"), 2000, 2),
            ],
            Statuses::new(),
            None,
            false,
        )
        .unwrap();
        assert_eq!((result.count, result.skipped), (2, 1));
        let saved = read_archive_raw(dir).unwrap().unwrap();
        assert_eq!(
            parse_archive_doc(Some(&saved)).unwrap().records,
            result.records
        );
        assert_eq!(record_id(&result.records[2]), "\u{0085}");
        assert_eq!(record_id(&result.records[3]), "\u{feff}x");
        assert_eq!(
            unpack_local(fs::read_to_string(dir.join(PREVIOUS_FILE)).unwrap()).unwrap(),
            original
        );
        let removed = op_delete(dir, record_id(&rows[0]), None).unwrap();
        assert_eq!(removed.count, -1);
        assert_eq!(record_id(&removed.records[0]), "recovered-1");
    }

    #[test]
    fn merge_deduplicates_idless_legacy_and_concurrent_writes_all_succeed() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();

        // Concurrent adds under file lock all commit cleanly without losing data
        let barrier = std::sync::Barrier::new(4);
        std::thread::scope(|scope| {
            for i in 0..4 {
                let barrier = &barrier;
                scope.spawn(move || {
                    barrier.wait();
                    op_add(
                        dir,
                        sample(Some(&format!("w{i}")), 1000 + i, 3),
                        Some("2026-11-25"),
                    )
                    .unwrap();
                });
            }
        });
        let records = parse_archive_doc(read_archive_raw(dir).unwrap().as_deref())
            .unwrap()
            .records;
        assert_eq!(records.len(), 4);

        // Merge with id-less records, numeric id, duplicates, and invalid rows
        let mut num_id = sample(None, 2000, 5);
        num_id
            .as_object_mut()
            .unwrap()
            .insert("id".into(), json!(8));
        let incoming = vec![
            sample(None, 12345, 3),
            sample(None, 12345, 3), // dup id-less
            sample(None, 12345, 4), // same ts, different score -> distinct id
            num_id,
            sample(Some("bad"), 12345, 0), // invalid score
        ];
        let m1 = op_merge(
            dir,
            incoming.clone(),
            Statuses::new(),
            Some("2026-11-25"),
            false,
        )
        .unwrap();
        assert_eq!(m1.count, 3);
        assert_eq!(m1.skipped, 2);
        assert!(m1.records.iter().any(|r| record_id(r) == "8"));
        assert!(m1.records.iter().any(|r| record_id(r) == "9ix-imp-333333"));

        // Re-importing same batch adds 0 and does not rewrite
        let m2 = op_merge(dir, incoming, Statuses::new(), Some("2026-11-25"), false).unwrap();
        assert_eq!(m2.count, 0);
        assert!(!m2.changed);
    }

    #[test]
    fn date_corrections_preserve_identity_submission_and_unrelated_fields() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path();
        let mut row = sample(Some("bf"), 200, 4);
        row["recordedAt"] = json!(300);
        row["note"] = json!("keep");
        op_add(path, row.clone(), None).unwrap();
        let before = Snapshot::load(path).unwrap();
        let revision = "a".repeat(32);
        assert!(op_move(path, "bf", -1, "", &revision, None).is_err());
        let moved = op_move(path, "bf", 100, "", &revision, None).unwrap();
        assert_eq!(moved.count, 1);
        let after = Snapshot::load(path).unwrap();
        row["ts"] = json!(100);
        row["dateRevision"] = json!(revision);
        assert_eq!(after.records, vec![row.clone()]);
        assert_eq!(before.merge(std::slice::from_ref(&after)).unwrap(), after);
        assert_eq!(after.merge(std::slice::from_ref(&before)).unwrap(), after);
        assert!(
            !op_move(path, "bf", 400, "", &"b".repeat(32), None)
                .unwrap()
                .changed
        );
        let other = tempfile::tempdir().unwrap();
        op_add(other.path(), before.records[0].clone(), None).unwrap();
        let imported = op_merge(other.path(), vec![row], Statuses::new(), None, false).unwrap();
        assert_eq!(
            (imported.count, imported.skipped, imported.changed),
            (0, 0, true)
        );
        assert_eq!(Snapshot::load(other.path()).unwrap(), after);
        for key in ["mental", "recordedAt", "note"] {
            let mut other = after.clone();
            other.records[0][key] = json!(1);
            assert!(before.merge(&[other]).is_err());
        }
        op_delete(path, "bf", None).unwrap();
        assert!(
            !op_move(path, "bf", 0, &revision, &"b".repeat(32), None)
                .unwrap()
                .changed
        );
        assert!(load_archive_records(path).unwrap().is_empty());
    }

    #[test]
    fn validates_and_preserves_optional_recorded_at_across_saves_and_sync_merges() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();

        let mut backfill = sample(Some("bf-1"), 1_700_000_000_000, 4);
        backfill["recordedAt"] = json!(1_700_086_400_000_i64);
        let saved = op_add(a.path(), backfill.clone(), Some("2026-11-25")).unwrap();
        assert_eq!(saved.records[0]["recordedAt"], json!(1_700_086_400_000_i64));

        for invalid in [
            json!(-1),
            json!(MAX_RECORD_TS + 1),
            json!("123"),
            json!(1.5),
            json!(null),
        ] {
            let mut bad = sample(Some("bf-bad"), 1_700_000_000_000, 3);
            bad["recordedAt"] = invalid;
            assert!(op_add(a.path(), bad, None).is_err());
        }

        let snap_a = Snapshot::load(a.path()).unwrap();
        let snap_b = Snapshot::load(b.path()).unwrap();
        let merged = snap_b.merge(&[snap_a]).unwrap();
        assert_eq!(merged.records.len(), 1);
        assert_eq!(
            merged.records[0]["recordedAt"],
            json!(1_700_086_400_000_i64)
        );
    }
}
