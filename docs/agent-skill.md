# Agent Skill 与 MCP 集成说明

[← 返回文档中心](README.md)

BUCT SmartClass v0.7.0 为 AI Agent 提供两条互补的接入路径，无需复制核心逻辑：

1. **内置 stdio MCP Server + Node CLI（`buct-sc`，Node >= 22.5）**：面向支持 MCP 的 AI 宿主（Cursor、Windsurf、Claude Desktop 等兼容客户端；注意本项目许可证为 [MITNC-1.0](license.md)），原生暴露课程、课表、转写检索、一次课学习文档、笔记、标签与 4 格式导出。
2. **可移植 Agent Skill（`skills/buct-smartclass/`）**：把 Python CLI（`sc.cmd` / `./sc` / `uv run --frozen buct-smartclass`）的网络诊断、WebVPN 认证、扫码登录、检索、解析、断点续传下载、多段合并校验与 `sc study` 封装为规范工作流与跨平台助手脚本（Windows `.ps1` 与 macOS/Linux POSIX `.sh`）。

## 1. 通过内置 MCP Server 接入（推荐读取与复习）

安装独立 Node 包（依赖内置 `node:sqlite`，需 **Node.js >= 22.5**）：

```bash
npm install -g ./cli
# 或使用安装脚本：pwsh -File scripts/install-node-cli.ps1  /  sh scripts/install-node-cli.sh

buct-sc doctor --json
buct-sc mcp config      # 输出 mcpServers 配置片段
buct-sc mcp             # 启动 JSON-RPC 2.0 stdio MCP 服务
```

配置位于 `~/.buct-smartclass/config.json`（`BUCT_SC_CONFIG` 可覆盖），自动探测桌面端 `userData/data` 与 `vault/`。MCP 暴露 **9 个工具**（`smartclass_doctor`、`smartclass_list_courses`、`smartclass_get_timetable`、`smartclass_get_session`、`smartclass_search_transcripts`、`smartclass_get_study_doc`、`smartclass_list_notes`、`smartclass_export_study`、`smartclass_manage_tags`）与 **3 个只读资源**（`smartclass://courses`、`smartclass://notes`、`smartclass://vault`）。

- **安全边界**：MCP 不返回 Cookie、WebVPN ticket、API Key、签名 URL 查询参数或截图本机路径；完整工具参数见 [CLI 与 MCP 使用手册](cli.md)。

## 2. Agent Skill 目录结构与本地安装

```text
skills/buct-smartclass/
├── SKILL.md                       # 入口规范：触发条件、端到端流程、错误表、汇报格式
├── references/
│   ├── cli-reference.md           # 下载命令/参数、退出码、JSON 字段与接口速查
│   └── study-api.md               # 本地学习成果 list/show/export 的 JSON 与导出契约
└── scripts/
    ├── _common.{ps1,sh}           # 公共定位逻辑（支持仓库内、project-root.txt、软链与环境变量）
    ├── start-login.{ps1,sh}       # 后台启动扫码登录，立即返回 PID、日志与二维码路径
    ├── diagnose.{ps1,sh}          # 调用 doctor 输出 DNS/代理/WebVPN/FFmpeg 诊断
    └── verify-download.{ps1,sh}   # 只读核对产物大小、ffprobe 时长与 .part/.merging 残留
scripts/install-skill.{ps1,sh}     # 复制或联接/软链安装到用户技能目录
```

### Windows 安装（PowerShell 7 `pwsh` 或 5.1）

```powershell
# 1) 预览变更（不改文件）
pwsh -File .\scripts\install-skill.ps1 -WhatIf

# 2) 默认复制安装到 %USERPROFILE%\.agents\skills\buct-smartclass
pwsh -File .\scripts\install-skill.ps1

# Windows PowerShell 5.1：
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-skill.ps1
```

| 参数 | 作用 |
| --- | --- |
| `-TargetRoot <目录>` | 安装到自定义技能根目录（最终路径 `<目录>\buct-smartclass`） |
| `-Link` | 创建目录联接（junction），仓库内修改立即生效 |
| `-Force` | 允许替换非本脚本管理的同名目录（默认拒绝覆盖并返回非零） |
| `-WhatIf` | 只预览，不做任何写入 |

- **幂等与归属保护**：复制模式写入 `project-root.txt`（定位仓库根）与 `.skill-install.json`（归属指纹）。内容一致时打印 `Up to date`；仓库移动后重跑安装器即可刷新，或临时设 `BUCT_SMARTCLASS_HOME=<仓库根>`。
- **卸载**：删除目标技能目录即可（联接模式请用 `cmd /c rmdir "<路径>"`，避免误删源目录）。

### macOS / Linux 安装（POSIX `sh`）

无需安装 `pwsh` 7；直接运行 `scripts/install-skill.sh` 并使用 `skills/buct-smartclass/scripts/*.sh` 助手：

```sh
# 预览变更（不改文件）
sh ./scripts/install-skill.sh --dry-run

# 默认复制安装到 ~/.codex/skills/buct-smartclass
sh ./scripts/install-skill.sh

# 客户端预设与软链模式
sh ./scripts/install-skill.sh --client claude --mode symlink
sh ./scripts/install-skill.sh --client cursor --mode copy
sh ./scripts/install-skill.sh --target /path/to/buct-smartclass --force
```

| 参数 | 作用 |
| --- | --- |
| `--target <目录>` | 目标技能目录（默认 `~/.codex/skills/buct-smartclass`） |
| `--client codex\|claude\|cursor` | 使用对应客户端技能目录预设 |
| `--mode copy\|symlink` | 复制（写入 `project-root.txt` 与 `.skill-install.json`）或软链（不写回仓库源目录） |
| `--force` | 允许替换非本脚本管理的同名目录、文件或指向其他路径的软链 |
| `--dry-run` | 只预览，不做任何写入 |

## 3. Agent 端到端下载与复习工作流

Agent 按 `SKILL.md` 顺序执行，只在**扫码确认**或**用户本人 WebVPN 认证**时暂停：

1. **网络诊断与登录检查**：先执行 `sc.cmd whoami`（macOS/Linux `./sc whoami`）；遇 Clash 伪 IP、DNS 失败或校外访问时运行 `doctor --json`（或 `scripts/diagnose.ps1 -Json` / `scripts/diagnose.sh --json`）。直连默认绕过 `198.18.0.0/15` 伪 IP；校外先由用户本人在终端执行一次 `webvpn login`，后续命令加全局 `--webvpn`。
2. **扫码登录（人工确认）**：前台 `login --timeout 600` 或后台 `pwsh -File skills\buct-smartclass\scripts\start-login.ps1 -TimeoutSec 600` / `sh skills/buct-smartclass/scripts/start-login.sh --timeout 600`（WebVPN 模式加 `-WebVpn` / `--webvpn`）。Agent 把 `.smartclass/login_qr.png` 交给用户扫码确认，轮询日志直到登录成功并用 `whoami` 复核。
3. **课程检索与解析**：`courses --search "<关键词>" --limit 20` 找课 → `inspect <序号|NewID>` 确认分段数（已自动去重二教 C/D 栋 `ResourceMode: 1+0` 重复分段）、轨道（`auto` / `VGA` / `all`）与总大小。
4. **下载与续传**：`download <序号|NewID> [--track ...] [--out <目录>] [--quiet]`。自动检查磁盘空间、跳过已完成且校验通过的文件、保留 `.part` 断点续传；HTTP 403 立即报签名过期，重跑刷新链接即可继续。
5. **只读校验与汇报**：运行 `pwsh -File skills\buct-smartclass\scripts\verify-download.ps1 -Path "<目录或 MP4>"` 或 `sh skills/buct-smartclass/scripts/verify-download.sh "<目录或 MP4>"` 核对大小、ffprobe 时长与残留文件（退出码 `0` 完整、`2` 缺产物或有残留、`1` 路径不存在），再向用户汇报绝对路径、大小、时长与轨道。

### 本地学习成果复用（`sc study` / `buct-sc study`）

当桌面端已生成单节或“一次课”转写、多模态 `knowledge_docs`、个人笔记或截图时，Agent 可零成本直接读取与导出（无需登录、ASR 或 LLM API Key）：

```powershell
.\sc.cmd study list --data-dir "<桌面 userData/data>"
.\sc.cmd study show "<NewID>" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format markdown --output "D:\review\lesson.md" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format obsidian --output "D:\vault\lesson.md" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format zip --output "D:\review\lesson.zip" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format json --output "D:\review\lesson.json" --data-dir "<桌面 userData/data>"
```

- `markdown` 自动拷贝关联配图；`obsidian` 生成 YAML frontmatter 与 Callouts；`zip` 打包 `index.md`、`obsidian.md`、`mindmap.md`、逐节 `.vtt`/`.srt` 与图片；`json` 输出完整结构化数据。
- stdout 严格为单一 JSON（`schemaVersion: 1`），错误写 stderr；不解密会话/API Key，不暴露媒体签名 URL 或截图本机路径。

## 4. 示例提示词

- “用 buct-smartclass 查一下这周《概率论》课表和最近录播，先列出候选别下载。”
- “把《线性代数》最新一节课按课件录屏（`VGA`）下载到 `D:\BUCT` 并核对时长。”
- “检索我本地知识库里关于‘留置权’的讲义和逐字稿时间戳，然后导出为 Obsidian 笔记。”
- “上次下载中断了，帮我续传完并校验有没有 `.part` 残留。”

## 5. 安全、隐私与配套桌面端

- **绝不索要或泄漏凭据**：Agent 不向用户索要密码、短信验证码、Cookie、WebVPN ticket 或 API Key，不读取、打印、粘贴或提交 `.smartclass/session.json`、`.smartclass/webvpn.json` 或桌面端 `session.bin` / `webvpn.bin` / `summary-key*.bin`。
- **桌面端协同**：v0.7.0 桌面端通过 GitHub Releases 自动发布 Windows x64（安装版/便携版/绿色 ZIP）与 macOS arm64（DMG/ZIP），在仓库内也可用 `sc-gui.cmd` 启动。桌面端与 CLI 会话独立加密存储（DPAPI / Keychain），支持单向导入 CLI `session.json`；Node CLI (`buct-sc`) 与 MCP 会自动读取桌面端 `userData/data/content.db` 与 `vault/`。
