# Saltlog

用几十秒记下今天的状态，按周、月、年回看变化。Windows 和 Android 都可以离线使用，无需注册 Saltlog 账号。

[下载 Windows x64 安装包](https://github.com/Thep4x/Saltlog/releases/latest/download/Saltlog-windows-x64-setup.exe)　·　[下载 Android ARM64 安装包](https://github.com/Thep4x/Saltlog/releases/latest/download/Saltlog-android-arm64.apk)　·　[全部版本与更新说明](https://github.com/Thep4x/Saltlog/releases)

## 开始记录

- 在「录入」里记录精神状态、身体状态、负面思维、工作完成量、学习时间和自由时间六项状态，还可以添加自己的问题和选项。
- 查看周、月、年走势，对照不同指标，也可以补记最近几天或修正记录日期。
- 在「设置」里切换中文、English、日本語和外观主题。每台设备可单独设置启动密码。

## 安装与更新

| 平台 | 首次安装 | 已安装正式版 |
| --- | --- | --- |
| Windows x64 | 下载并运行 `.exe`，需要 Microsoft Edge WebView2 | 在「设置 → 应用更新」检查并下载，签名验证通过后点「安装并重启」 |
| Android 7.0 及以上，ARM64 | 下载并打开 `.apk`，按系统提示确认安装 | 检查更新后用浏览器下载 APK，打开并确认更新原应用 |

应用默认不自动检查更新。开启后，应用启动时会检查更新，成功后 24 小时内跳过自动检查，不会自动安装。也可从本页下载最新版覆盖安装。更新前先保存、同步，重要数据另做加密备份。**遇到签名冲突时请先保留已安装的应用和数据。**

Windows 安装包使用应用内更新签名，未提供 Windows Authenticode 发布者证书。手动安装前可用 PowerShell 的 `Get-FileHash` 对照同一版本的 [SHA256SUMS.txt](https://github.com/Thep4x/Saltlog/releases/latest/download/SHA256SUMS.txt)。Android 正式签名证书 SHA-256 为 `90360a24670655244967715629569f677043d2b2cfd625facbb01486c33e8cb5`。

## 换机与多设备

**偶尔换机**　从旧设备的「设置 → 数据与备份」导出加密备份，把文件传到新设备，选择「导入数据」并输入备份密码。确认记录数量、日期和自定义状态完整，再处理旧设备。仅复制应用内部文件可能无法解密。

**经常在电脑和手机之间切换**　先在有完整记录的设备配置自己的 WebDAV 服务。填写服务器地址、专用目录、账号、应用密码和独立的同步加密口令，点「保存并测试」。同步成功后，再在另一台设备使用同一目录和加密口令连接。应用密码可以按设备分别创建。切换设备前确认上一台已同步。

- 同步也会传播删除操作。请另外保存加密备份，定期验证能导入。
- 只想停用某台设备时选「断开同步」。连接云端时，「删除全部数据」也会清理同步目录里的数据。
- 备份密码、同步加密口令和本机启动密码用途不同，请分别保存在密码管理器中。没有服务器可以替你找回这些密码。

## 隐私与反馈

记录保存在设备上。启用 WebDAV 后，加密的同步数据会发往你指定的服务。检查更新或打开发布页会连接 GitHub，更新请求不携带记录、账号或同步口令。

如需反馈，请在 [Issues](https://github.com/Thep4x/Saltlog/issues) 描述平台、应用版本、复现步骤和错误提示。请勿上传存档、账号、密码、同步地址或含个人内容的截图。

## 源码

[查看应用源码和测试](./source) · [下载当前主分支源码](https://github.com/Thep4x/Saltlog/archive/refs/heads/main.zip)

开发时请进入 source 目录，安装 Node.js、Rust 和对应平台的 Tauri 依赖后运行 npm ci。运行 npm test 可执行前端和存储测试，界面测试需要 Edge 或 Chromium。Windows 用 npm run build -- --bundles nsis 构建，Android 调试包用 npm run android:debug 构建。自行编译不包含官方签名私钥。

首发 v1.0.0 的标签早于源码公开，请从上面的主分支链接获取源码。普通用户直接下载页面顶部的安装包即可。
