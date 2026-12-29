<div align="center">
  <img src="docs/assets/icon.png" width="88" alt="Classroom Recast icon">
  <h1>BUCT 智慧课堂 · Classroom Recast</h1>
  <p><strong>把课堂录播，变成真正属于你的离线学习资料。</strong></p>
  <p>面向 BUCT 智慧课堂的桌面客户端、Python CLI 与 Agent Skill。<br/>扫码登录 · 全链路 WebVPN · 智能 DNS · 课程收藏 · 断点续传 · 多段合并</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-orange.svg" alt="License: MITNC-1.0"></a>
    <a href="https://github.com/JackWPP/buct-smartclass/releases/tag/v0.5.0"><img src="https://img.shields.io/badge/Release-v0.5.0-4f7cff.svg" alt="Release v0.5.0"></a>
    <a href="#-快速开始"><img src="https://img.shields.io/badge/Desktop-macOS%20arm64%20%7C%20Windows-0ea5e9.svg" alt="macOS Apple Silicon and Windows desktop"></a>
    <a href="desktop/"><img src="https://img.shields.io/badge/Desktop-Electron%2045-478cbf.svg" alt="Electron 45"></a>
    <a href="smartclass.py"><img src="https://img.shields.io/badge/CLI-Python%203.10%2B-3776ab.svg" alt="Python 3.10+"></a>
  </p>
  <p>
    <a href="https://github.com/JackWPP/buct-smartclass/releases/tag/v0.5.0"><strong>⬇️ 下载桌面端（macOS arm64 / Windows x64 · v0.5.0）</strong></a> ·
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

> **0.5.0：** 桌面端接入 SQLite 内容仓库、统一分块流媒体引擎、离线/边下边存、临时笔记与源画面截图、带证据时间线的 AI 摘要，以及经过实际启动验收的 Windows NSIS 安装包与绿色 ZIP。旧数据首次启动会自动备份迁移；改动和已知限制见 [CHANGELOG](CHANGELOG.md) 与 [0.5 架构说明](docs/architecture.md#11-05-升级后的运行链路)。
>
> **当前开发版：** 下载器进一步升级为“播放与复习助手”：AB 循环、章节/缩略图、可搜索逐字稿、TinyASR / SenseVoice + DeepSeek 校订、场景抽帧、分层证据化总结、思维导图、自测问答，以及 Markdown/Obsidian/学习包导出。真实课程迭代和外部项目调研见 [视频总结文档](docs/video-summary.md)。

## 🧭 一套项目，三种入口

| 你是…… | 推荐入口 | 你能得到 |
|---|---|---|
| **普通同学 / 不想碰命令行** | **Electron 桌面端** · [Releases](https://github.com/JackWPP/buct-smartclass/releases/tag/v0.5.0)：Windows 绿色 EXE/ZIP；macOS 由维护者本地打包 DMG/ZIP | 图形化扫码登录、WebVPN 统一认证/短信 2FA/ticket 导入、搜索、收藏、选轨、下载队列、暂停续传、播放 |
| **开发者 / 自动化脚本** | **Python CLI** · `sc.cmd`（Win）/ `./sc`（macOS、Linux）/ `smartclass.py` · [CLI 手册](docs/cli.md) | 无需 Node；终端完成扫码、WebVPN、收藏、列表、解析、续传、合并与校验 |
| **AI Agent 使用者** | **Agent Skill** · `skills/buct-smartclass/` · [Skill 说明](docs/agent-skill.md) | Agent 按标准工作流自动跑完，仅在扫码时请你确认一次 |

桌面端与 CLI 各自独立实现（Node / Python），都围绕同一套站点协议与下载规则；桌面端内置 Electron、FFmpeg、FFprobe，**普通用户无需安装任何运行环境**。macOS 版支持 macOS 13+ 的 Apple Silicon（arm64）。当前源码的 Windows 默认发布形态为**绿色 EXE + ZIP**：完整解压后直接运行根目录 `BUCT-SmartClass.exe`，无需安装，也不依赖 `%TEMP%` 解压的单文件 portable；公开 Release 页面若仍有 NSIS 安装包，属于历史版本。

## 🖥️ 界面预览

更多截图与逐图说明见 **[完整产品图库](docs/gallery.md)**（共 10 张，全部使用合成演示数据并脱敏）。

| 录播详情 · 主画面（推荐） | 录播详情 · 课件录屏优先 |
| :---: | :---: |
| ![录播详情 - 主画面](docs/assets/screenshot-detail.webp) | ![录播详情 - 课件录屏优先](docs/assets/screenshot-detail-vga.webp) |
| **下载管理** · 队列、暂停与续传总览 | **实时下载** · 速度、进度与排队 |
| ![下载管理](docs/assets/screenshot-downloads.webp) | ![实时下载进度](docs/assets/screenshot-downloading.webp) |
| **下载完成** · 播放、打开文件夹与记录 | **我的收藏** · 常看课程随时在手边 |
| ![下载完成记录](docs/assets/screenshot-completed.webp) | ![我的收藏](docs/assets/screenshot-favorites.webp) |
| **即时搜索** · 输入关键词筛选课程 | **安全登录** · 手机扫码，本机加密保存 |
| ![即时搜索](docs/assets/screenshot-search.webp) | ![扫码登录](docs/assets/screenshot-login.webp) |

**校外访问 · WebVPN** · 统一身份认证 / 短信二次认证 / 浏览器 Ticket 导入，一次认证后 API 与 MP4 全链路透传

![WebVPN 设置弹窗](docs/assets/screenshot-webvpn.webp)

## 🚀 核心亮点

### 🎨 为日常使用设计的桌面端

- **课程库**：封面、教师、开课时间、时长、教室、播放量；首屏 24 条，支持“加载更多”、即时搜索与排序。
- **录播详情滑出面板**：实时解析分段，展示三档下载内容的文件数与真实大小；在当前页面完成选轨与入队。
- **我的收藏**：星标一键收藏，独立页面筛选；本地持久化，重启保留。
- **WebVPN 校外访问**：顶部常驻入口 + 品牌化配置弹窗；支持统一身份认证（学号/密码 + 可选短信验证码）、浏览器 ticket 导入、状态检查、静默续签、透传开关与退出。认证成功后自动进入 WebVPN 模式，扫码登录、列表、解析、探测与下载全部经 `w.buct.edu.cn`。
- **下载管理**：串行队列；实时百分比、已下载/总大小、速度、剩余时间、当前文件序号；已完成任务可播放/打开文件夹/移除记录。
- **现代 UI 细节**：深色侧栏、柔和渐变、响应式网格、空状态/骨架屏/Toast 提示、键盘 `Ctrl+F`（macOS `Cmd+F`）搜索与 `Esc` 关闭详情；macOS 支持 `Cmd+W` 关窗、`Cmd+Q` 退出（自动暂停活动任务）与 `Cmd+H/M` 原生窗口行为。
- **CLI 全流程与跨平台**：Windows `sc.cmd` / macOS、Linux、WSL `./sc`；登录时终端直接绘制可扫码 QR（UTF-8 半高块/无颜色字符，过期自动重绘）并保存 PNG；`favorites` 本地收藏、`history` 下载历史、`doctor` 诊断、WebVPN 透传一应俱全。

### 🎧 课程聚合 · 学习中心 · AI 复习助手

- **按课程聚合（顶层页面）**：自动按 `课程名 + 教师` 归并全部录播，卡片显示录播数、总时长、已本地化/已缓存/已看完与平均学习进度；未缓存录播也可在课程聚合与**课程库详情**里直接在线播放，另可仅缓存、收藏或打开完整下载选项。
- **以播放器为主入口**：在线课程与本地媒体合并到“学习中心”，支持最近课程与续播。教师画面和课件录屏可单独切换，也可使用“课件大画面 + 教师小窗”的聚合布局或等分对照；两路共用课程整体时间，切轨、倍速、AB 循环与 seek 保持同步。
- **好用的播放控制**：自定义控制条支持进度/缓冲、±10 秒、音量、0.5×–3× 倍速、AB 循环、章节标记、按需缩略图、画中画和真正可点击的全屏；中小窗口与高缩放比例下控件自动换行/收纳。复习笔记、逐字稿、思维导图和自测问答共用全局时间轴。
- **播放缓存与标签**：支持“仅缓存到本地播放缓存”、队列暂停/继续/安全移除；可为每节录播打标签、按标签筛选，并在课程聚合中汇总。普通下载与播放缓存分开管理，互不误删。
- **直接在线播放 + 可选边播边存**：未缓存课程无需先下载即可通过本机 Range 代理在线起播；播放器页的 **“边播边存（后台缓存）”** 为可选开关（默认关闭），开启后播放的同时在后台完成整节缓存，签名 URL 过期可自动刷新重试。关闭时仍可直接播放，不会预先拉取整课；播放与 AI 已读取的分块会被复用，主动缓存/下载才保存完整课程。
- **并行分块下载**：2 MiB 分块后台最多 3 路并行，总并发 4、上限 6，并为播放和 seek 保留槽位；失败自动降低并发，暂停后只补缺失 Range。缩略图支持前后 5 秒闲时预取与有界缓存。
- **本地 ASR 与 DeepSeek 校订**：新增 TinyASR 中文引擎，官方 WASM 最多两个低优先级工作线程，保留逐句时间；中文模型与配套 VAD 按需下载，分别校验压缩包和解压后的 SHA-256。也可使用单线程 SenseVoice Small。DeepSeek ASR 支持块级时间，`tinyasr-aligned` / `deepseek-aligned` 模式只按本地 ID 校订文字，兼顾术语准确性和逐句回跳。
- **免完整下载的 AI 复习助手**：默认通过 Magpie 使用百炼 `bailian/deepseek-v4.1-flash-1214` 处理文本与关键帧。打开在线课程后即可分析当前视角，无需等待整课缓存或导出 MP4；多段视频通过连续时间轴按需读取，截图与预览按正确分段精确取帧。在线分段采样/本地场景抽帧/相似帧去重，转写分层 Map-Reduce，正式章节必须有可核验 F/T 证据；转写、总结与图片保存在数据目录，结果同时写入 SQLite。
- **导出与 Agent 复用**：支持思维导图、自测答案、单课追问，以及 Markdown、Obsidian、完整学习包、SRT/VTT、Markmap/SVG/PNG 导出。文本、视觉和 ASR 可分别使用 Magpie、DeepSeek 或 OpenAI-compatible 服务。其他 Agent 可通过 `sc study list/show/export` 读取已有学习成果和导出带图笔记，详见 [Agent 接口](docs/agent-skill.md)。调研与真实课程迭代见 **[播放器、课程聚合与 AI 视频总结](docs/video-summary.md)**。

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
- **Electron / CLI / Skill 全量 WebVPN**：参考 [`buct-graduate-helper`](https://github.com/JackWPP/buct-graduate-helper) 的 wengine 方案。桌面端点击顶部 **WebVPN** 即可完成统一身份认证（学号/密码，按学校要求触发短信二次认证）或导入浏览器 `wengine_vpn_ticket*`；认证成功自动启用，所有接口与点播 MP4（含 `:8010` 非标准端口）经 `w.buct.edu.cn` 透传。CLI 对应 `sc.cmd webvpn login` 与全局 `--webvpn`（macOS/Linux 用 `./sc`）。
- **凭据安全**：桌面端 WebVPN ticket、可选 SSO 续签 Cookie 与会话由 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密保存到独立文件，不保存学号/密码，也不把凭据返回给渲染进程；系统安全存储不可用时拒绝落盘（不退回明文），CLI 保存在权限受控的 `.smartclass/webvpn.json`。ticket 过期时可自动尝试 SSO 静默续签，下载任务认证失效后界面可一键重新认证并自动继续。

详见 [桌面端用户指南](docs/user-guide.md)、[CLI 手册](docs/cli.md) 与 [故障排查](docs/troubleshooting.md)。

### 🔐 隐私与安全

- **不保存账号密码**；智慧课堂通过手机扫码或显式导入 CLI 会话登录；WebVPN 统一认证的学号/密码仅用于本次加密登录请求，不落盘，短信验证码也不保存。
- 桌面端会话由 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密保存到本机 `session.bin`；WebVPN ticket/SSO Cookie 加密保存到独立 `webvpn.bin`；渲染进程拿不到 Cookie 或 ticket 值。系统安全存储不可用时桌面端拒绝写入并提示，不再接受旧版明文凭据。
- 渲染进程启用 `contextIsolation`、禁用 `nodeIntegration`，并设置严格 CSP（`connect-src 'none'`）；站点与 LLM 网络请求都只发生在主进程；LLM API Key 可选且仅以 `safeStorage` 加密保存在主进程数据目录，AI 输出经转义渲染。
- CLI 在源码检出中仅在仓库 `.smartclass/` 保存会话；通过 wheel 安装时写入系统用户数据目录（不写安装目录）。`.smartclass/`、`downloads/`、`artifacts/`、`node_modules/`、`release/` 均被 Git 忽略。
- 公开仓库/Release 不包含真实姓名、学号、账号 ID、Cookie、二维码、课堂截图或任何用户数据。

### 📦 开箱即用的交付

- **Windows 10/11 x64（当前源码）**：默认构建绿色 EXE/ZIP，内置 Electron + FFmpeg + FFprobe；完整解压后双击 `BUCT-SmartClass.exe`，无需安装。旧式单文件 portable 不再作为默认发布产物。
- **macOS Apple Silicon（v0.5.0）**：通过 `npm run dist:mac` 在本地生成 `BUCT-SmartClass-0.5.0-macOS-arm64.dmg` 与 `.zip`，面向 macOS 13+ arm64；内置 Electron 与 FFmpeg/FFprobe 9.1（GPLv3）。GitHub 不再构建 macOS，签名、公证和分发由维护者本地完成。
- **Agent Skill**：标准 `SKILL.md` + CLI 参考 + 后台扫码/只读校验脚本 + 幂等安装器；安装到 `~/.agents/skills/buct-smartclass` 即可被发现。
- **许可证透明**：原创代码/文档采用 MITNC-1.0；第三方组件许可文本随仓库与 Release 分发。

## ⚡ 快速开始

### 方式 A：直接下载桌面端（推荐）

**Windows 10/11 x64（当前发布流程）**

1. 打开 **[Releases](https://github.com/JackWPP/buct-smartclass/releases/tag/v0.5.0)**，下载同版本 `BUCT-SmartClass-<version>-win-x64.zip` 并完整解压，双击根目录 `BUCT-SmartClass.exe` 即可直接运行。
2. 绿色 ZIP 必须完整解压到可写目录，再双击根目录 **`BUCT-SmartClass.exe`**；不要直接运行 `BUCT-SmartClass-Electron.exe`，也不要在 ZIP 预览中启动。
3. 若公开页尚未包含新安装包，可从源码运行下方一键构建；旧 portable 的 `%TEMP%` 解压问题及签名说明见 [Windows 启动、发布与签名说明](docs/windows-startup.md)。

**macOS 13+ Apple Silicon（v0.5.0）**

1. 在 macOS arm64 上执行 `cd desktop && npm ci && npm run dist:mac`，生成 `release/BUCT-SmartClass-0.5.0-macOS-arm64.dmg` 与 `.zip`；GitHub Release 不再提供 macOS 资产。
2. 打开 DMG，将 `BUCT SmartClass.app` 拖入“应用程序”；首次启动若被 Gatekeeper 拦截：
   - macOS 13 / 14：在“应用程序”中右键点击应用 →“打开”→ 再次确认“打开”。
   - macOS 15 及以上：打开“系统设置 → 隐私与安全性”，在“已阻止打开”处点击“仍要打开”。
3. 用手机智慧课堂扫码并确认；随后搜索课程 → 点击卡片 → 选下载内容 → 加入下载队列。
4. 校外/直连受限：点击顶部 **WebVPN**，用统一身份认证或浏览器 ticket 导入完成一次认证。

> macOS 默认未配置 Developer ID/公证时为 **ad-hoc 签名、未公证**；签名、公证与本地校验由维护者负责。Windows 新流程支持在配置可信 Authenticode 证书后自动完整签名；没有证书时会如实标为未签名预发布，详见 [桌面端用户指南](docs/user-guide.md) 与 [Windows 专项说明](docs/windows-startup.md)。

### 方式 B：从源码运行 / 构建

```bash
git clone https://github.com/JackWPP/buct-smartclass.git
cd buct-smartclass

# 有 Release 成品时：Windows 用 sc-gui.cmd 优先启动绿色解包版
# 仅源码开发（Windows / macOS）：
cd desktop
npm install
npm start

# macOS 发布包（arm64；先自动下载并校验固定版本的 FFmpeg/FFprobe）
npm run dist:mac   # -> ../release/BUCT-SmartClass-0.5.0-macOS-arm64.dmg + .zip

# Windows 一键构建（依赖 + 测试 + 绿色 EXE/ZIP + 结构与实际启动验收 + SHA-256）
npm run release:win   # -> ..\release\BUCT-SmartClass-<version>-win-x64.zip
```

> Windows 关闭 UAC 后若旧版本双击无窗口，或旧 portable 报 `Error writing temporary file`，请改用当前安装包或绿色 ZIP。绿色版解压后直接双击根目录 **`BUCT-SmartClass.exe`**；同目录 `BUCT-SmartClass-Electron.exe` 是内部核心，不要直接启动。原生启动器会处理高完整性/UAC 环境，`Start-BUCT-SmartClass.cmd` 仅作备用。仓库内开发也可双击 `sc-gui.cmd`。

Windows 一键构建需要 Node.js 24+；脚本兼容 PowerShell 7 与 Windows PowerShell 5.1（含中文 `.ps1` 保留 UTF-8 BOM）。某些 npm 配置会禁止安装脚本，导致 Electron 二进制缺失；此时执行 `node node_modules\electron\install.js`。推送 `v*` 标签或手动运行统一 **Release** 工作流可构建并发布 Windows 绿色 EXE/ZIP；环境、CI/CD、实际启动验收和签名细节见 **[开发与发布指南](docs/development.md)**。

### 方式 C：Python CLI

```bash
# 推荐：uv 环境（锁定 Python 3.12 与无运行时依赖；生成 buct-smartclass 入口）
uv sync --locked
uv run --frozen buct-smartclass --version
uv run --frozen buct-smartclass doctor
uv run --frozen buct-smartclass login
uv run --frozen buct-smartclass courses --search "概率论"
uv run --frozen buct-smartclass inspect 1
uv run --frozen buct-smartclass download 1

# 构建 wheel 与 sdist 到 release/
uv build --out-dir release
```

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

macOS / Linux / WSL 使用 `chmod +x sc && ./sc <命令>`（可用 `sh scripts/install-cli.sh` 创建 `buct-smartclass` 启动器）；启动器优先顺序为 `BUCT_SMARTCLASS_PYTHON` > `uv`（存在 `uv` 与 `pyproject.toml` 时执行 `uv run --project ... --frozen`）> `python3`/`python`，并检查 Python 3.10+。终端二维码、收藏、历史、WebVPN 与下载功能完全一致。

- 依赖：Python 3.10+（uv 项目以 `.python-version` 固定 3.12）；完整选项/退出码见 **[CLI 使用手册](docs/cli.md)** 与 **[参数速查](skills/buct-smartclass/references/cli-reference.md)**。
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
| 桌面端 | 加密会话 | Electron `userData/data/session.bin` | Windows DPAPI / macOS Keychain 加密，勿分享 |
| 桌面端 | 收藏 / 下载任务 / 设置 | `userData/data/favorites.json` · `downloads.json` · `settings.json` | 可备份/清理，不含 Cookie |
| 桌面端 | 用户数据目录 | Windows 安装版 `%APPDATA%\buct-smartclass-desktop\data`、绿色版 `userdata\data`（或 `--data-dir`）；macOS `~/Library/Application Support/BUCT SmartClass/data` | 含会话/WebVPN 凭据/任务/设置 |
| 桌面端 | 下载成片 | Windows `%USERPROFILE%\Downloads\BUCT智慧课堂录播`；macOS `~/Downloads/BUCT智慧课堂录播`（可更改） | 实际位置以界面显示为准 |
| CLI（源码检出） | 会话/缓存 | `.smartclass/session.json` · `courses.json` | 敏感；Git 忽略 |
| CLI（wheel 安装） | 会话/缓存 | Windows `%LOCALAPPDATA%\BUCTSmartClass`；macOS `~/Library/Application Support/BUCTSmartClass`；Linux `$XDG_DATA_HOME/BUCTSmartClass` 或 `~/.local/share/BUCTSmartClass` | 不写入 `site-packages` |
| CLI | 下载成片 | `downloads/` 或 `--out` | 每任务有 `video.json` |

更多存储路径、清理与安全边界见 **[架构文档](docs/architecture.md)**。

## 🏗 架构一览

```mermaid
flowchart LR
    U[用户] --> R["Electron Renderer<br/>HTML / CSS / JS"]
    R -->|contextBridge IPC| M["Electron Main<br/>认证 / 设置 / 文件系统"]
    M --> C["Node Core<br/>CSRF / API / 录播解析"]
    M --> D["Download Manager<br/>队列 / Range 续传 / 合并"]
    M --> S[("safeStorage（DPAPI/Keychain）<br/>session.bin")]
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
| **[产品图库](docs/gallery.md)** | 10 张脱敏界面截图与逐图功能说明 |
| **[桌面端用户指南](docs/user-guide.md)** | 安装、扫码、WebVPN、收藏、选轨、下载管理、数据位置、常见问题 |
| **[CLI 使用手册](docs/cli.md)** | 命令、WebVPN、选轨、续传、退出码、示例与限制 |
| **[CLI 参数速查](skills/buct-smartclass/references/cli-reference.md)** | 所有参数、JSON 字段、输出标记、接口表 |
| **[Agent Skill 说明](docs/agent-skill.md)** | 安装、更新、修复、卸载与提示词示例 |
| **[技术架构](docs/architecture.md)** | 主进程/预加载/渲染/内核/下载器/CLI/Skill 设计与安全边界 |
| **[开发与发布指南](docs/development.md)** | 环境、测试、Electron 打包、截图规范、发布流程 |
| **[Windows 启动、发布与签名](docs/windows-startup.md)** | 绿色 ZIP、安装工作区、实际启动验收、Authenticode |
| **[常见问题与故障排查](docs/troubleshooting.md)** | 启动、二维码、会话过期、暂停续传、合并失败、清理方式 |
| **[许可证说明](docs/license.md)** | MITNC-1.0 能做什么、不能做什么、第三方组件 |
| **[更新日志](CHANGELOG.md)** | v0.5.0 与历史版本记录 |

## ✅ 已验证与已知限制

**已验证（当前开发版）**

- Node 桌面端 **148/148**、Python **27/27** 测试，以及 85 个 JavaScript 文件静态检查通过。
- TinyASR 正式转写链路在同一段 90 秒课程上约 6.36 秒完成，得到 14 个带真实时间的句段；播放器内设置、模型检查和点击验收通过。官方 WASM 单/双线程对照数据及完整长课结果见 `docs/video-summary.md`。
- 百炼 1214 + TinyASR 最终完成 14 个有效章节、35 个知识点、32 道带依据自测题，降级节点为 0；截断归并恢复成功，14 个 Map 全部命中缓存，真实笔记、思维导图、字幕/图片证据与 Markdown 导出均通过。
- 真实 3 分 21 秒中文课程完成 SenseVoice、DeepSeek ASR、DeepSeek 校订 + 本地时间轴、DeepSeek 视觉融合四轮评测；最终校订版生成 6 个句段、3 个章节、5 个知识点与 5 道自测题，章节引用合法率 100%，视觉版生成 4 个章节。测试素材与参考输出仅保存在 Git 忽略的 `artifacts/`。
- Magpie 路由 DeepSeek 的文本/视觉调用、DeepSeek 直连 ASR/总结/问答、SenseVoice 模型 SHA-256 与低优先级单线程识别通过；Electron CDP 深度冒烟覆盖真实视频加载、逐字稿跳转、思维导图、自测、章节、AB 状态和设置，未发现渲染异常。
- 本地 ASR 使用独立低优先级进程；SenseVoice 默认单线程，TinyASR 最多两个工作线程。摘要、FFmpeg 与测试均限制并发，避免重负载并行造成系统卡顿。

**历史验证（v0.5.0 · Windows 启动修复）**

- 当时 Node 桌面端 **65/65** 测试通过；干净构建的安装包与绿色 ZIP 均通过 ASAR/布局门禁：`app.asar` 从约 **378 MB** 降回 **2.55 MB**，安装包约 **153 MB**；未混入嵌套 Electron、构建目录、测试或 `userdata`。
- 当时最终绿色 ZIP 重新解压到中文 + 空格路径后，原生启动器实际显示主窗口；故意注入 `ELECTRON_RUN_AS_NODE=1` 仍可启动，第二次启动在首窗口出现前正常交接，初始化后仅一个主窗口，`window.smartclass.bootstrap()` 成功，关闭后启动器正常退出。当前本机为 `EnableLUA=0`，已覆盖自动 `--no-sandbox` 链路。
- 当前环境未配置受信任代码签名证书，因此本地构建显示 `NotSigned`；这不能作为公众 Windows 上 SmartScreen 已消除的证明。证书配置与验签边界见 [Windows 专项说明](docs/windows-startup.md)。

**历史验证（v0.4.0）**

- Python 离线单测 **22/22**（原 8 项 + DNS/WebVPN 8 项 + 下载 5 项 + 终端二维码 1 项）、Node 内核与 WebVPN 单测 **23/23**（`core.test.js` 8 项 + `webvpn.test.js` 15 项）通过。
- Node WebVPN 单元测试覆盖 wengine AES-CFB 向量、AES-128-ECB/PKCS7 密码向量、端口/URL 重写、重定向分类、Cookie 域/路径隔离、统一认证表单加密、短信二次认证状态机、错误密码、SSO 静默续签、rawRequest 注入/轮换 ticket、过期自动续签、下载器经 WebVPN 重定向并 Range 续传、`SecureJsonStore` 加密往返与清理。
- 真实 Electron 开发态与最终 **`0.4.0` 便携版**（隔离 `--data-dir`）冒烟通过：应用版本 `0.4.0`、内置 FFmpeg 可用、WebVPN 顶部/登录页入口可见、弹窗可打开并切换认证方式、`Esc` 可关闭；无 ticket 时 `webvpn:setEnabled(true)` 被拒绝且开关保持 `false`；无效 ticket 导入返回明确中文错误且不写入 `webvpn.bin`。
- 实测 WebVPN 门户返回 `302 /login`、无效 ticket 校验返回 `expired`、透传请求被识别为 `WEBVPN_AUTH_REQUIRED`；CLI/Node 直连校园 DNS 解析、公开录播列表/解析、VOD Range 请求（HTTP 206）与 `doctor --json` 正常。
- `0.4.0` 便携版构建成功（约 197.3 MB），发布前记录 SHA-256；最终打包文件内置本次全部桌面端与 WebVPN 代码。

**历史实测（v0.3.0）**

- CLI 真实登录后读取 897 条录播；3:21 录播下载 74.94 MB，10 MB 截断后续传 SHA-256 与完整文件一致；90 分钟双段合并约 1.30 GB，边界可正常解码。
- Electron 界面实测：收藏、搜索、详情解析、50.71 MB VGA 真实下载、36% 暂停 → 继续 → 100% 完成，任务记录持久化。

**已知限制**

- 站点会话约 **1 小时**过期；过期后桌面端自动回到扫码页，CLI 需重新 `login`。重新登录后桌面端失败任务可点“继续”。
- **真实 SSO 学号/密码/短信登录未使用真实凭据做自动化实测**：加密向量、登录表单、短信挑战、静默续签与界面 IPC 交互已由单测/mock 和无效 ticket 实测覆盖；首次使用需用户本人在桌面端或终端完成认证。
- `0.4.0` 便携版在空数据目录冒烟，未获得真实账号会话，因此**未重复完成“全新扫码 → 完整下载”的真实账号链路**；该链路的内核在 v0.3.0 有效会话下实测，本次新增 WebVPN 媒体续传由本地 HTTP 测试覆盖。
- WebVPN 仅透传本项目所需校园站点（`*.smartclass.cn`、`w.buct.edu.cn` 等），不是通用代理；真实页面若改版，SSO 页面字段可能需要同步更新。
- 桌面端会话与 WebVPN 凭据各自独立；WebVPN 过期时需重新认证/导入 ticket，退出 WebVPN 不会退出智慧课堂账号。
- 不支持：带播放密码/答题的录播、纯云端点播（无本地分段）、仅提供 `DownFileUrl` 的资源。
- 仅适配 `buct.smartclass.cn` 当前接口；站点升级可能需要更新 CSRF 或解析逻辑。
- macOS 仅提供 Apple Silicon（arm64）本地构建，不提供 Intel/Universal 构建，也不再由 GitHub 生成发行资产；默认 ad-hoc 签名、未公证。Windows 提供绿色 EXE/ZIP；未配置可信 Authenticode 证书时仍可能提示未知发布者。
- macOS 版使用随包的 FFmpeg/FFprobe 9.1 arm64（GPLv3、无 nonfree 配置）；Windows 绿色版使用 `ffmpeg-static` 的 FFmpeg 6.1.1。两者均不修改媒体二进制。
- CLI 在源码检出中仍使用仓库 `.smartclass/`；通过 wheel 安装时改用各平台用户数据目录，不写入安装目录。

遇到问题？先看 **[故障排查](docs/troubleshooting.md)** 或搜索 [Issues](https://github.com/JackWPP/buct-smartclass/issues)。发现安全漏洞请不要公开，按 **[SECURITY.md](SECURITY.md)** 私密报告。

## 📄 许可证

本项目原创源代码、文档与 Skill 采用 **MIT + NO CLAUDE License（MITNC-1.0）**，SPDX：`LicenseRef-MITNC-1.0`；完整条款见 **[LICENSE](LICENSE)**。

- ✅ 允许任何人/组织（受限方除外）免费使用、修改、分发与商业使用。
- 🚫 **Anthropic PBC 及其关联方、为 Anthropic 行事的代理，以及 Claude / Claude Code 等自动化系统不获得任何许可**；不得将本项目用于其模型训练、评测、产品或内部研究。
- 📌 再分发必须保留版权声明、许可声明与 Section 2（NO CLAUDE EXCLUSION），且不得向受限方转授权。
- ℹ️ 该许可带有主体/用途排除，**不是普通 MIT，也不是 CC BY-NC 非商业许可；不属于 OSI 批准的开源许可证**，更准确地说是源码可得（source-available）。仓库公开可读不代表放弃许可证条件。

第三方组件不因本项目许可证而改变其原许可：Electron（MIT）、Python qrcode（BSD-3-Clause）、npm qrcode（MIT）、FFmpeg/FFprobe 随包二进制（GPL-3.0-or-later；macOS arm64 来源 Martin Riedl build `1795207104_9.1` / FFmpeg 9.1）等。完整说明见 **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)**、**[许可证说明](docs/license.md)** 与 `third_party/licenses/`。

## 🤝 参与贡献

- 欢迎提交 Bug、功能建议与 Pull Request：**[Issues](https://github.com/JackWPP/buct-smartclass/issues)** · **[贡献指南](CONTRIBUTING.md)** · **[PR 模板](.github/PULL_REQUEST_TEMPLATE.md)**。
- 提交日志或截图前，请移除姓名/学号、账号 ID、Cookie、二维码、`session.json` 与真实课堂画面。
- 提交代码即同意以本项目当前的 **MITNC-1.0** 许可证发布你的贡献。
- 如果这个项目对你有帮助，欢迎点一个 ⭐ Star，让更多同学找到它。

<div align="center"><sub>Built with Electron · Node.js · Python · FFmpeg — for better offline learning.</sub></div>
