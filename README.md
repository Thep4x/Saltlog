# Saltlog

[Windows x64](https://github.com/Thep4x/Saltlog/releases/latest/download/Saltlog-windows-x64-setup.exe) · [Android ARM64](https://github.com/Thep4x/Saltlog/releases/latest/download/Saltlog-android-arm64.apk) · [Source](./source) · [Changelog](./CHANGELOG.md)

## 中文

记录每天的心情、精力和工作量，按周、月、年查看走势。

选择日期，为六项指标打分，点击「提交」。在设置中添加自定义问题、导出加密备份或配置 WebDAV 同步。

## 日本語

日々の気分や体調、仕事量を記録し、週・月・年ごとに変化を振り返れます。

日付を選び、6 項目を評価して保存します。設定から質問の追加、暗号化バックアップの書き出し、WebDAV 同期ができます。

## English

Track your mood, energy and workload. Review weekly, monthly and yearly trends.

Choose a date, rate six items and submit. Open Settings to add questions, export encrypted backups or set up WebDAV sync.

## 开发 · 開発 · Development

Tauri 2 · Rust · Node.js

```sh
cd source
npm ci
npm run dev
```

修改前端脚本后 · JS の変更後 · After editing JavaScript

```sh
npm run bundle:file
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
```
