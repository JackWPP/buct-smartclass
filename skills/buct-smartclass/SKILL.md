---
name: buct-smartclass
description: "使用本仓库的 BUCT 智慧课堂 CLI（sc.cmd / ./sc / python smartclass.py / uv run --frozen buct-smartclass）完成网络诊断、WebVPN 认证、扫码登录、课程检索、录播解析、断点续传/跳过已完成文件与多段合并校验，并以纯 JSON 发现、读取和导出桌面端已生成的转写、总结、带图笔记与复习学习包。当用户要查看或下载 buct.smartclass.cn 录播、复用本地学习成果、在校外经 WebVPN 访问，或排查 DNS/代理、登录、下载、合并问题时使用。"
---

# BUCT 智慧课堂录播下载（Agent Skill）

## Node Agent CLI and MCP

With Node 22.5+, install the separate Node package using `npm install -g ./cli`, then invoke `buct-sc`. Use `buct-sc courses --json`, `buct-sc study list`, `buct-sc vpn config --mode webvpn`, and `buct-sc doctor --json`. `buct-sc mcp` starts the stdio MCP server; `buct-sc mcp config` prints a host configuration snippet. Node config uses `~/.buct-smartclass/config.json` or `BUCT_SC_CONFIG`, and supports external VPN, DNS, proxy, download, data, and vault directories. Existing Python `sc` workflows in this skill remain available.

把 BUCT 智慧课堂（`buct.smartclass.cn`）的本地 CLI 串成一条可自动执行的工作流：
**（可选）doctor 诊断 → whoami →（需要时）扫码登录/WebVPN 认证 → courses 检索 → inspect 解析 → download 下载/合并 → 校验 → 汇报**。

所有网络、下载、断点续传、合并、校验逻辑都在仓库的 `smartclass.py` + `buct_net.py` 里（Windows 由 `sc.cmd`、macOS/Linux/WSL 由 `sc` 启动；POSIX `sc` 优先 `BUCT_SMARTCLASS_PYTHON` > `uv` > `python3`/`python`，存在 uv 与 `pyproject.toml` 时执行 `uv run --project "$SCRIPT_DIR" --frozen python smartclass.py`；也可直接 `uv run --frozen buct-smartclass`）。本 skill 只提供操作顺序、约束、少量包装脚本（后台登录、诊断、只读校验），不重复实现核心逻辑。

## 何时使用

- 用户要查看自己在 BUCT 智慧课堂的录播列表，或某门课有哪些录播。
- 用户要把某节录播下载成本地 MP4：默认主画面、课件录屏（VGA）或全部机位。
- 用户要续传/重试之前中断的下载，或核对已下载文件的位置、大小、时长。
- 用户或其他 Agent 要发现、读取、再利用桌面端已生成的转写、总结、带图笔记，或导出 Markdown/Obsidian/JSON/ZIP 学习包。
- 用户遇到本工具“未登录/会话过期/合并失败/缺 ffmpeg/该录播不支持”等问题需要排查。
- 用户处于 Clash/代理环境，出现 DNS 解析失败、198.18.x.x 伪 IP、资源 HEAD/下载失败。
- 用户在校外，直连不可用，希望通过 BUCT 网页版 VPN（WebVPN）访问智慧课堂。

**不适用**（CLI 会明确报错，按“错误处理”如实汇报，不要绕过）：播放密码/答题类录播、纯云端点播（无本地分段）、只提供 `DownFileUrl` 单文件的资源、其它站点。
**公开录播**无需登录：`courses --public`，`inspect`/`download` 直接传 32 位 NewID 或播放页 URL。

## 配套桌面 GUI（面向不写命令的用户）

- 用户明确要“打开界面/点几下下载/管理收藏”时，Windows 可运行仓库根的 `sc-gui.cmd`（依次尝试最新 portable、`release\win-unpacked`、版本化绿色目录，最后启动 `desktop` 的 Electron 开发版）；macOS 13+ Apple Silicon 在本地执行 `cd desktop && npm ci && npm run dist:mac` 生成 v0.6.0 的 DMG/ZIP（默认 ad-hoc 签名、未公证时，Gatekeeper 13/14 右键“打开”，15+“系统设置 → 隐私与安全性 → 仍要打开”；签名/公证由维护者本地配置）。自动化全流程仍用本 Skill 的 CLI 步骤，不依赖 GUI。
- Electron 界面以播放与复习为主：双视角切换/聚合、在线播放、AB 循环、时间点预览、标签、转写、带证据笔记、思维导图、自测与导出；也保留扫码登录、导入本 CLI 的 `.smartclass/session.json`、课程搜索、收藏、下载队列和暂停/继续。macOS 支持 `Cmd+F`/`Cmd+W`/`Cmd+Q`（退出时暂停活动任务）等快捷键。
- 桌面端有自己的运行数据目录（Electron `userData/data`：加密的 `session.bin`、`webvpn.bin`、AI 设置，以及保存收藏/标签/进度/笔记/截图/复习状态的 `content.db`；Windows portable 为独立系统 `userData/data`、绿色版为 `userdata\data`，macOS `~/Library/Application Support/BUCT SmartClass/data`，可用 `--data-dir` 覆盖），与仓库 `.smartclass/` 不共享。凭据由 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密；系统安全存储不可用时拒绝保存（不写明文），旧版 `plain:` 凭据不被接受。界面里“导入会话”读取的是本 CLI 的 `session.json`，不会把它复制到 Git 或日志。桌面端也支持完整 WebVPN：顶部 **WebVPN** 弹窗可完成统一身份认证/短信二次认证或导入浏览器 ticket，认证成功后扫码、列表、解析、下载全链路透传；桌面端与 CLI 的 WebVPN 凭据相互独立。
- 桌面端改版/打包问题看 `README.md` 的 Desktop 章节与 `docs/windows-startup.md`；CLI 下载、合并与校验的约定仍是本 Skill 的核心。

## 前置条件

- **CLI 本体跨平台**：Windows 10/11（PowerShell/CMD）、macOS、Linux、WSL。仓库根目录同时包含 `smartclass.py`、`buct_net.py`、`sc.cmd`、`sc`、`vendor/qrcode/`。
- Windows 用 `sc.cmd`（优先本机 DSH Python，否则 PATH 的 `python`，行为不变）；macOS/Linux/WSL 用 `./sc`（`chmod +x sc`；启动优先级 `BUCT_SMARTCLASS_PYTHON` > `uv` > `python3`/`python`，回退解释器低于 3.10 会报错退出 1）。等价写法 `python3 smartclass.py <参数>` 或 `uv run --frozen buct-smartclass <参数>`。只依赖 Python 标准库；`uv sync --locked` 可建立锁定环境（固定 Python 3.12）。
- Skill 的 PowerShell 助手脚本在 Windows 已实测；macOS/Linux 使用这些助手需要 PowerShell 7（`pwsh`），直接用 `./sc` 不需要 PowerShell。二维码 PNG 与终端 ANSI 半高块登录在跨平台终端均可显示（非 TTY 自动退化为 PNG）。
- 合并与时长校验需要 PATH 中有 `ffmpeg` 与 `ffprobe`；单段下载、只看列表/解析时不需要（无 ffprobe 时合并会提示“未校验时长”）。
- 能访问 `https://buct.smartclass.cn`，且**仅登录这一步**需要一位能手机扫码的人在场。
- 直连默认绕过系统/代理 DNS：直接询问 `202.4.130.101`（校园 DNS）并回退 `223.5.5.5`、`119.29.29.29`；
  若用户有特殊 DNS，可设 `--dns-server a,b` 或环境变量 `BUCT_DNS_SERVERS`；`--no-direct-dns` 可回退系统 DNS。
- 校外访问需要用户先在**自己的终端**完成一次 `.\sc.cmd webvpn login`（学号/密码，按学校要求可能还有短信验证码）；
  Agent **绝不索要或代填密码/短信验证码**。认证成功后，在命令前加全局参数 `--webvpn`。
- **定位仓库根目录**：在仓库内使用本 skill 时，仓库根 = 本 skill 目录（`skills/buct-smartclass`）上两级。若 skill 已由 `scripts/install-skill.ps1` 安装到 `%USERPROFILE%\.agents\skills\buct-smartclass`，读取 skill 目录里的 `project-root.txt` 得到仓库根；也可用环境变量 `BUCT_SMARTCLASS_HOME`。本 skill 自带脚本会自动按此顺序定位。

## 命令约定

以下命令都在**仓库根目录**运行（先 `Set-Location <仓库根>`）：

```powershell
.\sc.cmd whoami
.\sc.cmd doctor
.\sc.cmd webvpn status
.\sc.cmd webvpn login
.\sc.cmd --webvpn whoami
.\sc.cmd login --timeout 600
.\sc.cmd courses --search "概率论" --limit 20
.\sc.cmd favorites add 1
.\sc.cmd history
.\sc.cmd inspect 1
.\sc.cmd download 1
```

- 非交互写法：`python smartclass.py <同样参数>`（`python` 不在 PATH 时用 `sc.cmd`），或 `uv run --frozen buct-smartclass <同样参数>`。macOS/Linux 将下文 `.\sc.cmd` 替换为 `./sc`、反斜杠路径替换为 `/`；Agent 跨平台执行时先检测 `sc.cmd` 是否存在，否则用 `./sc` 或 `python3 smartclass.py`。全局选项（`--webvpn`、`--dns-server`、`--no-direct-dns`、`--session`、`--catalog`、`--base-url`、`--timeout`、`--verbose`）必须放在子命令**之前**；例如 `sc.cmd --webvpn --dns-server 202.4.130.101 courses`。
- 机器可读：`whoami --json`、`courses --json`、`inspect --json`；但 stdout 前后仍可能带人类可读行（如 `[解析] NewID=...`、`共 N 条...`），**整段 stdout 不是严格单一 JSON**。优先读文件：`.smartclass/courses.json`（`{base_url, saved_at, mode, count, items[]}`）和录播目录里的 `video.json`（`download --dry-run` 也会生成它）。
- 退出码：`0` 成功（含 `--dry-run`、`--list-tracks`、`--track all` 完成、`doctor` 发现至少一条可用路径）；`1` 业务/网络/WebVPN 错误或 `doctor` 无可用路径；`2` 下载已落盘但合并或时长校验失败（参数用法错误也是 2，看输出区分）；`130` 被 Ctrl+C 中断，`.part` 保留。
- `courses` 会把最近一次列表写入 `.smartclass/courses.json`；`inspect 1`/`download 1` 的序号只对这份**最近缓存**有效。`--limit` 会截断缓存；要下载更靠后的课，去掉 `--limit` 重跑 `courses`，或直接传 NewID / 播放页 URL。

## 本地学习成果（其他 Agent 可调用）

已有桌面转写、总结、个人笔记或截图时，使用 `study`，无需登录或 API Key，也不要重新生成摘要：

```powershell
.\sc.cmd study list --data-dir "<桌面 userData/data>"
.\sc.cmd study show "<NewID>" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format markdown --output "D:\review\lesson.md" --data-dir "<桌面 userData/data>"
.\sc.cmd study export "<NewID>" --format zip --output "D:\review\lesson.zip" --data-dir "<桌面 userData/data>"
```

- `list` / `show` / `export` 成功时 stdout 是单一 JSON，顶层 `schemaVersion` 当前为 `1`；错误以 JSON 写 stderr。其他 Agent 应先 `list` 选择 `newId`，再 `show` 读取真实原文、时间戳、章节、证据和自测，或 `export` 后继续处理产物。
- `markdown` / `obsidian` 会附相对路径证据图、课堂截图与个人笔记；`zip` 是含字幕、结构化文档和图片的完整学习包；`json` 供结构化再利用。
- `--data-dir` 直接对应仓储的 `userData/data`（不是 GUI 的 `userData` 根）。直接运行 `node scripts/study-cli.mjs ...` 时必须显式传它或设置 `BUCT_APP_DATA_DIR`；`sc study` 只回退到已存在的桌面常用目录。摘要实际位于 `<data-dir>/summaries.json`。
- 该接口只读已有成果，除导出目标外不写数据，不读取会话/加密 Key，不调用 AI，不输出原始媒体 URL 或截图本机路径。它是 CLI/Skill 接口，不是 MCP server。
- 字段、导出布局、错误码及安全边界详见 `references/study-api.md`。其他 Agent 可在 `show` 结果上继续整理复习计划或练习，但应保留证据编号并核对 `limitations`。

## 端到端工作流

按顺序执行；除扫码/WebVPN 认证需要用户本人操作外全程自动，不要跳步。

### 0. 网络诊断（失败或校外时优先）

```powershell
.\sc.cmd doctor --out D:\BUCT    # 检查 DNS/代理/直连/WebVPN/会话/FFmpeg/磁盘
.\sc.cmd doctor --json            # Agent 可解析的结构化结果
pwsh -File "<本 skill 目录>\scripts\diagnose.ps1" -Json
```

- **Clash 伪 IP**：默认直连 DNS 会忽略系统解析到的 `198.18.0.0/15` 等伪 IP，并固定真实 IP 建立 HTTPS（保留 SNI/Host）；HTTP(S)_PROXY 环境变量也被显式绕过。直接先跑 `doctor`，不要先要求用户关闭 Clash。
- `[DNS/网络] 无法直接解析 ...`：先确认校园 DNS `202.4.130.101` 可达；可 `--dns-server 202.4.130.101,223.5.5.5` 指定，或 `--no-direct-dns` 临时使用系统 DNS 对比。
- 直连不可用且 WebVPN 未配置：让用户运行一次 `.\sc.cmd webvpn login`，后续命令加 `--webvpn`。

### 1. 确认登录状态

```powershell
.\sc.cmd whoami
```

- 退出码 0：记下账号，直接进入第 3 步（仅当用户要求换账号时才 `login --force`）。
- 退出码 1 且 stderr 为 `尚未登录` / `会话无效或已过期` / `站点要求登录，会话已失效`：进入第 2 步。
- 其它错误（网络错误、HTTP 5xx、接口返回异常）：汇报原始 stderr，不要盲目反复登录。

### 2. 扫码登录（需要人工确认）

先告诉用户下一步需要他扫码，然后二选一：

**A. 前台阻塞**（运行环境能承受 4–10 分钟的调用时）：

```powershell
.\sc.cmd login --timeout 600
```

**B. 后台启动**（单次 shell 调用有时限时推荐；使用本 skill 自带脚本）：

```powershell
pwsh -File "<本 skill 目录>\scripts\start-login.ps1" -TimeoutSec 600
```

脚本立即返回 `login_started pid=...`、`root=...`、`log=<仓库根>\.smartclass\agent-login.log`、`errlog=...`、`qr=<仓库根>\.smartclass\login_qr.png`。

两种方式下：

1. 让用户打开 `qr` 指向的 PNG（或把图片展示给用户），用手机端扫码并在手机上确认。交互式终端前台运行 `login` 时还会直接绘制 ANSI 半高块二维码（`--qr-render` 可调，非 TTY 自动只保存 PNG）；`--open-qr` 可尝试自动打开 PNG。二维码约每 80 秒自动刷新并重绘；已扫码待确认时不会换码。
2. 轮询日志文件里的 `[状态]` / `登录成功` / `错误：`（或读终端输出）。成功后运行 `.\sc.cmd whoami` 复核，再继续被打断的步骤。
3. 默认总等待 240 秒，`--timeout` 可调大。超时提示“等待扫码超时”时重新执行 `login` 即可。
4. **绝不向用户索要账号、密码、短信/验证码、Cookie 或 `session.json` 内容，也不要打印、复述它们。** 用户主动使用 `login --cookie "..."` 是 CLI 支持的另一种导入方式，由用户自己在命令里提供。
5. 登录成功后会话自动保存到 `.smartclass/session.json`（敏感凭据，等同于网页登录态）：不要打印、复制、提交或分享，不要手工编辑；Git 已忽略。仅当用户明确要求“退出登录/清理会话”时才删除该文件。

### 2.5 校外访问 / WebVPN（用户本人认证一次）

需要校外访问时，按以下顺序处理：

1. 让用户**在自己的终端**执行一次交互式认证（Agent 不要把用户学号/密码/短信验证码发到聊天里，也不要尝试代填）：

   ```powershell
   .\sc.cmd webvpn login
   ```

   也可让用户在浏览器登录 WebVPN 后，把 Cookie 中的 `wengine_vpn_ticket...=...` 提供在**自己的终端**用
   `.\sc.cmd webvpn login --cookie "wengine_vpn_ticket...=..."` 导入。认证成功后 ticket 保存到 `.smartclass/webvpn.json`（敏感，不打印/不提交）；若用户完成过 SSO，会保存 SSO Cookie 以支持后续静默续签。
2. 后续本 Skill 中所有 `sc.cmd` 命令改为全局 `--webvpn` 前缀（必须写在子命令前）：

   ```powershell
   .\sc.cmd webvpn status
   .\sc.cmd --webvpn whoami
   .\sc.cmd --webvpn courses --search "概率论" --limit 10
   .\sc.cmd --webvpn inspect 1
   .\sc.cmd --webvpn download 1 --track VGA
   ```

3. **会话复用**：若现有智慧课堂 session 仍有效，`--webvpn` 会复用其 Cookie，只需增加 WebVPN 认证一步。若站点 session 已过期，Agent 用 `start-login.ps1 -WebVpn` 或 `sc.cmd --webvpn login` 让用户扫码；后台脚本返回 `qr=`。WebVPN ticket 过期但 SSO 仍有效时 CLI 自动静默续签；彻底过期会提示重新 `webvpn login`。
4. `.\sc.cmd webvpn logout` 只清除 WebVPN ticket，不删除智慧课堂 session；`webvpn url <https://...>` 可查看编码后的代理地址。
5. **不要自动把普通直连命令切成 `--webvpn`**：仅当用户说明在校外、`doctor` 显示直连不可用或命令明确报 `[WebVPN]`/直连失败时使用；直连更快。

### 3. 找课程

```powershell
.\sc.cmd courses --search "概率论" --limit 20
.\sc.cmd courses --search "概率论" --limit 20 --json   # 机器可读（见“命令约定”解析提示）
```

- 用标题/教师/课程名关键词（`--search`）缩小范围；默认按上课时间倒序（`--sort VideoViewTimes` 改按播放量）。
- 输出每条带 `[序号]`、上课时间、时长、标题、教师与 `NewID`。能从用户描述唯一确定目标就直接继续；同名多节无法确定时用一句话请用户选序号。
- 公开课加 `--public`（不需要登录）。
- `favorites add <序号|NewID|URL>`、`favorites list [--json]`、`favorites remove <序号|NewID>` 管理 `.smartclass/favorites.json`（CLI 本地收藏，与桌面端独立）；`history [--limit N] [--json]` 查看成功下载记录。清空需 `--yes`，都不会删除视频文件。

### 4. 解析（下载前必做）

```powershell
.\sc.cmd inspect 1
.\sc.cmd inspect 1 --track all --json
```

记录：分段数、各段可用轨道与大小、预计总大小、总时长。**选轨建议**：

| 用户需求 | 参数 | 行为 |
|---|---|---|
| 默认：完整课堂主画面 | `--track auto`（默认，主选 `Video1`） | 每段按 `Video1 → Video2 → Video3 → VGA` 取第一个可用轨道；单段直接出 `<标题>.mp4`，多段自动无损合并为 `<标题>__Video1-....mp4` |
| 看 PPT / 讲稿录屏 | `--track VGA` | 优先 `VGA`（教室电脑录屏）；没有 `VGA` 的段自动回退 `Video1`，合并名如 `VGA-Video1` |
| 保留全部机位/录屏 | `--track all` | 每段下载全部轨道；**自动关闭合并**，全部放在 `parts\`；体积最大（约 2 GB/节量级，以 `inspect` 为准） |

- 除非用户明确要全部机位，否则不要用 `all`。下载前用 `inspect` 的各轨道大小之和确认磁盘空间。
- `Video1` 前向主摄像机（教室/黑板/讲台），`Video2` 后向/学生席（仅部分资源模式），`VGA` 课件录屏，`Video3` 仅部分资源出现。也可显式传轨道名或逗号优先级列表（如 `--track VGA,Video1`）。
- 产物位置：输出根默认是仓库 `downloads\`，可用 `--out D:\BUCT` 指定。录播目录 `<输出根>\<标题>__<NewID 前 8 位>\`：
  - 单段：`<标题>.mp4`；
  - 多段合并：`<标题>__<轨道序列>.mp4`（如 `__VGA-Video1.mp4`），`parts\segNN_<Track>.mp4` 合并成功后默认删除；
  - `all` / `--no-merge`：`parts\segNN_<Track>.mp4`；
  - 目录内始终有 `video.json`（选择的轨道、分段、大小、解析时间）。

### 5. 下载

```powershell
.\sc.cmd download 1                          # 默认 auto
.\sc.cmd download 1 --track VGA              # 课件录屏优先
.\sc.cmd download 1 --track all --out D:\BUCT
.\sc.cmd download 1 --dry-run                # 只看计划/轨道/本次所需体积/磁盘空间，不下载
.\sc.cmd download 1 --quiet                  # 不显示实时进度，适合 Agent/日志
.\sc.cmd download 1 --force                  # 忽略已有成片/分段，强制重新下载
```

- `ref` 可用列表序号、32 位 `NewID` 或播放页 URL。每次运行都会重新换取新的签名 URL，不需要手工复制链接。
- 单连接顺序下载，90 分钟主画面实测约 1.3–1.4 GB、约 6–8 MB/s；**下载可能持续数分钟到数十分钟**，用长时/后台方式运行，结束后读取输出或在输出目录确认。
- **默认进度**：TTY 中刷新单行进度（总百分比、当前/总字节、速度、ETA）；重定向到 Agent/日志时每约 10% 写一行 `[进度]`；`--quiet` 可完全静音进度但保留 `[计划]`/`[产物]`/`[摘要]`。计划阶段会先查询选定轨道大小、计算本次需要字节并检查可用空间，空间不足直接报错退出且不写下载文件。
- 成功信号：退出码 `0` 且输出最后出现 `[产物] <绝对路径>`；多段合并还会打印 `[校验] 合并后时长 <A>，分段总时长 <B>`。
- **中断/失败**（退出码 130、网络错误、`下载不完整...保留 .part`）：下载中的文件名是 `*.part`，**不要删除、改名或手工拼接**；重新运行**同一条** download 命令即可从已有字节用 HTTP `Range` 续传（服务端不支持 Range 时自动从头）。下载完成前不会去掉 `.part` 后缀。
- **已完成跳过**：重跑同一命令时，已完成且大小匹配的成片/分段会直接复用；多段成片已存在且时长正常时整条任务直接返回 `[跳过]`（无需重下）。`--force` 会忽略已有文件/断点并重新下载。
- `.part` 大于预期会自动重置；HTTP 401/403（签名过期）会立即报 `签名链接已过期` 并保留 `.part`，此时直接重跑同一命令刷新签名链接后继续续传，不会浪费时间重试旧链接；HTTP 416 会自动修复断点，404 直接报资源不存在。
- 磁盘不足时先换 `--out` 到空间足够的盘；不要删除用户其它文件。清理 `.part` 前必须确认用户不再需要续传。

### 6. 校验

- 命令退出码为 0 且输出含 `[产物] <路径>`。
- 合并场景：输出含 `[校验] 合并后时长 ...`；若显示“ffprobe 不可用，未校验时长”，说明时长未自动校验，汇报时注明。
- 只读核对产物（可选但推荐）：

```powershell
pwsh -File "<本 skill 目录>\scripts\verify-download.ps1" -Path "<[产物] 路径或录播目录>"
```

脚本只读：列出最终 MP4、`parts` 里的分段、大小、ffprobe 时长、`video.json` 信息，以及残留的 `.part` / `.merging` 文件；存在残留或没有完整产物时退出码 `2`，路径不存在退出码 `1`。

**完成判定**（全部满足）：退出码 0；`[产物]` 存在且大小 > 0；无 `.part` / `.merging` 残留；ffprobe 可用时能读出时长且与 `分段总时长` 偏差在允许范围内（CLI 以 `max(10 秒, 3%)` 判定）。

### 7. 汇报

用用户的语言给出简洁结果（见“汇报格式”）：产物绝对路径、大小、时长、轨道选择；有失败或残留时如实说明卡在哪一步与可重试命令。

## 安全与清理

- `.smartclass/session.json`：登录凭据。**不打印、不粘贴、不提交、不分享、不手工编辑**；不要读取后放进回复。仅用户明确要求退出登录/清理时删除；只清下载缓存时不要碰它。
- `.smartclass/courses.json`：最近课程列表缓存（序号解析依赖它，可随时用 `courses` 重建）。
- `.smartclass/login_qr.png` / `login_qr.json`：登录二维码与元数据，过期即无效，不提交；不要把二维码内容 URL 当作可用凭据传播。
- `.smartclass/agent-login.log` / `agent-login.err.log`：后台登录助手脚本写的日志（只含 CLI 普通输出，不含 Cookie），可随时覆盖。
- `.part`、`.merging*.mp4`、`.concat.txt`：未完成产物或合并临时文件，重试前保留；只有用户确认不再续传/重试后才删除。
- 源码检出时所有写入都在仓库目录（`.smartclass\`、`downloads\`、`artifacts\`）或 `--out` 指定目录；不要动无关目录。Git 已忽略 `.smartclass/`、`downloads/`、`artifacts/`。若 CLI 由 wheel 安装运行，数据/会话改写到用户数据目录（Windows `%LOCALAPPDATA%\BUCTSmartClass`、macOS `~/Library/Application Support/BUCTSmartClass`、Linux `$XDG_DATA_HOME/BUCTSmartClass` 或 `~/.local/share/BUCTSmartClass`），不会写进 `site-packages`；`--session`/`--catalog`/`--out` 可显式覆盖。

## 错误处理

| 现象（stderr / 输出） | 含义与处理 |
|---|---|
| `尚未登录` / `会话无效或已过期` / `站点要求登录，会话已失效` | 跑第 2 步 `login`（必要时 `--timeout 600`），成功后重跑刚才失败的步骤。 |
| `等待扫码超时` | 重跑 `login`；确认用户能扫码，或调大 `--timeout`。 |
| `会话文件损坏：...` | 不要手工修 JSON：把损坏的 `.smartclass/session.json` 改名备份，再 `login` 生成新会话（先告知用户）。 |
| `会话属于 <其它站点>，与当前站点 ... 不一致` | 该会话是别的站点的：用默认 `--base-url`，或为其它站点配独立 `--session`。 |
| `该录播启用了播放密码，当前工具未包含密码/答题流程。` | 不支持：如实告知用户该工具不处理播放密码/答题流程，不要猜测或绕过。 |
| `没有可解析的本地视频分段（可能是云端点播或尚未转码完成）` / `只提供单文件 DownFileUrl` | 不支持或尚未适配：告知用户，建议换其它录播或等待转码；不要伪造/拼凑产物。 |
| `找不到 ffmpeg，无法合并`（退出码 2，分段在 `parts\`） | 安装 ffmpeg 并确保 `ffmpeg`、`ffprobe` 在 PATH，然后重跑同一 `download` 命令（会重新拉取并合并）。不要手工拼接分段。 |
| `ffmpeg 合并失败：...可尝试加 --reencode`（退出码 2） | 分段已保留；加 `--reencode` 重跑（重新编码，耗时更长）。仍失败则汇报错误摘要与分段路径。 |
| `合并后时长偏差超过 3%`（退出码 2） | 分段保留、产物可能不完整：加 `--reencode` 重跑；仍偏差则保留分段并汇报用户，不要当作成功。 |
| `下载不完整：x/y 字节，保留 .part` / `下载失败（已重试 N 次）` | 网络问题：保留 `.part`，稍后重跑同一命令续传；可按需加 `--retries`。 |
| 退出码 2 但输出是 argparse 用法错误 | 参数写错：按 `--help` 修正，不是下载失败。 |
| `网络错误` / `HTTP 5xx` / `接口返回了非 JSON 内容` | 汇报原始错误；确认网络与站点可用，不要死循环重试。 |
| `[DNS/网络] 无法直接解析 ...` / 系统返回 `198.18.x.x` | 先运行 `doctor`。保持直连 DNS 默认（会绕过 Clash 伪 IP）；可显式 `--dns-server 202.4.130.101`，不要急于要求用户关闭代理。 |
| `[WebVPN] 尚未完成 WebVPN 认证` / `WebVPN 会话已过期` | 让用户本人运行 `.\sc.cmd webvpn login`（或确认 `webvpn status`），成功后命令前加 `--webvpn`；不要在聊天中索取密码/验证码。 |
| `签名链接已过期或无权访问` / `HTTP 403` | `.part` 已保留；重跑同一条 `download` 命令刷新签名链接并续传，或改用 `--webvpn`（若当前为校外）。 |
| `磁盘空间不足` | 按提示用 `--out` 指向空间充足的目录；不要自动删除用户其它文件。 |

注意：`download --track all` 或 `--no-merge` 成功时退出码是 0，但产物在 `parts\`（多个分段文件）而不是单个 MP4；这是预期行为，汇报时说明。

## 成功标准

1. 目标录播已按所选轨道完整下载：存在 `[产物]` 指向的 MP4（单段/合并）或 `parts\segNN_*.mp4`（`all`/`--no-merge`）。
2. 文件大小 > 0；下载完整性由 CLI 校验（对应 `.part` 已消失）。
3. 合并场景输出 `[校验]` 行且退出码 0（或 `--reencode` 后通过）；ffprobe 不可用时在汇报中注明未校验时长。
4. 录播目录里没有与本次下载相关的 `.part` / `.merging` 残留。
5. 已向用户报告路径、大小、时长与轨道。

## 汇报格式

```text
已完成：<标题>（<轨道，如 Video1 / VGA-Video1 / all>）
- 文件：<绝对路径>（all/--no-merge 时给出 parts 目录）
- 大小：<X.XX GB / MB（精确字节数）>
- 时长：<h:mm:ss>（ffprobe；不可用时注明“未校验时长”）
- 目录：<录播工作目录>（video.json；parts 保留/已清理）
- 备注：<续传 / 重编码 / VGA 回退 Video1 / 残留等，如有>
```

失败时：`未完成：<标题> — <失败步骤>：<CLI 原始错误摘要>；可重试：<命令>`。

## 参考

- `references/cli-reference.md`：下载相关子命令/参数、退出码、产物结构、JSON 字段、状态文件、接口速查。
- `references/study-api.md`：本地学习成果 `list/show/export` 的稳定 JSON schema、图片附件与安全边界。
- 仓库 `README.md`：项目说明、实测记录与限制。
