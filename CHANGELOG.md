# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的基本格式，版本号使用语义化版本。

## [0.3.0] - 2026-12-28

首个公开版本（Windows x64），包含 Electron 桌面端、Python CLI 与 Agent Skill。

### Added

- **Electron 桌面客户端**
  - 现代卡片式界面：课程库、我的收藏、下载管理、录播详情滑出面板。
  - 手机扫码登录；二维码自动刷新；支持导入 CLI `.smartclass/session.json`；会话使用 Electron `safeStorage`（Windows DPAPI）加密为本机 `session.bin`。
  - 课程搜索（课程名/教师/教室）、按最新/播放量排序、分批加载。
  - 收藏课程并持久化到 `favorites.json`。
  - 三档下载内容：主画面 `Video1`、课件录屏优先 `VGA`（缺失回退主画面）、全部机位 `all`。
  - 下载队列、实时进度/速度/ETA、串行执行、失败自动重试。
  - 暂停与继续：HTTP `Range` 断点续传，保留 `.part`；应用重启后中断任务恢复为暂停状态。
  - 多段录播：随包 FFmpeg 无损合并 + `faststart`，FFprobe 校验时长；全部机位保存到 `parts/` 不合并。
  - 已完成任务播放、打开文件夹；移除记录不删除本地文件。
  - 内置 FFmpeg/FFprobe 的单文件便携版：`BUCT-SmartClass-0.3.0-portable.exe`。
- **Python CLI**
  - `whoami`、`login`、`courses`、`inspect`、`download` 子命令。
  - 自动 CSRF token；扫码登录；Cookie 导入；课程列表缓存与序号/`NewID`/URL 解析。
  - 单段/多段下载、Range 续传、并发无关的稳定顺序流、ffmpeg 合并与 ffprobe 时长校验。
  - 8 项离线单元测试。
- **Agent Skill**
  - 可移植 `skills/buct-smartclass/`（SKILL.md、CLI 参考、后台登录/只读校验助手脚本）。
  - 幂等安装/修复脚本 `scripts/install-skill.ps1`，支持复制、目录联接、`-WhatIf` 与冲突保护。
- **工程与文档**
  - Node 7 项单元测试与 Python 8 项单元测试。
  - MIT + NO CLAUDE License（MITNC-1.0）；第三方许可证文本与 `THIRD_PARTY_NOTICES.md`。
  - 产品型 README、用户指南、CLI 手册、架构、开发/发布、FAQ、许可证说明、贡献与安全策略。
  - 9 张由合成演示数据生成的产品截图（WebP，位于 `docs/assets/`）与完整产品图库 `docs/gallery.md`。

### Verified

- CLI：登录后读取 897 条可见录播；3:21 录播下载 74.94 MB，10 MB 截断后续传 SHA-256 与完整文件一致；90 分钟双段合并约 1.30 GB 且时间戳单调。
- Node 内核：真实下载 74.94 MB；7.3% 暂停后续传完成且 SHA-256 一致；随包 FFmpeg/FFprobe 合并/时长探测通过。
- Electron 界面：收藏、搜索、详情解析、50.71 MB VGA 真实下载、36% 暂停 → 继续 → 100% 完成；下载记录持久化。
- 最终便携版：成功启动，版本 0.3.0，内置 FFmpeg 可用，二维码登录页正常。

### Known limitations

- 站点会话约 1 小时过期；过期后需重新扫码。最终打包版在测试会话过期后未再次完成“全新扫码 → 完整下载”的端到端复测。
- 不支持带播放密码/答题的录播、纯云端点播（无本地分段）或仅 `DownFileUrl` 的资源。
- 仅适配 `buct.smartclass.cn` 当前接口；站点升级可能需要更新。
- 桌面端当前未代码签名；仅提供 Windows x64 便携版。

### Security & privacy

- 公开 Git 历史不包含真实姓名、学号、账号 ID、Cookie、二维码或课堂截图。
- `.smartclass/`、`downloads/`、`artifacts/`、`desktop/node_modules/`、`release/` 均在 `.gitignore` 中。
- 站点私有证书仅在 `*.smartclass.cn` 范围内兼容放行。

[0.3.0]: https://github.com/JackWPP/buct-smartclass/releases/tag/v0.3.0
