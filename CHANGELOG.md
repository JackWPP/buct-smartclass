# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的基本格式，版本号使用语义化版本。

## [0.4.0] - 2026-12-28

**全量 WebVPN、跨平台 CLI 与新版桌面端。** 桌面端与 CLI 现在都能只认证一次 WebVPN，并以 `w.buct.edu.cn` 透传扫码登录、课程列表、录播解析、轨道探测与 MP4 下载；同时升级桌面端界面、CLI 下载体验与发布版本。

### Added

- **Electron 桌面端 WebVPN（全链路）**
  - 新增 `desktop/src/webvpn.js`：纯 Node 实现 AES-128-CFB wengine 主机编码（含非标准端口）、AES-128-ECB/PKCS7 统一身份认证密码加密、Cookie 域/路径隔离与 ticket 轮换。
  - 顶部 WebVPN 入口与品牌化弹窗：支持**统一身份认证（学号 + 密码 + 短信二次认证）**、**导入浏览器 `wengine_vpn_ticket*`**、状态检查/静默续签、启用/关闭透传与退出 WebVPN。
  - 一次认证后自动启用；`auth:startQr` / `pollQr` / `whoami` / `courses` / `inspect` / 下载队列全部透传，下载器复用同一通道并支持 302 重定向、ticket 轮换与 `Range` 断点续传。
  - 密码只用于本次认证且不落盘；ticket 与可选 SSO Cookie 由 Electron `safeStorage` 加密保存在独立 `userData/data/webvpn.bin`，渲染进程不接触凭据值。
  - WebVPN 认证失效时下载任务标记 `WEBVPN_AUTH_REQUIRED`，界面提供“重新认证 WebVPN”；成功后自动继续因此失败的任务。正在运行的任务保留启动时的通道，新任务使用最新开关状态。
  - 新增“校外访问 · WebVPN”界面截图与使用指南；版本升级至 `0.4.0`。
- **CLI 智能网络层（`buct_net.py`）**
  - 直连 DNS：默认直接询问校园 DNS `202.4.130.101`，回退 `223.5.5.5`、`119.29.29.29`；过滤 `198.18.0.0/15` 等 Clash/TUN 伪 IP，系统 DNS 仅作兜底。
  - 固定真实 IP 的 HTTPS 连接保留原 Host/SNI，并显式绕过 `HTTP(S)_PROXY/ALL_PROXY` 环境变量，降低代理对校园站点解析与下载的干扰。
  - BUCT wengine WebVPN：AES-128-CFB 主机名编码与任意端口改写、跨主机重定向处理、ticket 保存到权限受控的 `.smartclass/webvpn.json`。
  - 统一身份认证：学号密码（AES-128-ECB 加密）与可选短信二次认证换取 ticket；支持导入浏览器 `wengine_vpn_ticket*` Cookie；SSO Cookie 仅用于静默续签，绝不打印密码、验证码或 ticket。
- **CLI 新能力**
  - `doctor`（含 `--json`）诊断直连/系统 DNS、直连 HTTPS、WebVPN、登录会话、代理环境变量、FFmpeg/FFprobe 与磁盘空间。
  - `webvpn login|status|logout|url` 与全局 `--webvpn`：API 与点播 MP4（含 `:8010` 非标准端口）自动经 `w.buct.edu.cn` 透传，已有智慧课堂会话可直接复用。
  - `favorites list|add|remove|clear` 本地课程收藏与 `history` 下载历史（`--json`、`--limit`、`--clear --yes`）；清空只影响记录，不删除视频。
  - 全局 `--dns-server/--dns-servers`、`--no-direct-dns`、`--version`；环境变量 `BUCT_DNS_SERVERS`。
  - `login` 在交互终端直接绘制可扫码二维码（UTF-8 ANSI 半高块/无颜色字符，`--qr-render auto|block|plain|none`），过期自动重绘；`--open-qr` 可选调用系统查看器；非 TTY 自动只保存 PNG。
  - 跨平台入口：POSIX `sc` 启动器、`scripts/install-cli.sh`（macOS/Linux/WSL）与 `scripts/install-cli.ps1`（Windows）；支持 `BUCT_SMARTCLASS_PYTHON` 指定解释器。
- **下载体验**
  - 终端实时进度（总百分比、字节、速度、ETA）；非 TTY/Agent 每约 10% 输出 `[进度]`；`--quiet` 静音；计划阶段 HEAD 探测大小并检查目标磁盘可用空间。
  - 大小匹配的成片/分段默认直接跳过；多段最终成片已存在且 ffprobe 时长正常时整条任务 `[跳过]`；`--force` 强制重新下载/处理；`--dry-run` 展示本次仍需字节。
- **Electron 内核 DNS 绕过**：`desktop/src/core.js` 与下载器注入直连解析器，过滤伪 IP 并回退下一个服务器；网络请求统一走 `openRequest` / `rawRequest` / `openStream`，支持 WebVPN 重定向改写与一次失效续签重试。
- **Agent Skill**：新增 `diagnose.ps1`、`start-login.ps1 -WebVpn`；SKILL.md 与 CLI 参考补齐网络诊断、WebVPN、终端二维码、收藏/历史与跨平台说明。
- **测试与文档**：Python 22 项（新增 `test_network.py`、`test_download.py`、终端二维码用例），Node 23 项（新增 `tests/webvpn.test.js` 15 项：加密向量、URL/重定向、Cookie 域隔离、SSO/短信流程 mock、静默续签、直连/透传请求、ticket 轮换、WebVPN 媒体续传、加密凭据存储往返）；README、CLI 手册、用户指南、故障排查、架构、产品图库、开发指南同步更新为 `0.4.0`。

### Fixed

- 断点续传 HTTP 206 校验 `Content-Range` 起点；HTTP 416 自动重置无效断点；HTTP 401/403（签名过期）快速失败并保留 `.part`，404 不再无意义重试；`.part` 大于预期大小时重置。
- 修正仓库中 `wct.smartclass.cn` 拼写为 `buct.smartclass.cn`。
- 修复 WebVPN 请求在跨主机/绝对路径重定向下丢失目标前缀、ticket 未随响应轮换及失效后不自动重试的问题。

### Notes

- 发布产物为 `BUCT-SmartClass-0.4.0-portable.exe`，内置 Electron、FFmpeg 与 FFprobe；标签 `v0.4.0` 对应本次提交，旧版 `v0.3.0` 保持不变。
- 真实学号/密码/短信验证码登录未使用真实凭据做自动化测试；协议、加密向量、表单加密、短信挑战状态机与 IPC 交互已通过单元测试/mock 与无效 ticket 实测覆盖。首次使用请在本人终端/桌面端完成认证。
- WebVPN 透传仅面向本项目所需的校园站点（`*.smartclass.cn` 与 `w.buct.edu.cn` / `sidportal.buct.edu.cn`）；不会把凭据发往其它域名。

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

[0.4.0]: https://github.com/JackWPP/buct-smartclass/releases/tag/v0.4.0
[0.3.0]: https://github.com/JackWPP/buct-smartclass/releases/tag/v0.3.0
