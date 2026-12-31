---
name: buct-smartclass
description: "使用 BUCT 智慧课堂 CLI（buct-sc Node CLI/MCP、sc.cmd / ./sc / uv run --frozen buct-smartclass）完成网络诊断、WebVPN 认证、扫码登录、课表与课程检索、录播解析、断点续传/跳过已完成文件与多段合并校验，并通过内置 MCP 或 study 命令以纯 JSON 检索、读取和导出桌面端已生成的转写、一次课知识库、带图笔记与 4 格式学习包。当用户要查看或下载 buct.smartclass.cn 录播、查课表、复用本地知识库、在校外经 WebVPN 访问，或排查 DNS/代理、登录、下载、合并问题时使用。"
---

# BUCT 智慧课堂工作流（Agent Skill & MCP）

将 BUCT 智慧课堂（`buct.smartclass.cn`）的 CLI 与本地知识库能力串成标准自动化工作流：
**（可选）doctor 诊断 → whoami →（需要时）扫码登录 / WebVPN 认证 → 课表/课程检索 → inspect 解析 → download 下载合并 → 校验 → 汇报**，或直接通过 **内置 MCP / `study` 命令** 复用桌面端已有转写与“一次课”多模态知识库。

## 工具选择

1. **Node CLI + 内置 stdio MCP（`buct-sc`，需 Node >= 22.5）**：适合课表查询、聚合课程、SQLite 收藏/标签/流水线状态、本地知识库检索与导出。
   - 安装：`npm install -g ./cli`（或 `scripts/install-node-cli.{ps1,sh}`）；启动 MCP：`buct-sc mcp`（输出配置：`buct-sc mcp config`）。
   - 暴露 9 个 MCP 工具（`smartclass_doctor`、`smartclass_list_courses`、`smartclass_get_timetable`、`smartclass_get_session`、`smartclass_search_transcripts`、`smartclass_get_study_doc`、`smartclass_list_notes`、`smartclass_export_study`、`smartclass_manage_tags`）与 3 个资源（`smartclass://courses`、`smartclass://notes`、`smartclass://vault`）。
   - 配置位于 `~/.buct-smartclass/config.json`（`BUCT_SC_CONFIG` 可覆盖），加 `--json` 严格输出单一 JSON。
2. **Python CLI（`smartclass.py` + `buct_net.py`）**：零第三方依赖（Python 3.10+），负责完整下载、断点续传、多段合并校验与跨平台脚本执行。
   - Windows：`.\sc.cmd <参数>`；macOS/Linux/WSL：`./sc <参数>`（优先级 `BUCT_SMARTCLASS_PYTHON` > `uv run --frozen` > `python3`/`python`）；或 `uv run --frozen buct-smartclass <参数>`。
   - 跨平台执行时先检测 `sc.cmd` 是否存在，否则使用 `./sc` 或 `python3 smartclass.py`。

## 何时使用与不适用

- **适用**：查询课表或录播列表；下载本地 MP4（主画面/`VGA`/全部机位）；续传中断下载并核对时长；检索/导出桌面端已有转写、“一次课”知识库、笔记与学习包；排查 Clash 伪 IP、WebVPN、登录过期、合并失败。
- **公开录播无需登录**：`courses --public`，`inspect`/`download` 直接传 32 位 `NewID` 或播放页 URL。
- **不适用（如实汇报，禁止绕过）**：播放密码/答题类录播、纯云端点播（无本地分段）、仅提供 `DownFileUrl` 的单文件资源、其它站点。

## 前置与定位约定

- **定位仓库根**：仓库内为本 skill 目录上两级；已安装副本读 `project-root.txt`；或用环境变量 `BUCT_SMARTCLASS_HOME`。Windows `scripts/*.ps1` 与 macOS/Linux `scripts/*.sh` 助手均会自动按此顺序查找。
- **安装脚本**：Windows 用 `pwsh -File scripts/install-skill.ps1`；macOS/Linux 用 `sh scripts/install-skill.sh`（支持 `--target <dir>`、`--client codex|claude|cursor`、`--mode copy|symlink`、`--force`、`--dry-run`）。
- **合并依赖**：仅多段合并与时长校验需要 PATH 中的 `ffmpeg`/`ffprobe`（单段下载与解析不需要）。
- **直连 DNS**：内置原生查询 `202.4.130.101`（回退 `223.5.5.5`、`119.29.29.29`），自动过滤 Clash `198.18.0.0/15` 伪 IP 并绕过 `HTTP(S)_PROXY`。**不要先让用户关闭 Clash**，直接跑 `doctor`。
- **全局参数位置**：Python CLI 的全局选项（`--webvpn`、`--dns-server`、`--no-direct-dns`、`--session`、`--catalog`、`--base-url`、`--timeout`、`--verbose`）必须放在子命令**之前**。
- **退出码**：`0` 成功（含 `--dry-run`、`--track all`、`doctor` 至少一条路径可用）；`1` 业务/登录/网络/WebVPN 错误；`2` 合并或时长校验失败（分段保留）或参数用法错误；`130` `Ctrl+C` 中断（`.part` 保留）。

## 本地学习成果复用（零成本，无需登录/API Key）

桌面端已生成单节摘要、“一次课”知识库（`vault/` + `knowledge_docs`）、笔记或截图时，优先复用：

```powershell
# Python CLI 转发或 Node CLI（均复用 desktop/src/study-cli.js）
.\sc.cmd study list --data-dir "<桌面 userData/data>"
.\sc.cmd study show "<NewID>" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format markdown --output "D:\review\lesson.md" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format obsidian --output "D:\vault\lesson.md" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format zip --output "D:\review\lesson.zip" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format json --output "D:\review\lesson.json" --data-dir "<桌面 userData/data>"
```

- `buct-sc study ...` 会自动探测桌面端 `userData/data`；直接运行 `node scripts/study-cli.mjs` 时必须显式传 `--data-dir` 或设置 `BUCT_APP_DATA_DIR`。
- stdout 始终为单一 JSON（`schemaVersion: 1`），错误 JSON 写 stderr。导出支持 `markdown`（自动拷贝配图）、`obsidian`（YAML + Callouts）、`json`、`DEFLATE zip`（含 `index.md`、`obsidian.md`、`mindmap.md`、逐节 `.vtt`/`.srt` 与图片）。
- 只读已有成果（除 `export` 目标文件外不写磁盘），不解密会话或 API Key，不暴露签名媒体 URL 或截图本机路径；完整契约见 `references/study-api.md`。

## 端到端下载工作流

在仓库根目录按顺序执行，除**扫码确认**与**用户本人 WebVPN 认证**外全程自动：

### 0. 网络诊断（失败或校外时优先）

```powershell
.\sc.cmd doctor --out D:\BUCT
.\sc.cmd doctor --json
pwsh -File "<skill 目录>\scripts\diagnose.ps1" -Json
```

macOS / Linux：

```sh
./sc doctor --json
sh "<skill 目录>/scripts/diagnose.sh" --json
```

### 1. 确认登录态

```powershell
.\sc.cmd whoami
```

- 退出码 `0`：跳至第 3 步（仅换号时才 `login --force`）。
- 退出码 `1` 且报未登录/会话失效：进入第 2 步。其它网络/5xx 错误直接汇报 stderr，勿盲目反复登录。

### 2. 扫码登录（人工确认）

先告知用户需手机扫码，再二选一：

```powershell
# A. 前台阻塞
.\sc.cmd login --timeout 600

# B. 后台启动（推荐用于有单次调用时限的环境；WebVPN 模式加 -WebVpn）
pwsh -File "<skill 目录>\scripts\start-login.ps1" -TimeoutSec 600
```

macOS / Linux：

```sh
./sc login --timeout 600
sh "<skill 目录>/scripts/start-login.sh" --timeout 600   # WebVPN 模式加 --webvpn
```

- 将输出中 `qr=` 指向的 `.smartclass/login_qr.png` 交给用户扫码并在手机确认（约 80 秒自动刷新；交互终端还会绘制 ANSI 半高块码）。
- 轮询 `.smartclass/agent-login.log` 直到出现 `登录成功`，再用 `.\sc.cmd whoami` 复核。

### 2.5 校外 WebVPN（用户本人认证一次）

仅当用户说明在校外、`doctor` 显示直连不可用或报错指向校外访问时启用：

1. 让用户**在自己的终端**执行 `.\sc.cmd webvpn login`（或 `.\sc.cmd webvpn login --cookie "wengine_vpn_ticket...=..."`）。**Agent 绝不索要、复述或代填学号/密码/短信验证码/ticket。**
2. 后续所有命令在子命令前加全局 `--webvpn`（例如 `.\sc.cmd --webvpn courses --search "概率论"`）；已有有效智慧课堂 session 可直接复用，站点 session 过期时用 `start-login.ps1 -WebVpn` 重扫。

### 3. 检索课程

```powershell
.\sc.cmd courses --search "概率论" --limit 20
# Node CLI 按日/按周聚合或查课表：
buct-sc courses --search "概率论" --by-day --json
buct-sc timetable --week 5 --json
```

- Python `courses --json` 的 stdout 可能包含人类提示行，机器解析优先读 `.smartclass/courses.json` 或改用 `buct-sc courses --json`。
- 同名多节无法唯一确定时，列出候选序号让用户确认；`--limit` 会截断 `.smartclass/courses.json`，传 32 位 `NewID` 可绕过序号缓存。

### 4. 解析轨道（下载前必做）

```powershell
.\sc.cmd inspect <序号|NewID>
.\sc.cmd inspect <序号|NewID> --track all --json
```

- v0.7.0 已在 JS/Python 双端自动对第二教学楼 C/D 栋 `ResourceMode: 1+0` 重复分段去重并跳过失效 404 分段。
- 选轨规则：
  - `--track auto`（默认）：`Video1 → Video2 → Video3 → VGA`，多段无损合并。
  - `--track VGA`：优先课件录屏，缺失段回退 `Video1`。
  - `--track all`：下载全部机位到 `parts\`，**不合并**，体积最大（除非用户明确要求，勿默认选 `all`）。

### 5. 下载与断点续传

```powershell
.\sc.cmd download 1 --dry-run                 # 可选：先看计划、所需字节与磁盘空间
.\sc.cmd download 1 --track VGA --out D:\BUCT --quiet
```

- 下载可能持续数分钟到数十分钟，使用长时/后台执行；成功信号为退出码 `0` 且末行含 `[产物] <绝对路径>`（多段合并还含 `[校验] 合并后时长 ...`）。
- **断点续传与跳过**：下载中为 `*.part`，**绝不删改或手工拼接**；重跑同一命令自动 Range 续传；已完成且校验通过的文件自动 `[跳过]`，`--force` 强制重下；HTTP 401/403 签名过期会保留 `.part` 快速失败，重跑刷新链接即可继续。
- 产物路径：`<输出根>\<标题>__<NewID 前 8 位>\`，含 `video.json`、单段/合并 MP4 或 `parts\segNN_<Track>.mp4`。

### 6. 只读校验

```powershell
pwsh -File "<skill 目录>\scripts\verify-download.ps1" -Path "<[产物] 路径或录播目录>"
```

macOS / Linux：

```sh
sh "<skill 目录>/scripts/verify-download.sh" "<[产物] 路径或录播目录>"
```

完成判定：退出码 `0`、产物存在且 > 0、无 `.part`/`.merging` 残留、ffprobe 时长与分段总时长偏差在 `max(10 秒, 3%)` 内（无 ffprobe 时汇报注明“未校验时长”）。

## 安全与隐私红线

- **绝不**读取、打印、粘贴或提交 `.smartclass/session.json`、`.smartclass/webvpn.json`、桌面端 `session.bin` / `webvpn.bin` / `summary-key*.bin`、Cookie、WebVPN ticket、API Key、密码或短信验证码；不要把登录二维码 URL 当凭据传播。
- 仅在用户明确要求退出登录时删除凭据文件；清理缓存或 `.part` 前确认不再续传。
- 源码检出写 `.smartclass/` 与 `downloads/`；wheel 安装写系统用户数据目录（`%LOCALAPPDATA%\BUCTSmartClass` / `~/Library/Application Support/BUCTSmartClass` / `$XDG_DATA_HOME/BUCTSmartClass`）。
- 用户要图形界面时，Windows 可用仓库根 `sc-gui.cmd`（或从 GitHub Releases 下载 Windows 安装版/便携版/绿色 ZIP 与 macOS arm64 DMG/ZIP），但自动化任务始终走 CLI/MCP。

## 错误速查

| 现象 | 处理 |
| --- | --- |
| `尚未登录` / `会话无效或已过期` | 执行第 2 步 `login`，成功后重跑失败命令 |
| `等待扫码超时` | 重跑 `login`，可加 `--timeout 600` |
| `会话文件损坏` | 告知用户后改名备份 `.smartclass/session.json`，再重新 `login` |
| `启用了播放密码` / `没有可解析的本地视频分段` / `DownFileUrl` | 不支持，如实告知用户，不尝试绕过或伪造 |
| `找不到 ffmpeg`（退出码 2） | 安装 ffmpeg/ffprobe 到 PATH 后重跑同一 `download`（分段在 `parts\`） |
| `ffmpeg 合并失败` / `合并后时长偏差超过 3%`（退出码 2） | 分段已保留；加 `--reencode` 重跑，仍失败则汇报摘要与分段路径 |
| `下载不完整...保留 .part` / 网络重试耗尽 | 保留 `.part`，稍后重跑同一命令续传（可加 `--retries`） |
| `签名链接已过期` / `HTTP 403` | 保留 `.part`，重跑同一命令刷新签名 URL；校外检查 `--webvpn` |
| `[DNS/网络] 无法直接解析` / `198.18.x.x` | 跑 `doctor`，保持直连 DNS 或显式 `--dns-server 202.4.130.101`，勿先关 Clash |
| `[WebVPN] 尚未完成认证` / `已过期` | 请用户本人在终端运行 `webvpn login`，成功后加 `--webvpn` |
| `磁盘空间不足` | 换 `--out` 到空间充足的盘，不擅自删除用户文件 |

## 汇报模板

```text
已完成：<标题>（<轨道，如 Video1 / VGA-Video1 / all>）
- 文件：<绝对路径>（all/--no-merge 写 parts 目录）
- 大小：<X.XX GB / MB（精确字节数）>
- 时长：<h:mm:ss>（ffprobe；不可用时注明“未校验时长”）
- 目录：<录播工作目录>（video.json；parts 保留/已清理）
- 备注：<续传 / 重编码 / VGA 回退 / 残留等，如有>
```

失败格式：`未完成：<标题> — <失败步骤>：<CLI 原始错误摘要>；可重试：<命令>`。

## 参考资料

- `references/cli-reference.md`：Python CLI 子命令、参数、退出码、JSON 与接口速查。
- `references/study-api.md`：本地学习成果 `list/show/export` 的 JSON schema 与安全边界。
