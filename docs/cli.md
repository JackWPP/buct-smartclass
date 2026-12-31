# CLI 与 MCP Server 使用手册

[← 返回文档中心](README.md)

BUCT SmartClass v0.7.0 同时提供两套互补的命令行入口：

1. **Node Agent CLI + 内置 MCP Server（`buct-sc`，Node >= 22.5）**：面向 AI 宿主与日常脚本，支持课程/课表、SQLite 本地学习成果、收藏/标签、任务状态及标准 stdio MCP。
2. **Python 下载 CLI（`smartclass.py` / `sc.cmd` / `./sc` / `uv`）**：零第三方依赖（Python 3.10+），专注录播检索、轨道解析、断点续传下载、多段合并校验与 `sc study` 导出。

> Python 下载参数的逐项速查另见 [CLI 参数速查](../skills/buct-smartclass/references/cli-reference.md) 与 [本地学习成果 API](../skills/buct-smartclass/references/study-api.md)。

---

## 第一部分：Node CLI 与内置 MCP Server（`buct-sc`）

### 1.1 安装与配置

需要 **Node.js >= 22.5**（MCP 与本地知识库读取依赖内置 `node:sqlite`）：

```bash
# 仓库根全局安装（或使用辅助脚本）
npm install -g ./cli
# Windows 辅助脚本：pwsh -File scripts/install-node-cli.ps1
# macOS/Linux 辅助脚本：sh scripts/install-node-cli.sh

# 临时免安装执行
npx --package ./cli buct-sc --help
```

- 配置文件默认位于 `~/.buct-smartclass/config.json`（可用 `BUCT_SC_CONFIG` 覆盖），支持字段：`mode`（`auto | direct | webvpn`）、`dnsServers`、`webvpnHost`、`proxyUrl`、`dataDir`、`downloadDir`、`vaultDir`。
- 安装脚本说明：`scripts/install-node-cli.sh` 依赖仓库中的 `desktop/src/core.js` 并以符号链接形式安装，请保留仓库目录不要移动或删除；若 `buct-sc` 不在 `PATH`，将 `npm prefix -g` 下的 `bin` 目录加入 `PATH`。
- 数据与会话自动互通：`dataDir` 优先 `config.json` 的 `dataDir`，其次 `BUCT_APP_DATA_DIR`，再其次自动探测桌面端 `userData/data`；`sessionPath` 依次探测 `BUCT_SESSION_PATH`、`<dataDir>/session.json`、`<repo>/.smartclass/session.json`、`~/.buct-smartclass/data/session.json`。若尚无 `session.json` 且 `dataDir` 为自动探测的 Electron `Application Support` / `AppData` 目录，新明文会话会落到 `<repo>/.smartclass/session.json` 或 `~/.buct-smartclass/data/session.json`，不会写入 Electron 钥匙串/DPAPI 管理的数据目录。凭据文件以 `0600` 权限写入。
- 加 `--json` 时，stdout 严格输出单一 JSON 值，便于脚本或 Agent 解析。

### 1.2 常用命令

```bash
buct-sc doctor --json                                         # 诊断 DNS/直连/WebVPN/会话/FFmpeg/SQLite
buct-sc login                                                 # 终端半高块二维码登录（同时写 login_qr.png）
buct-sc whoami --json                                         # 检查登录态
buct-sc session sync --json                                   # 校验并报告当前会话路径
buct-sc logout                                                # 移除当前会话文件

buct-sc courses --search "概率论" --by-day --json              # 按课程/按日聚合（也支持 --by-week、--limit）
buct-sc timetable --week 5 --json                             # 按周次与节次输出“一次课”课表
buct-sc inspect <NewID> --track auto --json                   # 解析分段与轨道（签名查询串已脱敏）

buct-sc favorites list|add|remove|toggle <NewID> --json       # 读写桌面 SQLite 收藏
buct-sc tags list|add|remove [<NewID> <tag>] --json           # 读写桌面 SQLite 标签
buct-sc pipeline --json                                       # 查询桌面批量任务队列状态

buct-sc study list|show|export ...                            # 透传 study-cli（4 种导出格式，见下）

buct-sc vpn config --mode webvpn --dns-servers 202.4.130.101,223.5.5.5
buct-sc vpn login                                             # 交互式学号/密码（不回显）+ 可选短信 2FA
buct-sc vpn login --cookie "wengine_vpn_ticket...=..."        # 导入浏览器 ticket
buct-sc vpn status --json
buct-sc vpn logout
```

### 1.3 内置 stdio MCP Server（`buct-sc mcp`）

```bash
buct-sc mcp config    # 输出标准 mcpServers JSON 配置片段（macOS 自动输出 Node 与脚本绝对路径及 BUCT_APP_DATA_DIR）
buct-sc mcp           # 启动 JSON-RPC 2.0 stdio MCP 服务
```

已暴露 **9 个工具** 与 **3 个只读资源**（严格隔离敏感凭据，不返回 Cookie、ticket、API Key 或签名查询串）：

| MCP 工具名 | 作用 |
| --- | --- |
| `smartclass_doctor` | 检查校园 DNS、直连、WebVPN、会话、FFmpeg 与 SQLite 状态 |
| `smartclass_list_courses` | 列出聚合课程（支持 `search`、`limit`、`byDay`、`byWeek`） |
| `smartclass_get_timetable` | 获取按星期与节次组织的“一次课”课表（可选 `week`） |
| `smartclass_get_session` | 按 `ref`（NewID）读取单节课程元数据、播放进度、笔记与脱敏截图索引 |
| `smartclass_search_transcripts` | 检索本地 `vault/`、SQLite `ai_states`/`knowledge_docs` 与 `summaries.json` |
| `smartclass_get_study_doc` | 读取已保存的单节/一次课学习文档（`newId`） |
| `smartclass_list_notes` | 列出全部非草稿课堂笔记与截图索引 |
| `smartclass_export_study` | 导出学习文档（`format`: `markdown | obsidian | zip | json`，指定 `output`） |
| `smartclass_manage_tags` | 列出、添加或移除课程标签（`action`: `list | add | remove`） |

| MCP 资源 URI | MIME 类型 | 内容 |
| --- | --- | --- |
| `smartclass://courses` | `application/json` | 当前聚合课程列表 |
| `smartclass://notes` | `application/json` | 本地笔记与截图索引 |
| `smartclass://vault` | `application/json` | 本地知识库 `vault/` 文件清单 |

---

## 第二部分：Python CLI（`smartclass.py`）

### 2.1 环境与启动器

- **Python 3.10+**（`.python-version` 固定 3.12），零第三方运行时依赖（`vendor/qrcode/` 已内置）。
- **可选 `ffmpeg` / `ffprobe`**：仅多段合并与时长校验需要。
- 启动方式：
  - Windows：`.\sc.cmd <命令>`（或安装到 PATH：`pwsh -File scripts/install-cli.ps1`）
  - macOS / Linux / WSL：`./sc <命令>`（启动优先级 `BUCT_SMARTCLASS_PYTHON` > `uv run --frozen` > `python3`/`python`；或安装：`sh scripts/install-cli.sh`）
  - uv 跨平台：`uv sync --locked && uv run --frozen buct-smartclass <命令>`（构建发行包：`uv build --out-dir release`）

### 2.2 快速上手

```bash
./sc --version                                # BUCT SmartClass CLI 0.7.0
./sc doctor                                   # 诊断 DNS/代理/直连/WebVPN/会话/FFmpeg/磁盘
./sc login                                    # 终端绘制二维码 + 保存 .smartclass/login_qr.png
./sc courses --search "概率论" --limit 10      # 检索课程（写入 .smartclass/courses.json）
./sc inspect 1                                # 查看分段、轨道与预计大小
./sc download 1                               # 默认主画面下载并自动合并校验
```

### 2.3 核心子命令速查

**登录、收藏与历史**

```bash
./sc whoami [--json]                          # 检查当前会话（约 1 小时有效）
./sc login [--timeout 600] [--refresh 70] [--force] [--qr-render auto|block|plain|none] [--open-qr]
./sc login --cookie "PowerCreatorCMSAuthenticationID=..."
./sc favorites add|list|remove|clear <ref>    # .smartclass/favorites.json（clear 需 --yes）
./sc history [--limit 10] [--json] [--clear --yes]
```

**检索与解析**

```bash
./sc courses [--search "关键词"] [--limit N] [--sort VideoViewTimes] [--public | --include-public] [--json]
./sc inspect <序号|NewID|播放页URL> [--track all] [--json]
```

> `courses` 会刷新 `.smartclass/courses.json`，`inspect 1` / `download 1` 的序号仅对该次缓存有效；直接传 32 位 `NewID` 或播放页 URL 可跳过序号缓存。v0.7.0 已在 JS 与 Python 双端自动对第二教学楼 C/D 栋 `ResourceMode: 1` 与 `ResourceMode: 0` 重复分段去重，并跳过已过期的冗余 404 分段。

**下载与选轨**

```bash
./sc download <ref>                           # 默认 auto（Video1→Video2→Video3→VGA），多段无损合并
./sc download <ref> --track VGA               # 课件录屏优先，缺失段回退 Video1
./sc download <ref> --track all --out D:\BUCT # 保留全部机位到 parts/，不合并
./sc download <ref> --dry-run                 # 仅解析并检查所需空间，不下载
./sc download <ref> --no-merge | --keep-parts | --reencode | --force | --quiet | --retries 6
```

输出结构（默认 `downloads/`）：

```text
downloads/<标题>__<NewID 前 8 位>/
├── video.json                                # 分段、轨道与大小计划
├── parts/seg01_Video1.mp4 ...                # 多段临时目录或 all 模式最终存放位置
└── <标题>__Video1-Video1.mp4                 # 合并后成片（校验通过后默认清理 parts/）
```

**本地学习成果读取与导出（`sc study`）**

```bash
./sc study list --data-dir "<桌面 userData/data>"
./sc study show <NewID> --data-dir "<桌面 userData/data>"
./sc study export <NewID> --format markdown|obsidian|zip|json --output "<输出路径>" --data-dir "<桌面 userData/data>"
```

- 复用桌面端已生成的单节或“一次课” `knowledge_docs` / `summaries.json` / 笔记 / 截图，无需登录、ASR 或 API Key。
- 导出支持：`markdown`（自动拷贝配图）、`obsidian`（YAML frontmatter + Callouts）、`json`、`DEFLATE zip`（含 `index.md`、`obsidian.md`、`mindmap.md`、逐节 `.vtt`/`.srt` 与图片资产）。

### 2.4 断点续传、跳过与校验

- 下载中文件名为 `*.part`，校验字节完整后才重命名；重跑同一条 `download` 命令即可 Range 续传。
- 已存在且大小匹配的分段或时长校验通过的成片直接 `[跳过]`；传 `--force` 强制重下。
- 规划阶段先探测轨道大小并检查磁盘可用空间；HTTP 401/403 立即提示“签名链接已过期”并保留 `.part`，重跑即可刷新链接续传；HTTP 416 自动重置无效断点。
- 文件名按 **UTF-8 字节**截断（单段/目录 120 字节，合并名 `标题__轨道序列` 240 字节后再加 `.mp4`），兼容 APFS 255 字节限制。

### 2.5 退出码

| 退出码 | 含义 |
| --- | --- |
| `0` | 成功（含 `--dry-run`、`--list-tracks`、`--track all`、`doctor` 至少一条路径可用） |
| `1` | 登录过期、DNS/网络、WebVPN、签名过期或业务错误 |
| `2` | 下载已落盘但合并或时长校验（`max(10s, 3%)`）失败，分段保留；或参数用法错误 |
| `130` | 用户 `Ctrl+C` 中断，`.part` 保留可续传 |

### 2.6 直连 DNS 绕过与校外 WebVPN

**直连 DNS（对抗 Clash 伪 IP）**：内置原生 DNS 客户端直接查询 `202.4.130.101`（校园 DNS）、`223.5.5.5`、`119.29.29.29`，过滤 `198.18.0.0/15` 伪 IP，固定真实 IP 建连并保留原 Host/SNI，同时绕过 `HTTP(S)_PROXY/ALL_PROXY`。无需关闭 Clash，可用 `--dns-server` / `BUCT_DNS_SERVERS` 或 `--no-direct-dns` 调整。

**WebVPN 透传（校外访问）**：采用 BUCT wengine `AES-128-CFB` 编码（`https://w.buct.edu.cn/https[-port]/<token>/<path>`），自动重写 API 与 `:8010` 点播地址：

```bash
./sc webvpn login                             # 交互式学号/密码（getpass 不回显）+ 可选短信 2FA
./sc webvpn login --cookie "wengine_vpn_ticketw_buct_edu_cn=..."
./sc webvpn status                            # valid / expired / missing / offline（不打印 ticket）
./sc webvpn logout                            # 仅清 ticket，保留智慧课堂 session
./sc webvpn url "https://buct.smartclass.cn/..."

# 全局 --webvpn 必须放在子命令之前
./sc --webvpn whoami
./sc --webvpn courses --search "概率论" --limit 10
./sc --webvpn download 1 --track VGA
```

- 已有智慧课堂会话可直接复用；ticket 过期时先尝试用留存 SSO Cookie 静默续签。
- CLI 与桌面端凭据独立保存（CLI 在 `.smartclass/webvpn.json` 0600，桌面端在 `userData/data/webvpn.bin`）。

### 2.7 数据目录与限制

- **源码检出**：写入仓库根 `.smartclass/` 与 `downloads/`。
- **wheel 安装**：写入系统用户数据目录（Windows `%LOCALAPPDATA%\BUCTSmartClass`、macOS `~/Library/Application Support/BUCTSmartClass`、Linux `$XDG_DATA_HOME/BUCTSmartClass` 或 `~/.local/share/BUCTSmartClass`）。
- **限制**：暂不支持播放密码/答题录播、纯云端点播（无 `VideoSegmentInfo`）及仅 `DownFileUrl` 单文件资源；请遵守平台条款，仅用于本人有权访问的课程学习。

相关文档：[Agent Skill 与 MCP 说明](agent-skill.md) · [常见问题与故障排查](troubleshooting.md)
