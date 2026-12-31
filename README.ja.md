# Saltlog

[中文](./README.md) · [English](./README.en.md) · **日本語**

[![MPL-2.0](https://img.shields.io/badge/license-MPL--2.0-65a30d?style=flat-square)](./LICENSE) [![Latest release](https://img.shields.io/github/v/release/Thep4x/Saltlog?style=flat-square)](https://github.com/Thep4x/Saltlog/releases/latest) [![Tauri 2](https://img.shields.io/badge/Tauri-2-24a9bd?style=flat-square)](./source/src-tauri/Cargo.toml) [![Rust 1.90+](https://img.shields.io/badge/Rust-1.90%2B-d65e30?style=flat-square)](./source/src-tauri/Cargo.lock) [![Node.js dependencies](https://img.shields.io/badge/Node.js-dependencies-488c41?style=flat-square)](./source/package.json)

毎日の調子を記録し、週・月・年ごとに変化を振り返れます。

[Windows x64](https://github.com/Thep4x/Saltlog/releases/latest/download/Saltlog-windows-x64-setup.exe) · [Android ARM64](https://github.com/Thep4x/Saltlog/releases/latest/download/Saltlog-android-arm64.apk) · [ソースコード](./source) · [変更履歴](./CHANGELOG.md)

日付を選び、6 項目を評価して保存します。設定から質問の追加、暗号化バックアップの書き出し、WebDAV 同期ができます。

![週ごとのスコアの推移、記録回数、評価の分布を確認できます。](./preview.png)

## 開発

```sh
cd source
npm ci
npm run dev
```

JavaScript の変更後

```sh
npm run bundle:file
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

[Saltlog · MPL-2.0](./LICENSE) · [Noto Serif SC · OFL-1.1](./source/src/fonts/OFL.txt)
