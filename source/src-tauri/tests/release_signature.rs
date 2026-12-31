//! Runs only on the release machine, against the exact files to be uploaded.
#![cfg(windows)]
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use serde_json::Value;
use std::{fs, path::Path};

fn decode(encoded: &str) -> String {
    String::from_utf8(STANDARD.decode(encoded.trim()).unwrap()).unwrap()
}

#[test]
#[ignore = "requires staged NSIS installer"]
fn staged_installer_matches_pinned_key_and_signed_version() {
    let version = env!("CARGO_PKG_VERSION");
    let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let dir = Path::new("../artifacts/release").join(format!("v{version}"));
    let manifest: Value =
        serde_json::from_slice(&fs::read(dir.join("latest.json")).unwrap()).unwrap();
    let windows = &manifest["platforms"]["windows-x86_64"];
    let release: tauri_plugin_updater::RemoteRelease =
        serde_json::from_value(manifest.clone()).unwrap();
    assert_eq!(release.version.to_string(), version);
    assert_eq!(
        release.download_url("windows-x86_64").unwrap().as_str(),
        windows["url"]
    );
    assert_eq!(
        release.signature("windows-x86_64").unwrap(),
        windows["signature"].as_str().unwrap()
    );
    let public_key = PublicKey::decode(&decode(
        config["plugins"]["updater"]["pubkey"].as_str().unwrap(),
    ))
    .unwrap();
    let signature = Signature::decode(&decode(windows["signature"].as_str().unwrap())).unwrap();
    let mut bytes = fs::read(dir.join("Saltlog-windows-x64-setup.exe")).unwrap();
    assert_eq!(manifest["version"], version);
    assert_eq!(config["version"], version);
    public_key.verify(&bytes, &signature, true).unwrap();
    assert!(signature
        .trusted_comment()
        .split('\t')
        .any(|field| field == format!("version:{version}")));
    bytes[0] ^= 1;
    assert!(public_key.verify(&bytes, &signature, true).is_err());
}

#[test]
#[ignore = "requires the release to be live on GitHub"]
fn public_downloads_match_staged_files_without_authentication() {
    let version = env!("CARGO_PKG_VERSION");
    let dir = Path::new("../artifacts/release").join(format!("v{version}"));
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .max_redirects(5)
        .timeout_global(Some(std::time::Duration::from_secs(180)))
        .build()
        .into();
    for name in [
        "latest.json",
        "Saltlog-windows-x64-setup.exe",
        "Saltlog-android-arm64.apk",
        "Saltlog-windows-x64-setup.exe.sig",
        "SHA256SUMS.txt",
    ] {
        let expected = fs::read(dir.join(name)).unwrap();
        let bytes = agent
            .get(format!(
                "https://github.com/Thep4x/Saltlog/releases/latest/download/{name}"
            ))
            .header("User-Agent", "Saltlog-Updater")
            .call()
            .unwrap()
            .into_body()
            .with_config()
            .limit(64 * 1024 * 1024)
            .read_to_vec()
            .unwrap();
        assert!(bytes == expected, "GitHub download differs: {name}");
        println!("Verified {name} ({} bytes)", bytes.len());
    }
}
