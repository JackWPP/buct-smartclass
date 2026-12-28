# BUCT 智慧课堂 CLI 参考（供 Agent / 维护者查阅）

入口：仓库根目录的 `sc.cmd`（Windows，优先本机 DSH 自带 Python，否则 PATH 中的 `python`）、`./sc`（macOS/Linux/WSL，优先级 `BUCT_SMARTCLASS_PYTHON` > `uv` > `python3`/`python`；存在 `uv` 与 `pyproject.toml` 时执行 `uv run --project "$SCRIPT_DIR" --frozen python "$SCRIPT_DIR/smartclass.py"`），或 `uv run --frozen buct-smartclass <命令>` / `python smartclass.py <命令>`。`uv sync --locked` 建立锁定环境（Python 3.12），`uv build --out-dir release` 生成 wheel/sdist。
本文件描述的命令行接口以仓库当前 `smartclass.py` 的 argparse 定义为准；如二者不一致，以 `sc.cmd <命令> --help`、`./sc <命令> --help` 与源码为准。

## 全局选项（写在子命令之前）

| 选项 | 默认值 | 说明 |
|---|---|---|
| `--base-url URL` | `https://buct.smartclass.cn` | 站点根地址 |
| `--session PATH` | `<仓库>\.smartclass\session.json` | 会话文件（敏感） |
| `--catalog PATH` | `<仓库>\.smartclass\courses.json` | 课程列表缓存；序号 ref 依赖它 |
| `--csrf-key KEY` | 内置 BUCT 当前 key | 站点轮换 csrkKey 时才需要覆盖 |
| `--timeout SECONDS` | `30` | HTTP 超时 |
| `--verbose` | 关 | 打印请求 URL（不打印 Cookie） |
| `--version` | — | 打印 `BUCT SmartClass CLI 0.4.1` |
| `--webvpn` | 关 | 通过 `w.buct.edu.cn` 透传所有 API 与 MP4 请求（需先 `webvpn login`） |
| `--dns-server LIST` | 环境 `BUCT_DNS_SERVERS`，否则 `202.4.130.101,223.5.5.5,119.29.29.29` | 绕过系统/代理 DNS 的直连解析服务器；`system` 表示放弃直连 DNS |
| `--no-direct-dns` | 关 | 禁用直连 DNS 覆盖，使用系统 DNS（排查用） |

## 子命令

### `login` — 扫码登录并保存会话

| 选项 | 默认 | 说明 |
|---|---|---|
| `--force` | 关 | 已有有效会话也强制重新扫码 |
| `--timeout SECONDS` | `240` | 等待扫码的总时长（`--refresh` 默认 80 秒刷新二维码） |
| `--refresh SECONDS` | `80` | 二维码自动刷新间隔；已扫码待确认时不刷新 |
| `--qr-file PATH` | `<仓库>\.smartclass\login_qr.png` | 二维码 PNG 输出位置（同目录会写同名 `.json` 元数据） |
| `--qr-box N` | `14` | 二维码像素块大小 |
| `--print-url` | 关 | 在终端打印二维码内容 URL（Agent 一般不要用） |
| `--quiet` | 关 | 不打印过程提示 |
| `--cookie "name=value; ..."` | — | 用户主动导入已有 Cookie，不扫码（Agent 不得向用户索要） |

- 不带 `--force` 时会先检查现有会话：有效则打印“当前会话仍有效”并直接退出 0。
- 成功时打印 `登录成功：<用户>` 与 `会话已保存：<路径>`；用户信息来自 `GetCurrentUser`。
- 二维码约 90 秒 TTL，CLI 约每 80 秒自动换码重写同一 PNG；过期状态自动刷新。
- 二维码内容 URL 形如 `https://test1.smartclass.cn:4430/scanLogin?guid=...&from=pc`（仅用于手机扫码，不是 API 凭据）。

### `whoami` — 当前登录用户

- `whoami [--json]`。无会话/会话过期：退出码 1，stderr `尚未登录。请运行：python smartclass.py login` 或 `会话无效或已过期...`。
- `--json` 输出：先一行 `已登录：<姓名>，UserID=...，UserType=...`，随后是 `GetCurrentUser` 的 `Value` 对象（JSON）。

### `webvpn` — WebVPN 透传认证

- `webvpn login [--username 学号] [--password ...] [--cookie "wengine_vpn_ticket...=..."]`
  - 默认交互输入学号/密码（`getpass`，不回显、不保存密码）；按学校要求可能进入短信二次认证（验证码同样不回显）。
  - 成功保存 `wengine_vpn_ticket*` 到 `.smartclass\webvpn.json`（0600，敏感）；若 SSO 成功同时保存 sidportal Cookie 供静默续签。
  - `--cookie` 用于导入浏览器已登录 WebVPN 的 ticket，不触发 SSO。
  - 输出不包含密码、验证码或 ticket 值。
- `webvpn status` → 状态 `valid | expired | missing | offline`；有效返回 0，其它返回 1；过期时自动尝试 SSO 静默续签。
- `webvpn logout` → 清 ticket 文件与内存 ticket；不删除 `session.json`。
- `webvpn url <https://...>` → 打印 wengine 编码后的 `https://w.buct.edu.cn/<proto>/<token>/<path>?...`，不访问网络。
- 启用透传：全局 `--webvpn` 必须位于子命令之前，例如 `python smartclass.py --webvpn courses`。API 与 VOD（含 `:8010` 等非标准端口）都会被改写到 `w.buct.edu.cn`；目标 Cookie 与 ticket 自动随请求发送。
- 现有智慧课堂 `session` 可直接复用；若站点会话过期，用 `--webvpn login` 重新扫码。WebVPN ticket 过期先尝试 SSO 静默续签，失败才提示重新 `webvpn login`。

### `doctor` — 网络/环境诊断

- `doctor [--json] [--out DIR]`：检查直连 DNS（校园 DNS + 公共回退）、系统解析与 198.18/15 伪 IP、直连 HTTPS、WebVPN 门户与 ticket、登录会话、HTTP(S)_PROXY 环境、FFmpeg/FFprobe、输出磁盘可用空间。
- 退出码 0 表示直连或 WebVPN 至少一条路径可用；两者都不可用返回 1。
- 网络层默认显式绕过 `HTTP(S)_PROXY/ALL_PROXY`，用直连 DNS 结果固定 IP（SNI/Host 保持）。`DNS_ERROR` 会包含尝试过的 DNS 与伪 IP 信息。

### `courses` — 拉取课程/录播列表并缓存

| 选项 | 默认 | 说明 |
|---|---|---|
| `--public` | 关 | 公开录播（`GetPublicVideos`，无需登录） |
| `--scope my\|visible\|public` | `my` | `my`=本人录播（默认，实测可用）；`visible`=仅登录可见（实测 0 条）；`public`=公开 |
| `--search, -s KEYWORD` | 空 | 过滤 `Title/Teachers/CourseName/Tags/TeachingBuildingName/ClassRoomName/Summary`（不区分大小写） |
| `--limit, -n N` | `0`（全部） | 最多保留 N 条到输出与缓存（**会截断缓存**） |
| `--page-size N` | `50` | 接口分页大小 |
| `--sort StartTime\|VideoViewTimes` | `StartTime` | 排序字段 |
| `--order 1\|0` | `1` | 1 降序，0 升序 |
| `--include-public` | 关 | 请求附带 `IncludePublic=true` |
| `--json` | 关 | 输出 items 数组（JSON） |

- 每条显示：`[序号] 上课时间 时长 标题` + `教师 | NewID=<32 位>`。
- 缓存 `<catalog>` 结构：`{base_url, saved_at, mode, count, items[]}`；`count` 是过滤后的总数，`items` 可能被 `--limit` 截断。
- 序号解析：`ref` 为纯数字时按缓存 `items` 第 N 条（从 1 开始）；超出范围会报错；缓存不存在时提示先运行 `courses`。

### `inspect` — 解析录播（不下载）

- `inspect <ref> [--track auto|all|VGA|Video1|Video2|Video3|逗号组合] [--json]`。
- `ref`：缓存序号、NewID（16–64 位十六进制/连字符，常见为 32 位）、播放页 URL（`.../PlayPages/Video.aspx?NewID=...` 或路径 `/video/play/<id>`）。
- 逐段读取 `Index.json` 清单并列出各段轨道、分辨率、偏移、大小；文本模式用 `*` 标出当前 `--track` 会选的轨道。
- 也可直接 `download <ref> --dry-run` 或 `--list-tracks` 查看计划。

### `download` — 下载（断点续传；多段单轨自动合并）

| 选项 | 默认 | 说明 |
|---|---|---|
| `--out, -o DIR` | `<DATA_DIR>/downloads`（源码检出席为 `<仓库>/downloads`） | 输出根目录 |
| `--track, -t MODE` | `auto` | 见下表 |
| `--no-merge` | 合并开启 | 多段只下载到 `parts\`，不合并 |
| `--keep-parts` | 关 | 合并成功后仍保留 `parts\` 分段 |
| `--reencode` | 关 | 合并时用 ffmpeg 重新编码（libx264/aac），兼容流参数不一致 |
| `--retries N` | `4` | 单文件网络重试次数（退避 1/2/4/8… 秒，上限 10 秒） |
| `--force` | 关 | 忽略已存在成片/分段与 `.part`，强制重新下载 |
| `--quiet`, `--no-progress` | 关 | 不显示实时进度；保留计划/跳过/完成/产物/摘要 |
| `--probe` | 关 | 兼容选项：现在默认总会 HEAD 探测所选轨道大小 |
| `--dry-run` | 关 | 只解析并打印计划/体积，不创建下载；会创建录播目录并写 `video.json` |
| `--list-tracks` | 关 | 只打印每段最终选中的轨道名 |

轨道模式（`choose_tracks`）：

| 值 | 每段选择逻辑 |
|---|---|
| `auto` / `primary`（默认） | `Video1 → Video2 → Video3 → VGA` 中第一个可用者 |
| `VGA` / `screen` / `slides` | `VGA → Video1 → Video2 → Video3` 中第一个可用者（无 VGA 的段回退 Video1） |
| `all` | 该段全部轨道；**自动关闭合并**；每段可多文件 |
| 逗号列表（如 `VGA,Video1`） | 按给出的优先级选第一个可用者；未知名称报错 |

下载行为要点：

- 每个文件先写入 `<dest>.part`，按 `Range` 从已有字节续传；服务端忽略 Range（返回 200）时自动从头。校验 `206 Content-Range` 起始位置与本地 offset 一致；`.part` 超过预期会重置；结束后校对实际字节数一致才 `os.replace`。
- **默认跳过已完成**：大小匹配的正式文件（单段产物或 `parts\segNN_Track.mp4`）直接复用并打印 `[跳过]`；多段最终成片已存在且 ffprobe 时长正常时整条任务直接返回 `[跳过]`，不重新下载。`--force` 强制重新处理。
- **链接过期快速失败**：HTTP 401/403 立即抛 `签名链接已过期或无权访问`（不浪费重试），`.part` 保留；重跑同一命令获取新签名 URL 后续传。HTTP 416 自动重置无效断点，404 直接失败。
- **进度**：默认 TTY 单行刷新（总百分比、字节、速度、ETA）；管道/日志每约 10% 输出 `[进度]`；`--quiet` 可关。计划阶段检查可用空间，空间不足直接报错不开始下载。
- 单段单轨：直接写 `<标题>.mp4` 到录播目录。
- 多段且每段恰选一轨且未加 `--no-merge`：先全部下到 `parts\segNN_<Track>.mp4`，再 `ffmpeg -f concat -c copy -movflags +faststart` 合并为 `<标题>__<Track-Track...>.mp4`；成功后默认删除分段（`--keep-parts` 保留）。
- 合并后若 ffprobe 可用：打印 `[校验] 合并后时长 A，分段总时长 B，大小 S`；`|A-B| > max(10 秒, 3%)` 时打印警告、保留分段并返回 2。ffprobe 不可用则打印“未校验时长”并返回 0。
- 合并失败/缺 ffmpeg：打印 `[警告] ...；分段位于 <parts>`，返回 2，分段保留。
- `--track all` 或 `--no-merge` 正常完成：返回 0，打印 `[产物] N 个轨道文件已保存到 <...\parts>`。
- `--track VGA` 多段全为 VGA 时合并名为 `<标题>__VGA-VGA.mp4`；混合时为 `<标题>__VGA-Video1.mp4`。

## 退出码

| 码 | 含义 |
|---|---|
| `0` | 成功（含有效会话直接返回、`--dry-run`、`--list-tracks`、`--track all`、`--no-merge`、`doctor` 有可用路径） |
| `1` | `SmartClassError` 及其子类：未登录/会话过期、API `Success=false`、DNS/网络错误、WebVPN 认证/过期、签名链接过期、磁盘空间不足、不支持的录播、下载重试耗尽、`webvpn status` 或 `doctor` 不可用等（stderr 带对应分类前缀） |
| `2` | 下载完成后合并失败或缺 ffmpeg，或合并后时长偏差超限（分段保留）；argparse 用法错误同样为 2 |
| `130` | Ctrl+C 中断；`.part` 保留可续传 |

## 标准输出标记（便于脚本/Agent 取结果）

`[列表]`、`[解析] NewID=...`、`[录播]`、`[计划] 输出目录：<绝对路径>`、`[计划] ...原始总大小...本次约需下载...`、`[跳过]`、`[修复]`、`[进度]`、`[下载]`、`[重试]`、`[完成]`、`[合并]`、`[校验]`、`[摘要]`、`[警告]`、`[提示]`、`[演练]`、`[产物] <绝对路径>`、`[二维码] 已生成：<路径>`、`[状态] 等待扫码/已扫码，等待手机端确认/登录成功/二维码已过期，自动刷新`、`登录成功：`、`会话已保存：`、`当前会话仍有效：`、`共 N 条，已保存到 ...`、WebVPN 状态/认证成功提示（不含 ticket 值）。

`--json` 输出并非整段纯 JSON：`whoami --json`、`inspect --json` 先有一行人类输出，`courses --json` 的数组前后还有 `[列表]`/`共 N 条` 行。提取时取第一个**独占一行**的 `{` 或 `[` 到配对的结束行；或直接读 `courses.json` / 录播目录 `video.json`。

## JSON 结构

`inspect --json`（以及 `download --dry-run` 写出的 `<录播目录>\video.json` 基础字段）：

```json
{
  "new_id": "...", "video_id": "...", "title": "...", "duration": 5398.0,
  "track_mode": "auto", "selected_track_names": ["Video1", "Video1"],
  "segments": [
    {
      "index": 1, "segment_id": "39244170", "duration": 2933.0, "resource_mode": 1,
      "tracks": [
        {"name": "Video1", "src": "Video1.mp4", "width": 1920, "height": 1080,
         "start_time": 0, "size": 770000000, "url": "https://.../Video1.mp4"}
      ]
    }
  ],
  "manifests": {"seg01": { }}
}
```

`download` 实际运行时还会向 `video.json` 追加：`selected_tracks`（每段选中的 `{name, src, url(不含签名查询串), size}`）与 `resolved_at`。`url` 去掉了 `timestamp/authKey` 签名，不能当下载链接复用；每次运行由 CLI 重新换取。

## 状态文件（源码检出默认在 `<仓库>\.smartclass\`；wheel/frozen 安装在平台用户数据目录）

数据目录（`DATA_DIR`）选择：源码检出（`BASE_DIR/sc` 是文件且非 frozen）仍为仓库根；wheel/frozen 使用用户数据目录——Windows `%LOCALAPPDATA%\BUCTSmartClass`（未设置时 `~\AppData\Local\BUCTSmartClass`）、macOS `~/Library/Application Support/BUCTSmartClass`、其它 `$XDG_DATA_HOME/BUCTSmartClass`（未设置时 `~/.local/share/BUCTSmartClass`）。`--session`/`--catalog`/`--out` 可显式覆盖；不会写入 `site-packages`。

| 文件 | 内容 | 敏感性 |
|---|---|---|
| `session.json` | `{base_url, saved_at, user, cookies[]}` 登录会话 | **敏感凭据**：不打印、不分享、不提交 |
| `webvpn.json` | `{ticket_name, ticket_value, sso_cookies[], last_validated_at}` WebVPN 凭据 | **敏感凭据**：不打印、不分享、不提交 |
| `courses.json` | 最近一次 `courses` 列表缓存 | 普通（含课程信息） |
| `login_qr.png` / `login_qr.json` | 当前二维码 PNG 与 `{guid,url,created_at,ttl_seconds,qr_file}` | 过期即无效 |
| `agent-login.log` / `agent-login.err.log` | `scripts/start-login.ps1` 重定向的登录日志 | 普通 |
| `verification.json` | 实测摘要（若存在；不含 Cookie） | 普通 |

## 输出目录结构

```text
<out>/
└── <标题>__<NewID 前 8 位>/
    ├── video.json
    ├── <标题>.mp4                       # 单段单轨
    ├── <标题>__Video1-Video1.mp4        # 多段合并（轨道序列随实际选择变化）
    └── parts/
        ├── seg01_Video1.mp4
        └── seg02_Video1.mp4             # 仅 --no-merge / all / 合并失败 / --keep-parts
```

标题经 `safe_filename` 处理（去除 `<>:"/\|?*` 与控制字符、合并空白，按 **UTF-8 字节**截断到 120 字节，按完整 Unicode 码点截断，不会产生半个代理对或无效 UTF-8）；多段合并名对完整 `标题__轨道序列` 使用 240 字节上限后再追加 `.mp4`（避免 APFS 255 字节限制）。目录名用“清理后的标题 + `__` + NewID 前 8 位”，因此只凭标题可能无法精确预测目录，以 `[计划] 输出目录：` 或 `[产物]` 行为准。

## 接口速查（站点改版时维护用）

| 用途 | 请求 |
|---|---|
| 获取扫码 GUID | `GET /Scan/ScanLogin/CreateGuid` → `Value.guid`，TTL 约 90s |
| 轮询扫码状态 | `GET /Scan/ScanLogin/GetStatus?guid=...`，状态 `WaitingScan/WaitingConfirm/Success/Expired` |
| 当前账号 | `GET /Webapi/V1/User/GetCurrentUser`（需 Cookie + CSRF） |
| 本人录播 | `GET /Webapi/V1/Video/GetMyVideoList?PageSize=50&PageNumber=N&Sort=StartTime&Order=1&csrkToken=...` |
| 公开/可见录播 | `GET /Webapi/V1/Video/GetPublicVideos`、`GET /Webapi/V1/Video/GetLoginVisibleVideos` |
| 录播详情 | `GET /Video/GetVideoInfoDtoByID?NewId=...&isGetLink=true&isloadstudent=true&csrkToken=...` |
| 分段清单 | `Value.VideoSegmentInfo[i].IndexJsonFileUri` → 内容为 `var Info={...}` |
| 原始 MP4 | 取 `IndexJsonFileUri` 的目录与查询串，拼 `/<Video1|Video2|VGA>.mp4?timestamp=...&authKey=...` |

普通接口需附 `csrkToken`：把当前毫秒时间戳的 13 位数字逐位映射为内置 `csrkKey` 的字符；站点轮换时用 `--csrf-key` 覆盖。时间展示按 `Asia/Shanghai`。

## 已知限制（CLI 明确报错，不生成损坏文件）

- 启用播放密码/答题的录播：`该录播启用了播放密码，当前工具未包含密码/答题流程。`
- 纯云端点播（无 `VideoSegmentInfo` 本地分段）或尚未转码：`没有可解析的本地视频分段...`。
- 只有单文件 `DownFileUrl` 的录播：报错并提示提交样本适配。
- 智慧课堂站点登录仅支持扫码与 Cookie 导入；WebVPN 登录支持统一身份认证（学号密码 + 可能的短信二次认证）与浏览器 ticket 导入。不处理图形验证码/滑块。
- 站点/代理使用私有 CA 时，工具仅对 `smartclass.cn` 及其点播子域按浏览器行为放宽 HTTPS 证书校验。

## 实测参考（2026-12-28，可能随课程/站点变化）

- 48 分钟《概率论》单段：`Video1` 734.74 MB、`Video2` 734.95 MB、`VGA` 527.63 MB（三轨均为 1920×1080，offset 0）。
- 90 分钟补课（公开，2 段）：第 1 段 3 轨，第 2 段仅 `Video1`；合并产物约 1.396 GB、5398.3 秒。
- 3 分 21 秒《高级财务管理》`Video1`：78.58 MB、201.28 秒；截断成 `.part` 后重跑从 10 MB 处以 HTTP 206 续传完成。
- 下载为单连接顺序进行（实测约 6–8 MB/s）；`all` 每节约 1.9–2.1 GB。实际体积以 `inspect`/`--dry-run` 为准。

## `scripts/` 辅助脚本（本 skill 自带，均调用仓库 CLI）

| 脚本 | 用途 |
|---|---|
| `start-login.ps1 [-TimeoutSec 600] [-Force] [-WebVpn] [-ProjectRoot <dir>]` | 后台启动 `sc.cmd [--webvpn] login`，日志写到 `.smartclass\agent-login.log` / `.err.log`，打印 `pid/root/log/errlog/qr` |
| `diagnose.ps1 [-Json] [-Out <dir>] [-ProjectRoot <dir>]` | 调用 `sc.cmd doctor`，只读输出 DNS/代理/WebVPN/会话/FFmpeg/磁盘诊断 |
| `verify-download.ps1 -Path <文件或目录>` | 只读核对产物：最终 MP4、`parts`、大小、ffprobe 时长、`video.json`、`.part`/`.merging` 残留；完成返回 0，不完整返回 2 |

脚本按以下顺序定位仓库根（需同时含 `smartclass.py` 与 `sc.cmd`）：`-ProjectRoot` → 环境变量 `BUCT_SMARTCLASS_HOME` → skill 目录的 `project-root.txt`（安装脚本写入）→ skill 目录上两级（仓库内布局）→ 若 skill 目录是联接则看其目标的上级 → 从当前目录逐级向上。没有内置任何作者本机绝对路径。
