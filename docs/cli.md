# Python CLI 使用手册

## Installable Node CLI and MCP

Node 22.5 or newer is required because the MCP server reads SQLite through Node's built in `node:sqlite`. From a checkout run `npm install -g ./cli` (or `npx --package ./cli buct-sc --help`); `scripts/install-node-cli.ps1` and `scripts/install-node-cli.sh` provide install helpers. The Node commands coexist with the Python `sc` commands below.

```sh
buct-sc login
buct-sc whoami --json
buct-sc courses --search 数学 --by-day --json
buct-sc vpn config --mode webvpn --dns-servers 202.4.130.101,223.5.5.5
buct-sc vpn login
buct-sc vpn login --cookie 'wengine_vpn_ticket...=...'
buct-sc doctor --json
buct-sc mcp
buct-sc mcp config
```

Configuration defaults to `~/.buct-smartclass/config.json`; `BUCT_SC_CONFIG` selects another file. It supports `mode`, `dnsServers`, `webvpnHost`, `proxyUrl`, `dataDir`, `downloadDir`, and `vaultDir` (CLI accepts both kebab-case and camelCase flags). `dataDir` respects `BUCT_APP_DATA_DIR` and detects an existing desktop `userData/data` directory; `sessionPath` checks `BUCT_SESSION_PATH`, `<dataDir>/session.json`, `<repo>/.smartclass/session.json`, and `~/.buct-smartclass/data/session.json` so Desktop MCP and Python CLI sessions interoperate cleanly. Session and WebVPN credential files are written with owner-only permissions where supported. `--json` emits one JSON value to stdout. Configure MCP clients with the snippet from `buct-sc mcp config` and the executable path if needed.

MCP exposes course, session, study, notes, tags, doctor, export, and vault resource interfaces over JSON-RPC stdio. Local study queries use the desktop `dataDir` and vault documents under `vaultDir`.

[← 返回文档中心](README.md)

`smartclass.py` 是项目的命令行客户端，也是 Agent Skill 的默认执行内核。它只使用 Python 标准库，不依赖 Node/Electron；核心与启动器均支持 **Windows / macOS / Linux（含 WSL）**，适合脚本、自动化、远程 SSH 与不想安装桌面端的场景。

> 需要某一参数的逐项说明、退出码表或接口速查？见 [CLI 参数速查](../skills/buct-smartclass/references/cli-reference.md)。

## 1. 环境要求

- **Python 3.10+**（uv 项目通过 `.python-version` 固定 3.12）。Windows 用 `sc.cmd`（优先 DSH 自带 Python，否则 `python`，行为不变）；macOS / Linux 用 `./sc`，启动优先级为 `BUCT_SMARTCLASS_PYTHON` > `uv`（存在 `uv` 与 `pyproject.toml` 时执行 `uv run --project "$SCRIPT_DIR" --frozen python smartclass.py`）> `python3`/`python`；回退解释器低于 3.10 时报错退出 1。可用 `uv sync --locked` 准备锁定环境，或直接 `uv run --frozen buct-smartclass <命令>`。
- 跨平台终端：Windows Terminal / PowerShell 7、macOS Terminal / iTerm2、Linux 常见 UTF-8 终端均可显示终端内二维码（`login` 默认自动）；无 TTY 或脚本环境退回只保存 PNG。
- 可选：`ffmpeg` 与 `ffprobe` 在 PATH 中。仅多段合并和时长校验需要；单段下载、列表与解析不需要。
- 能访问 `https://buct.smartclass.cn` 及返回的 `.smartclass.cn` 点播子域。
- 校外访问使用 WebVPN（CLI 内置，见第 9 节）；Electron 桌面端提供 macOS 13+ Apple Silicon 与 Windows x64 绿色 EXE/ZIP（公开版本以 Releases 实际资产为准）。

## 2. 第一次使用

```powershell
git clone https://github.com/JackWPP/buct-smartclass.git
cd buct-smartclass

# Windows (PowerShell / CMD)
.\sc.cmd doctor
.\sc.cmd login
.\sc.cmd courses --search "概率论" --limit 10
.\sc.cmd inspect 1
.\sc.cmd download 1
```

```bash
# 推荐：uv 锁定环境（跨平台，仓库根执行）
uv sync --locked
uv run --frozen buct-smartclass --version     # BUCT SmartClass CLI 0.6.0
uv run --frozen buct-smartclass doctor
uv run --frozen buct-smartclass login
uv run --frozen buct-smartclass courses --search "概率论" --limit 10
uv run --frozen buct-smartclass inspect 1
uv run --frozen buct-smartclass download 1

# 构建并安装本项目的 wheel/sdist
uv build --out-dir release
```

```bash
# macOS / Linux / WSL（存在 uv 与 pyproject.toml 时 ./sc 自动走 uv run --frozen）
chmod +x sc
./sc doctor
./sc login
./sc courses --search "概率论" --limit 10
./sc inspect 1
./sc download 1

# 可选：把 launcher 安装到 PATH（默认 ~/.local/bin/buct-smartclass）
sh scripts/install-cli.sh
# Windows 等价：pwsh -File scripts/install-cli.ps1
```

- Windows `sc.cmd <参数>`、POSIX `./sc <参数>` 与 `uv run --frozen buct-smartclass <参数>` 都执行同一套 CLI；也可显式运行 `python3 smartclass.py <参数>`。POSIX `sc` 的 `BUCT_SMARTCLASS_PYTHON` 仍具有最高优先级，其次是 `uv run --project "$SCRIPT_DIR" --frozen`，最后回退 `python3`/`python`。
- `login` 会保存 `.smartclass/login_qr.png`，并在交互终端直接绘制可扫描的二维码（UTF-8 终端用半高块 ANSI，否则无颜色字符）；过期自动刷新并重绘。用手机扫码并确认后，会话写入 `.smartclass/session.json`。`--qr-render none` 可只保留 PNG；`--open-qr` 会尝试用系统查看器/浏览器打开 PNG（Windows/macOS/Linux）。
- 首次下载前先 `inspect`，确认分段数、可用轨道与各档体积。

## 3. 命令速查

### 3.1 登录与账号

| 命令 | 作用 |
|---|---|
| `sc.cmd whoami` | 检查当前会话并打印姓名/用户 ID |
| `sc.cmd whoami --json` | 输出账号 JSON（供脚本解析） |
| `sc.cmd login` | 扫码登录，保存会话；默认等待 240 秒 |
| `sc.cmd login --timeout 600 --refresh 70` | 等待最多 10 分钟，约 70 秒刷新二维码 |
| `sc.cmd login --force` | 当前会话有效时也强制重新扫码 |
| `sc.cmd login --qr-file D:\qr.png` | 指定二维码 PNG 输出路径 |
| `sc.cmd login --qr-render block` | 强制用 ANSI 半高块在终端绘制（`auto` 为默认，`plain` 无颜色字符，`none` 只用 PNG） |
| `sc.cmd login --open-qr` | 生成后用系统默认图片查看器/浏览器打开 PNG（跨平台，失败不致命） |
| `sc.cmd login --cookie "PowerCreatorCMSAuthenticationID=..."` | 从已有 Cookie 导入会话（请勿在共享终端/日志中暴露） |

会话默认保存在 `.smartclass/session.json`（源码检出时）；通过 wheel 安装运行时会改用系统用户数据目录（见第 6 节）。服务端会话约 1 小时过期；过期后重新 `login` 即可。

> macOS/Linux 下把示例中的 `sc.cmd` 替换为 `./sc` 即可。登录二维码不依赖浏览器或图形桌面，SSH 终端里也能直接显示。

**本地课程收藏**（与桌面端收藏相互独立，保存在 `.smartclass/favorites.json`）：

```powershell
sc.cmd courses --search "概率论" --limit 10
sc.cmd favorites add 1                         # 也可传 NewID 或播放页 URL
sc.cmd favorites list
sc.cmd favorites list --json
sc.cmd favorites remove 1
sc.cmd favorites clear --yes                   # 仅清空收藏，不删除已下载文件
```

**下载历史**（成功下载自动写入 `.smartclass/history.json`，最多保留 100 条）：

```powershell
sc.cmd history
sc.cmd history --limit 10 --json
sc.cmd history --clear --yes                   # 仅清空记录，不删除视频/分段
```

### 3.2 查找课程

```powershell
sc.cmd courses                               # 当前账号可见的全部录播（GetMyVideoList）
sc.cmd courses --search "线性代数"            # 标题/教师/课程名等关键词过滤
sc.cmd courses --search "概率论" --limit 10
sc.cmd courses --sort VideoViewTimes         # 按播放量排序
sc.cmd courses --public                      # 公开录播，无需登录
sc.cmd courses --include-public              # 登录列表附带公开录播
sc.cmd courses --json                        # 原始 JSON 输出
```

`courses` 会把最近一次查询结果写到 `.smartclass/courses.json`。`inspect 1` / `download 1` 的序号只对这份**最近缓存**有效；传 `--limit` 会截断缓存。传 32 位 `NewID` 或播放页 URL 可以绕过序号缓存：

```powershell
sc.cmd inspect 697836100616472d9c05f83353814488
sc.cmd inspect "https://buct.smartclass.cn/PlayPages/Video.aspx?NewID=..."
```

### 3.3 解析录播

```powershell
sc.cmd inspect 1
sc.cmd inspect 1 --track all --json
```

`inspect` 读取 `VideoSegmentInfo` 及每段的签名 `Index.json`，列出：

- 分段数量与每段时长；
- 每段所有轨道：`Video1`、`Video2`、`Video3`、`VGA`；
- 分辨率、`StartTime` 偏移与真实文件大小（如可探测）。

实例：48 分钟的《概率论与数理统计 B》通常为 1 段，包含 `Video1`（主画面）、`Video2`（学生席）、`VGA`（课件录屏）三个 1080p 原始轨道。90 分钟的跨节补课可能为 2 段，第二段可能仅有 `Video1`。

### 3.4 下载与选轨

```powershell
sc.cmd download 1                          # 默认 auto（主画面）
sc.cmd download 1 --track VGA              # 课件录屏优先，缺失段回退主画面
sc.cmd download 1 --track all --out D:\BUCT
sc.cmd download 1 --dry-run                # 只解析并展示计划，不下载
sc.cmd download 1 --no-merge               # 多段只下载，不合并
sc.cmd download 1 --keep-parts             # 合并成功后仍保留分段
sc.cmd download 1 --reencode               # 合并时重新编码（流参数不一致时使用）
sc.cmd download 1 --force                  # 忽略已有成片/断点，强制重新下载
sc.cmd download 1 --quiet                  # 不显示实时进度（保留计划/产物/摘要）
```

轨道选择规则：

| 参数 | 顺序 | 结果 |
|---|---|---|
| `auto`（默认） | `Video1 → Video2 → Video3 → VGA` | 每段取第一个可用轨道；单段直接成片，多段自动合并 |
| `VGA` | `VGA → Video1 → Video2 → Video3` | 适合课件录屏；没有录屏的段回退主画面 |
| `all` | 全部轨道 | 不合并，保存到 `parts/`，体积最大 |
| 自定义 | 如 `Video1,VGA` | 按优先级为每段选轨 |

输出结构（默认 `downloads/`，可用 `--out` 改变）：

```text
downloads/
└── <标题>__<NewID 前 8 位>/
    ├── video.json                         # 分段、轨道、文件大小与解析时间
    ├── parts/                             # 多段或 all 模式的分段缓存
    │   ├── seg01_Video1.mp4
    │   └── seg02_Video1.mp4
    └── <标题>__Video1-Video1.mp4          # 合并后的成片（已清理分段）
```

### 3.5 下载进度、跳过已完成与断点续传

- 下载中的文件名为 `*.part`，完成后才去掉 `.part`。
- 重新运行**同一条** `download` 命令即可从已有字节续传；服务端不支持 Range 时自动从头开始。
- 默认进度：在交互终端刷新单行进度条（总百分比、字节、速度、ETA）；重定向到日志/Agent 时每约 10% 输出一行 `[进度]`；`--quiet` 可关闭进度但保留计划、产物与摘要。
- **已完成会跳过**：大小匹配的成片/分段直接复用；多段最终成片已存在且 ffprobe 时长正常时整条任务直接 `[跳过]`。`--force` 可强制重新下载/重新处理。
- 计划阶段会先 HEAD 探测所选轨道大小、计算本次还需下载的字节并检查目标磁盘可用空间；明显不足会立即报错，不会先下载再失败。
- HTTP 401/403（签名过期）会立即报“签名链接已过期”并保留 `.part`，重跑同一命令会换新链接续传；HTTP 416 自动重置无效断点，404 直接报资源不存在。其余网络错误自动重试（默认 4 次，指数退避）；`--retries N` 可调。
- 长时下载建议放后台/终端复用；按 `Ctrl+C` 退出码为 130，`.part` 会保留。
- 长中文文件名按 **UTF-8 字节**截断：单段文件名/目录名上限 120 字节；多段合并名对完整 `标题__轨道序列` 使用 240 字节上限后再追加 `.mp4`，避免超过 APFS 255 字节限制（Linux/其它文件系统同样生效）。
- 关于多线程：当前下载为单连接顺序流，稳定且易于续传；不要同时启动多个相同输出目录的下载进程。

## 4. 退出码

| 退出码 | 含义 |
|---|---|
| `0` | 成功（包括 `--dry-run`、`--list-tracks`、`--track all`、`doctor` 有可用路径） |
| `1` | 业务、登录、DNS/网络、WebVPN、签名过期或参数错误（stderr 带 `[DNS/网络]`、`[WebVPN]`、`[下载]` 等分类） |
| `2` | 下载已落盘但合并/时长校验失败，分段保留；或 argparse 用法错误 |
| `130` | 用户按 `Ctrl+C` 中断，`.part` 保留可续传 |

## 5. 常见场景示例

```powershell
# 把《线性代数》最新一节课按课件录屏优先下载到 D:\BUCT
sc.cmd courses --search "线性代数" --limit 10
sc.cmd download 1 --track VGA --out D:\BUCT

# 公开课下载全部机位并保存到当前目录
sc.cmd courses --public --search "急救"
sc.cmd inspect <NewID> --track all
sc.cmd download <NewID> --track all --out .

# 用已有 Cookie 导入（避免把值写进命令历史？可改用交互式扫码更安全）
sc.cmd login --cookie "PowerCreatorCMSAuthenticationID=..."

# 只读核对已有产物（需要 ffprobe）
pwsh -File .\skills\buct-smartclass\scripts\verify-download.ps1 -Path "D:\BUCT\<录播目录>"
```

## 6. 状态文件与检查

默认数据目录（`DATA_DIR`）的选择规则：

- **源码检出**（仓库根存在 `sc` 且非 frozen）：仍为仓库根，保持 `.smartclass/`、`downloads/` 与 Agent 现有契约；`uv run` 的可编辑源码运行也写仓库。
- **wheel 安装或 frozen 发行**：使用用户数据目录，不写入 `site-packages`：
  - Windows：`%LOCALAPPDATA%\BUCTSmartClass`（未设置时 `~\\AppData\\Local\\BUCTSmartClass`）
  - macOS：`~/Library/Application Support/BUCTSmartClass`
  - 其它平台：`$XDG_DATA_HOME/BUCTSmartClass`（未设置时 `~/.local/share/BUCTSmartClass`）

| 路径（默认 `DATA_DIR/`） | 作用 | 是否可安全删除 |
|---|---|---|
| `.smartclass/session.json` | 登录 Cookie（敏感） | 仅在要退出登录/重建会话时删除 |
| `.smartclass/courses.json` | 最近课程列表缓存 | 可随时删除，`courses` 会重建 |
| `.smartclass/login_qr.png` | 最近登录二维码（过期无效） | 可删除 |
| `.smartclass/verification.json` | 开发/测试摘要（可能含账号昵称；Git 忽略） | 可删除 |
| `<录播目录>/video.json` | 该次下载的解析计划 | 保留便于排查 |
| `*.part` | 未完成下载的断点 | 仅在不再续传时删除 |

## 7. 限制

- 启用了播放密码/答题流程的录播暂未支持，会明确报错。
- 纯云端点播（没有 `VideoSegmentInfo`/本地分段）或只提供 `DownFileUrl` 的资源暂未适配。
- 仅针对 `buct.smartclass.cn` 当前网页接口实现；若站点更换 CSRF 算法、接口字段或登录方式，需要更新代码。
- 遵守你的学校/平台使用条款，仅下载你有权访问的课程供个人学习。

## 8. 网络诊断、Clash 与 DNS 直连（v0.4.0 CLI）

CLI 现在内置两层 DNS：直接向 `202.4.130.101`（校园 DNS）、`223.5.5.5`、`119.29.29.29` 查询 A 记录，并拒绝 `198.18.0.0/15` 等 Clash/TUN 伪 IP；随后把真实 IP 固定到 HTTPS 连接中，同时保留原 Host 与 TLS SNI。同时显式绕过 `HTTP(S)_PROXY/ALL_PROXY` 环境变量，避免请求被代理再次改写到伪 IP 或形成环路。

```powershell
sc.cmd doctor                    # 人类可读诊断：DNS/直连/WebVPN/会话/代理/ffmpeg/磁盘
sc.cmd doctor --json             # Agent/脚本解析用
sc.cmd --dns-server 202.4.130.101 doctor
sc.cmd --dns-server 202.4.130.101,223.5.5.5 courses --public --limit 3
sc.cmd --no-direct-dns doctor    # 排查：临时使用系统 DNS
```

- 环境变量 `BUCT_DNS_SERVERS=202.4.130.101,223.5.5.5` 可持久指定服务器；值 `system` 等同 `--no-direct-dns`。
- 默认直连 DNS 结果缓存 30–1800 秒；系统解析仅在直连 DNS 全部失败后作兜底，且同样会过滤伪 IP。
- `doctor` 退出码 0 表示直连或 WebVPN 至少一条路径可用；1 表示均不可用。诊断报告不会打印 Cookie 或 WebVPN ticket 值。
- `--base-url` 仍可指向其它站点，但直连 DNS、证书放行与 WebVPN 编码主要针对 `*.smartclass.cn` / `buct.edu.cn` 设计。
- Clash 环境建议保留代理软件即可，不需要为了本项目完全关闭它；先看 `doctor` 中“直连 DNS 服务器”和 `https://buct.smartclass.cn` 的直连结果。

## 9. 校外访问：WebVPN 透传（v0.4.0）

CLI 参考了同作者项目 [`JackWPP/buct-graduate-helper`](https://github.com/JackWPP/buct-graduate-helper) 的 BUCT wengine WebVPN 方案：

- 目标站点主机名用 `AES-128-CFB(key=iv="wrdvpnisthebest!")` 加密，拼为 `https://w.buct.edu.cn/https[-port]/<token>/<path>`；
- API 与点播 MP4（含 `:8010` 非标准端口）都会自动重写为 WebVPN 路径；
- 通过 `sidportal.buct.edu.cn` 原生统一身份认证（学号/密码 AES-128-ECB + 可选短信 2FA）换取 `wengine_vpn_ticket*`；
- 已有登录会话 Cookie 在 `--webvpn` 模式下复用；SSO Cookie 可支持 ticket 过期时静默续签。

### 首次认证（只需用户本人操作一次）

```powershell
sc.cmd webvpn login
```

- 交互输入学号与密码（密码 `getpass`，不回显、不保存）；若学校要求短信二次认证，会自动发送并提示输入验证码（同样不回显）。
- 也可在浏览器登录 WebVPN 后导入 Cookie 中的 ticket：

```powershell
sc.cmd webvpn login --cookie "wengine_vpn_ticketw_buct_edu_cn=..."
```

- 认证成功 ticket 保存到 `.smartclass/webvpn.json`（0600，敏感，勿分享/提交）。

### 使用透传

全局 `--webvpn` 必须放在子命令**之前**：

```powershell
sc.cmd webvpn status
sc.cmd --webvpn whoami
sc.cmd --webvpn courses --search "概率论" --limit 10
sc.cmd --webvpn inspect 1
sc.cmd --webvpn download 1 --track VGA --out D:\BUCT
```

- **已有智慧课堂会话可直接复用**：如果 `.smartclass/session.json` 仍有效，完成 WebVPN 认证后无需再次扫码；若站点会话过期，执行 `sc.cmd --webvpn login` 重新扫码。
- `webvpn status` 展示 `valid / expired / missing / offline`（不显示 ticket），有效返回 0，其它返回 1。
- `webvpn logout` 只清 ticket，不影响智慧课堂 session；`webvpn url <https://...>` 可查看编码后的地址。
- ticket 过期时先尝试用留存 SSO Cookie 静默续签；失败会提示重新 `webvpn login`。
- WebVPN 请求仍走直连 DNS 解析 `w.buct.edu.cn`；所有请求绕过系统代理。

> **范围**：WebVPN 透传在 **CLI、Agent Skill 与 Electron 桌面端**均完整提供。桌面端点击顶部 **WebVPN** 即可用统一身份认证（含短信二次认证）或浏览器 ticket 导入，认证成功后自动启用并覆盖扫码/列表/解析/下载全链路。CLI 与桌面端的 WebVPN 凭据各自独立保存：CLI 在 `.smartclass/webvpn.json`，桌面端由系统安全存储加密在 `userData/data/webvpn.bin`。

返回：[文档中心](README.md) · [Agent Skill 说明](agent-skill.md) · [故障排查](troubleshooting.md)
