# Saltlog 更新记录

## 1.0.2

- 修复部分 WebDAV 服务返回 DELETE 204 时无法删除全部数据的问题。若服务器忽略删除条件，应用会按版本覆盖快照和同步空间内容，仅留下空标记文件。重新创建同步空间请使用 v1.0.2 或更高版本。
- [本版源码](https://github.com/Thep4x/Saltlog/tree/v1.0.2/source) · [MPL-2.0](https://github.com/Thep4x/Saltlog/blob/v1.0.2/LICENSE)

## 1.0.1

- 修复部分 WebDAV 服务下删除全部数据时的兼容性问题，显示失败请求和状态码。
- 启动时检查更新的开关样式与音效一致。

## 1.0.0

首个公开版本，提供 Windows x64 和 Android ARM64 安装包。

- 记录六项日常状态和自定义问题，按周、月、年查看走势。
- 支持补记、修正日期、切换主题和中英日三种语言。
- 本地记录使用设备加密，可设置启动密码，导出加密备份或明文 JSON。
- 可选 WebDAV 加密同步，方便在电脑与手机间切换。
- 在设置中检查 GitHub 更新。Windows 下载后验证签名，Android 通过系统确认安装。

首次安装请阅读 [使用指南](https://github.com/Thep4x/Saltlog#readme)。已有测试版的用户请先导出加密备份，确认正式版成功导入后再处理旧版。调试版 APK 和正式版 APK 的数据目录彼此独立。
