<div align="center">
  <img src="docs/assets/icon.png" width="88" alt="Classroom Recast icon">
  <h1>BUCT 智慧课堂 · Classroom Recast</h1>
  <p><strong>把课堂录播，变成真正属于你的离线学习资料。</strong></p>
  <p>面向 BUCT 智慧课堂的桌面客户端、Python CLI 与 Agent Skill。<br/>扫码登录 · 课程收藏 · 智能 DNS · 校外 WebVPN · 断点续传 · 多段合并</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-orange.svg" alt="License: MITNC-1.0"></a>
    <a href="https://github.com/JackWPP/buct-smartclass/releases/latest"><img src="https://img.shields.io/badge/Release-v0.3.0-4f7cff.svg" alt="Release v0.3.0"></a>
    <a href="#-快速开始"><img src="https://img.shields.io/badge/Desktop-Windows%20%7C%20CLI-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-0ea5e9.svg" alt="Windows desktop, cross-platform CLI"></a>
    <a href="desktop/"><img src="https://img.shields.io/badge/Desktop-Electron%2045-478cbf.svg" alt="Electron 45"></a>
    <a href="smartclass.py"><img src="https://img.shields.io/badge/CLI-Python%203.10%2B-3776ab.svg" alt="Python 3.10+"></a>
  </p>
  <p>
    <a href="https://github.com/JackWPP/buct-smartclass/releases/latest"><strong>⬇️ 下载 Windows 便携版</strong></a> ·
    <a href="docs/user-guide.md">📖 用户指南</a> ·
    <a href="docs/README.md">🗂 文档中心</a> ·
    <a href="docs/agent-skill.md">🧩 Agent Skill</a>
  </p>
</div>

![Classroom Recast 主界面](docs/assets/screenshot-courses.webp)

<div align="center"><sub>界面使用合成演示数据展示，不含真实账号、姓名、学号或课堂内容。</sub></div>

---

## ✨ 这是什么？

**Classroom Recast** 是一个针对 BUCT 智慧课堂录播优化的本地学习归档工具。它解决四件事：

- **不折腾登录**：手机扫码一次，会话保存在本机，不保存账号密码。
- **把课找出来**：按课程名、教师、教室即时搜索，收藏值得二刷的录播。
- **按需选画面**：主画面看老师板书；课件录屏看 PPT；也可以保留全部机位。
- **下载可控可靠**：队列、速度、进度、暂停、断点续传、失败重试、自动合并和时长校验。

它不是“抓取一个视频链接”的脚本，而是一套完整的小产品：**Electron 现代桌面 UI + 零依赖 Python CLI + 可被 AI Agent 直接执行的 Skill**。

> 独立第三方项目，与北京化工大学、BUCT 智慧课堂平台及其运营方无隶属或官方背书关系。请仅用于你有权访问的课程与个人学习。

## 🧭 一套项目，三种入口

| 你是…… | 推荐入口 | 你能得到 |
|---|---|---|
| **普通同学 / 不想碰命令行** | **Electron 桌面端** · [下载便携版](https://github.com/JackWPP/buct-smartclass/releases/latest) | 图形化扫码登录、搜索、收藏、详情选轨、下载队列、暂停续传、播放与打开文件夹 |
| **开发者 / 自动化脚本** | **Python CLI** · `sc.cmd`（Win）/ `./sc`（macOS、Linux）/ `smartclass.py` · [CLI 手册](docs/cli.md) | 无需 Node；终端完成扫码、收藏、列表、解析、续传、合并与校验 |
| **AI Agent 使用者** | **Agent Skill** · `skills/buct-smartclass/` · [Skill 说明](docs/agent-skill.md) | Agent 按标准工作流自动跑完，仅在扫码时请你确认一次 |

桌面端与 CLI 各自独立实现（Node / Python），都围绕同一套站点协议与下载规则；便携版内置 Electron、FFmpeg、FFprobe，**普通用户无需安装任何运行环境**。

## 🖥️ 界面预览

更多截图与逐图说明见 **[完整产品图库](docs/gallery.md)**（共 9 张，全部使用合成演示数据并脱敏）。

| 录播详情 · 主画面（推荐） | 录播详情 · 课件录屏优先 |
| :---: | :---: |
| ![录播详情 - 主画面](docs/assets/screenshot-detail.webp) | ![录播详情 - 课件录屏优先](docs/assets/screenshot-detail-vga.webp) |
| **下载管理** · 队列、暂停与续传总览 | **实时下载** · 速度、进度与排队 |
| ![下载管理](docs/assets/screenshot-downloads.webp) | ![实时下载进度](docs/assets/screenshot-downloading.webp) |
| **下载完成** · 播放、打开文件夹与记录 | **我的收藏** · 常看课程随时在手边 |
| ![下载完成记录](docs/assets/screenshot-completed.webp) | ![我的收藏](docs/assets/screenshot-favorites.webp) |
| **即时搜索** · 输入关键词筛选课程 | **安全登录** · 手机扫码，本机加密保存 |
| ![即时搜索](docs/assets/screenshot-search.webp) | ![扫码登录](docs/assets/screenshot-login.webp) |

## 🚀 核心亮点

### 🎨 为日常使用设计的桌面端

- **课程库**：封面、教师、开课时间、时长、教室、播放量；首屏 24 条，支持“加载更多”、即时搜索与排序。
- **录播详情滑出面板**：实时解析分段，展示三档下载内容的文件数与真实大小；在当前页面完成选轨与入队。
- **我的收藏**：星标一键收藏，独立页面筛选；本地持久化，重启保留。
- **下载管理**：串行队列；实时百分比、已下载/总大小、速度、剩余时间、当前文件序号；已完成任务可播放/打开文件夹/移除记录。
- **现代 UI 细节**：深色侧栏、柔和渐变、响应式网格、空状态/骨架屏/Toast 提示、键盘 `Ctrl+F` 搜索与 `Esc` 关闭详情。
- **CLI 全流程与跨平台**：Windows `sc.cmd` / macOS、Linux、WSL `./sc`；登录时终端直接绘制可扫码 QR（UTF-8 半高块/无颜色字符，过期自动重绘）并保存 PNG；`favorites` 本地收藏、`history` 下载历史、`doctor` 诊断、WebVPN 透传一应俱全。

### 📥 把下载做扎实

| 能力 | 实现 |
|---|---|
| **暂停 / 继续** | `AbortController` 语义的 HTTP 请求取消 + `.part` 保留；继续时发送 `Range: bytes=<offset>-` |
| **失败重试** | 单文件最多 4 次，指数退避（1s / 2s / 4s）；403 自动提示重新获取链接 |
| **重启恢复** | `downloads.json` 持久化；应用重启后遗留的进行中任务恢复为“已暂停”，可续传 |
| **多段合并** | 随包 FFmpeg `-f concat -c copy -movflags +faststart`，完成后 FFprobe 对比总时长，偏差 > max(10s, 3%) 时提示并保留分段 |
| **全部机位** | `all` 模式把每个轨道原片保存到 `parts/`，不自动合并，避免误删素材 |
| **不误删文件** | “移除记录”只删除任务条目，**不删除**任何 MP4/`.part`/分段文件 |
| **跳过已完成** | CLI 重跑自动复用大小匹配的成片/分段；多段最终成片已存在且时长正常时整条 `[跳过]`，`--force` 可重下 |
| **可靠的进度与恢复** | CLI 终端实时进度条/速度/ETA；Agent 场景每 10% 一行 `[进度]`；`--quiet` 静音；计划阶段校验可用磁盘空间 |
| **链接过期不白等** | HTTP 401/403 立即提示“签名链接已过期”并保留 `.part`，重跑同一命令刷新 URL 续传；HTTP 416 自动修复断点 |

### 🌐 智能 DNS 与校外 WebVPN

- **Clash 伪 IP 绕过**：CLI 与 Electron 内核默认直接查询校园 DNS `202.4.130.101`（回退公共 DNS），过滤 `198.18.0.0/15` 伪 IP，并将真实 IP 固定到保留 SNI/Host 的 HTTPS 连接；同时绕过 `HTTP(S)_PROXY`，减少代理对 DNS/下载的干扰。
- **`sc.cmd doctor` 一键诊断**：检查各关键域名直连/系统解析、直连 HTTPS、WebVPN 门户/ticket、登录会话、代理环境变量、FFmpeg/FFprobe 与可用磁盘空间；支持 `--json` 供 Agent 使用。
- **校外 WebVPN 透传**：参考 [`buct-graduate-helper`](https://github.com/JackWPP/buct-graduate-helper) 的 wengine 方案，`sc.cmd webvpn login` 通过统一身份认证（学号/密码 + 可选短信 2FA）或浏览器 ticket 导入完成一次认证；之后命令前加 `--webvpn`，API 与点播 MP4（含 `:8010`）自动透传，已有智慧课堂 session 可直接复用。

> WebVPN 透传当前在 **CLI / Agent Skill** 中提供；Electron 桌面端已接入直连 DNS 绕过，GUI 的 WebVPN 登录入口将在后续版本加入。详见 [CLI 手册](docs/cli.md) 与 [故障排查](docs/troubleshooting.md)。

### 🔐 隐私与安全

- **不保存账号密码**；登录仅通过手机扫码或显式导入 CLI 会话。
- 桌面端会话由 Electron `safeStorage`（Windows DPAPI）加密保存到本机 `session.bin`；渲染进程拿不到 Cookie。
- 渲染进程启用 `contextIsolation`、禁用 `nodeIntegration`，并设置严格 CSP；网络请求只发生在主进程/Node 内核。
- CLI 仅在仓库 `.smartclass/` 保存会话；`.smartclass/`、`downloads/`、`artifacts/`、`node_modules/`、`release/` 均被 Git 忽略。
- 公开仓库/Release 不包含真实姓名、学号、账号 ID、Cookie、二维码、课堂截图或任何用户数据。

### 📦 开箱即用的交付

- **Windows 便携版**：单文件约 197 MB，内置 Electron + FFmpeg + FFprobe；首次启动自动解压（约 10–20 秒）。
- **Agent Skill**：标准 `SKILL.md` + CLI 参考 + 后台扫码/只读校验脚本 + 幂等安装器；安装到 `~/.agents/skills/buct-smartclass` 即可被发现。
- **许可证透明**：原创代码/文档采用 MITNC-1.0；第三方组件许可文本随仓库与 Release 分发。

## ⚡ 快速开始

### 方式 A：直接下载桌面端（推荐）

1. 打开 **[Releases · v0.3.0](https://github.com/JackWPP/buct-smartclass/releases/tag/v0.3.0)**，下载 `BUCT-SmartClass-0.3.0-portable.exe`。
2. 可选：核对同页 `.sha256` 校验文件。
3. 双击运行，用手机智慧课堂扫码并确认；随后搜索课程 → 点击卡片 → 选下载内容 → 加入下载队列。

> 当前为未签名构建，Windows 可能提示“未知发布者”；确认来自本仓库 Release 后选择“仍要运行”。<br>
> 详细操作见 **[桌面端用户指南](docs/user-guide.md)**。

### 方式 B：从源码运行 / 构建

```powershell
git clone https://github.com/JackWPP/buct-smartclass.git
cd buct-smartclass

# 有 Release 成品时：.\sc-gui.cmd 会优先启动便携版
# 仅源码开发：
cd desktop
npm install
node node_modules\electron\install.js   # 仅当 npm 未下载 electron.exe 时需要
$env:ELECTRON_RUN_AS_NODE = $null
npm start

# 或构建单文件便携版
npm run dist     # -> ..\release\BUCT-SmartClass-0.3.0-portable.exe
```

环境与打包细节见 **[开发与发布指南](docs/development.md)**。

### 方式 C：Python CLI

```powershell
.\sc.cmd doctor                     # DNS / 代理 / WebVPN / 会话 / FFmpeg / 磁盘诊断
.\sc.cmd whoami
.\sc.cmd login                      # 扫码登录，保存会话
.\sc.cmd courses --search "概率论"
.\sc.cmd inspect 1                  # 查看分段、轨道与真实大小
.\sc.cmd download 1                 # 默认主画面；多段自动合并
.\sc.cmd download 1 --track VGA --out D:\BUCT
.\sc.cmd download 1 --dry-run       # 查看本次所需字节与可用空间
.\sc.cmd favorites add 1            # 本地收藏
.\sc.cmd history                    # 查看下载历史

# 校外：用户本人交互认证一次，之后全局加 --webvpn
.\sc.cmd webvpn login
.\sc.cmd --webvpn whoami
.\sc.cmd --webvpn download 1 --track VGA
```

macOS / Linux / WSL 使用 `chmod +x sc && ./sc <命令>`（可用 `sh scripts/install-cli.sh` 创建 `buct-smartclass` 启动器）；终端二维码、收藏、历史、WebVPN 与下载功能完全一致。

- 依赖：Python 3.10+；完整选项/退出码见 **[CLI 使用手册](docs/cli.md)** 与 **[参数速查](skills/buct-smartclass/references/cli-reference.md)**。
- 需要 PATH 中安装 `ffmpeg`/`ffprobe` 才能合并多段（单段下载与解析不需要）。
- 会话过期后重新 `.\sc.cmd login`；中断重跑同一命令自动续传 `.part`。

### 方式 D：Agent Skill

```powershell
# 安装到 %USERPROFILE%\.agents\skills\buct-smartclass
pwsh -File .\scripts\install-skill.ps1

# 开发时可用目录联接：修改仓库立即生效
pwsh -File .\scripts\install-skill.ps1 -Link
```

然后把自然语言任务交给已加载 `buct-smartclass` 的 Agent，例如：

> “用 buct-smartclass 帮我找到《线性代数》最新一节课，按课件录屏优先下载到 D:\BUCT，完成后核对文件大小和时长。”

Agent 会执行 `whoami → login（仅扫码时请用户确认）→ courses → inspect → download → verify`，并在最后报告产物绝对路径、大小、时长与轨道。详见 **[Agent Skill 使用说明](docs/agent-skill.md)**。

## 🗂 下载前如何选？

| 选项 | 轨道策略 | 推荐场景 | 产物 |
|---|---|---|---|
| **主画面**（默认） | `Video1 → Video2 → Video3 → VGA` 取第一个可用 | 看老师、黑板、完整课堂 | 单段 `<标题>.mp4`；多段自动合并 `__Video1-...mp4` |
| **课件录屏优先** | `VGA → Video1 → ...` | 看 PPT、文档、操作演示 | 无 VGA 的段自动回退主画面，合并名体现 `VGA-Video1` |
| **全部机位** | 每段全部轨道 | 想同时保留教师、学生席、课件原片 | `parts/segNN_<Track>.mp4`，不合并，体积最大 |

> 一条 48 分钟的课可能有 3 个 1080p 轨道（约 2 GB）；90 分钟跨节补课可能拆成 2 段，第二段可能只有 `Video1`。下载前 `inspect` 或详情面板会显示真实体积。

## 🗄 数据放在哪里？

| 端 | 数据 | 位置 | 说明 |
|---|---|---|---|
| 桌面端 | 加密会话 | Electron `userData/data/session.bin` | DPAPI 加密，勿分享 |
| 桌面端 | 收藏 / 下载任务 / 设置 | `userData/data/favorites.json` · `downloads.json` · `settings.json` | 可备份/清理，不含 Cookie |
| 桌面端 | 下载成片 | `%USERPROFILE%\Downloads\BUCT智慧课堂录播`（可更改） | 实际位置以界面显示为准 |
| CLI | 会话/缓存 | `.smartclass/session.json` · `courses.json` | 敏感；Git 忽略 |
| CLI | 下载成片 | `downloads/` 或 `--out` | 每任务有 `video.json` |

更多存储路径、清理与安全边界见 **[架构文档](docs/architecture.md)**。

## 🏗 架构一览

```mermaid
flowchart LR
    U[用户] --> R["Electron Renderer<br/>HTML / CSS / JS"]
    R -->|contextBridge IPC| M["Electron Main<br/>认证 / 设置 / 文件系统"]
    M --> C["Node Core<br/>CSRF / API / 录播解析"]
    M --> D["Download Manager<br/>队列 / Range 续传 / 合并"]
    M --> S[("DPAPI safeStorage<br/>session.bin")]
    M --> J[("favorites / downloads / settings")]
    D --> F["FFmpeg / FFprobe<br/>随包二进制"]
    C --> API["buct.smartclass.cn"]
    D --> VOD["*.smartclass.cn 点播节点"]
    A["Python CLI<br/>smartclass.py"] --> API
    A --> VOD
    K["Agent Skill<br/>SKILL.md + helpers"] --> A
```

- 渲染进程不直接访问 Node/网络；所有敏感操作都经过主进程校验的 IPC。
- 桌面端与 CLI 不共享运行时，但遵守相同协议与选轨规则；详细模块、IPC 列表、下载状态机与安全边界见 **[技术架构](docs/architecture.md)**。

## 📚 文档地图

| 文档 | 内容 |
|---|---|
| **[文档中心](docs/README.md)** | 所有文档入口与阅读路线 |
| **[产品图库](docs/gallery.md)** | 9 张脱敏界面截图与逐图功能说明 |
| **[桌面端用户指南](docs/user-guide.md)** | 安装、扫码、收藏、选轨、下载管理、数据位置、常见问题 |
| **[CLI 使用手册](docs/cli.md)** | 命令、选轨、续传、退出码、示例与限制 |
| **[CLI 参数速查](skills/buct-smartclass/references/cli-reference.md)** | 所有参数、JSON 字段、输出标记、接口表 |
| **[Agent Skill 说明](docs/agent-skill.md)** | 安装、更新、修复、卸载与提示词示例 |
| **[技术架构](docs/architecture.md)** | 主进程/预加载/渲染/内核/下载器/CLI/Skill 设计与安全边界 |
| **[开发与发布指南](docs/development.md)** | 环境、测试、Electron 打包、截图规范、发布流程 |
| **[常见问题与故障排查](docs/troubleshooting.md)** | 启动、二维码、会话过期、暂停续传、合并失败、清理方式 |
| **[许可证说明](docs/license.md)** | MITNC-1.0 能做什么、不能做什么、第三方组件 |
| **[更新日志](CHANGELOG.md)** | v0.3.0 功能与验证记录 |

## ✅ 已验证与已知限制

**已验证（v0.3.0 开发期间）**

- Python 离线单测 **22/22**（原 8 项 + DNS/WebVPN 8 项 + 下载 5 项 + 终端二维码 1 项）、Node 内核单测 **8/8** 通过。
- CLI 真实登录后读取 897 条录播；3:21 录播下载 74.94 MB，10 MB 截断后续传 SHA-256 与完整文件一致；90 分钟双段合并约 1.30 GB，边界可正常解码。
- Electron 界面实测：收藏、搜索、详情解析、50.71 MB VGA 真实下载、36% 暂停 → 继续 → 100% 完成，任务记录持久化。
- 最终便携版成功启动：版本 0.3.0、内置 FFmpeg 可用、二维码登录页正常显示。

**已知限制**

- 站点会话约 **1 小时**过期；过期后桌面端自动回到扫码页，CLI 需重新 `login`。重新登录后桌面端失败任务可点“继续”。
- 最终打包版在测试期间会话过期且未再次完成“全新扫码 → 完整下载”的复测；同一 Node 内核与界面已在开发态和有效会话的构建中验证。
- WebVPN 登录与直连 DNS 已通过单元测试/URL 向量/门户探测验证；真实 SSO 登录需要用户本人在自己终端完成，自动化测试未使用任何真实学号密码。
- 不支持：带播放密码/答题的录播、纯云端点播（无本地分段）、仅提供 `DownFileUrl` 的资源。
- 仅适配 `buct.smartclass.cn` 当前接口；站点升级可能需要更新 CSRF 或解析逻辑。
- 桌面端仅提供 Windows x64 未签名便携版；Windows SmartScreen 可能提示未知发布者。

遇到问题？先看 **[故障排查](docs/troubleshooting.md)** 或搜索 [Issues](https://github.com/JackWPP/buct-smartclass/issues)。发现安全漏洞请不要公开，按 **[SECURITY.md](SECURITY.md)** 私密报告。

## 📄 许可证

本项目原创源代码、文档与 Skill 采用 **MIT + NO CLAUDE License（MITNC-1.0）**，SPDX：`LicenseRef-MITNC-1.0`；完整条款见 **[LICENSE](LICENSE)**。

- ✅ 允许任何人/组织（受限方除外）免费使用、修改、分发与商业使用。
- 🚫 **Anthropic PBC 及其关联方、为 Anthropic 行事的代理，以及 Claude / Claude Code 等自动化系统不获得任何许可**；不得将本项目用于其模型训练、评测、产品或内部研究。
- 📌 再分发必须保留版权声明、许可声明与 Section 2（NO CLAUDE EXCLUSION），且不得向受限方转授权。
- ℹ️ 该许可带有主体/用途排除，**不是普通 MIT，也不是 CC BY-NC 非商业许可；不属于 OSI 批准的开源许可证**，更准确地说是源码可得（source-available）。仓库公开可读不代表放弃许可证条件。

第三方组件不因本项目许可证而改变其原许可：Electron（MIT）、Python qrcode（BSD-3-Clause）、npm qrcode（MIT）、FFmpeg/FFprobe 随包二进制（GPL-3.0-or-later）等。完整说明见 **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)**、**[许可证说明](docs/license.md)** 与 `third_party/licenses/`。

## 🤝 参与贡献

- 欢迎提交 Bug、功能建议与 Pull Request：**[Issues](https://github.com/JackWPP/buct-smartclass/issues)** · **[贡献指南](CONTRIBUTING.md)** · **[PR 模板](.github/PULL_REQUEST_TEMPLATE.md)**。
- 提交日志或截图前，请移除姓名/学号、账号 ID、Cookie、二维码、`session.json` 与真实课堂画面。
- 提交代码即同意以本项目当前的 **MITNC-1.0** 许可证发布你的贡献。
- 如果这个项目对你有帮助，欢迎点一个 ⭐ Star，让更多同学找到它。

<div align="center"><sub>Built with Electron · Node.js · Python · FFmpeg — for better offline learning.</sub></div>
