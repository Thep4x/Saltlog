use super::*;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

#[derive(Default)]
struct Remote {
    files: BTreeMap<String, String>,
    requests: Vec<(String, String)>,
    unauthorized: bool,
    missing_parent: bool,
    lose_put: bool,
    interrupt_put: bool,
    interrupt_delete: bool,
    ignore_create_only: bool,
    ignore_match: bool,
    ignore_delete_match: bool,
    bare_etags: bool,
    put_etags: bool,
    not_modified: usize,
}
impl Remote {
    fn etag(&self, body: &str) -> String {
        let hash = crypto::hash(body.as_bytes());
        if self.bare_etags {
            hash
        } else {
            format!(r#""{hash}""#)
        }
    }
}
struct Server {
    base: url::Url,
    remote: Arc<Mutex<Remote>>,
    worker: Option<JoinHandle<()>>,
}
impl Server {
    fn start() -> Self {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let base =
            url::Url::parse(&format!("http://{}/test/", listener.local_addr().unwrap())).unwrap();
        let remote = Arc::new(Mutex::new(Remote::default()));
        let shared = remote.clone();
        let worker = std::thread::spawn(move || {
            for socket in listener.incoming() {
                let mut stream = socket.unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut first = String::new();
                reader.read_line(&mut first).unwrap();
                if first.is_empty() {
                    break;
                }
                let mut start = first.split_whitespace();
                let method = start.next().unwrap();
                let path = start.next().unwrap();
                let mut length = 0;
                let mut if_match = None;
                let mut if_none_match = None;
                loop {
                    let mut header = String::new();
                    reader.read_line(&mut header).unwrap();
                    if header.trim().is_empty() {
                        break;
                    }
                    if let Some((name, val)) = header.split_once(':') {
                        if name.eq_ignore_ascii_case("content-length") {
                            length = val.trim().parse().unwrap();
                        } else if name.eq_ignore_ascii_case("if-match") {
                            if_match = Some(val.trim().to_owned());
                        } else if name.eq_ignore_ascii_case("if-none-match") {
                            if_none_match = Some(val.trim().to_owned());
                        }
                    }
                }
                let mut bytes = vec![0; length];
                reader.read_exact(&mut bytes).unwrap();
                let mut r = shared.lock().unwrap();
                r.requests.push((method.into(), path.into()));
                let (code, body, tag) = if r.unauthorized {
                    (401, String::new(), String::new())
                } else {
                    match method {
                        "MKCOL" => (201, String::new(), String::new()),
                        "GET" if r.missing_parent && path.ends_with("/vault.json") => {
                            (409, String::new(), String::new())
                        }
                        "GET" => match r.files.get(path).cloned() {
                            Some(body) => {
                                let tag = r.etag(&body);
                                if if_none_match.as_deref() == Some(&tag) {
                                    r.not_modified += 1;
                                    (304, String::new(), tag)
                                } else {
                                    (200, body, tag)
                                }
                            }
                            None => (404, String::new(), String::new()),
                        },
                        "PROPFIND" => {
                            let entries: BTreeMap<_, _> = r
                                .files
                                .iter()
                                .filter_map(|(key, body)| {
                                    let child = key.strip_prefix(path)?;
                                    let end =
                                        child.find('/').map_or(key.len(), |i| path.len() + i + 1);
                                    Some((&key[..end], body))
                                })
                                .collect();
                            let content=entries.iter().map(|(key,body)|format!(
                            "<D:response><D:href>{key}</D:href><D:propstat><D:prop><D:getetag>{}</D:getetag></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>",r.etag(body))).collect::<String>();
                            (
                                207,
                                format!("<D:multistatus xmlns:D='DAV:'>{content}</D:multistatus>"),
                                String::new(),
                            )
                        }
                        "PUT" => {
                            let current = r.files.get(path).map(|body| r.etag(body));
                            let matches = match if_match.as_deref() {
                                Some("*") => current.is_some() && !r.bare_etags,
                                Some(tag) => current.as_deref() == Some(tag),
                                None => true,
                            };
                            if (!matches && !r.ignore_match)
                                || (!r.ignore_create_only
                                    && if_none_match.as_deref() == Some("*")
                                    && current.is_some())
                            {
                                (412, String::new(), String::new())
                            } else {
                                if std::mem::take(&mut r.interrupt_put) {
                                    continue;
                                }
                                let body = String::from_utf8(bytes).unwrap();
                                let tag = if r.put_etags {
                                    r.etag(&body)
                                } else {
                                    String::new()
                                };
                                r.files.insert(path.into(), body);
                                if std::mem::take(&mut r.lose_put) {
                                    continue;
                                }
                                (201, String::new(), tag)
                            }
                        }
                        "DELETE" => {
                            if path.ends_with(".sync.json")
                                && std::mem::take(&mut r.interrupt_delete)
                            {
                                continue;
                            }
                            let current = r.files.get(path).map(|body| r.etag(body));
                            if current.is_none() {
                                (404, String::new(), String::new())
                            } else if !r.ignore_delete_match
                                && if_match.is_some()
                                && if_match != current
                            {
                                (412, String::new(), String::new())
                            } else {
                                r.files.remove(path);
                                (204, String::new(), String::new())
                            }
                        }
                        _ => (405, String::new(), String::new()),
                    }
                };
                let extra = if tag.is_empty() {
                    String::new()
                } else {
                    format!("ETag: {tag}\r\n")
                };
                write!(stream,"HTTP/1.1 {code} Reply\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n{body}",body.len()).unwrap();
            }
        });
        Self {
            base,
            remote,
            worker: Some(worker),
        }
    }
    fn file(&self, path: &str, body: String) {
        self.remote
            .lock()
            .unwrap()
            .files
            .insert(format!("/test/{path}"), body);
    }
    fn requests(&self, method: &str, suffix: &str) -> usize {
        self.remote
            .lock()
            .unwrap()
            .requests
            .iter()
            .filter(|(m, p)| m == method && p.ends_with(suffix))
            .count()
    }
}
impl Drop for Server {
    fn drop(&mut self) {
        drop(TcpStream::connect(("127.0.0.1", self.base.port().unwrap())).unwrap());
        self.worker.take().unwrap().join().unwrap();
    }
}
fn record(id: &str, ts: u64) -> Value {
    json!({"id":id,"ts":ts,"mental":3,"physical":3,"anxiety":3,"work":4,"study":4,"free":3})
}

#[test]
fn streamed_digest_matches_existing_checkpoints() {
    let mut snapshot = Snapshot::default();
    for i in 0..512 {
        let mut row = record(&format!("row-{i}"), i);
        row["extra"] = json!({"z": "换行\n", "a": [true, null, "テスト"]});
        snapshot.records.push(row);
    }
    let mut old = serde_json::to_value(&snapshot).unwrap();
    old.sort_all_objects();
    let expected = crypto::hash(json_text(&old).unwrap().as_bytes());
    assert_eq!(json_hash(&snapshot).unwrap(), expected);
}

fn config(id: &str) -> Config {
    Config {
        server: "https://dav.example.com".into(),
        folder: "Saltlog".into(),
        account: "test-account".into(),
        auto: true,
        device: id.into(),
        secrets: String::new(),
    }
}

fn secrets() -> Secrets {
    Secrets {
        password: "mock".into(),
        passphrase: "mock-key".into(),
    }
}

#[test]
fn erase_local_requires_current_revision_and_removes_only_managed_backups() {
    use crate::archive::{op_add, BACKUP_DIR, PREVIOUS_FILE};
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let erase = |word, revision| erase::delete_all(dir, word, revision, None, |_, _| panic!());
    let old = op_add(dir, record("one", 1), Some("2025-02-01")).unwrap();
    let current = op_add(dir, record("two", 2), None).unwrap();
    let backups = dir.join(BACKUP_DIR);
    fs::write(backups.join("export.json"), "keep").unwrap();
    assert!(erase("DELETE", &current.revision).is_err());
    assert!(erase("delete", &old.revision).is_err());
    assert!(dir.join(PREVIOUS_FILE).exists());
    assert_eq!(Snapshot::load(dir).unwrap().records.len(), 2);
    let result = erase("delete", &current.revision).unwrap();
    assert!(result.records.is_empty());
    assert_eq!(Snapshot::load(dir).unwrap(), Snapshot::default());
    assert!(!dir.join(PREVIOUS_FILE).exists());
    assert_eq!(fs::read_dir(&backups).unwrap().count(), 1);
    assert_eq!(
        fs::read_to_string(backups.join("export.json")).unwrap(),
        "keep"
    );
}

#[cfg(any(windows, target_os = "android"))]
#[test]
fn erase_cloud_clears_all_generations_and_prevents_offline_reupload() {
    let server = Server::start();
    let dav = Dav::loopback(server.base.clone());
    let secret = secrets();
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let mut c = config("pc");
    c.set_secrets(&secret).unwrap();
    save(dir, CONFIG, &c).unwrap();
    let target = info(dir).unwrap()["deleteTarget"]
        .as_str()
        .unwrap()
        .to_owned();
    let revision = crate::archive::op_add(dir, record("old", 1), None)
        .unwrap()
        .revision;
    let erase = |target| {
        erase::delete_all(dir, "delete", &revision, target, |_, _| {
            Ok(Dav::loopback(server.base.clone()))
        })
    };
    assert!(erase(None).is_err());
    assert!(erase(Some("stale")).is_err());
    let (vault, key) = Vault::create(&secret.passphrase).unwrap();
    server.file(VAULT, json_text(&vault).unwrap());
    let phone = tempfile::tempdir().unwrap();
    let sync_phone = || synchronize_with(&dav, phone.path(), &config("phone"), &secret, None, None);
    crate::archive::op_add(phone.path(), record("offline", 2), None).unwrap();
    sync_phone().unwrap();
    upload(
        &dav,
        &vault,
        &key,
        "pc",
        &Snapshot::load(dir).unwrap(),
        ("If-None-Match", "*"),
    )
    .unwrap();
    let (old, k) = Vault::create("previous").unwrap();
    upload(
        &dav,
        &old,
        &k,
        "old",
        &Snapshot::load(dir).unwrap(),
        ("If-None-Match", "*"),
    )
    .unwrap();
    let other = format!("{}notes.txt", space(&vault));
    server.file(&other, "keep".into());
    server.remote.lock().unwrap().unauthorized = true;
    assert!(erase(Some(&target)).is_err());
    assert_eq!(Snapshot::load(dir).unwrap().records.len(), 1);
    assert!(dir.join(CONFIG).exists());
    server.remote.lock().unwrap().unauthorized = false;
    server.remote.lock().unwrap().ignore_match = true;
    assert!(erase(Some(&target)).err().unwrap().contains("PUT If-Match"));
    assert_eq!(Snapshot::load(dir).unwrap().records.len(), 1);
    server.remote.lock().unwrap().ignore_match = false;
    server.remote.lock().unwrap().ignore_create_only = true;
    server.remote.lock().unwrap().interrupt_delete = true;
    assert!(erase(Some(&target)).is_err());
    assert_eq!(sync_phone().unwrap_err(), ERASING);
    assert_eq!(Snapshot::load(dir).unwrap().records.len(), 1);
    erase(Some(&target)).unwrap();
    assert!(!dir.join(CONFIG).exists());
    assert_eq!(Snapshot::load(dir).unwrap(), Snapshot::default());
    assert_eq!(dav.get(&other).unwrap().body, "keep");
    assert_eq!(dav.get(VAULT).unwrap().status, 404);
    assert_eq!(server.requests("DELETE", ".sync.json"), 4);
    assert!(dav.devices(&space(&old)).unwrap().is_empty());
    assert!(dav.devices(&space(&vault)).unwrap().is_empty());
    assert!(sync_phone().is_err());
    let (new, _) = Vault::create(&secret.passphrase).unwrap();
    server.file(VAULT, json_text(&new).unwrap());
    assert!(sync_phone().is_err());
    assert!(dav.devices(&space(&new)).unwrap().is_empty());
}

#[cfg(any(windows, target_os = "android"))]
#[test]
fn erase_with_unconditional_delete_scrubs_content_and_allows_confirmed_recreation() {
    let server = Server::start();
    server.remote.lock().unwrap().ignore_delete_match = true;
    let dav = Dav::loopback(server.base.clone());
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let connect = |create| {
        save_sync_config_with(
            dir,
            Input {
                server: "https://dav.example.com".into(),
                account: "account".into(),
                folder: "test".into(),
                password: "mock".into(),
                passphrase: "testing-phrase".into(),
                auto: false,
            },
            create,
            None,
            |_, _| Ok(Dav::loopback(server.base.clone())),
        )
    };
    connect(true).unwrap();
    let c = configured(dir).unwrap();
    let secret = c.secrets().unwrap();
    let (v, _, _) = read_vault(&dav, &secret).unwrap();
    crate::archive::op_add(dir, record("offline", 2), None).unwrap();
    synchronize_with(&dav, dir, &c, &secret, None, None).unwrap();
    let revision = crate::archive::op_add(dir, record("local", 3), None)
        .unwrap()
        .revision;
    let target = info(dir).unwrap()["deleteTarget"]
        .as_str()
        .unwrap()
        .to_owned();
    let erase = || {
        erase::delete_all(dir, "delete", &revision, Some(&target), |_, _| {
            Ok(Dav::loopback(server.base.clone()))
        })
    };
    erase().unwrap();
    assert_eq!(server.requests("DELETE", ".sync.json"), 0);
    assert_eq!(server.requests("DELETE", VAULT), 0);
    assert_eq!(dav.get(VAULT).unwrap().body, erase::EMPTY_VAULT);
    assert_eq!(Snapshot::load(dir).unwrap(), Snapshot::default());
    assert!(read_vault(&dav, &secret).is_err());
    assert_eq!(connect(false).unwrap()["needsCreate"], true);
    connect(true).unwrap();
    assert_ne!(
        read_vault(&dav, &secret).unwrap().0.generation,
        v.generation
    );
}

#[cfg(any(windows, target_os = "android"))]
#[test]
fn portable_export_survives_disconnect_import_and_switching_cloud_folders() {
    use crate::archive::{load_archive_records, op_add, op_delete, op_merge};

    let server = Server::start();
    let dav = |c: &Config| Dav::loopback(server.base.join(&format!("{}/", c.folder)).unwrap());
    let connect = |dir: &Path, folder: &str, create: bool, phrase: &str| {
        let input = Input {
            server: "https://dav.example.com".into(),
            account: "account".into(),
            folder: folder.into(),
            password: "mock".into(),
            passphrase: phrase.into(),
            auto: false,
        };
        save_sync_config_with(dir, input, create, None, |c, _| Ok(dav(c)))
    };
    let sync = |dir: &Path| {
        let c = configured(dir).unwrap();
        synchronize_with(&dav(&c), dir, &c, &c.secrets().unwrap(), None, None).unwrap()
    };
    let desktop = tempfile::tempdir().unwrap();
    let phone = tempfile::tempdir().unwrap();
    let fresh = tempfile::tempdir().unwrap();
    let backup_dir = tempfile::tempdir().unwrap();
    let (pc, mobile) = (desktop.path(), phone.path());
    let backup = backup_dir.path().join("saltlog-backup.json");

    // First pull a peer's record from A and export the actual portable file.
    let cloud = record("cloud", 1);
    connect(mobile, "A", true, "phrase-a").unwrap();
    op_add(mobile, cloud.clone(), None).unwrap();
    sync(mobile);
    connect(pc, "A", false, "phrase-a").unwrap();
    assert_eq!(sync(pc)["pulledAdded"], 1);
    let old_device = configured(pc).unwrap().device;
    fs::write(
        &backup,
        crate::export_content(pc, "2024-03-01T12:00:00Z").unwrap(),
    )
    .unwrap();
    let import = |dir: &Path| {
        let doc: Value = serde_json::from_slice(&fs::read(&backup).unwrap()).unwrap();
        assert_eq!(doc["version"], ARCHIVE_VERSION);
        assert_eq!(doc["records"], json!([cloud]));
        assert_eq!(doc["exportedAt"], "2024-03-01T12:00:00Z");
        assert_eq!(doc.as_object().unwrap().len(), 4);
        op_merge(
            dir,
            doc["records"].as_array().unwrap().clone(),
            serde_json::from_value(doc["customStatuses"].clone()).unwrap(),
            None,
            false,
        )
        .unwrap()
    };

    disconnect(pc).unwrap();
    assert_eq!(load_archive_records(pc).unwrap(), vec![cloud.clone()]);
    assert_eq!(import(pc).records, vec![cloud.clone()]);
    // An explicit restore after an offline deletion gets a new ID, once.
    op_delete(pc, "cloud", None).unwrap();
    let restored = import(pc).records;
    assert_eq!(restored.len(), 1);
    assert_ne!(restored[0]["id"], "cloud");
    assert_eq!(import(pc).records, restored);
    let offline = record("offline", 2);
    op_add(pc, offline.clone(), None).unwrap();

    assert_eq!(
        connect(pc, "B", false, "phrase-b").unwrap()["needsCreate"],
        true
    );
    assert_eq!(info(pc).unwrap()["configured"], false);
    connect(pc, "B", true, "phrase-b").unwrap();
    assert_ne!(configured(pc).unwrap().device, old_device);
    assert_eq!(sync(pc)["pushed"], true);
    assert_eq!(sync(pc)["pushed"], false);
    // A fresh installation imports the file, then B supersedes the deleted ID.
    assert_eq!(import(fresh.path()).records, vec![cloud.clone()]);
    let new_local = record("new-install", 3);
    op_add(fresh.path(), new_local.clone(), None).unwrap();
    connect(fresh.path(), "B", false, "phrase-b").unwrap();
    assert_eq!(sync(fresh.path())["pulledAdded"], 2);
    assert_eq!(sync(pc)["pulledAdded"], 1);
    let current = load_archive_records(pc).unwrap();
    assert_eq!(current.len(), 3);
    assert!(
        current.contains(&restored[0])
            && current.contains(&offline)
            && current.contains(&new_local)
    );
    // Neither a failed switch nor a probe for an uncreated folder replaces B.
    assert!(connect(pc, "A", false, "wrong").is_err());
    assert_eq!(
        connect(pc, "C", false, "unused").unwrap()["needsCreate"],
        true
    );
    assert_eq!(configured(pc).unwrap().folder, "B");
    assert_eq!(sync(pc)["pushed"], false);
    assert_eq!(sync(mobile)["recordsChanged"], false);
    assert_eq!(load_archive_records(mobile).unwrap(), vec![cloud]);

    connect(pc, "A", false, "phrase-a").unwrap();
    assert_eq!(configured(pc).unwrap().device, old_device);
    sync(pc);
    sync(mobile);
    assert_eq!(
        Snapshot::load(mobile).unwrap().merge(&[]).unwrap(),
        Snapshot::load(pc).unwrap().merge(&[]).unwrap()
    );
}

#[test]
fn strong_etags_accept_quoted_or_bare_values_but_never_weak_or_list_values() {
    for tag in ["abc-123._", "v2:ab+/cd==", r#""quote""#] {
        assert_eq!(strong(Some(tag)), Some(tag));
    }
    for tag in [
        "",
        r#""""#,
        "*",
        "abc,def",
        "abc def",
        "\"",
        "W/\"tag\"",
        "w/bare",
        "abc\r\nheader",
    ] {
        assert_eq!(strong(Some(tag)), None, "{tag:?}");
    }
    assert_eq!(strong(Some(r#""one","two""#)), None);
}

#[test]
fn sync_lock_skips_contention_and_releases_on_drop() {
    let f = tempfile::tempdir().unwrap();
    let first = try_lock(f.path()).unwrap().unwrap();
    assert!(try_lock(f.path()).unwrap().is_none());
    drop(first);
    assert!(try_lock(f.path()).unwrap().is_some());
}

#[test]
fn initial_vault_probe_accepts_missing_parent_conflict() {
    let server = Server::start();
    server.remote.lock().unwrap().missing_parent = true;
    let dav = Dav::loopback(server.base.clone());
    let reply = dav.request("GET", VAULT, &[], "").unwrap();
    assert_eq!(reply.status, 409);
    assert!(reply.require(&[200, 404, 409]).is_ok());
}

#[test]
fn custom_definitions_sync_without_entries_and_archival_keeps_offline_answers() {
    use crate::archive::{op_add, op_merge};
    let server = Server::start();
    let dav = Dav::loopback(server.base.clone());
    let secret = secrets();
    let (vault, _) = Vault::create(&secret.passphrase).unwrap();
    server.file(VAULT, json_text(&vault).unwrap());
    let pc = tempfile::tempdir().unwrap();
    let phone = tempfile::tempdir().unwrap();
    let sync = |dir, id| synchronize_with(&dav, dir, &config(id), &secret, None, None).unwrap();
    let id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    let yes = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    let mut definition = json!({id: {"kind":"binary","title":"Cooked?","archived":false,"options":[
        {"id":yes,"label":"yes","color":0},{"id":"cccccccccccccccccccccccccccccccc","label":"no","color":1}
    ]}});
    let save = |dir, value: &Value| {
        op_merge(
            dir,
            vec![],
            serde_json::from_value(value.clone()).unwrap(),
            None,
            false,
        )
        .unwrap()
    };
    save(pc.path(), &definition);
    sync(pc.path(), "pc");
    assert_eq!(sync(phone.path(), "phone")["recordsChanged"], true);
    assert_eq!(
        json!(Snapshot::load(phone.path()).unwrap().custom_statuses),
        definition
    );

    let mut row = record("offline", 10);
    row["customAnswers"] = json!({id: yes});
    op_add(phone.path(), row.clone(), None).unwrap();
    definition[id]["archived"] = json!(true);
    save(pc.path(), &definition);
    sync(pc.path(), "pc");
    sync(phone.path(), "phone");
    sync(pc.path(), "pc");
    let snapshot = Snapshot::load(phone.path()).unwrap();
    assert_eq!(snapshot, Snapshot::load(pc.path()).unwrap());
    assert_eq!(snapshot.records, vec![row]);
    assert_eq!(json!(snapshot.custom_statuses), definition);
    assert_eq!(sync(pc.path(), "pc")["recordsChanged"], false);
    let backup: Value =
        serde_json::from_str(&crate::export_content(pc.path(), "now").unwrap()).unwrap();
    assert_eq!(backup["customStatuses"], definition);
    let fresh = tempfile::tempdir().unwrap();
    let imported = op_merge(
        fresh.path(),
        snapshot.records.clone(),
        snapshot.custom_statuses.clone(),
        None,
        false,
    )
    .unwrap();
    assert_eq!(imported.records, snapshot.records);
    assert_eq!(Snapshot::load(fresh.path()).unwrap(), snapshot);

    let mut edit_pc = definition.clone();
    edit_pc[id]["revision"] = json!("11111111111111111111111111111111");
    edit_pc[id]["title"] = json!("Cook today?");
    let mut edit_phone = definition.clone();
    edit_phone[id]["revision"] = json!("22222222222222222222222222222222");
    edit_phone[id]["options"][0]["label"] = json!("cooked");
    save(pc.path(), &edit_pc);
    save(phone.path(), &edit_phone);
    sync(pc.path(), "pc");
    sync(phone.path(), "phone");
    sync(pc.path(), "pc");
    assert_eq!(
        json!(Snapshot::load(pc.path()).unwrap().custom_statuses),
        edit_phone
    );

    let mut restored = edit_phone.clone();
    restored[id]["archiveRevision"] = json!("33333333333333333333333333333333");
    restored[id]["archived"] = json!(false);
    save(phone.path(), &restored);
    edit_phone[id]["revision"] = json!("44444444444444444444444444444444");
    edit_phone[id]["title"] = json!("Dinner?");
    save(pc.path(), &edit_phone);
    sync(phone.path(), "phone");
    sync(pc.path(), "pc");
    assert_eq!(sync(phone.path(), "phone")["recordsChanged"], true);
    for dir in [phone.path(), pc.path()] {
        let current = json!(Snapshot::load(dir).unwrap().custom_statuses);
        assert_eq!(current[id]["title"], "Dinner?");
        assert_eq!(current[id]["archived"], false);
        assert_eq!(json!(save(dir, &definition).custom_statuses), current);
    }

    let mut offline = record("late", 20);
    offline["customAnswers"] = json!({id: yes});
    op_add(phone.path(), offline, None).unwrap();
    save(pc.path(), &json!({id: null}));
    sync(pc.path(), "pc");
    assert_eq!(sync(phone.path(), "phone")["recordsChanged"], true);
    sync(pc.path(), "pc");
    for dir in [pc.path(), phone.path()] {
        let snap = Snapshot::load(dir).unwrap();
        assert_eq!(json!(snap.custom_statuses), json!({id: null}));
        assert_eq!(
            snap.records,
            vec![record("late", 20), record("offline", 10)]
        );
        let reimported = op_merge(
            dir,
            snapshot.records.clone(),
            snapshot.custom_statuses.clone(),
            None,
            false,
        )
        .unwrap();
        assert_eq!(reimported.records, snap.records);
        assert_eq!(json!(reimported.custom_statuses), json!({id: null}));
        let current = crate::archive::read_archive_raw(dir).unwrap().unwrap();
        assert!(!current.contains("customAnswers"));
        assert!(!current.contains("cooked"));
    }
}

#[test]
fn moving_a_record_syncs_without_adding_or_deleting_and_deletion_still_wins() {
    use crate::archive::{op_add, op_delete, op_move};
    let server = Server::start();
    let dav = Dav::loopback(server.base.clone());
    let secret = secrets();
    let (vault, _) = Vault::create(&secret.passphrase).unwrap();
    server.file(VAULT, json_text(&vault).unwrap());
    let pc = tempfile::tempdir().unwrap();
    let phone = tempfile::tempdir().unwrap();
    let sync = |dir, id| synchronize_with(&dav, dir, &config(id), &secret, None, None).unwrap();
    let first = "1".repeat(32);
    let second = "2".repeat(32);
    let third = "3".repeat(32);
    op_add(pc.path(), record("move", 100), None).unwrap();
    sync(pc.path(), "pc");
    sync(phone.path(), "phone");
    op_move(pc.path(), "move", 200, "", &first, None).unwrap();
    op_move(phone.path(), "move", 300, "", &second, None).unwrap();
    sync(phone.path(), "phone");
    let result = sync(pc.path(), "pc");
    assert_eq!(result["recordsChanged"], true);
    assert_eq!(result["pulledAdded"], 0);
    assert_eq!(result["pulledDeleted"], 0);
    assert_eq!(sync(pc.path(), "pc")["recordsChanged"], false);
    sync(phone.path(), "phone");
    let snap = Snapshot::load(pc.path()).unwrap();
    assert_eq!(Snapshot::load(phone.path()).unwrap(), snap);
    assert_eq!(snap.records.len(), 1);
    assert_eq!(snap.records[0]["ts"], 300);
    assert_eq!(snap.records[0]["recordedAt"], 100);
    assert!(snap.deleted.is_empty());
    op_delete(pc.path(), "move", None).unwrap();
    op_move(phone.path(), "move", 400, &second, &third, None).unwrap();
    sync(pc.path(), "pc");
    sync(phone.path(), "phone");
    assert!(Snapshot::load(phone.path()).unwrap().records.is_empty());
}

#[test]
fn encrypted_legacy_snapshots_merge_with_current_scores_without_conflicts() {
    let (v, k) = Vault::create("mock-key").unwrap();
    let mut old = record("shared", 1);
    old["anxiety"] = json!(1);
    let mut new = old.clone();
    new["anxiety"] = json!(5);
    let local = Snapshot {
        records: vec![new],
        ..Default::default()
    };
    for version in [
        None,
        Some(2),
        Some(3),
        Some(4),
        Some(5),
        Some(ARCHIVE_VERSION),
    ] {
        let mut doc = json!({"records":[old], "deleted": {}});
        if let Some(n) = version {
            doc["version"] = json!(n);
        }
        if version >= Some(3) {
            doc["records"] = json!(local.records);
        }
        let env = Envelope::seal(&k, &v.generation, "other", doc.to_string().as_bytes()).unwrap();
        let (remote, _, upgraded) =
            decode_snapshot(&json_text(&env).unwrap(), &v, &k, "other").unwrap();
        assert_eq!(upgraded, version != Some(ARCHIVE_VERSION));
        assert_eq!(remote.version, ARCHIVE_VERSION);
        assert_eq!(local.merge(&[remote]).unwrap(), local);
    }
}

#[test]
fn sync_updates_own_snapshot_with_bare_etag() {
    let server = Server::start();
    {
        let mut remote = server.remote.lock().unwrap();
        remote.bare_etags = true;
        remote.put_etags = true;
    }
    let dav = Dav::loopback(server.base.clone());
    let f = tempfile::tempdir().unwrap();
    let dir = f.path();
    let c = config("pc-1");
    let secrets = secrets();
    let (v, k) = Vault::create(&secrets.passphrase).unwrap();
    server.file(VAULT, json_text(&v).unwrap());
    prepare_generation(&dav, &v).unwrap();
    let sync = || synchronize_with(&dav, dir, &c, &secrets, None, None).unwrap();

    crate::archive::op_add(dir, record("a", 1), None).unwrap();
    let first = sync();
    assert_eq!(first["pushed"], true);
    assert_eq!(first["recordsChanged"], false);
    crate::archive::op_add(dir, record("b", 2), None).unwrap();
    assert_eq!(sync()["pushed"], true);
    let state = fs::read(dir.join(STATE)).unwrap();
    let data = fs::read(dir.join(crate::archive::DATA_FILE)).unwrap();
    assert_eq!(sync()["pushed"], false);
    assert_eq!(server.requests("GET", ".sync.json"), 0);
    assert_eq!(fs::read(dir.join(STATE)).unwrap(), state);
    assert_eq!(fs::read(dir.join(crate::archive::DATA_FILE)).unwrap(), data);
    assert_eq!(server.remote.lock().unwrap().not_modified, 2);
    let (remote, _, _) = fetch_snapshot(&dav, &v, &k, &c.device).unwrap();
    assert_eq!(remote.records, vec![record("a", 1), record("b", 2)]);
    assert_eq!(server.requests("PUT", ".sync.json"), 2);
}

#[test]
fn unchanged_sync_renews_an_old_persisted_timestamp_without_writing_records() {
    let server = Server::start();
    server.remote.lock().unwrap().put_etags = true;
    let dav = Dav::loopback(server.base.clone());
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let c = config("pc-1");
    let secrets = secrets();
    let (vault, _) = Vault::create(&secrets.passphrase).unwrap();
    server.file(VAULT, json_text(&vault).unwrap());
    prepare_generation(&dav, &vault).unwrap();
    crate::archive::op_add(dir, record("a", 1), None).unwrap();
    let sync = || synchronize_with(&dav, dir, &c, &secrets, None, None).unwrap();
    sync();
    let mut state = read::<State>(dir, STATE).unwrap().unwrap();
    state.synced_at = now_ms().saturating_sub(SYNC_TIME_PERSIST_INTERVAL_MS * 2);
    save(dir, STATE, &state).unwrap();
    let records = fs::read(dir.join(crate::archive::DATA_FILE)).unwrap();

    let result = sync();
    assert_eq!(result["pushed"], false);
    assert_eq!(result["recordsChanged"], false);
    let mut persisted = read::<State>(dir, STATE).unwrap().unwrap();
    assert_eq!(result["syncedAt"], persisted.synced_at);
    assert!(persisted.synced_at - state.synced_at >= SYNC_TIME_PERSIST_INTERVAL_MS);
    persisted.synced_at = state.synced_at;
    assert!(persisted == state);
    assert_eq!(
        fs::read(dir.join(crate::archive::DATA_FILE)).unwrap(),
        records
    );
}

#[test]
fn sync_checks_all_peers_reconciles_lost_put_and_requires_exact_delete_confirmation() {
    let server = Server::start();
    let dav = Dav::loopback(server.base.clone());
    let f = tempfile::tempdir().unwrap();
    let dir = f.path();
    let c = config("pc-1");
    let secrets = secrets();
    let (v, k) = Vault::create(&secrets.passphrase).unwrap();
    server.file(VAULT, json_text(&v).unwrap());
    prepare_generation(&dav, &v).unwrap();
    assert_eq!(server.requests("MKCOL", "devices/"), 1);
    let phone = device_file(&v, "phone");
    let peer = Snapshot {
        records: vec![record("b", 2)],
        ..Default::default()
    };
    let encrypted = |s: &Snapshot| {
        json_text(
            &Envelope::seal(&k, &v.generation, "phone", json_text(s).unwrap().as_bytes()).unwrap(),
        )
        .unwrap()
    };
    server.file(&phone, encrypted(&peer));
    crate::archive::op_add(dir, record("a", 1), None).unwrap();
    let sync = |token: Option<&str>| synchronize_with(&dav, dir, &c, &secrets, token, None);
    server.remote.lock().unwrap().unauthorized = true;
    assert!(sync(None).is_err());
    server.remote.lock().unwrap().unauthorized = false;
    assert_eq!(server.requests("PUT", ".sync.json"), 0);
    server.remote.lock().unwrap().interrupt_put = true;
    assert!(sync(None).is_err());
    assert!(dav.get(&device_file(&v, &c.device)).unwrap().status == 404);
    server.remote.lock().unwrap().lose_put = true;
    assert!(sync(None).is_err());
    assert_eq!(Snapshot::load(dir).unwrap().records.len(), 1);
    let recovered = sync(None).unwrap();
    assert_eq!(recovered["pushed"], false);
    assert_eq!(recovered["recordsChanged"], true);
    assert_eq!(Snapshot::load(dir).unwrap().records.len(), 2);
    assert_eq!(server.requests("PUT", ".sync.json"), 2);
    let reads = server.requests("GET", &phone);
    sync(None).unwrap();
    assert_eq!(server.requests("GET", &phone), reads);
    server.file(&phone, "{}".into());
    assert!(sync(None).is_err());
    assert_eq!(Snapshot::load(dir).unwrap().records.len(), 2);
    assert_eq!(server.requests("PUT", ".sync.json"), 2);
    let deleted = Snapshot {
        deleted: BTreeMap::from([("a".into(), 5), ("b".into(), 5)]),
        ..Default::default()
    };
    server.file(&phone, encrypted(&deleted));
    let pending = sync(None).unwrap();
    assert_eq!(pending["needsConfirm"], true);
    assert_eq!(sync(Some("stale")).unwrap()["needsConfirm"], true);
    assert_eq!(server.requests("PUT", ".sync.json"), 2);
    sync(pending["token"].as_str()).unwrap();
    assert!(Snapshot::load(dir).unwrap().records.is_empty());
    server
        .remote
        .lock()
        .unwrap()
        .files
        .remove("/test/vault.json");
    assert!(sync(None).is_err());
    assert_eq!(server.requests("MKCOL", "devices/"), 1);
}

#[test]
fn concurrent_device_deletions_converge_without_pausing_for_single_records() {
    use crate::archive::{op_add, op_delete};

    let server = Server::start();
    let dav = Dav::loopback(server.base.clone());
    let secrets = secrets();
    let (vault, _) = Vault::create(&secrets.passphrase).unwrap();
    server.file(VAULT, json_text(&vault).unwrap());
    let pc = tempfile::tempdir().unwrap();
    let android = tempfile::tempdir().unwrap();
    let pc_config = config("pc");
    let android_config = config("android");
    let pc_sync = || synchronize_with(&dav, pc.path(), &pc_config, &secrets, None, None).unwrap();
    let android_sync =
        || synchronize_with(&dav, android.path(), &android_config, &secrets, None, None).unwrap();
    let exchange = || {
        thread::scope(|scope| {
            let pc = scope.spawn(pc_sync);
            assert!(android_sync().get("needsConfirm").is_none());
            assert!(pc.join().unwrap().get("needsConfirm").is_none());
        });
        assert!(pc_sync().get("needsConfirm").is_none());
        assert!(android_sync().get("needsConfirm").is_none());
        let pc_data = Snapshot::load(pc.path()).unwrap();
        assert_eq!(pc_data, Snapshot::load(android.path()).unwrap());
        pc_data
    };

    for (i, id) in ["a", "b", "c", "d"].into_iter().enumerate() {
        op_add(pc.path(), record(id, i as u64), None).unwrap();
    }
    pc_sync();
    android_sync();
    for dir in [pc.path(), android.path()] {
        op_delete(dir, "a", None).unwrap();
    }
    let both = exchange();
    assert_eq!(both.records.len(), 3);
    assert!(both.deleted.contains_key("a"));

    op_delete(pc.path(), "b", None).unwrap();
    op_delete(android.path(), "c", None).unwrap();
    let separate = exchange();
    assert_eq!(separate.records, vec![record("d", 3)]);
    assert!(separate.deleted.contains_key("b") && separate.deleted.contains_key("c"));

    op_add(pc.path(), record("ephemeral", 4), None).unwrap();
    op_delete(pc.path(), "ephemeral", None).unwrap();
    op_add(android.path(), record("fresh", 5), None).unwrap();
    let mixed = exchange();
    assert_eq!(mixed.records, vec![record("d", 3), record("fresh", 5)]);
    assert!(mixed.deleted.contains_key("ephemeral"));
}

#[test]
fn reconnect_reuses_the_id_and_preserves_offline_changes_without_retaining_credentials() {
    use crate::archive::op_add;

    let server = Server::start();
    let dav = Dav::loopback(server.base.clone());
    let secrets = secrets();
    let (vault, _) = Vault::create(&secrets.passphrase).unwrap();
    server.file(VAULT, json_text(&vault).unwrap());
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let mut original = config("legacy-install-id");
    original.secrets = "private-old-credential-blob".into();
    save(dir, CONFIG, &original).unwrap();

    op_add(dir, record("old", 1), None).unwrap();
    synchronize_with(&dav, dir, &original, &secrets, None, None).unwrap();
    disconnect(dir).unwrap();
    assert_eq!(info(dir).unwrap()["configured"], false);
    assert!(!dir.join(STATE).exists());
    let device_ids = fs::read_to_string(dir.join(DEVICE_IDS)).unwrap();
    assert!(!device_ids.contains(&original.secrets));
    assert!(!device_ids.contains(&original.account));

    op_add(dir, record("offline", 2), None).unwrap();
    let mut reconnected = config("");
    reconnected.select_device(dir, None).unwrap();
    assert_eq!(reconnected.device, original.device);
    synchronize_with(&dav, dir, &reconnected, &secrets, None, None).unwrap();
    let devices = dav.devices(&space(&vault)).unwrap();
    assert_eq!(devices.keys().collect::<Vec<_>>(), vec![&original.device]);

    let mut another_space = config("");
    another_space.folder = "Other vault".into();
    another_space.select_device(dir, None).unwrap();
    assert_ne!(another_space.device, original.device);
}

#[test]
fn corrupt_local_sync_configuration_and_device_registry_can_be_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    fs::write(dir.join(CONFIG), [0xff, 0xff]).unwrap();
    fs::write(dir.join(DEVICE_IDS), b"{incomplete").unwrap();
    save(dir, STATE, &State::default()).unwrap();
    assert_eq!(info(dir).unwrap()["configInvalid"], true);
    disconnect(dir).unwrap();
    assert!(!dir.join(CONFIG).exists());
    assert!(!dir.join(STATE).exists());

    let mut replacement = config("");
    replacement.select_device(dir, None).unwrap();
    assert!(valid_device(&replacement.device));
    save(dir, CONFIG, &replacement).unwrap();
    disconnect(dir).unwrap();
    assert_eq!(info(dir).unwrap()["configured"], false);

    let destination = replacement.destination().unwrap();
    let mut partial = BTreeMap::from([
        (destination, json!(replacement.device)),
        ("bad".into(), json!(42)),
    ]);
    save(dir, DEVICE_IDS, &partial).unwrap();
    let mut reconnected = config("");
    reconnected.select_device(dir, None).unwrap();
    assert_eq!(reconnected.device, replacement.device);
    partial.remove("bad");
    assert_eq!(
        serde_json::to_value(remembered_devices(dir).unwrap()).unwrap(),
        json!(partial)
    );
}

#[test]
fn corrupt_sync_state_falls_back_cleanly_for_info_sync_and_disconnect() {
    let server = Server::start();
    let dav = Dav::loopback(server.base.clone());
    let secrets = secrets();
    let (vault, key) = Vault::create(&secrets.passphrase).unwrap();
    server.file(VAULT, json_text(&vault).unwrap());
    let peer = Snapshot {
        records: vec![record("remote-1", 1_710_000_000_000)],
        ..Default::default()
    };
    upload(&dav, &vault, &key, "pc-peer", &peer, ("If-None-Match", "*")).unwrap();

    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let mut c = config("pc-local");
    c.set_secrets(&secrets).unwrap();
    save(dir, CONFIG, &c).unwrap();
    fs::write(dir.join(STATE), [0xff, 0xff]).unwrap();

    let status = info(dir).unwrap();
    assert_eq!(status["configured"], true);
    assert_eq!(status["syncedAt"], 0);

    let synced = synchronize_with(&dav, dir, &c, &secrets, None, None).unwrap();
    assert_eq!(synced["pulledAdded"], 1);
    let healed = read::<State>(dir, STATE).unwrap().unwrap();
    assert_eq!(healed.device, c.device);
    assert_eq!(healed.generation, vault.generation);
    assert!(healed.synced_at > 0);

    fs::write(dir.join(STATE), b"{broken").unwrap();
    assert_eq!(info(dir).unwrap()["configured"], true);
    disconnect(dir).unwrap();
    assert!(!dir.join(CONFIG).exists());
    assert!(!dir.join(STATE).exists());
}

#[test]
fn an_older_local_backup_forces_snapshot_downloads_and_cloud_wipe_does_not_repopulate() {
    use crate::archive::{op_add, read_archive_raw, DATA_FILE};

    let server = Server::start();
    let dav = Dav::loopback(server.base.clone());
    let secrets = secrets();
    let (vault, key) = Vault::create(&secrets.passphrase).unwrap();
    server.file(VAULT, json_text(&vault).unwrap());
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let c = config("pc");
    let sync = || synchronize_with(&dav, dir, &c, &secrets, None, None);

    op_add(dir, record("old", 1), None).unwrap();
    sync().unwrap();
    let backup = read_archive_raw(dir).unwrap().unwrap();
    let new = Snapshot {
        records: vec![record("new", 2)],
        ..Default::default()
    };
    upload(&dav, &vault, &key, "phone", &new, ("If-None-Match", "*")).unwrap();
    assert_eq!(sync().unwrap()["pulledAdded"], 1);

    fs::write(dir.join(DATA_FILE), backup).unwrap();
    let downloaded = server.requests("GET", ".sync.json");
    let put = server.requests("PUT", ".sync.json");
    assert_eq!(sync().unwrap()["pulledAdded"], 1);
    assert_eq!(server.requests("GET", ".sync.json"), downloaded + 2);
    assert_eq!(server.requests("PUT", ".sync.json"), put);

    server
        .remote
        .lock()
        .unwrap()
        .files
        .retain(|path, _| !path.ends_with(".sync.json"));
    assert!(sync().unwrap_err().contains("设备目录已清空"));
    assert_eq!(server.requests("PUT", ".sync.json"), put);
    assert_eq!(Snapshot::load(dir).unwrap().records.len(), 2);
}

#[test]
fn bare_etags_support_device_removal_and_passphrase_rotation_and_recovery() {
    use crate::archive::op_add;

    let server = Server::start();
    {
        let mut remote = server.remote.lock().unwrap();
        remote.bare_etags = true;
        remote.put_etags = true;
    }
    let dav = Dav::loopback(server.base.clone());
    let mut secrets = secrets();
    let (mut vault, key) = Vault::create(&secrets.passphrase).unwrap();
    server.file(VAULT, json_text(&vault).unwrap());
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let c = config("pc");
    op_add(dir, record("retained", 1), None).unwrap();
    let local = Snapshot::load(dir).unwrap();
    upload(&dav, &vault, &key, "phone", &local, ("If-None-Match", "*")).unwrap();
    let phone = device_file(&vault, "phone");
    let fingerprint = crypto::hash(dav.get(&phone).unwrap().body.as_bytes());
    assert!(remove_device_with(
        &dav,
        dir,
        &c,
        &secrets,
        "phone",
        (&vault.generation, "stale"),
        false,
    )
    .is_err());
    remove_device_with(
        &dav,
        dir,
        &c,
        &secrets,
        "phone",
        (&vault.generation, &fingerprint),
        false,
    )
    .unwrap();
    assert_eq!(dav.get(&phone).unwrap().status, 404);

    vault.rotation = Some("interrupted".into());
    server.file(VAULT, json_text(&vault).unwrap());
    assert!(read_vault(&dav, &secrets).is_err());
    let tag = dav.get(VAULT).unwrap().etag.unwrap();
    recover_rotation(&dav, &mut vault, Some(&tag)).unwrap();
    assert!(read_vault(&dav, &secrets).is_ok());

    rotate_passphrase(&dav, dir, &c, &secrets, "new-key", None).unwrap();
    assert!(read_vault(&dav, &secrets).is_err());
    secrets.passphrase = "new-key".into();
    let (current, key, _) = read_vault(&dav, &secrets).unwrap();
    assert_ne!(current.generation, vault.generation);
    assert_eq!(
        fetch_snapshot(&dav, &current, &key, &c.device).unwrap().0,
        local
    );
    let result = synchronize_with(&dav, dir, &c, &secrets, None, None).unwrap();
    assert_eq!(result["pushed"], false);
    assert_eq!(result["recordsChanged"], false);
}

#[cfg(any(windows, target_os = "android"))]
#[test]
fn sync_info_never_discloses_secrets_and_credentials_are_bound_to_destination() {
    let f = tempfile::tempdir().unwrap();
    let dir = f.path();
    let mut cfg = Config {
        server: "https://dav.example.com".into(),
        folder: "Saltlog".into(),
        account: "user@example.com".into(),
        device: "pc-test".into(),
        auto: true,
        secrets: String::new(),
    };
    cfg.set_secrets(&Secrets {
        password: "app-password-123".into(),
        passphrase: "secret-passphrase-456".into(),
    })
    .unwrap();
    save(dir, CONFIG, &cfg).unwrap();

    let payload = info(dir).unwrap();
    assert_eq!(payload["configured"], true);
    assert!(payload.get("password").is_none() && payload.get("passphrase").is_none());
    assert!(cfg.secrets().is_ok());
    cfg.server = "https://changed.example.com".into();
    assert!(cfg.secrets().is_err());
}
