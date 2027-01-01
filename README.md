<div align="center">
  <img src="docs/assets/icon.png" width="84" alt="Classroom Recast 纸墨标识">
  <h1>BUCT 智慧课堂 · Classroom Recast</h1>
  <p><strong>把课堂录播，读成自己的知识。</strong></p>
  <p>Tailscale 双机绑定 · 校园主机 AI · 7 天智能课表 · 双画面播放 · PI 知识库 · Node CLI + 内置 MCP</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-466A0A.svg" alt="License: MITNC-1.0"></a>
    <a href="https://github.com/JackWPP/buct-smartclass/releases/tag/v0.8.0"><img src="https://img.shields.io/badge/Release-v0.8.0-141513.svg" alt="Release v0.8.0"></a>
    <a href="#下载与安装"><img src="https://img.shields.io/badge/Desktop-Windows%20x64%20%7C%20macOS%20arm64-8BC41C.svg" alt="Windows x64 and macOS arm64 desktop"></a>
    <a href="cli/"><img src="https://img.shields.io/badge/CLI%20%2B%20MCP-Node%2022.5%2B%20%7C%20Python%203.10%2B-71736E.svg" alt="Node CLI, MCP Server, and Python CLI"></a>
  </p>
  <p>
    <a href="https://github.com/JackWPP/buct-smartclass/releases/tag/v0.8.0"><strong>下载 v0.8.0</strong></a> ·
    <a href="docs/user-guide.md">用户指南</a> ·
    <a href="docs/cli.md">CLI 手册</a> ·
    <a href="docs/gallery.md">产品图库</a> ·
    <a href="docs/promo.md">分享文案</a> ·
    <a href="docs/agent-skill.md">Agent Skill</a>
  </p>
</div>

![Classroom Recast v0.8.0 纸墨学习工作台：7 天课表、双画面对照、97.6% 省流纯音频转写、PI 一次课知识库与内置 MCP](docs/assets/promo/readme-banner.jpg)

<div align="center"><sub>真实纸墨桌面界面 + 合成课程与复习内容；不含账号、Cookie、学号、真实姓名或真实人物。</sub></div>

> 独立第三方项目，与北京化工大学、BUCT 智慧课堂平台及其运营方无隶属或官方背书关系。仅用于你有权访问的课程与个人学习。

## v0.8.0 核心特性一览

Classroom Recast 不只是录播下载器。它把**周课表找课、板书+PPT 双视角播放、纯音频省流转写、PI Agent 一次课讲义合成、五页签复习与 Agent 知识库导出**统一在同一套暖纸墨韵（Paper & Ink）本地工作台中：

![Classroom Recast v0.8.0 四大核心视图：7 天智能课表、板书+PPT 双画面同步、PI Agent 一次课知识库、Node CLI + 内置 MCP](docs/assets/promo/readme-feature-grid.png)

| 学习动作 | 在 v0.8.0 里怎么完成 |
|---|---|
| **校外继续看课** | 通过 Tailscale 双机绑定使用校园电脑的共享登录和网络，任一端可扫码，重启后恢复配对 |
| **把 AI 交给校园主机** | 可在设置中选择校园主机执行转写、摘要、知识库生成，客户端自动保存可离线导出的成果副本 |
| **按周课表一眼找课** | `#/timetable` 7 天智能课表按周次与节次将连堂 2–3 节自动合并为**一次课（Class Meeting）**，卡片直达连播、整次课下载与一键 PI 总结 |
| **板书 + PPT 同步对照** | 毫秒级同步课件录屏（VGA）与教师黑板（Video1），支持**并排对照**、**画中画 PiP**、**主副视角一键互换**、倍速与 A/B 难点循环快捷键 |
| **省流 97.6% 免下载转写** | 独创 `/stream-audio/` 虚拟纯音频流，仅拉取 MP4 `moov` 与 AAC 音轨（**~17 MB 替代 734 MB 录播**），零 MP4 缓存落盘，12 课时通宵队列稳态跑完 |
| **AI 读 PPT 补抓板书** | VideoAgent 在线 HTTP Range 双机位抽帧 + PI Agent 主动调用 `capture_video_frame` 补抓缺失板书推导，合成跨连堂多节的**一次课结构化讲义** |
| **五页签核验与四格式导出** | AI 导读、笔记与截图、可搜索逐字稿、交互思维导图、自测与问答共享时间轴；点击 `T…` / `F…` 锚点直跳原课精确秒数，一键导出 Markdown / Obsidian / JSON / ZIP |
| **协议兼容与稳定续传** | Node 与 Python 双端内置**二教 C/D 楼 `ResourceMode: 1+0` 重复分段去重**、HTTP Range 断点续传与签名过期自动重解析 |

## 双机绑定与校园主机 AI

两台电脑启动 Tailscale 后，在校内电脑的「偏好与设置 → 双机绑定」开启中转，再在校外电脑输入绑定码。校外端可使用共享会话同步课程、播放录播，并探测 P2P 直连路径。应用支持后台保活，配对使用系统安全存储持久化。 [双机绑定操作指南](docs/tailscale-pairing.md)

![双机绑定面板演示，显示共享会话和 P2P 直连状态](docs/assets/promo/sources/pairing.png)

## 纯音频零缓存流水线（实测省流 97.6%）

传统转写必须先下载数百 MB 整课 MP4；`v0.8.0` 通过本地虚拟流代理直接从远端录播按需提取音轨与关键帧，把磁盘占用和校园网流量降到极低：

![v0.8.0 纯音频零缓存架构：734 MB 录播到 17 MB 纯音频直取、SenseVoice/TinyASR 多核本地转写、PI Agent 一次课讲义与 Obsidian/ZIP/MCP 输出](docs/assets/promo/readme-architecture-v07.png)

### 五页签 AI 学习工作台与 PI 知识库

1. **PI 知识库（`#/vault`）**：将一次完整连堂课（如周一 3–5 节）的语音逐字稿、PPT 关键帧、板书补帧与个人笔记合并为结构化讲义，持久化到本地 SQLite 与可移植 Markdown Vault，跨讲证据锚点点击即跳精确秒数。
2. **AI 导读**：章节、知识点、公式推导与术语关联原句 `T…` 与课件关键帧 `F…`，支持自动专业术语纠错与按需补帧。
3. **笔记与截图**：时间点笔记、源画面原分辨率截图与课时标签统一管理，与临时分块缓存彻底隔离。
4. **逐字稿**：本地 SenseVoice / TinyASR 多核离线转写或云端转写，支持关键词搜索、跟随播放、原句跳转与 SRT / WebVTT 导出。
5. **思维导图 & 自测问答**：可折叠带时间节点导图（Markmap / SVG / PNG 导出），以及带原句/画面依据的自测卡与课程追问。

> AI 输出仅供复习参考。关键公式、数字、术语和结论应点击证据锚点核对课堂原文与画面。

## Agent-native 开放知识库（Node CLI + 内置 MCP）

外部 AI 助手可通过**可安装 Node CLI（`buct-sc`）**、**内置 stdio JSON-RPC 2.0 MCP Server（`buct-sc mcp`，9 工具 + 3 本地资源）**或 Python CLI 访问本地知识库：

```bash
# 安装 Node CLI（Node >= 22.5，含终端扫码、课表聚合与内置 MCP Server）
# Windows PowerShell：.\scripts\install-node-cli.ps1
# macOS / Linux：
sh scripts/install-node-cli.sh

# 查看课表聚合、列出学习成果并导出 Obsidian 双链笔记（纯 JSON 输出）
buct-sc timetable --json
buct-sc study list --json
buct-sc study export <lectureId> --format obsidian -o lesson.md

# 输出可直接粘贴到 MCP 客户端的配置并启动服务
buct-sc mcp config --json
buct-sc mcp
```

- **桌面端一键接入**：纸墨界面「知识库」页支持直接预览/检索全部 PI 知识文档、打开本地 Markdown Vault 目录，并一键复制标准 MCP 配置。
- **只读脱敏边界**：CLI 与 MCP 的 9 个工具和 3 个资源（`smartclass://courses`、`smartclass://notes`、`smartclass://vault`）仅读取已保存的学习成果与笔记，**绝不读取或输出会话 Cookie、WebVPN ticket 或 LLM API Key**，不重复触发 ASR / LLM。
- 详细命令与 Python CLI / Agent Skill 用法见 **[CLI 手册](docs/cli.md)** 与 **[Agent Skill 说明](docs/agent-skill.md)**。

## 下载与安装

在 **[GitHub Releases（v0.8.0）](https://github.com/JackWPP/buct-smartclass/releases/tag/v0.8.0)** 按系统与架构下载。Windows x64 与 macOS arm64 均由 GitHub Actions 自动构建并附带统一 `SHA256SUMS_v0.8.0.txt` 与 Build Provenance 溯源证明：

| 入口 | 适用系统 | 发布文件 / 安装方式 | 说明 |
|---|---|---|---|
| **Windows NSIS 安装包** | Windows 10/11 x64 | `BUCT-SmartClass-0.8.0-win-x64-setup.exe` | 推荐常规安装；可自定义目录并创建开始菜单/桌面快捷方式 |
| **Windows Portable EXE** | Windows 10/11 x64 | `BUCT-SmartClass-0.8.0-portable.exe` | 单文件免安装；TEMP 受限时改用绿色 ZIP |
| **Windows 绿色 ZIP** | Windows 10/11 x64 | `BUCT-SmartClass-0.8.0-win-x64.zip` | 解压即用，不依赖系统 TEMP 解包 |
| **macOS Apple Silicon** | macOS 13+ arm64 | `BUCT-SmartClass-0.8.0-macOS-arm64.dmg` / `.zip` | CI 自动构建，内置固定 SHA-256 的 arm64 FFmpeg 9.1 与 `SOURCE-OFFER.txt`；默认 ad-hoc 签名、未公证 |
| **Node CLI + 内置 MCP** | Windows / macOS / Linux | `cli/`（Node >= 22.5）+ `install-node-cli.ps1` / `install-node-cli.sh` | 提供 `buct-sc` 命令与内置 9 工具 / 3 资源 stdio MCP Server |
| **Python 零依赖 CLI** | Windows / macOS / Linux | `buct_smartclass-0.8.0-py3-none-any.whl` / `uv sync --locked` | Python 3.10+ 零第三方运行时依赖；支持 `sc.cmd` / `./sc` |
| **Agent Skill** | 支持 Agent Skills 的客户端 | `skills/buct-smartclass/` | 通过 CLI 只读查询与导出本地学习成果 |

下载时请核对同名 `.sha256` 或统一 `SHA256SUMS_v0.8.0.txt`。未配置商业代码签名证书的 Windows 构建可能出现 SmartScreen 提示；macOS Apple Silicon 未公证版本的 Gatekeeper 放行步骤见 **[用户指南](docs/user-guide.md)**。

### 桌面端三步上手

1. **下载并启动**：从 Releases 获取对应系统构建，打开后用手机智慧课堂扫码确认；校外直连受限时先在左下角启用内置 **WebVPN**。
2. **课表一键处理**：切换到 **课程表**，选定连堂一次课，直接点击 **连播 / 下载 / PI 总结**；播放时可随时切换 **并排对照** 或 **画中画**。
3. **沉淀进个人知识库**：在 **任务与缓存** 挂上纯音频免缓存通宵队列；在 **知识库** 或五页签工作台核验锚点、导出 4 种格式，或复制 MCP 配置接入外部 AI 助手。

### 从源码运行与构建

```bash
git clone https://github.com/JackWPP/buct-smartclass.git
cd buct-smartclass/desktop
npm ci
npm run build:ui
npm start

# Windows：解包目录 + NSIS 安装包 + Portable EXE + 绿色 ZIP
npm run dist:win

# macOS 13+ arm64：先通过固定校验脚本拉取媒体工具，再构建 DMG / ZIP
npm run dist:mac
```

完整发布流程、签名选项与 CI 验收清单见 **[发布 SOP](docs/releasing.md)**、**[开发指南](docs/development.md)** 与 **[Windows 专项说明](docs/windows-startup.md)**。

### 安装 Python CLI

```bash
# 源码环境：无运行时第三方 Python 依赖
uv sync --locked
uv run --frozen buct-smartclass --version
uv run --frozen buct-smartclass doctor
uv run --frozen buct-smartclass login
uv run --frozen buct-smartclass courses --search "数据结构"

# 从 Release wheel 安装
python -m pip install buct_smartclass-0.8.0-py3-none-any.whl
buct-smartclass --version
```

Windows 也可直接运行 `.\sc.cmd`，macOS / Linux / WSL 运行 `./sc`：

```powershell
.\sc.cmd doctor
.\sc.cmd login
.\sc.cmd courses --search "数据结构"
.\sc.cmd inspect 1
.\sc.cmd download 1 --track VGA
.\sc.cmd study list --json

# 校外：本人交互认证一次，之后全局加 --webvpn
.\sc.cmd webvpn login
.\sc.cmd --webvpn download 1 --track VGA
```

CLI 多段合并需要 PATH 中的 `ffmpeg` / `ffprobe`；单段下载与解析不需要。完整参数、退出码和 JSON 契约见 **[CLI 使用手册](docs/cli.md)**。

## 播放、转写与下载的边界

- **在线播放与纯音频转写不强制整课下载**：本机 Range 代理按需取流，`/stream-audio/` 虚拟音频流仅拉取音轨，普通下载与播放缓存分开管理。
- **多机位与多段去重**：支持课件录屏、教师画面双视角同步与独立导出；二教 C/D 楼 `ResourceMode: 1+0` 重复分段自动去重；多段导出使用 FFmpeg 合并并以 FFprobe 校验时长。
- **可靠续传**：保留 `.part` 文件并按 HTTP Range 恢复；签名 URL 过期后自动重新解析再继续，不伪造完成状态。
- **本地 / 云端转写**：SenseVoice、TinyASR、DeepSeek 或 OpenAI-compatible 后端按配置使用；本地句级与云端块级时间精度明确区分。
- **不支持的资源**：带播放密码 / 答题的录播、纯云端点播（无本地分段）、仅提供 `DownFileUrl` 的资源。站点升级也可能需要同步解析逻辑。

## 隐私与安全

- 不保存智慧课堂账号密码；扫码或显式导入会话。WebVPN 密码与短信验证码只用于本人当次认证，不落盘。
- 桌面会话、WebVPN ticket 与可选 API Key 使用 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密；系统安全存储不可用时拒绝明文落盘（fail-closed）。
- 渲染进程启用 `contextIsolation`、禁用 `nodeIntegration`、CSP 保持 `connect-src 'none'`，校园网与 LLM 请求全部运行在主进程。
- CLI 源码检出使用仓库 `.smartclass/`；wheel 安装使用系统用户数据目录。**不要分享或提交 `session.json`、Cookie、ticket、有效二维码或私有课堂画面。**
- 项目图库与宣传素材全部使用合成课程、矢量示意人物与明确标注的复习示例；CLI / MCP 图来自真实命令与 JSON-RPC 响应，输入均为隔离合成数据。

更多存储路径与安全边界见 **[技术架构](docs/architecture.md)** 与 **[故障排查](docs/troubleshooting.md)**。

## 文档

| 文档 | 内容 |
|---|---|
| **[产品图库](docs/gallery.md)** | 14 张纸墨界面与 CLI/MCP 源图、2 张定制插画与 13 张宣传成品清单 |
| **[分享文案](docs/promo.md)** | v0.8.0 八页小红书完整发布包、朋友圈文案与 README 视觉预览 |
| **[用户指南](docs/user-guide.md)** | 安装、扫码、WebVPN、周课表、双画面、转写与 macOS 放行指南 |
| **[双机绑定](docs/tailscale-pairing.md)** | 校园电脑中转、Tailscale 配对与 P2P 直连诊断 |
| **[AI 视频总结](docs/video-summary.md)** | 纯音频直取、SenseVoice/TinyASR、VideoAgent 抽帧与 PI Agent 讲义 |
| **[CLI 手册](docs/cli.md)** | Node CLI (`buct-sc`)、内置 MCP Server 与 Python CLI 完整参数与 JSON 契约 |
| **[Agent Skill](docs/agent-skill.md)** | 安装、只读学习成果接口与提示词示例 |
| **[技术架构](docs/architecture.md)** | Electron 主进程 / 渲染层、媒体引擎、SQLite、Vault 与安全边界 |
| **[开发指南](docs/development.md)** | 本地开发、单并发测试、UI 编译与跨平台打包 |
| **[发布 SOP](docs/releasing.md)** | 版本同步、媒体资产更新、GitHub Actions 双端构建与签名发布流程 |
| **[AI 代理协作指南](AGENTS.md)** | 仓库索引、安全红线、校验命令与协作规范 |
| **[更新日志](CHANGELOG.md)** | 版本功能、修复与历史验证范围 |

## 许可证与参与

原创代码、文档与 Skill 使用 **MIT + NO CLAUDE License（MITNC-1.0）**，SPDX：`LicenseRef-MITNC-1.0`。它包含主体 / 用途排除，**不是普通 MIT，也不是 OSI 批准的开源许可证**；更准确的描述是源码可得（source-available）。完整条款见 **[LICENSE](LICENSE)** 与 **[许可证说明](docs/license.md)**。

第三方组件保留各自许可，详见 **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)**。提交 Issue、日志或截图前请移除个人信息与凭据；安全漏洞请按 **[SECURITY.md](SECURITY.md)** 私密报告。贡献流程见 **[CONTRIBUTING.md](CONTRIBUTING.md)**。
