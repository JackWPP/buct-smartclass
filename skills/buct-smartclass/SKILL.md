---
name: buct-smartclass
description: "使用本仓库的 BUCT 智慧课堂 CLI（sc.cmd / python smartclass.py）完成扫码登录、课程检索、录播解析、断点续传下载与多段合并校验。当用户要查看 buct.smartclass.cn 的本人录播列表、下载课程录播（主画面/课件录屏/全部机位），或排查该工具的登录、下载、合并问题时使用。"
---

# BUCT 智慧课堂录播下载（Agent Skill）

把 BUCT 智慧课堂（`buct.smartclass.cn`）的本地 CLI 串成一条可自动执行的工作流：
**whoami →（需要时）扫码登录 → courses 检索 → inspect 解析 → download 下载/合并 → 校验 → 汇报**。

所有网络、下载、断点续传、合并、校验逻辑都在仓库的 `smartclass.py` 里（由 `sc.cmd` 启动）。本 skill 只提供操作顺序、约束、少量包装脚本（后台登录、只读校验），不重复实现核心逻辑。

## 何时使用

- 用户要查看自己在 BUCT 智慧课堂的录播列表，或某门课有哪些录播。
- 用户要把某节录播下载成本地 MP4：默认主画面、课件录屏（VGA）或全部机位。
- 用户要续传/重试之前中断的下载，或核对已下载文件的位置、大小、时长。
- 用户遇到本工具“未登录/会话过期/合并失败/缺 ffmpeg/该录播不支持”等问题需要排查。

**不适用**（CLI 会明确报错，按“错误处理”如实汇报，不要绕过）：播放密码/答题类录播、纯云端点播（无本地分段）、只提供 `DownFileUrl` 单文件的资源、其它站点。
**公开录播**无需登录：`courses --public`，`inspect`/`download` 直接传 32 位 NewID 或播放页 URL。

## 配套桌面 GUI（面向不写命令的用户）

- 用户明确要“打开界面/点几下下载/管理收藏”时，运行仓库根的 `sc-gui.cmd`（优先启动 `release\BUCT-SmartClass-*-portable.exe`，否则启动 `desktop` 的 Electron 开发版）。自动化全流程仍用本 Skill 的 CLI 步骤，不依赖 GUI。
- Electron 界面提供：扫码登录、导入本 CLI 的 `.smartclass/session.json`、课程搜索、收藏、主画面/课件录屏/全部机位选择、下载队列、暂停/继续、播放与打开文件夹。
- 桌面端有自己的运行数据目录（Electron `userData/data`：加密的 `session.bin`、`favorites.json`、`downloads.json`、`settings.json`），与仓库 `.smartclass/` 不共享。界面里“导入会话”读取的是本 CLI 的 `session.json`，不会把它复制到 Git 或日志。
- 桌面端改版/打包问题看 `README.md` 的 Desktop 章节；CLI 下载、合并与校验的约定仍是本 Skill 的核心。

## 前置条件

- Windows + PowerShell/CMD；仓库根目录同时包含 `smartclass.py`、`sc.cmd`、`vendor/qrcode/`。
- `sc.cmd` 优先用本机 DSH 自带 Python，找不到时回退 PATH 里的 `python`；等价写法 `python smartclass.py <参数>`。只依赖 Python 标准库。
- 合并与时长校验需要 PATH 中有 `ffmpeg` 与 `ffprobe`；单段下载、只看列表/解析时不需要（无 ffprobe 时合并会提示“未校验时长”）。
- 能访问 `https://buct.smartclass.cn`，且**仅登录这一步**需要一位能手机扫码的人在场。
- **定位仓库根目录**：在仓库内使用本 skill 时，仓库根 = 本 skill 目录（`skills/buct-smartclass`）上两级。若 skill 已由 `scripts/install-skill.ps1` 安装到 `%USERPROFILE%\.agents\skills\buct-smartclass`，读取 skill 目录里的 `project-root.txt` 得到仓库根；也可用环境变量 `BUCT_SMARTCLASS_HOME`。本 skill 自带脚本会自动按此顺序定位。

## 命令约定

以下命令都在**仓库根目录**运行（先 `Set-Location <仓库根>`）：

```powershell
.\sc.cmd whoami
.\sc.cmd login --timeout 600
.\sc.cmd courses --search "概率论" --limit 20
.\sc.cmd inspect 1
.\sc.cmd download 1
```

- 非交互写法：`python smartclass.py <同样参数>`（`python` 不在 PATH 时用 `sc.cmd`）。全局选项（`--session`、`--catalog`、`--base-url`、`--timeout`、`--verbose`）要放在子命令**之前**。
- 机器可读：`whoami --json`、`courses --json`、`inspect --json`；但 stdout 前后仍可能带人类可读行（如 `[解析] NewID=...`、`共 N 条...`），**整段 stdout 不是严格单一 JSON**。优先读文件：`.smartclass/courses.json`（`{base_url, saved_at, mode, count, items[]}`）和录播目录里的 `video.json`（`download --dry-run` 也会生成它）。
- 退出码：`0` 成功（含 `--dry-run`、`--list-tracks`、`--track all` 完成）；`1` 业务/网络错误；`2` 下载已落盘但合并或时长校验失败（参数用法错误也是 2，看输出区分）；`130` 被 Ctrl+C 中断，`.part` 保留。
- `courses` 会把最近一次列表写入 `.smartclass/courses.json`；`inspect 1`/`download 1` 的序号只对这份**最近缓存**有效。`--limit` 会截断缓存；要下载更靠后的课，去掉 `--limit` 重跑 `courses`，或直接传 NewID / 播放页 URL。

## 端到端工作流

按顺序执行；除第 2 步扫码外全程自动，不要跳步。

### 1. 确认登录状态

```powershell
.\sc.cmd whoami
```

- 退出码 0：记下账号，直接进入第 3 步（仅当用户要求换账号时才 `login --force`）。
- 退出码 1 且 stderr 为 `尚未登录` / `会话无效或已过期` / `站点要求登录，会话已失效`：进入第 2 步。
- 其它错误（网络错误、HTTP 5xx、接口返回异常）：汇报原始 stderr，不要盲目反复登录。

### 2. 扫码登录（唯一需要人工的步骤）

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

1. 让用户打开 `qr` 指向的 PNG（或把图片展示给用户），用手机端扫码并在手机上确认。二维码约每 80 秒自动刷新到同一路径；已扫码待确认时不会换码。
2. 轮询日志文件里的 `[状态]` / `登录成功` / `错误：`（或读终端输出）。成功后运行 `.\sc.cmd whoami` 复核，再继续被打断的步骤。
3. 默认总等待 240 秒，`--timeout` 可调大。超时提示“等待扫码超时”时重新执行 `login` 即可。
4. **绝不向用户索要账号、密码、短信/验证码、Cookie 或 `session.json` 内容，也不要打印、复述它们。** 用户主动使用 `login --cookie "..."` 是 CLI 支持的另一种导入方式，由用户自己在命令里提供。
5. 登录成功后会话自动保存到 `.smartclass/session.json`（敏感凭据，等同于网页登录态）：不要打印、复制、提交或分享，不要手工编辑；Git 已忽略。仅当用户明确要求“退出登录/清理会话”时才删除该文件。

### 3. 找课程

```powershell
.\sc.cmd courses --search "概率论" --limit 20
.\sc.cmd courses --search "概率论" --limit 20 --json   # 机器可读（见“命令约定”解析提示）
```

- 用标题/教师/课程名关键词（`--search`）缩小范围；默认按上课时间倒序（`--sort VideoViewTimes` 改按播放量）。
- 输出每条带 `[序号]`、上课时间、时长、标题、教师与 `NewID`。能从用户描述唯一确定目标就直接继续；同名多节无法确定时用一句话请用户选序号。
- 公开课加 `--public`（不需要登录）。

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
.\sc.cmd download 1 --dry-run                # 只看计划/轨道/体积，不下载
```

- `ref` 可用列表序号、32 位 `NewID` 或播放页 URL。每次运行都会重新换取新的签名 URL，不需要手工复制链接。
- 单连接顺序下载，90 分钟主画面实测约 1.3–1.4 GB、约 6–8 MB/s；**下载可能持续数分钟到数十分钟**，用长时/后台方式运行，结束后读取输出或在输出目录确认。
- 成功信号：退出码 `0` 且输出最后出现 `[产物] <绝对路径>`；多段合并还会打印 `[校验] 合并后时长 <A>，分段总时长 <B>`。
- **中断/失败**（退出码 130、网络错误、`下载不完整...保留 .part`）：下载中的文件名是 `*.part`，**不要删除、改名或手工拼接**；重新运行**同一条** download 命令即可从已有字节用 HTTP `Range` 续传（服务端不支持 Range 时自动从头）。下载完成前不会去掉 `.part` 后缀。
- 只有 `.part` 会续传：已经完成的段文件（无 `.part`）重跑时**不会跳过**，会被重新下载/覆盖，所以修复问题后再重跑一次即可，不要期待它跳过已完成段。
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
- 所有写入都在仓库目录（`.smartclass\`、`downloads\`、`artifacts\`）或 `--out` 指定目录；不要动无关目录。Git 已忽略 `.smartclass/`、`downloads/`、`artifacts/`。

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

- `references/cli-reference.md`：全部子命令/参数、退出码、产物结构、JSON 字段、状态文件、接口速查。
- 仓库 `README.md`：项目说明、实测记录与限制。
