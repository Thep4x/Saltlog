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

// Erasing an existing vault only needs If-Match. Use a real tag in the
// server's own format against a different resource, including for DELETE.
fn check_erase_conditions(d: &Dav, vault_tag: &str) -> Result<(), String> {
    let path = format!(".saltlog-{}.tmp", crypto::random_id()?);
    d.put(&path, "{}", ("If-None-Match", "*"))?;
    let probe = || -> Result<(), String> {
        let file = d.get(&path)?.require(&[200])?;
        let tag = strong(file.etag.as_deref()).ok_or("服务器未提供强 ETag，无法安全删除")?;
        if tag == vault_tag {
            return Err("服务器未提供强 ETag，无法安全删除".into());
        }
        for (method, body) in [("PUT", "[]"), ("DELETE", "")] {
            let reply = d.request(method, &path, &[("If-Match", vault_tag)], body)?;
            if reply.status != 412 {
                return Err(format!(
                    "WebDAV {method} If-Match HTTP {} (≠ 412)",
                    reply.status
                ));
            }
        }
        Ok(())
    };
    let result = probe();
    let cleanup = d.request("DELETE", &path, &[], "");
    result?;
    cleanup?.require(&[200, 204])?;
    Ok(())
}

// Keep unrelated WebDAV files and folders intact. Previous passphrases are unavailable,
// so identify historical snapshots by their generation path and envelope device ID.
fn erase_cloud(d: &Dav, secret: &Secrets, generation: Option<&str>) -> Result<(), String> {
    let reply = d.get(VAULT)?;
    if reply.status == 404 {
        // A lost final DELETE response or a second device clearing its own archive.
        return if snapshots(d, generation.filter(|g| crypto::valid_generation(g)))?.is_empty() {
            Ok(())
        } else {
            Err(SPACE_CHANGED.into())
        };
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
        let envelope: Envelope = decode(&file.body)?;
        if envelope.device != id {
            return Err("同步文件标识异常".into());
        }
        let etag = strong(file.etag.as_deref()).ok_or("服务器未提供强 ETag，无法安全删除")?;
        files.push((path, etag.to_owned()));
    }
    let fence = if vault.rotation.is_some() {
        tag.to_owned()
    } else {
        check_erase_conditions(d, tag)?;
        freeze_vault(d, &mut vault, tag, "delete".into())?
    };
    // On interruption the marker blocks re-uploads and allows a confirmed retry.
    for (path, tag) in files {
        d.request("DELETE", &path, &[("If-Match", &tag)], "")?
            .require(&[200, 204])?;
    }
    if !snapshots(d, Some(&vault.generation))?.is_empty() {
        return Err(SPACE_CHANGED.into());
    }
    d.request("DELETE", VAULT, &[("If-Match", &fence)], "")?
        .require(&[200, 204])?;
    d.get(VAULT)?.require(&[404])?;
    Ok(())
}
