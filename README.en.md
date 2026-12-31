# Saltlog

[中文](./README.md) · **English** · [日本語](./README.ja.md)

[![MPL-2.0](https://img.shields.io/badge/license-MPL--2.0-65a30d?style=flat-square)](./LICENSE) [![Latest release](https://img.shields.io/github/v/release/Thep4x/Saltlog?style=flat-square)](https://github.com/Thep4x/Saltlog/releases/latest) [![Tauri 2](https://img.shields.io/badge/Tauri-2-24a9bd?style=flat-square)](./source/src-tauri/Cargo.toml) [![Rust 1.90+](https://img.shields.io/badge/Rust-1.90%2B-d65e30?style=flat-square)](./source/src-tauri/Cargo.lock) [![Node.js dependencies](https://img.shields.io/badge/Node.js-dependencies-488c41?style=flat-square)](./source/package.json)

Track your day and compare weekly, monthly and yearly trends.

[Windows x64](https://github.com/Thep4x/Saltlog/releases/latest/download/Saltlog-windows-x64-setup.exe) · [Android ARM64](https://github.com/Thep4x/Saltlog/releases/latest/download/Saltlog-android-arm64.apk) · [Source](./source) · [Changelog](./CHANGELOG.md)

Choose a date, rate six items and submit. Open Settings to add questions, export encrypted backups or set up WebDAV sync.

![The weekly view shows your overall score, entry frequency and rating distribution.](./preview.png)

## Development

```sh
cd source
npm ci
npm run dev
```

After editing JavaScript

```sh
npm run bundle:file
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

[Saltlog · MPL-2.0](./LICENSE) · [Noto Serif SC · OFL-1.1](./source/src/fonts/OFL.txt)
