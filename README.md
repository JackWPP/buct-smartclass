<div align="center">
  <img src="docs/assets/icon.png" width="84" alt="Classroom Recast 纸墨标识">
  <h1>BUCT 智慧课堂 · Classroom Recast</h1>
  <p><strong>把课堂录播，读成自己的知识。</strong></p>
  <p>周课表连堂聚合 · 纸墨双视角播放 · PI 单次课知识库 · Node CLI + MCP</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-466A0A.svg" alt="License: MITNC-1.0"></a>
    <a href="https://github.com/JackWPP/buct-smartclass/releases/latest"><img src="https://img.shields.io/badge/Release-latest-141513.svg" alt="Latest release"></a>
    <a href="#下载与安装"><img src="https://img.shields.io/badge/Desktop-Windows%20%7C%20macOS-8BC41C.svg" alt="Windows and macOS desktop"></a>
    <a href="cli/"><img src="https://img.shields.io/badge/CLI%20%2B%20MCP-Node%2022%2B%20%7C%20Python%203.10%2B-71736E.svg" alt="Node CLI, MCP Server, and Python CLI"></a>
  </p>
  <p>
    <a href="https://github.com/JackWPP/buct-smartclass/releases/latest"><strong>下载最新版本</strong></a> ·
    <a href="docs/user-guide.md">用户指南</a> ·
    <a href="docs/cli.md">CLI 手册</a> ·
    <a href="docs/gallery.md">产品图库</a> ·
    <a href="docs/agent-skill.md">Agent Skill</a>
  </p>
</div>

![Classroom Recast 纸墨学习工作台：按天课程、极简播放器、AI 导读与本地知识库](docs/assets/promo/readme-banner.jpg)

<div align="center"><sub>真实纸墨界面 + 合成课程与复习内容；不含账号、Cookie、学号、真实姓名或真实人物。</sub></div>

> 独立第三方项目，与北京化工大学、BUCT 智慧课堂平台及其运营方无隶属或官方背书关系。仅用于你有权访问的课程与个人学习。

## 为学生设计的学习工作台

Classroom Recast 不只是下载器。它把**找课、看课、转写、整理、复习和导出**放在同一个纸墨风工作区，减少在视频列表、播放器和笔记软件之间来回切换。

| 学习动作 | 在这里怎么完成 |
|---|---|
| **浏览一天或一周的课程** | 按课程聚合录播，再按日期归组；一天三节课显示为同一组，看清课时、总时长、本地 / 缓存状态 |
| **连续看完一整天** | 从日期组一键连播，或一次加入当天下载、免下载转写与 AI 总结；支持连续播放和断点续播 |
| **整理自己的重点** | 收藏课程或单节录播，添加标签，记录带时间点的笔记与课堂截图；点击笔记即可回到原画面 |
| **把视频变成复习资料** | 本地 TinyASR / SenseVoice 或云端转写，生成 AI 导读、可搜索逐字稿、交互思维导图、自测卡与课程问答 |
| **交给任务队列过夜处理** | 下载、分块缓存、转写、总结与导出统一编排；支持暂停、恢复、失败重试和 `stream-no-cache` 在线分段读取 |

### 五页签 AI 学习工作台

1. **AI 导读**：章节、知识点和术语关联原句 `T…` 与课件关键帧 `F…`，结论可以回跳核验。
2. **笔记与截图**：时间点笔记、源画面截图和课时标签放在同一处，不与临时缓存混淆。
3. **逐字稿**：关键词搜索、句级时间、跟随播放、原句跳转，并可导出 SRT / WebVTT。
4. **思维导图**：可折叠的知识分支与时间节点，支持 Markmap / SVG / PNG 导出。
5. **自测与问答**：显示答案与依据，记录“已掌握 / 再复习”，围绕本讲继续追问。

> AI 输出仅供复习参考。关键公式、数字、术语和结论应核对课堂原文与画面。

## Agent-native 开放知识库（Node CLI + MCP）

学习成果不只留在播放器里。桌面端通过嵌入式 **PI Agent Runtime** 将一次完整课（含连堂多节）的逐字稿、PPT 关键帧、老师板书截图与个人笔记合成结构化知识文档，持久化到本地 SQLite 与可移植 Markdown 知识库；外部 AI Agent 可通过**可安装 Node CLI（`buct-sc`）**、**内置 stdio MCP Server（`buct-sc mcp`）**或 Python CLI 直接访问：

```powershell
# 安装 Node CLI（含终端扫码、课表聚合与内置 MCP Server）
.\scripts\install-node-cli.ps1

# 查看课表聚合与本地知识库（纯 JSON 输出）
buct-sc timetable --json
buct-sc mcp config      # 输出可直接粘贴到 Claude / Codex / OpenCode / Cursor 的 MCP 配置
buct-sc mcp             # 启动标准 stdio MCP Server
```

- **桌面端一键接入**：纸墨界面「知识库」页支持直接预览/检索全部 PI 知识文档（点击跨讲证据直跳精确秒数）、打开本地 Markdown 知识库目录、并一键复制 MCP 配置。
- **隐私与只读边界**：CLI / MCP 查询工具只读已有学习成果，不读取或输出会话 Cookie、WebVPN ticket 或 API Key，不重复调用 ASR / LLM。
- 详细命令与 Python CLI / Agent Skill 用法见 **[CLI 手册](docs/cli.md)** 与 **[Agent Skill 说明](docs/agent-skill.md)**。

## 下载与安装

在 **[最新 Release](https://github.com/JackWPP/buct-smartclass/releases/latest)** 按文件名选择。发布资产以该页面实际清单为准；不要把其他版本的文件名与本机数据目录混用。

| 入口 | 适用系统 | 文件 / 安装方式 | 说明 |
|---|---|---|---|
| **Windows NSIS 安装包** | Windows 10/11 x64 | `BUCT-SmartClass-<version>-win-x64-setup.exe` | 推荐常规安装；可选择安装目录并创建快捷方式 |
| **Windows Portable EXE** | Windows 10/11 x64 | `BUCT-SmartClass-<version>-portable.exe` | 单文件免安装，启动时解包到 TEMP；TEMP 受限时使用绿色 ZIP |
| **macOS Apple Silicon** | macOS 13+ arm64 | `BUCT-SmartClass-<version>-macOS-arm64.dmg` | 由维护者本地构建、验收与分发；默认 ad-hoc 签名、未公证 |
| **Python CLI** | Windows / macOS / Linux | wheel / sdist，或源码 `uv sync --locked` | Python 3.10+；项目 uv 环境固定 Python 3.12 |
| **Agent Skill** | 支持 Agent Skills 的客户端 | `skills/buct-smartclass/` + 安装脚本 | 通过 CLI 读取和导出本地学习成果 |

下载时请同时核对同名 `.sha256`。Windows 是否带可信 Authenticode 签名以 Release 说明为准；未签名版本仍可能显示“未知发布者”。macOS 未公证版本的 Gatekeeper 放行步骤见 **[用户指南](docs/user-guide.md)**。

### 桌面端第一次使用

1. 启动应用，用手机智慧课堂扫码确认；校外或直连受限时先配置 **WebVPN**。
2. 打开一门课程，在右侧日期组选择 **连播 / 下载 / 总结**，一次处理当天的多个课时。
3. 播放时添加收藏、标签、笔记或截图；在学习工作台切换导读、逐字稿、导图和自测。
4. 在 **任务与缓存** 查看统一下载、缓存与夜间批处理状态。
5. 从工作台导出学习包，或用 CLI 将成果整理进自己的知识库。

### 从源码运行与构建

```bash
git clone https://github.com/JackWPP/buct-smartclass.git
cd buct-smartclass/desktop
npm ci
npm start

# Windows：解包目录 + NSIS 安装包 + Portable EXE + 绿色 ZIP
npm run dist:win

# macOS 13+ arm64：先下载并校验固定版本媒体工具，再构建 DMG / ZIP
npm run dist:mac
```

Windows 完整发布验收使用 `npm run release:win`。签名、公证、TEMP 要求和各平台实际验收边界见 **[开发与发布指南](docs/development.md)** 与 **[Windows 专项说明](docs/windows-startup.md)**。

### 安装 CLI

```bash
# 源码环境：无运行时第三方 Python 依赖
uv sync --locked
uv run --frozen buct-smartclass --version
uv run --frozen buct-smartclass doctor
uv run --frozen buct-smartclass login
uv run --frozen buct-smartclass courses --search "数据结构"

# 从 Release wheel 安装（替换为实际版本号）
python -m pip install buct_smartclass-<version>-py3-none-any.whl
buct-smartclass --version
```

Windows 也可使用 `sc.cmd`，macOS / Linux / WSL 使用 `./sc`。常用命令：

```powershell
.\sc.cmd doctor
.\sc.cmd whoami
.\sc.cmd login
.\sc.cmd courses --search "数据结构"
.\sc.cmd inspect 1
.\sc.cmd download 1 --track VGA
.\sc.cmd download 1 --dry-run
.\sc.cmd favorites add 1
.\sc.cmd history

# 校外：本人交互认证一次，之后全局加 --webvpn
.\sc.cmd webvpn login
.\sc.cmd --webvpn download 1 --track VGA
```

CLI 多段合并需要 PATH 中的 `ffmpeg` / `ffprobe`；单段下载与解析不需要。完整参数、退出码和 Agent JSON 契约见 **[CLI 使用手册](docs/cli.md)**。

## 播放、转写与下载的边界

- **在线播放不强制完整下载**：本机 Range 代理按需取流；可选边播边存，普通下载与播放缓存分开管理。
- **多机位与多段**：主画面、课件录屏优先或全部机位；多段导出使用 FFmpeg 合并并以 FFprobe 校验时长。
- **可靠续传**：保留 `.part`，使用 HTTP Range 恢复；签名 URL 过期后重新解析再继续，不伪造完成状态。
- **本地 / 云端转写**：TinyASR、SenseVoice、DeepSeek 或 OpenAI-compatible 后端按配置使用；本地句级与云端块级时间精度明确区分。
- **不支持的资源**：带播放密码 / 答题的录播、纯云端点播（无本地分段）、仅提供 `DownFileUrl` 的资源。站点升级也可能需要同步解析逻辑。

## 隐私与安全

- 不保存智慧课堂账号密码；扫码或显式导入会话。WebVPN 密码和短信验证码只用于本人当次认证，不落盘。
- 桌面会话、WebVPN ticket 与可选 API Key 使用 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密；系统安全存储不可用时拒绝明文落盘。
- 渲染进程启用 `contextIsolation`、禁用 `nodeIntegration`，站点与 LLM 请求只发生在主进程。
- CLI 源码检出使用仓库 `.smartclass/`；wheel 安装使用系统用户数据目录。**不要分享或提交 `session.json`、Cookie、ticket、有效二维码或私有课堂画面。**
- 当前图库和宣传图全部使用合成课程、矢量示意人物与明确标注的复习示例；CLI 图来自真实 `study list/export` 命令，但输入仍是合成课程。

更多存储路径和安全边界见 **[技术架构](docs/architecture.md)** 与 **[故障排查](docs/troubleshooting.md)**。

## 文档

| 文档 | 内容 |
|---|---|
| **[产品图库](docs/gallery.md)** | 纸墨课程库、播放器、五页签工作台、任务与 CLI 源图 |
| **[用户指南](docs/user-guide.md)** | 安装、扫码、WebVPN、课程组织、播放、下载与数据位置 |
| **[CLI 手册](docs/cli.md)** | 命令、选轨、续传、诊断、学习成果接口与限制 |
| **[Agent Skill](docs/agent-skill.md)** | 安装、只读学习成果接口与提示词示例 |
| **[技术架构](docs/architecture.md)** | Electron 主进程 / 渲染层、媒体引擎、SQLite、CLI 与安全边界 |
| **[开发与发布](docs/development.md)** | 环境、测试、打包、签名和发布验收 |
| **[分享文案](docs/promo.md)** | 六页小红书与朋友圈配图对应文案 |
| **[更新日志](CHANGELOG.md)** | 版本功能、修复与历史验证范围 |

## 许可证与参与

原创代码、文档与 Skill 使用 **MIT + NO CLAUDE License（MITNC-1.0）**，SPDX：`LicenseRef-MITNC-1.0`。它包含主体 / 用途排除，**不是普通 MIT，也不是 OSI 批准的开源许可证**；更准确的描述是源码可得（source-available）。完整条款见 **[LICENSE](LICENSE)** 与 **[许可证说明](docs/license.md)**。

第三方组件保留各自许可，详见 **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)**。提交 Issue、日志或截图前请移除个人信息与凭据；安全漏洞请按 **[SECURITY.md](SECURITY.md)** 私密报告。贡献流程见 **[CONTRIBUTING.md](CONTRIBUTING.md)**。
