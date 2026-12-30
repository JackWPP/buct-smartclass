# BUCT 智慧课堂 Agent Skill 使用说明

新增 Node Agent CLI：Node 22.5+ 可用 `npm install -g ./cli`（因为 MCP 与本地 SQLite 查询依赖内置 `node:sqlite`），随后执行 `buct-sc --help`；也可运行 `scripts/install-node-cli.ps1` 或 `.sh`。`buct-sc courses --json`、`buct-sc study list` 和 `buct-sc doctor --json` 支持独立调用，`buct-sc mcp` 启动 stdio MCP，`buct-sc mcp config` 输出宿主配置。配置位于 `~/.buct-smartclass/config.json`（`BUCT_SC_CONFIG` 可覆盖），`vpn config` 可设置 direct/auto/WebVPN、校园 DNS、代理及数据目录。详细命令见 `docs/cli.md`。

[← 返回文档中心](README.md)

本仓库提供了可移植的 Agent Skill：`skills/buct-smartclass/`。它把命令行工具（Windows `sc.cmd`，macOS/Linux/WSL `./sc` 或 `uv run --frozen buct-smartclass`）的完整能力——网络诊断、直连 DNS 绕过、WebVPN 认证、扫码登录、检索课程、解析录播轨道、跳过已完成/断点续传下载、多段合并与校验——整理成一份 AI Agent 和人类都能照着执行的说明，并附带几个很小的 PowerShell 助手脚本。

Skill 不复制核心逻辑：所有网络请求、会话、下载、合并、校验仍然由 `smartclass.py` 完成；源码检出时会话与产物保存在仓库的 `.smartclass/` 与 `downloads/`（或 `--out` 指定的目录），通过 wheel 安装时改用系统用户数据目录。安装 Skill 只是把说明文件放到 Agent 能发现的位置，不会改动系统其它部分。

## 目录结构

```text
skills/buct-smartclass/
├── SKILL.md                       # 入口：何时使用、前置条件、端到端流程、错误处理、汇报格式
├── references/
│   ├── cli-reference.md           # 下载子命令/参数、退出码、JSON 字段、产物结构、接口速查
│   └── study-api.md               # 本地学习成果 list/show/export 的稳定 JSON 与附件契约
└── scripts/
    ├── _common.ps1                # 公共函数：定位仓库根目录
    ├── start-login.ps1            # 后台启动 `sc.cmd login`，写日志并返回二维码路径
    ├── diagnose.ps1               # 调用 `sc.cmd doctor` 输出 DNS/代理/WebVPN 诊断
    └── verify-download.ps1        # 只读核对产物（大小、ffprobe 时长、.part/.merging 残留）
scripts/install-skill.ps1          # 把 skill 复制或联接安装到用户技能目录
docs/agent-skill.md                # 本文档
```

## 本地安装

要求：Windows + PowerShell 7（`pwsh`）或 Windows PowerShell 5.1；在仓库根目录执行。安装器只写入你指定的技能目录（默认 `%USERPROFILE%\.agents\skills`）。macOS/Linux 可直接使用 `./sc` 或 `uv run --frozen buct-smartclass` 执行同样的 CLI 工作流，但本节的 PowerShell 安装/助手脚本需要 `pwsh` 7。

CLI 启动器优先级：`BUCT_SMARTCLASS_PYTHON` > `uv`（存在 `uv` 与 `pyproject.toml` 时自动 `uv run --project ... --frozen`）> `python3`/`python`；Windows `sc.cmd` 行为不变。

```powershell
Set-Location .\buct-smartclass

# 1) 先预览将要发生什么（不会改动任何文件）
pwsh -File .\scripts\install-skill.ps1 -WhatIf

# 2) 复制安装到 %USERPROFILE%\.agents\skills\buct-smartclass
pwsh -File .\scripts\install-skill.ps1

# 3) 再跑一次确认幂等（应显示 Up to date）
pwsh -File .\scripts\install-skill.ps1
```

使用 Windows PowerShell 5.1 时把命令换成：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-skill.ps1
```

常用变体：

| 命令 | 作用 |
|---|---|
| `pwsh -File .\scripts\install-skill.ps1 -TargetRoot D:\my-skills` | 安装到自定义技能根目录（最终路径为 `D:\my-skills\buct-smartclass`） |
| `pwsh -File .\scripts\install-skill.ps1 -Link` | 不复制，创建目录联接（junction）：仓库内修改立即生效 |
| `pwsh -File .\scripts\install-skill.ps1 -Force` | 允许替换不是由本脚本安装的同名目录（默认会拒绝并返回非零） |
| `pwsh -File .\scripts\install-skill.ps1 -WhatIf` | 只预览，不做任何改动（可与上面参数组合） |

安装器行为：

- **复制模式（默认）**：把 `skills\buct-smartclass` 的全部文件复制到目标目录，并额外写入两个生成文件：
  - `project-root.txt`：本仓库根目录的绝对路径。安装到用户目录后，skill 自带的 `start-login.ps1` / `verify-download.ps1` 靠它找到 `smartclass.py` 与 `sc.cmd`。
  - `.skill-install.json`：归属标记（源路径、指纹、安装时间），用于判断目标目录是否由本脚本管理。
- **幂等**：源文件与目标内容、指针都一致时只打印 `Up to date`，不改动任何文件，退出码 0。
- **更新/修复**：源 skill 有更新、安装目录内容被改动，或 `project-root.txt` 丢失/过期时，重新运行安装器会整体替换目标并列出 `+ / ~ / -` 变更。
- **安全**：目标已存在且没有归属标记（不是本脚本安装的）时，默认拒绝覆盖并退出 1，不会静默覆盖无关的同名 skill；确认无误后加 `-Force`。
- **目录联接**：`-Link` 在目标位置创建指向仓库 `skills\buct-smartclass` 的目录联接，不写指针/归属文件；之后可随时切回复制模式（默认参数）或再次切换为联接。
- **反馈**：安装器会打印目标路径、当前模式以及新增/修改/删除的文件清单。

安装后的验证：

```powershell
Get-ChildItem "$env:USERPROFILE\.agents\skills\buct-smartclass" -Recurse | Select-Object FullName
Get-Content "$env:USERPROFILE\.agents\skills\buct-smartclass\project-root.txt"
```

**发现时机**：DSH 会从 `~/.agents/skills/<name>/SKILL.md` 发现用户技能；安装后新开一个会话（或重载技能目录）即可在可用技能列表里看到 `buct-smartclass`。其它 Agent 宿主可把 `SKILL.md` 作为普通说明文件读取，或按其自身的 skill 目录约定安装（用 `-TargetRoot` 指过去）。

**不安装也可以使用**：在仓库内工作时，直接让 Agent 阅读 `skills/buct-smartclass/SKILL.md` 即可；仓库内布局下脚本会自动定位仓库根。

**移动仓库之后**：复制安装的 `project-root.txt` 会过期，重跑一次安装器刷新即可；也可以临时设置环境变量 `BUCT_SMARTCLASS_HOME=<新仓库根>`。`-Link` 安装的联接指向旧路径时同样重跑安装器。

**卸载**：删除 `%USERPROFILE%\.agents\skills\buct-smartclass` 即可（联接模式只删链接本身，不要删到仓库源目录；PowerShell 中可用 `cmd /c rmdir "<路径>"` 删除联接）。卸载不影响仓库文件和已下载的录播。

## 示例提示词

安装后可以直接用自然语言让 Agent 使用这个 skill，例如：

- “用 buct-smartclass 帮我看看《概率论》最近有哪些录播，列出最近 5 条，先别下载。”
- “把这学期《线性代数》最新的一节课下载下来，默认主画面就行，放到 `D:\BUCT`。”
- “把《高级财务管理》那节 3 分 21 秒的录播用课件录屏（VGA）下载下来。”
- “把这节公开课的所有机位都下载下来（`all`），并告诉我每个文件多大、在哪。”
- “我上次下载中断了，帮我把那节《概率论》续传完，并核对文件大小和时长。”
- “帮我查一下为什么 `sc.cmd download 1` 报‘找不到 ffmpeg’，修好后继续把那节课下完。”
- “用 buct-smartclass 看看我现在登录的是谁；如果没登录就发二维码给我扫。”

提示词里最好包含**课程名/教师/时间**等能唯一确定录播的线索；如果 Agent 不知道该仓库在哪，可在提示词里写明仓库根目录（如 `D:\code\buct-smartclass`）。当同名录播有多个时，Agent 会列出候选让你选序号。

## Agent 如何使用（端到端）

Agent 加载 `buct-smartclass` skill 后，会按 `SKILL.md` 的顺序自动执行，只在**扫码确认**或**用户本人 WebVPN 认证**时暂停，其余步骤（检索、解析、下载、校验、汇报）连续完成：

1. **定位仓库根目录**：仓库内使用 = skill 目录上两级；安装副本则读取 `project-root.txt`；或使用环境变量 `BUCT_SMARTCLASS_HOME`。skill 自带脚本会自动按此顺序查找。
2. **确认登录/网络**：先 `.\sc.cmd whoami`；若遇到 DNS/连接失败、Clash 伪 IP 或用户说明在校外，运行 `.\sc.cmd doctor` / `scripts\diagnose.ps1`。直连 DNS 会默认绕过 Clash 伪 IP，校外则让用户本人在终端运行一次 `.\sc.cmd webvpn login`，之后 Agent 在所有命令前加全局 `--webvpn`。成功则继续；若提示“尚未登录/会话无效或已过期”，进入扫码步骤。
3. **扫码登录（需要人工确认）**：Agent 启动 `login`（前台 `--timeout 600`，或用 `scripts/start-login.ps1 -TimeoutSec 600` 后台启动；WebVPN 模式加 `-WebVpn` / 全局 `--webvpn`），把 `.smartclass/login_qr.png` 的路径或图片交给你，由你用手机端扫码并在手机上确认。二维码约每 80 秒自动刷新；Agent 轮询日志直到“登录成功”，再运行 `whoami` 复核后继续。**Agent 不会向你索要账号、密码、短信验证码、Cookie、WebVPN ticket 或 `session.json` 内容。**
4. **找课程**：`courses --search "<关键词>" --limit 20`。结果带 `[序号]`、时间、时长、标题、教师、NewID；同名的多节会请你确认序号。
5. **解析并选轨**：`inspect <序号>` 或 `inspect <NewID>`。Agent 会汇报分段数、各轨道大小与预计总大小，你需要时可选：
   - 默认 `auto`（主画面 `Video1`，多段自动合并）；
   - `VGA`（课件录屏优先，没有 VGA 的段回退 `Video1`）；
   - `all`（全部机位/录屏，不合并；体积最大，需确认磁盘空间）。
6. **下载**：`download <序号> [--track ...] [--out <目录>] [--quiet]`。规划阶段即显示本次所需字节并检查磁盘空间；下载可能持续数分钟到数十分钟，Agent 用长时或后台方式运行，结束时以退出码 0 与 `[产物] <绝对路径>` 为准。网络中断时保留 `.part`，重跑同一命令即可续传；已完成且大小匹配的文件/成片默认跳过，`--force` 才强制重下；HTTP 403 会快速失败，重跑刷新签名链接后继续。
7. **校验**：Agent 运行 `scripts/verify-download.ps1 -Path "<产物或录播目录>"` 只读核对：最终 MP4、大小、ffprobe 时长、`video.json` 以及是否有 `.part`/`.merging` 残留；文件不完整时退出码为 2。
8. **汇报**：给出标题、轨道、产物绝对路径、大小（字节数与可读单位）、时长，以及续传/重编码/回退轨道等备注；失败时给出失败步骤、原始错误摘要和可重试命令。

一次典型的命令序列（在仓库根目录执行）：

```powershell
.\sc.cmd whoami
# 只有未登录时才需要：
pwsh -File .\skills\buct-smartclass\scripts\start-login.ps1 -TimeoutSec 600
# ↑ 把输出里 qr= 指向的 PNG 交给用户扫码；轮询 .smartclass\agent-login.log 直到 "登录成功"，然后：
.\sc.cmd whoami

.\sc.cmd courses --search "概率论" --limit 20
.\sc.cmd inspect 1
.\sc.cmd download 1 --out D:\BUCT --dry-run     # 可选：先看计划与体积
.\sc.cmd download 1 --out D:\BUCT
pwsh -File .\skills\buct-smartclass\scripts\verify-download.ps1 -Path "D:\BUCT\<录播目录或产物MP4>"
```

关键约定（详见 `SKILL.md` 与 `references/cli-reference.md`）：

- **会话与隐私**：`.smartclass/session.json` 是登录凭据，Agent 不打印、不复制、不提交、不手工编辑；只有你明确要求退出/清理时才删除。`.smartclass/`、`downloads/`、`artifacts/` 已在 `.gitignore` 中。
- **跳过已完成与断点续传**：下载中的文件是 `*.part`，重跑同一条命令会用 HTTP `Range` 续传；不要删改 `.part` 或手工拼接分段。已完成且大小匹配的段文件/成片（以及时长校验正常的多段合并成片）默认直接跳过复用；传 `--force` 才会强制重新下载。
- **支持的轨道**：`auto`/`Video1`、`VGA`、`Video2`、`Video3`、`all` 或逗号优先级列表；`all` 与 `--no-merge` 不会合并。
- **网络与校外访问**：默认直接查询校园 DNS `202.4.130.101` 并绕过 `HTTP(S)_PROXY`，可对抗 Clash 伪 IP；`doctor --json` 可解析诊断结果。校外先由用户本人 `webvpn login`，之后命令加 `--webvpn`；Agent 不代输密码/短信验证码。
- **不支持的情况**：播放密码/答题类录播、纯云端点播（无本地分段）、只提供 `DownFileUrl` 单文件的资源。CLI 会明确报错，Agent 会如实汇报，不会伪造产物。
- **常见故障**：会话过期 → 重新 `login` 后重试；缺 `ffmpeg`/合并失败 → 安装 ffmpeg 或加 `--reencode` 重跑（分段保留在 `parts\`）；时长校验偏差超过 `max(10 秒, 3%)` → 以退出码 2 失败，不当作成功。

## 本地学习成果接口

除下载工作流外，其他 Agent 可以通过 `study` 复用桌面端已经生成的转写、总结、带图笔记和复习导出，无需登录、ASR、LLM 或 API Key。这是本地 CLI/Skill 接口，不是 MCP server，也不引入新的智能体框架。

```powershell
.\sc.cmd study list --data-dir "<桌面 userData/data>"
.\sc.cmd study show "<NewID>" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format markdown --output "D:\review\lesson.md" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format obsidian --output "D:\vault\lesson.md" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format zip --output "D:\review\lesson.zip" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format json --output "D:\review\lesson.json" --data-dir "<桌面 userData/data>"
```

也可直接运行 `node scripts/study-cli.mjs ...`。Node 脚本要求显式 `--data-dir` 或 `BUCT_APP_DATA_DIR`，目录直接对应 `ContentRepository` 的 `userData/data`；`sc study` 在未指定时只回退到已存在的桌面常用数据目录。实际 `SummaryService.cachePath` 为 `<data-dir>/summaries.json`，证据图位于 `<data-dir>/summary-work/`，截图位于 `<data-dir>/screenshots/`。

成功 stdout 始终是单一 JSON，`schemaVersion` 当前为 `1`；错误 JSON 写 stderr。`list` 返回课程元数据和转写片段、笔记、截图、证据图数量；`show` 返回完整原文、时间戳、章节、证据、自测以及 notes/screenshots。Agent 可据此继续比较课程、整理复习计划或练习，并保留证据编号、核对 `limitations`。导出使用桌面 `writeStudyExport`：Markdown/Obsidian 附相对图片资源目录，ZIP 含结构化文档、字幕和真实图片附件，JSON 供其他工具继续处理。

接口不读取或解密会话和 API Key，不生成摘要，不输出缓存索引中的原始媒体 URL 或截图本机路径。`list/show` 只读且关闭仓储；只有 `export` 写目标文件与 Markdown 附件。完整 schema、时间单位、错误码和目录布局见 `skills/buct-smartclass/references/study-api.md`。

## 助手脚本说明

这些脚本都只调用仓库 CLI / `ffprobe`，不实现下载逻辑；它们按以下顺序定位仓库根：`-ProjectRoot` → 环境变量 `BUCT_SMARTCLASS_HOME` → skill 目录内 `project-root.txt` → skill 目录上两级（仓库内布局）→ 联接目标 → 当前目录逐级向上。没有内置任何作者本机绝对路径。

```powershell
# 后台登录：立即返回 pid、日志路径与二维码路径；随后轮询日志或运行 whoami
pwsh -File .\skills\buct-smartclass\scripts\start-login.ps1 -TimeoutSec 600
pwsh -File .\skills\buct-smartclass\scripts\start-login.ps1 -Force      # 强制换号/重新扫码
pwsh -File .\skills\buct-smartclass\scripts\start-login.ps1 -WebVpn     # WebVPN 模式的后台扫码登录

# 网络诊断（DNS/代理/WebVPN/会话/FFmpeg/磁盘）
pwsh -File .\skills\buct-smartclass\scripts\diagnose.ps1 -Json

# 只读校验：可传最终 MP4、录播目录，或包含多个录播目录的输出根
pwsh -File .\skills\buct-smartclass\scripts\verify-download.ps1 -Path "D:\BUCT\<录播目录>"
# 退出码：0 完整；2 缺产物或有 .part/.merging 残留；1 路径不存在
```

## 安全与清理

- 不要提交 `.smartclass/`、`downloads/`、`artifacts/`（仓库 `.gitignore` 已忽略）。
- `session.json` 等同于网页登录态：不分享、不粘贴到聊天或日志。二维码过期即无效。
- 清理：删除仓库下的 `.smartclass` 会退出本地登录并清掉缓存；删除 `downloads` 会移除已下载文件；两者互不影响。`artifacts/` 里是实测/测试产物，可随时删除。
- 安装器只写目标技能目录（默认用户目录下的 `.agents\skills\buct-smartclass`），不改系统设置、不安装 Python 包、不联网。

## 配套 Electron 桌面客户端

仓库同时提供一个面向普通用户的 Electron 桌面客户端，入口：

- macOS 13+ Apple Silicon（v0.6.0）：在本地执行 `cd desktop && npm ci && npm run dist:mac` 生成 `BUCT-SmartClass-0.6.0-macOS-arm64.dmg`（或 `.zip`），安装 `BUCT SmartClass.app`。默认 ad-hoc 签名、未公证，首次打开按 Gatekeeper 指引放行（13/14 右键“打开”；15+“系统设置 → 隐私与安全性 → 仍要打开”）；签名/公证由维护者本地配置。
- Windows：完整解压当前 Release 的 `-win-x64.zip`，直接运行根目录 `BUCT-SmartClass.exe`，无需安装。仓库内可运行 `sc-gui.cmd`（解包版 → 绿色目录 → 旧 portable → 开发版）。
- 重新构建：macOS 执行 `cd desktop && npm ci && npm run dist:mac`（会先下载并校验固定版本的 arm64 FFmpeg/FFprobe 9.1）；Windows 执行 `cd desktop && npm install && npm run dist`（本机 npm 若禁止安装脚本，需要先运行 `node node_modules/electron/install.js` 下载 Electron 二进制）。当前开发版默认提供 Windows 绿色 EXE/ZIP。

桌面客户端与 CLI 的关系：

- **共享同一套站点协议与下载规则**，但桌面端用 Node.js 独立实现（`desktop/src/core.js`、`desktop/src/webvpn.js`、`desktop/src/download-manager.js`），不要求终端用户安装 Python；CLI 仍由 `smartclass.py` + `buct_net.py` 提供。
- 桌面端首次打开进入扫码页，也可点击“导入会话”选择本 CLI 登录后的 `.smartclass/session.json`。桌面端自己的会话用 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密后写入其 `userData/data/session.bin`（Windows portable 使用独立的系统 `userData`、绿色版为 `userdata\data`，macOS 为 `~/Library/Application Support/BUCT SmartClass/data`），与 CLI 会话相互独立；安全存储不可用时拒绝保存，需先解锁系统安全存储；两边过期后都只需重新扫码。
- 桌面端支持课程搜索、**我的收藏**、录播详情滑出面板、三档下载内容选择、下载队列、暂停/继续、完成记录、播放与打开文件夹。下载任务和收藏保存在 Electron `userData/data/` 下的 `downloads.json` 与 `favorites.json`，不会进入 Git。
- Agent 自动执行时仍推荐使用本 Skill 的 CLI 流程（输出可解析、状态在 `.smartclass/`）；只有用户明确希望使用图形界面时才启动 `sc-gui.cmd`，桌面端故障与 CLI 排障互不影响。
- 桌面端与 CLI 均支持直连 DNS 绕过和全量 WebVPN：桌面端从顶部 **WebVPN** 弹窗完成统一身份认证（含短信二次认证）或导入 ticket，认证成功后扫码/列表/解析/下载全部透传；凭据独立保存在 `webvpn.bin`（CLI 为 `.smartclass/webvpn.json`），两边互不共享。
