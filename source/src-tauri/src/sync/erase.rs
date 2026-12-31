use super::*;
use crate::archive::{erase_archive, MutationResult};

pub(super) fn target(config: &Config, state: &State) -> Result<String, String> {
    json_hash(&(config, &state.generation))
}

pub(super) fn delete_all(
    dir: &Path,
    confirmation: &str,
    revision: &str,
    expected_target: Option<&str>,
    make_dav: impl FnOnce(&Config, &Secrets) -> Result<Dav, String>,
) -> Result<MutationResult, String> {
    if confirmation != "delete" {
        return Err("请输入小写 delete 确认删除".into());
    }
    let _lock = exclusive(dir)?;
    let config = read::<Config>(dir, CONFIG)?;
    let state = read_state(dir)?;
    let actual = config.as_ref().map(|c| target(c, &state)).transpose()?;
    if actual.as_deref() != expected_target {
        return Err(SPACE_CHANGED.into());
    }
    erase_archive(dir, revision, || {
        if let Some(c) = config {
            let secret = c.secrets()?;
            let d = make_dav(&c, &secret)?;
            let generation = (state.device == c.device).then_some(state.generation);
            erase_cloud(&d, &secret, generation.as_deref())?;
        }
        disconnect(dir)
    })
}

fn snapshots(d: &Dav, current: Option<&str>) -> Result<Vec<(String, String)>, String> {
    let mut generations = d.generations()?;
    if let Some(id) = current {
        if !generations.iter().any(|g| g == id) {
            generations.push(id.to_owned());
        }
    }
    let mut paths = Vec::new();
    for generation in generations {
        let folder = format!("devices/{generation}/");
        if let Some(files) = d.list(&folder)? {
            for id in files.into_keys() {
                paths.push((format!("{folder}{id}.sync.json"), id));
            }
        }
    }
    Ok(paths)
}

// Some servers enforce If-Match only on PUT. In that case overwrite the
// encrypted contents atomically and leave a non-sensitive marker at the path.
pub(super) const EMPTY_VAULT: &str = r#"{"saltlogErasedVault":1}"#;
const EMPTY_FILE: &str = r#"{"saltlogErasedSnapshot":1}"#;

pub(super) fn check_erase_conditions(d: &Dav, vault_tag: &str) -> Result<bool, String> {
    let path = format!(".saltlog-{}.tmp", crypto::random_id()?);
    d.put(&path, "{}", ("If-None-Match", "*"))?;
    let probe = || -> Result<bool, String> {
        let file = d.get(&path)?.require(&[200])?;
        let tag = strong(file.etag.as_deref()).ok_or("服务器未提供强 ETag，无法安全删除")?;
        if tag == vault_tag {
            return Err("服务器未提供强 ETag，无法安全删除".into());
        }
        let headers = [("If-Match", vault_tag)];
        let put = d.request("PUT", &path, &headers, "[]")?;
        if put.status != 412 {
            return Err(format!("WebDAV PUT If-Match HTTP {} (≠ 412)", put.status));
        }
        let delete = d.request("DELETE", &path, &headers, "")?;
        match delete.status {
            412 => Ok(true),
            200 | 204 if d.get(&path)?.status == 404 => Ok(false),
            code => Err(format!("WebDAV DELETE If-Match HTTP {code} (≠ 412)")),
        }
    };
    let result = probe();
    if !matches!(result, Ok(false)) {
        let cleanup = d.request("DELETE", &path, &[], "");
        if result.is_ok() {
            cleanup?.require(&[200, 204])?;
        }
    }
    result
}

fn verify_empty(d: &Dav, generation: Option<&str>) -> Result<(), String> {
    for (path, _) in snapshots(d, generation)? {
        if d.get(&path)?.require(&[200])?.body != EMPTY_FILE {
            return Err(SPACE_CHANGED.into());
        }
    }
    Ok(())
}

fn clear_file(
    d: &Dav,
    path: &str,
    tag: &str,
    marker: &str,
    can_delete: bool,
) -> Result<(), String> {
    if can_delete {
        d.request("DELETE", path, &[("If-Match", tag)], "")?
            .require(&[200, 204])?;
    } else {
        d.put(path, marker, ("If-Match", tag))?;
    }
    Ok(())
}

// Keep unrelated WebDAV files and folders intact. Previous passphrases are unavailable,
// so identify historical snapshots by their generation path and envelope device ID.
fn erase_cloud(d: &Dav, secret: &Secrets, generation: Option<&str>) -> Result<(), String> {
    let reply = d.get(VAULT)?;
    if reply.status == 404 || reply.body == EMPTY_VAULT {
        // A lost final DELETE response or a second device clearing its own archive.
        return verify_empty(d, generation.filter(|g| crypto::valid_generation(g)));
    }
    let mut vault: Vault = decode(&reply.body)?;
    vault.unlock(&secret.passphrase)?;
    if generation.is_some_and(|g| !g.is_empty() && g != vault.generation) {
        return Err(SPACE_CHANGED.into());
    }
    let tag = strong(reply.etag.as_deref()).ok_or("服务器未提供强 ETag，无法安全删除")?;
    if vault.rotation.as_deref().is_some_and(|s| s != "delete") {
        return Err(SPACE_CHANGED.into());
    }
    // Preflight every file before freezing the vault. A malformed file or missing ETag
    // must not leave an otherwise usable space locked or cause partial deletion.
    let mut files = Vec::new();
    for (path, id) in snapshots(d, Some(&vault.generation))? {
        let file = d.get(&path)?.require(&[200])?;
        if file.body == EMPTY_FILE {
            continue;
        }
        let envelope: Envelope = decode(&file.body)?;
        if envelope.device != id {
            return Err("同步文件标识异常".into());
        }
        let etag = strong(file.etag.as_deref()).ok_or("服务器未提供强 ETag，无法安全删除")?;
        files.push((path, etag.to_owned()));
    }
    let can_delete = check_erase_conditions(d, tag)?;
    let fence = if vault.rotation.is_some() {
        tag.to_owned()
    } else {
        freeze_vault(d, &mut vault, tag, "delete".into())?
    };
    // On interruption the marker blocks re-uploads and allows a confirmed retry.
    for (path, tag) in files {
        clear_file(d, &path, &tag, EMPTY_FILE, can_delete)?;
    }
    verify_empty(d, Some(&vault.generation))?;
    clear_file(d, VAULT, &fence, EMPTY_VAULT, can_delete)?;
    let after = d.get(VAULT)?;
    if after.status != 404 && after.body != EMPTY_VAULT {
        return Err(SPACE_CHANGED.into());
    }
    Ok(())
}
