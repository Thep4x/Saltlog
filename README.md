# Saltlog

**中文** · [English](./README.en.md) · [日本語](./README.ja.md)

[![MPL-2.0](https://img.shields.io/badge/license-MPL--2.0-65a30d?style=flat-square)](./LICENSE) [![Latest release](https://img.shields.io/github/v/release/Thep4x/Saltlog?style=flat-square)](https://github.com/Thep4x/Saltlog/releases/latest) [![Tauri 2](https://img.shields.io/badge/Tauri-2-24a9bd?style=flat-square)](./source/src-tauri/Cargo.toml) [![Rust 1.90+](https://img.shields.io/badge/Rust-1.90%2B-d65e30?style=flat-square)](./source/src-tauri/Cargo.lock) [![Node.js dependencies](https://img.shields.io/badge/Node.js-dependencies-488c41?style=flat-square)](./source/package.json)

记录每天的状态，按周、月、年查看变化。

[Windows x64](https://github.com/Thep4x/Saltlog/releases/latest/download/Saltlog-windows-x64-setup.exe) · [Android ARM64](https://github.com/Thep4x/Saltlog/releases/latest/download/Saltlog-android-arm64.apk) · [源码](./source) · [更新记录](./CHANGELOG.md)

选择日期，给六项指标打分，点击「提交」。在设置中添加自定义问题、导出加密备份或配置 WebDAV 同步。

![周走势显示状态指数、记录频次和评分分布。](./preview.png)

## 开发

```sh
cd source
npm ci
npm run dev
```

修改前端脚本后

```sh
npm run bundle:file
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

[Saltlog · MPL-2.0](./LICENSE) · [Noto Serif SC · OFL-1.1](./source/src/fonts/OFL.txt)
