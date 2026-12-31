# 技术架构

[← 返回文档中心](README.md)

本文档说明 **BUCT SmartClass v0.7.0** 的总体架构、核心模块边界、数据流、持久化模型与安全设计。

---

## 1. 系统总览

项目由四部分协同构成：Electron 桌面端（主体验）、Node Agent CLI + 内置 stdio MCP Server（AI 生态与脚本）、零依赖 Python CLI（跨平台下载内核）以及可移植 Agent Skill。

```mermaid
flowchart LR
    subgraph Desktop["Electron 45 桌面端 (Windows x64 / macOS arm64)"]
        UI["暖纸墨韵 UI<br/>desktop/course-library -> renderer"] -->|contextBridge IPC| Pre["Preload Bridge"]
        Pre --> Main["Main Process (desktop/main.js)"]
        Main --> Core["Core & WebVPN<br/>core.js / webvpn.js"]
        Main --> Media["Unified Media & Loopback Server<br/>/media/ /stream/ /stream-audio/"]
        Main --> DL["DownloadManager & PipelineService<br/>8min 保活 / 断点续传 / 合并"]
        Main --> ASR["TranscriptionService<br/>SenseVoice / TinyASR / DeepSeek"]
        Main --> PI["PI Agent & KnowledgeVault<br/>免下载双机位抽帧 / 一次课体系化"]
        Main --> Repo[("ContentRepository Worker<br/>node:sqlite WAL (content.db)")]
        Main --> Vault[("vault/ Markdown & 图片")]
        Main --> Sec[("safeStorage (DPAPI / Keychain)<br/>session.bin / webvpn.bin / keys")]
    end

    subgraph NodeCLI["Node CLI & MCP (cli/, Node >= 22.5)"]
        Bsc["buct-sc CLI"] --> Core
        Mcp["buct-sc mcp (stdio JSON-RPC)<br/>9 Tools + 3 Resources"] --> Repo
        Mcp --> Vault
    end

    subgraph PyCLI["Python CLI (smartclass.py + buct_net.py)"]
        Py["sc.cmd / ./sc / uv"] --> Dot[(".smartclass/ & downloads/")]
    end

    subgraph Skill["Agent Skill (skills/buct-smartclass/)"]
        Sk["SKILL.md + helpers"] --> Py
        Sk --> Bsc
    end

    Core -->|Direct DNS / WebVPN| Campus["buct.smartclass.cn<br/>*.smartclass.cn / w.buct.edu.cn"]
    Py -->|Direct DNS / WebVPN| Campus
    PI -->|独立 fetch, 无校园 Cookie| LLM["Magpie / DeepSeek / OpenAI-compatible"]
```

### 关键架构取舍

- **桌面端与 Node CLI 复用 `desktop/src/` 核心模块**：课程聚合、课表、SQLite 仓储、学习导出与 WebVPN 协议在 Electron 与 `buct-sc` 间直接共享，保证行为与数据格式完全一致。
- **Python CLI 保持零第三方依赖**：仅依赖 Python 3.10+ 标准库与 vendored `vendor/qrcode/`，与 Node 侧通过统一协议测试夹具保持行为一致（含 UTF-8 字节截断与二教 C/D 栋分段去重）。

---

## 2. Electron 桌面端分层

### 2.1 主进程与预加载桥（`desktop/main.js`、`desktop/preload.js`）

- **生命周期与单实例**：单实例锁防止多开冲突；非 Windows 平台使用 `fs.lstatSync` 检测 Chromium `SingletonLock` 软链，避免 macOS 第二实例启动卡死；首屏 `app:bootstrap` 仅返回本地 SQLite 快照与缓存用户，网络校验与 FFmpeg 探测在进入界面后异步执行；退出前暂停活动下载、终止子进程并刷新数据库。
- **渲染器安全**：`contextIsolation: true`、`nodeIntegration: false`；`setWindowOpenHandler` 拒绝弹窗、`will-navigate` 仅放行本地 `file:`；CSP 固定 `default-src 'self'`、`connect-src 'none'`，媒体仅放行 `self`/`blob:`/`http://127.0.0.1:*`。
- **预加载桥**：`contextBridge.exposeInMainWorld('smartclass', ...)` 仅暴露白名单 IPC；所有错误包装为 `CODE::message`（如 `AUTH_REQUIRED`、`WEBVPN_AUTH_REQUIRED`），Cookie、ticket 与 API Key 永不回传渲染层。
- **媒体工具解析**：优先 `BUCT_FFMPEG_PATH` / `BUCT_FFPROBE_PATH`；Windows 使用随包 `ffmpeg-static`/`ffprobe-static`（FFmpeg 6.1.1）；macOS 从 `Contents/Resources/media-tools/{ffmpeg,ffprobe}` 加载固定版本 **FFmpeg 9.1 arm64**，启动时实测 `-version`。

### 2.2 前端 UI（`desktop/course-library/`）

默认主界面为 **暖纸墨韵（`course-library`）**，源码位于 `desktop/course-library/src/*.jsx`（`timetable.jsx`、`course.jsx`、`studio.jsx`、`vault.jsx`、`workbench.jsx`、`modals.jsx`、`login.jsx` 等），经 `node desktop/course-library/build.mjs` 编译为单文件 `desktop/renderer/course-library/app.js`。支持 7 天交互课表（`#/timetable`）、课程聚合、双画面剧场播放、本地知识库（`#/vault`）与 `Cmd/Ctrl+K` 全局检索。

### 2.3 校园协议、直连 DNS 与 WebVPN（`core.js`、`webvpn.js`）

- **直连 DNS（`DirectResolver`）**：原生 UDP/TCP 查询校园 DNS `202.4.130.101`（回退 `223.5.5.5`、`119.29.29.29`），过滤 `198.18.0.0/15` Clash/TUN 伪 IP，固定真实 IP 建立 HTTPS（保留 Host/SNI）并绕过环境变量代理。
- **WebVPN（`WebVpnManager`）**：纯 Node `crypto` 实现 wengine `AES-128-CFB` 路径编码（含 `:8010` 端口）与 `AES-128-ECB` 统一认证密码加密、短信 2FA 状态机、SSO 静默续签与跨主机重定向白名单校验；手机扫码通道保持直连，登录后 API 与媒体流切至 WebVPN；传输连续失败时支持直连/WebVPN 自动探测切路（15 秒冷却）。
- **站点协议关键修正**：
  - BigInt 实现 13 位 CSRF 令牌映射（WebVPN 模式固定使用本机时钟防回源时间漂移）；
  - **二教 C/D 栋 `ResourceMode: 1+0` 去重**（JS 与 Python 双端一致）：自动去重同一课节重复录播分段并跳过失效 404 分段，修复约 19.2% 课程时长翻倍问题；
  - `safeFilename()` 按 **UTF-8 字节**在完整码点边界截断（单段/目录 120 字节、合并全名 240 字节 + `.mp4`）。

### 2.4 媒体引擎、纯音频直取与下载（`media-*.js`、`mp4-audio-extractor.js`、`download-manager.js`）

| 模块 | 职责 |
| --- | --- |
| `media-server.js` | 仅监听 `127.0.0.1` 随机端口的随机令牌 HTTP 服务器，提供 `/media/`（本地成片）、`/stream/`（分块在线流）与 `/stream-audio/`（虚拟纯音频 MP4 流） |
| `media-cache-service.js` / `fetch-scheduler.js` / `media-chunk-store.js` | 2 MiB 分块缓存（`media-cache-v2/`）、播放头优先调度（总并发 4/上限 6，为播放保留 2 槽位）、临时文件 + `fsync` + `rename` 原子落盘与 SHA-256 校验 |
| `mp4-audio-extractor.js` | 解析远端 MP4 `moov`/`stco`/`co64`，重建纯音频虚拟流供转写（~2.4% 流量、0 MP4 缓存落盘），内置 `multipart/byteranges` 首包自检与小分片宏合并 |
| `multi-view-stream.js` / `timeline-frame-service.js` | 双视角独立段级时间轴与按需单线程缩略图缓存（每课每轨上限 64 张） |
| `download-manager.js` | 串行任务队列、分块取流（`engineVersion=2`）与旧 `.part` 续传兼容、边下边播、FFmpeg `-c copy -movflags +faststart` 合并与 FFprobe 时长校验（`max(10s, 3%)`） |

### 2.5 转写、PI Agent、知识库与批量流水线

- **转写（`transcription-service.js`、`sensevoice-*`、`tinyasr-*`）**：SenseVoice Small 独立低优先级子进程（默认按核扩展至 4 线程、最高 8 线程，含标记清洗与短句合并）；TinyASR 官方 WASM 子进程（最多 2 线程、`require.main === module` 兼容 macOS `/private/var`）；DeepSeek ASR 与 24 句分批校订；自动清理临时 WAV（`cacheFree`）。
- **视觉采集（`visual-evidence-collector.js`）**：免下载 HTTP Range `-noaccurate_seek -ss` 双机位（`VGA` + `Video1`）关键帧抽取 + 16×16 RGB 感知去重 + RAM 头部缓存 + `capture_video_frame` 按需补帧。
- **PI Agent 与知识库（`pi-agent-runtime.js`、`weekly-synthesis-service.js`、`knowledge-vault.js`）**：以“一次课”为主单元组织多模态综合，内置传输层无损上下文压缩、4 路并发只读工具调度、16384→32768 截断自愈重试，将带可点击内联证据锚点的 Markdown 与配图写入 `vault/` 并同步索引至 SQLite `knowledge_docs`。
- **批量流水线（`pipeline-service.js`）**：按 `network` / `local` / `llm` 池调度长程批量任务，内置 **8 分钟自动会话保活心跳**、暂停恢复、即时中断与流句柄 0 泄漏保障。
- **导出（`study-export.js`、`study-cli.js`）**：统一输出 `markdown`（带图）、`obsidian`、`json`、`DEFLATE zip` 4 种格式，复用于桌面端、Python `sc study`、Node `buct-sc study` 与 MCP。

---

## 3. Node CLI & 内置 MCP Server（`cli/`）

- 入口 `cli/bin/buct-sc.js` + `cli/src/app.js` + `cli/src/timetable.js` + `cli/src/mcp-server.js`，要求 **Node >= 22.5**（依赖内置 `node:sqlite`）。
- `buct-sc mcp` 通过标准 JSON-RPC 2.0 stdio 提供 **9 个工具** 与 **3 个只读资源**（`smartclass://courses`、`smartclass://notes`、`smartclass://vault`），所有返回结果经过 `sanitizeSearchValue` / `sanitizeScreenshot` / `sanitizeInspectResult` 剥离路径、签名参数与凭据字段。

---

## 4. 本地存储与 SQLite 模型

桌面端状态通过独立 worker（`content-repository-worker.js`，打包时 `asarUnpack`）使用 `node:sqlite`（WAL 模式 + 外键）读写 `<userData>/data/content.db`：

| 存储位置 | 敏感度 | 内容与保护策略 |
| --- | --- | --- |
| `userData/data/session.bin` / `webvpn.bin` / `summary-key*.bin` | 高 | `safeStorage`（Windows DPAPI / macOS Keychain）加密，`0600`；仅接受 `enc:` 前缀，安全存储不可用时**失败关闭**，拒绝旧 `plain:` 明文 |
| `userData/data/content.db` | 中 | 收藏、标签、播放进度、笔记、截图索引、分块清单、`ai_jobs`、`ai_states`、`pipeline_jobs`、`knowledge_docs` |
| `userData/data/vault/` | 中 | 本地 Markdown 知识库（含 YAML frontmatter 与内联证据锚点）及关联配图 |
| `userData/media-cache-v2/` / `userData/data/models/` | 中 | 2 MiB 分块媒体缓存与按需下载的本地 ASR 模型（SHA-256 校验 + 白名单解压） |
| `.smartclass/session.json` / `webvpn.json` | 高 | Python/Node CLI 会话与 WebVPN 凭据（`0600`，Git 忽略；wheel 安装时位于系统用户数据目录） |
| `~/.buct-smartclass/config.json` | 中-高 | `buct-sc` 配置与可选 WebVPN 凭据（`0600`） |

---

## 5. 安全边界与合规约束

1. **凭据零泄漏**：不保存智慧课堂账号密码与 WebVPN 密码/短信验证码；渲染进程、日志、MCP 返回与导出包永不暴露 Cookie、ticket、API Key 或带签名查询串的远端 URL。
2. **校园证书范围收敛**：仅对 `*.smartclass.cn` 与 `*.buct.edu.cn` 兼容校园不完整证书链；其余域名（包括全部 AI/LLM 服务）严格执行标准 TLS 校验，且非本机 AI 端点强制 `https://`。
3. **WebVPN 非通用代理**：重定向白名单仅允许 `*.smartclass.cn` 与 `w.buct.edu.cn`，其它域直接拒绝。
4. **子进程与路径隔离**：所有 FFmpeg 调用均使用 `spawn`/`execFile` 参数数组（无 shell 注入）；缓存删除、截图读取与 `workspaceReader` 均执行 `realpath` 前缀边界校验，拒绝路径穿越及 `.smartclass`/`.env`。
5. **macOS 媒体工具合规门**：`scripts/fetch-mac-media-tools.sh` 校验 Martin Riedl FFmpeg/FFprobe 9.1 固定 SHA-256、GPLv3 / 无 nonfree、`arm64` 及 `otool -L` 仅依赖系统动态库，并随包生成 `LICENSE.txt`、`SOURCE-OFFER.txt`、`VERSION.txt`。
6. **许可证边界**：本项目采用 **MIT + NO CLAUDE（`MITNC-1.0`）** 源可用许可（非 OSI 开源许可），随包 FFmpeg 为 GPL-3.0-or-later，详见 [许可证说明](license.md) 与 [第三方声明](../THIRD_PARTY_NOTICES.md)。
