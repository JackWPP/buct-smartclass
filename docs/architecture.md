# 技术架构

[← 返回文档中心](README.md)

本文说明 v0.5.0 的模块划分、请求链路、本地存储与安全边界，帮助维护者判断改动应落在哪一层。

## 1. 总览

项目提供两种独立实现但遵守同一站点协议的客户端，以及一个只负责编排的 Agent Skill：

```mermaid
flowchart LR
    subgraph Desktop["Electron 桌面端 (macOS arm64 / Windows)"]
        R["Renderer<br/>HTML/CSS/JS"] -->|"contextBridge IPC"| P["Preload<br/>有限 API"]
        P --> M["Main Process<br/>认证 / 设置 / 文件系统"]
        M --> C["Node Core<br/>API + CSRF + 录播解析"]
        M --> D["Download Manager<br/>下载队列 / Range / 合并"]
        M --> CM["Cache Manager<br/>播放缓存队列"]
        M --> ML["Media Library<br/>聚合/标签/播放进度"]
        M --> MS["Loopback Media Server<br/>本地 Range / 边下边播代理"]
        M --> SM["Summary Service<br/>Magpie / OpenAI-compatible"]
        M --> W["WebVPN Manager<br/>wengine / SSO / 短信 / 续签"]
        C --> W
        D --> W
        M --> S[("safeStorage<br/>DPAPI / Keychain<br/>session.bin")]
        M --> SV[("safeStorage<br/>DPAPI / Keychain<br/>webvpn.bin")]
        M --> J[("JSON 存储<br/>favorites/downloads/settings")]
        D --> FF["FFmpeg / FFprobe<br/>Windows: npm 包<br/>macOS: media-tools"]
        SM --> FF
    end

    subgraph CLI["Python CLI"]
        A["smartclass.py<br/>argparse + 核心类"] --> K[(".smartclass/<br/>session/courses")]
        A --> F["本地 downloads/<br/>分段与成片"]
    end

    subgraph Agent["Agent Skill"]
        SK["SKILL.md + helpers"] -->|"调用 sc.cmd"| A
    end

    C -->|"HTTPS + Cookies"| API["buct.smartclass.cn<br/>Webapi / Scan / Video"]
    D -->|"Range GET MP4"| VOD["*.smartclass.cn 点播节点"]
    W -->|"HTTPS 透传 + ticket"| WV["w.buct.edu.cn / sidportal.buct.edu.cn"]
    WV --> API
    WV --> VOD
    A --> API
    A --> VOD
    U["用户 / 手机扫码"] --> R
    U --> A
```

设计取舍：

- **桌面端优先体验**：使用 Node.js + Electron 实现，普通用户不需要安装 Python；下载管理、收藏与界面天然集成。
- **CLI 保持零第三方 Python 依赖**：方便自动化与受限环境；扫码库 `qrcode` 已 vendored 到 `vendor/qrcode/`。
- **两个客户端不共享运行时代码**：桌面端用 Node 独立实现，二者通过明确的协议契约保持一致；共享的只有文档中的规则与测试用例思路。这样桌面端无需打包 Python，CLI 也不强制安装 Node。

## 2. Electron 主进程（`desktop/main.js`）

职责：

1. **应用生命周期**：单实例锁（第二次启动在窗口不存在时重建窗口，否则恢复/聚焦）、`BrowserWindow` 创建与窗口最小化恢复；macOS 使用 `appMenu`/`editMenu`/`windowMenu` 标准应用菜单并设置 Dock 图标，`activate` 重建窗口，`window-all-closed` 在非 Darwin 平台退出；`before-quit` 若存在 `manager.activeTask()` 会 `pause()` 活动任务（取消请求、终止 FFmpeg、持久化 paused），避免 `Cmd+Q` 留下孤儿进程。窗口按主屏 `workAreaSize` 动态限制最小/初始尺寸并居中，避免小工作区（如 1280×800）裁切。
2. **本地存储**：
   - `CredentialStore`（`desktop/src/store.js`）用 `safeStorage.encryptString` 加密 Cookie 与用户信息，写入 `userData/data/session.bin`；安全存储不可用时**失败关闭**，`save()` 抛错且不写入 `plain:` Base64。
   - `SecureJsonStore` 以同样方式加密 WebVPN ticket 与可选 SSO 续签 Cookie，写入独立 `userData/data/webvpn.bin`；`load()` 只接受 `enc:` 前缀，旧版 `plain:` 或未标记 JSON 返回 `null` 并重新登录。
   - `WebVpnManager`（`desktop/src/webvpn.js`）负责登录、ticket 校验、静默续签、轮换与状态；不保存学号/密码/短信验证码。
   - `JsonStore` 原子写入 `favorites.json`、`downloads.json`、`settings.json`（先写 `.tmp` 再重命名）；凭据文件保持 `0600`。
   - `ensureDownloadDir()` 负责创建/验证下载目录（`mkdirSync`），将 `EACCES/EPERM` 等错误包装为“无法创建或访问下载目录…”提示；启动/bootstrap/`settings:get` 只返回默认路径而不创建目录；入队、打开目录和更改目录时校验。
   - 媒体工具：Windows 使用 `ffmpeg-static`/`ffprobe-static`；macOS 打包态从 `process.resourcesPath/media-tools/{ffmpeg,ffprobe}` 解析（无扩展名），`BUCT_FFMPEG_PATH`/`BUCT_FFPROBE_PATH` 始终最高优先级，PATH 回退会实际执行 `-version` 检查。
3. **IPC 网关**：渲染进程的所有动作通过 `ipcMain.handle` 调用；统一返回 `{ok:true,data}` 或 `{ok:false,error:{code,message}}`。
4. **站点网络请求**：只由主进程/Node 层发出，渲染进程不直接访问网络。
5. **系统集成**：`shell.openPath` 打开成片/目录、`shell.showItemInFolder` 定位文件、系统目录选择框。
6. **安全设置**：
   - `BrowserWindow.webPreferences`：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: false`（preload 需要 Node 模块）。
   - `setWindowOpenHandler` 拒绝新窗口；`will-navigate` 只允许 `file:` 本地页面。
   - `certificate-error` 仅对 `*.smartclass.cn` 放行站点使用的不完整证书链。
   - 渲染页有 CSP：`default-src 'self'`，图片仅允许 `self`/`data:`/`blob:`/`*.smartclass.cn`，媒体仅允许 `self`/`blob:`/本机回环 `http://127.0.0.1:*`；无内联脚本/外部脚本，`connect-src 'none'` 使渲染层无法直接访问网络或 LLM。

### IPC 概览

| 通道 | 作用 |
|---|---|
| `app:bootstrap` | 启动时校验会话，返回用户、收藏、下载任务、设置、版本、`ffmpegAvailable`（ffmpeg 与 ffprobe 均实际可执行）、`secureStorageAvailable`（`safeStorage.isEncryptionAvailable()`） |
| `auth:startQr` / `auth:pollQr` | 生成登录二维码 / 轮询扫码状态，成功后加密保存会话 |
| `auth:whoami` / `auth:importSession` / `auth:logout` | 会话校验、导入 CLI 的 `session.json`、退出 |
| `webvpn:status` / `webvpn:login` / `webvpn:submitSms` / `webvpn:resendSms` / `webvpn:cancelSms` | 检查 ticket、统一身份认证、短信二次认证/重发/取消 |
| `webvpn:importTicket` / `webvpn:setEnabled` / `webvpn:logout` | 导入浏览器 ticket、启用/关闭透传、清除 WebVPN 凭据 |
| `courses:list` | 拉取当前账号可见的录播列表 |
| `course:inspect` | 解析某条录播的分段、轨道、体积 |
| `favorites:list` / `favorites:toggle` | 读取、收藏/取消收藏 |
| `settings:get` / `settings:chooseDownloadDir` / `settings:openDownloadDir` | 下载目录设置 |
| `downloads:*` | 列表、入队、暂停、继续、移除、打开文件、打开文件夹 |
| `media:list` / `courses:grouped` | 媒体库、缓存队列、标签与课程聚合快照 |
| `media:playbackSource` / `media:playbackUpdate` | 注册本地 Range 源 / 保存续播进度与倍速 |
| `media:tagAdd` / `media:tagRemove` | 标签增删与持久化 |
| `media:cacheEnqueue` / `media:cachePause` / `media:cacheResume` / `media:cacheRemove` | 独立播放缓存队列控制与安全清理 |
| `media:progressiveStart` / `media:progressiveRefresh` | 建立/刷新边下边播回环会话 |
| `summary:*` | 摘要设置/模型列表/生成/取消/读取缓存（AI 网络只在主进程） |
| 主进程 → 渲染进程 | `downloads:update`、`media:cacheUpdate`、`media:updated`、`summary:update`、`auth:required`、`webvpn:required` |

主进程从不把 Cookie 返回给渲染进程；渲染层只看到用户信息、课程快照与下载状态。

## 3. 预加载桥（`desktop/preload.js`）

使用 `contextBridge.exposeInMainWorld('smartclass', ...)` 暴露一组明确的方法（bootstrap、startQr、pollQr、listCourses、inspectCourse、toggleFavorite、enqueueDownload、pause/resume/remove、openFile/showInFolder、webvpnStatus/webvpnLogin/webvpnSubmitSms/webvpnImportTicket/setWebVpnEnabled 等）。错误被转换为带 `CODE::message` 的 `Error`，方便区分 `AUTH_REQUIRED`、`WEBVPN_AUTH_REQUIRED` 与普通失败；ticket 值和 Cookie 从不出现在返回值中。

## 4. Node 内核（`desktop/src/core.js` + `desktop/src/webvpn.js`）

- `csrfToken(key, timestamp)`：BigInt 实现的 13 位十进制数字 → `csrkKey[digit]` 映射，避免 JavaScript 数值精度问题。
  - `SmartClassClient`：
  - 维护 `Map` 形式的 Cookie；解析 `set-cookie`、删除空值或 `Max-Age=0`。
  - `syncClock()` 在直连时用站点 `Date` 响应头校准 CSRF 时间偏差；WebVPN 回源时间可能严重偏差，透传模式统一使用本机时间。
  - `_json()` 自动附加 `csrkToken`、识别 `text/html` 登录页并抛出 `SessionExpired`；遇到“验证不通过”时重试一次。
  - 业务：`createGuid()`、`pollLogin()`、`whoami()`、`getMyVideos()`、`getVideoInfo()`、`discoverSegments()`、`probeTrack()`。
- `rawRequest()` 与下载器的 HTTPS 请求都注入 `dnsResolver.lookup`：默认直接向校园 DNS `202.4.130.101`（回退公共 DNS）查询 A 记录并拒绝 `198.18.0.0/15` 等伪 IP，支持 `BUCT_DNS_SERVERS=system` 回退系统解析。
- **请求管线**：`openRequest` 统一处理 DNS、代理旁路与 TLS（仅校园域兼容不完整证书链）；`requestWithRedirects` 对有 WebVPN manager 的调用改写 Location、注入 ticket，并在响应 Set-Cookie 中吸收轮换 ticket；`rawRequest`/`openStream` 通过 `withWebVpnRetry` 在 `WEBVPN_EXPIRED` 时静默续签并重试一次。`SmartClassClient` 的扫码、whoami、列表、详情、索引、HEAD 与下载器全部经此管线。
- **WebVPN 模块（`webvpn.js`）**：
  - 纯 Node `crypto` 实现 AES-128-CFB（key=iv=`wrdvpnisthebest!`）目标主机 token 与 AES-128-ECB/PKCS7 密码加密，支持 `:8010` 等非标准端口和任意 path/query。
  - 跨主机/绝对路径/相对路径重定向改写：目标站点路径保留 `/https[-port]/<token>/` 前缀；跳转至 `w.buct.edu.cn/login`、sidportal 登录包装页或其它不受信任域名时分别判定过期或拒绝。
  - `SsoBrowser`/`CookieJar` 实现统一身份认证的 Cookie 域/路径隔离、表单两阶段登录、短信 `sendSmsCode` / `checkToken` / `smsLogin` 状态机；只把非 ticket 的 sidportal Cookie 保存用于静默续签。
  - `WebVpnManager` 在 `validateTicket` 中以真实受保护目标页验证 ticket，处理门户轮换；`validateSaved` 返回 `valid / expired / missing / offline`，离线不删除已存凭据；`absorbSetCookies` 在透传请求中跟随服务端轮换 ticket。
- **WebVPN 媒体下载**：下载器使用 `openStream` 而非直接 `https.request`，在 302/断点续传/暂停恢复时与 API 使用同一 ticket、重定向改写与 Range 语义；失败任务带 `WEBVPN_AUTH_REQUIRED` 时可从界面重新认证并自动继续。
- `safeFilename(name, maxLength = 120)`：按 **UTF-8 字节**上限截断（Node 用 `Buffer.byteLength` 配合按完整码点截断），保留非法字符/Windows 保留名规则，截断后再清理尾部点/空格，空结果回退 `untitled`，不会产生半个代理对。
- `parseIndexJson()` 解析 `var Info={...}` 形式的 `Index.json`。
- `chooseTracks(segments, mode)`：`auto`/`VGA` 的优先级回退及 `all` 的全部轨道展开。
- `inspectVideo(client, newId)`：详情解析 + 对所有轨道 HEAD 探测大小，计算三档预计字节数。

### 站点协议关键链路

1. **扫码**：`CreateGuid` → 渲染二维码（payload 由 `QR_PAYLOAD_TEMPLATE` 生成）→ 轮询 `GetStatus` → `Success` 后服务端下发 `PowerCreatorCMSAuthenticationID` / `OnlineUser`。
2. **CSRF**：普通 API 追加 `csrkToken`；`csrkKey` 当前为实例常量，可用构造参数覆盖。
3. **课程**：`GetMyVideoList` 分页拉取（`PageSize=50`，去重、按 `TotalCount` 停止）。
4. **详情**：`GetVideoInfoDtoByID?NewId=...&isGetLink=true&isloadstudent=true`。
5. **分段**：`VideoSegmentInfo[i].IndexJsonFileUri` 返回 `Index.json`；目录前缀 + `/Video1.mp4` 等 + 原索引查询串即为原始 MP4。
6. **播放页**：`content.html` 在本实例上返回 404，不参与下载；真实媒体由 `Index.json` 指向。

## 5. 下载管理（`desktop/src/download-manager.js`）

`DownloadManager` 继承 `EventEmitter`，是桌面端唯一的下载执行者。

下载器通过 `desktop/src/media-plan.js` 的 `resolveMediaPlan()` 复用站点解析/轨道探测逻辑；普通下载与播放缓存各自持有一个 `DownloadManager` 实例（`downloads.json` 与 `cache-tasks.json`），缓存任务使用同一套 Range、重试、合并与时长校验，但输出到 `userData/media-cache/`。

### 任务模型

```json
{
  "id": "uuid",
  "newId": "32位录播标识",
  "title": "课程录播标题",
  "mode": "auto|VGA|all",
  "trackLabel": "主画面|课件录屏优先|全部机位",
  "outDir": "D:\\BUCT",
  "state": "queued|downloading|merging|paused|completed|failed",
  "progress": {"overall":0.64,"downloaded":0,"total":0,"speed":0,"eta":0,"currentFile":1,"totalFiles":2},
  "files": ["最终文件绝对路径..."],
  "primary": "主文件",
  "workDir": "工作目录",
  "size": 0,
  "duration": null,
  "error": null,
  "errorCode": "AUTH_REQUIRED"
}
```

- `downloads.json` 保存任务列表；启动时把遗留的 `queued/downloading/merging` 状态修复为 `paused`，防止假死在运行中。
- 任务串行：`pump()` 每次只启动一个 `activeId`，完成后自动挑选下一个 `queued`。
- `pause(id)`：设置 `pauseRequested`，销毁当前 HTTP 请求或终止 FFmpeg 子进程；状态立即变为 `paused`，实际收尾在异步任务内完成。
- `resume(id)`：把 `paused/failed` 任务改回 `queued` 并触发 `pump()`。如果在暂停收尾阶段马上点继续，会保留 `queued` 让收尾结束后自动重启。
- `remove(id)`：若是活动任务则先暂停；只从任务列表移除，不删除文件。

### 单文件下载 `_downloadAttempt`

1. 本地 `.part` 已存在则发送 `Range: bytes=<offset>-`；请求统一经 `openStream`，自动继承直连 DNS 与 WebVPN ticket/重定向处理。
2. 目标 MP4 已存在且大小匹配时直接跳过并在进度上计为完成；`--force` 会清除目标与 `.part` 从头下载。
3. 响应 `206`：检查 `Content-Range` 起始 offset 并追加写入；响应 `200`：服务端不支持续传，删除 `.part` 并从头写。
4. 以 `Content-Range` 总长度或 `Content-Length + offset` 得到总字节数，与 HEAD 探测大小交叉核对。
5. 通过响应流的 `data` 事件统计速度与 ETA，每 ~180ms 更新内存进度并节流发送 UI 事件；持久化到磁盘的进度按 ~1 秒节流。
6. 使用 `stream/promises.pipeline` 把 HTTP 响应流写入 `.part`；取消时以 `PauseRequested` 错误结束并保留已写字节。
7. 落盘后核对实际字节数：不等于预期大小则保留 `.part` 并触发重试/续传；匹配后原子重命名为目标 MP4。
8. 重试策略：最多 4 次，间隔 1s / 2s / 4s（可中断）；403/401 失败并提示重新获取签名链接。

### 合并与校验 `_processMerge`

- 仅当“多段且每段一个轨道且模式不是 `all`”时合并。
- 合并文件名对完整 `${task.title}__${trackSeq}` 调用 `safeFilename(..., 240)` 后再追加 `.mp4`，避免长中文标题在 APFS 255 字节限制处失败；分段文件名继续用默认 120 字节。
- 生成临时 `.concat.txt`，各段使用相对路径并转义单引号。
- 调用随包 `ffmpeg`：`-f concat -safe 0 -i list -c copy -movflags +faststart temp.merging.mp4`。
- 成功后原子重命名；随后用随包 `ffprobe` 读取成片时长，与分段总时长对比；偏差超过 `max(10s, 3%)` 时保留分段并写 `warning`。
- 校验通过默认删除 `parts/` 下分段并移除目录；`all` 模式保留所有轨道到 `parts/`。
- 进度在合并阶段置为 100%，状态切换为 `merging`。

### 5.5 媒体库、课程聚合、流媒体与摘要

- **`media-library.js`**：持久化 `userData/data/media-library.json`（课程目录快照、标签、播放进度，以及按需的课程快照）；合并普通下载与缓存任务（`listMedia`），优先选择普通下载来源、保留缓存来源与大小；`removeCacheTask` 用路径包含校验只删除 `media-cache/` 内的文件。
- **`aggregation.js`**：纯函数 `groupCourses()` 以 `CourseName + Teachers` 聚合录播，`CourseName` 为空时从标题推导；同时输出每门课的本地化、缓存、收藏、已看完与平均学习进度。它在 Node 测试与渲染层都可用（UMD 风格，渲染层通过 `../src/aggregation.js` 加载）。
- **`media-server.js`**：仅监听 `127.0.0.1` 的随机端口，使用随机令牌 URL 提供本地 MP4 的 `GET/HEAD/Range`；不暴露绝对文件路径，CSP `media-src` 只放行本机回环。
- **`progressive-stream.js`**：为“边下边播”解析轨道并建立分段清单；每个分段通过 `openStream` 按 `Range` 透传远端字节，支持 200→206 的偏移丢弃、401/403/404/410 时刷新签名 URL 一次、客户端断开时销毁上游请求；远端 URL 只保存在主进程会话中。
- **`summarize.js`**：默认连接本机 Magpie OpenAI-compatible 网关，配合独立 `model-providers.js` 与 `transcription-service.js`，实现场景抽帧、SenseVoice/DeepSeek/whisper.cpp 转写、知识块 Map/分层 Reduce、严格证据校验、配置指纹缓存、进度事件与取消；非本机 HTTP 地址被拒绝。文本/视觉/ASR Key 经 main 的 `safeStorage` 函数分别读写，不进入渲染层。详细调研见 [video-summary.md](video-summary.md)。

## 6. Python CLI（`smartclass.py`）

单个脚本包含：

- 常量：站点 URL、默认 CSRF key、二维码 payload 模板、轨道顺序；
- 数据目录：`default_user_data_dir(platform, home, environ)` 决定 wheel/frozen 形态的用户数据目录（Windows `LOCALAPPDATA/BUCTSmartClass`、macOS `~/Library/Application Support/BUCTSmartClass`、其它 `XDG_DATA_HOME/BUCTSmartClass` 或 `~/.local/share/BUCTSmartClass`）；源码检出（`BASE_DIR/sc` 为文件且非 frozen）继续使用仓库根以保持 `.smartclass/`、`downloads/` 契约。`DEFAULT_SESSION` 等从 `DATA_DIR` 派生。
- 工具：文件名清理（`safe_filename` 按 UTF-8 字节 120 上限截断；多段合并名对完整 `标题__轨道序列` 用 240 字节上限后加 `.mp4`）、大小/时长格式化、二维码 PNG 写入（vendor qrcode + 标准库 zlib PNG 编码）；
- `SmartClassClient`：urllib + CookieJar，含 SSL 放行、`_sync_clock`、CSRF 自动追加、重试/登录过期检测；
- 命令处理：`cmd_login`（二维码轮询）、`cmd_whoami`、`cmd_courses`、`cmd_inspect`、`cmd_download`；
- 下载：`download_file_with_resume`（Range 续传、进度回调、协作式取消、可选日志回调）、`ffmpeg_concat`、`ffprobe_duration`；
- `main`：argparse 子命令与退出码映射（0/1/2/130）。

与桌面端的差异：

- CLI 是单线程顺序下载，不支持运行中暂停菜单（用 Ctrl+C 中断，重跑续传）。
- CLI 只续传 `.part`，没有桌面端的任务队列/失败自动重排/进度可视化。
- CLI 的合并需要 PATH 中安装 ffmpeg/ffprobe；桌面端随包内置媒体工具（Windows 为 npm `ffmpeg-static`/`ffprobe-static`，macOS 为 `Contents/Resources/media-tools/` 下的 FFmpeg/FFprobe 9.1）。
- CLI 使用 `.smartclass/session.json` 明文 Cookie（仅本机）；桌面端使用系统安全存储（Windows DPAPI / macOS Keychain）加密。
- CLI 可由 uv/hatchling 打包为 wheel/sdist（root 模块与 `vendor/qrcode/` 直接进入包）；安装后入口 `buct-smartclass` 与 `uv run --frozen buct-smartclass` 运行同一 `main`，数据写入用户目录而非 `site-packages`。

## 6.5 网络安全层（`buct_net.py`，CLI）

- **直连 DNS**：`DirectResolver` 用原生 UDP/TCP 报文（QTYPE A、QTYPE CNAME 递归响应）查询配置的 DNS 服务器，不依赖系统/代理解析器；缓存 TTL 30–1800 秒；过滤 `198.18.0.0/15`、环路/未指定地址，并优先校园 DNS `202.4.130.101`，回退 `223.5.5.5`、`119.29.29.29`。
- **固定 IP 的 HTTPS**：`_PinnedHTTPSConnection` 连接解析出的 IP，但 `server_hostname=self.host` 保留 SNI，`Host` 保持原域名；`DirectHTTPSHandler` 包装到 urllib opener，`ProxyHandler({})` 显式禁用环境代理。
- **WebVPN URL**：纯 Python AES-128（CFB）计算 wengine token；`webvpn_url_for_target` 支持 http/https、任意端口（如 `https-8010`）、path/query；`WebVpnRedirectHandler` 修正目标站点的绝对路径/跨主机重定向，并识别跳回 `/login` 或 sidportal token 的过期情形。
- **SSO 认证**：`WebVpnManager.login` 模拟统一身份认证表单：`login-croypto` + `login-page-flowkey` → AES-128-ECB/PKCS7 密码 → 跟随跨主机重定向收集 `wengine_vpn_ticket*` → 用受保护目标页验证 ticket（拒绝匿名/过期 ticket）；如返回 `smsLogin`/`sso-second=true`，调用短信接口并用 `getpass` 读取验证码后提交。仅保存 ticket 与 sidportal Cookie 到 `.smartclass/webvpn.json`，绝不保存密码/验证码。
- **Cookie 与 session 复用**：加载 `.smartclass/session.json` 时按当前模式把目标 Cookie 域映射为 `buct.smartclass.cn`（直连）或 `w.buct.edu.cn`（WebVPN）；`wengine_vpn_ticket*` 永不写入 `session.json`。ticket 失效先尝试 SSO Cookie 静默续签，再提示 `webvpn login`。
- **CLI 下载体验**：`download` 在规划阶段探测轨道大小、复用已完成文件/成片、估计剩余字节、检查磁盘空间；`ProgressPrinter` 在 TTY 单行刷新，重定向时每约 10% 输出 `[进度]`；403/401 快速失败保留 `.part`；416 重置无效断点；`.part` 过大自动重置。实际 HEAD/GET 均复用 `SmartClassClient.open_stream()`，因此自动继承 DNS、WebVPN 与 Cookie 修复。

## 7. Agent Skill（`skills/buct-smartclass/`）

- `SKILL.md`：触发条件、前置检查、端到端工作流、轨道选择、错误表、完成判定、汇报模板。
- `references/cli-reference.md`：完整命令/参数/退出码/JSON 字段/接口表。
- `scripts/start-login.ps1`：后台启动 `login`，写日志并立即返回 PID 与二维码路径，便于 Agent 在工具调用超时的情况下持续等待扫码。
- `scripts/verify-download.ps1`：只读检查产物、ffprobe 时长与 `.part/.merging` 残留。
- 安装器 `scripts/install-skill.ps1` 负责复制/联接、幂等、修复漂移和冲突保护；不内嵌任何账号或密钥。

## 8. 本地数据与边界

| 存储 | 位置 | 敏感级别 | 说明 |
|---|---|---|---|
| CLI 会话 | `.smartclass/session.json`（仓库/运行目录） | 高（Cookie） | 明文 JSON；Git 忽略 |
| WebVPN 凭据 | `.smartclass/webvpn.json` | 高（bearer ticket + SSO Cookie） | 0600；Git 忽略；绝不打印 ticket 值 |
| CLI 列表缓存 | `.smartclass/courses.json` | 中（课程标题/教师） | 可重建 |
| CLI 下载 | `downloads/` 或 `--out` | 中（课程视频） | 含 `video.json` |
| 桌面会话 | `userData/data/session.bin` | 高 | DPAPI / Keychain 加密；安全存储不可用时拒绝写入 |
| 桌面 WebVPN 凭据 | `userData/data/webvpn.bin` | 高（bearer ticket + SSO Cookie） | `SecureJsonStore` 加密；仅接受 `enc:`；退出 WebVPN 时清除；不写日志 |
| 桌面数据目录 | Windows portable 为独立系统 `userData/data`，绿色版为 `userdata\data`；macOS 为 `~/Library/Application Support/BUCT SmartClass/data` | 中 | 可用 `--data-dir` 覆盖；portable 数据不跟随 TEMP 删除 |
| 桌面收藏 | `userData/data/favorites.json` | 低-中（课程元数据） | 不含 Cookie |
| 桌面下载任务 | `userData/data/downloads.json` | 中（路径/标题） | 不含 Cookie |
| 桌面缓存任务 | `userData/data/cache-tasks.json` | 中（路径/标题） | 与普通下载队列独立 |
| 桌面媒体库 | `userData/data/media-library.json` | 中（课程快照、标签、进度） | 不含 Cookie；课程封面 URL 为站点公开签名地址 |
| 播放缓存 | `userData/media-cache/` | 中（课程视频） | 可由播放页移除；普通下载不受影响 |
| AI 摘要缓存/设置 | `userData/data/summaries.json`、`summary-settings.json` | 中（课堂摘要、模型/端点） | 摘要可能含课堂内容；不含 API Key |
| AI API Key | `userData/data/summary-key.bin` | 高 | `safeStorage` 加密；可选；仅主进程读取 |
| 桌面设置 | `userData/data/settings.json` | 低 | 保存目录、`webvpnEnabled`、`progressivePlayback`、`autoplayNext` |
| Release 二进制 | GitHub Releases / macOS 本地发行 | 公开/预发布取决于证书状态 | Windows 主产物为 portable EXE，绿色 ZIP 为回退，可配置 Authenticode；macOS arm64 DMG/ZIP 仅由维护者本地构建，媒体工具附 `SOURCE-OFFER.txt` |
| CLI 用户数据（wheel） | Windows `%LOCALAPPDATA%\BUCTSmartClass`；macOS `~/Library/Application Support/BUCTSmartClass`；Linux `$XDG_DATA_HOME/BUCTSmartClass` 或 `~/.local/share/BUCTSmartClass` | 中 | 不写入安装目录 |

## 9. 安全边界与已知限制

- **不保存账号密码**：智慧课堂登录使用扫码或导入 CLI 会话；WebVPN 统一认证的学号/密码只用于本次加密登录请求，不写入磁盘/日志，短信验证码仅用于当次二次认证。浏览器 ticket 导入是用户主动提供的高级选项。
- **不执行站点返回的脚本**：解析器仅读取 JSON/XML 数据，不 `eval` 任何远端内容。
- **证书校验**：为兼容站点部署的证书链，Node 和 Python 客户端仅对 `*.smartclass.cn` / `*.buct.edu.cn` 校园域关闭证书校验；这是站点范围的兼容取舍，不应用于其它域名。
- **WebVPN 范围**：CLI、Agent Skill 与 Electron GUI 均完整支持；桌面端 `wengine_vpn_ticket*` 等同登录态，加密保存于 `webvpn.bin`，请勿分享 `webvpn.bin`/`webvpn.json`。WebVPN 重定向仅允许 `*.smartclass.cn` 与 `w.buct.edu.cn`，其它域名直接拒绝；此功能不是通用代理。
- **IPC 输入校验**：`downloads:enqueue` 仅接受固定模式 `auto/VGA/all`；打开文件路径来自本地持久化任务，不接受渲染进程任意路径（`shell.openPath` 仅对任务字段调用）。
- **媒体流边界**：本地媒体服务器只绑定 `127.0.0.1`，使用随机令牌 URL，不把绝对文件路径或远端签名 URL 返回渲染层；`progressive-stream.js` 通过既有 WebVPN/直连管线取流，客户端断开时销毁上游请求。
- **缓存删除边界**：`MediaLibrary.removeCacheTask` 仅删除位于 `media-cache/` 内的文件/工作目录，路径包含关系先经过解析校验；普通下载目录不在可删除范围。
- **AI 网络边界**：摘要请求使用原生 `fetch`，不引入 `SmartClassClient`、校园 Cookie、WebVPN ticket 或校园证书策略；非本机 HTTP 地址拒绝，API Key 只在主进程读取并以 `Authorization` 头发送。
- **AI 输出边界**：摘要以 JSON/文本存储，渲染时逐字段 `escapeHtml`，不执行模型输出、不把输出作为指令；AI 调用不提供文件/网络工具。模型与端点由用户配置，默认本机 Magpie。
- **FFmpeg 参数固定**：通过 `spawn` 参数数组调用，不经过 shell；分段路径由本地文件名生成并转义。
- **明文缓存**：CLI 会话是明文 JSON，桌面任务/收藏是明文 JSON；请按个人凭据保护，切勿提交或分享。
- **签名状态**：当前 Windows portable EXE 与绿色 ZIP 共用原生启动器和 Electron 核心，支持配置可信 Authenticode 证书并验证 portable EXE、启动器、核心、绿色副本和媒体工具。没有证书时按未签名预发布处理。macOS arm64 默认 ad-hoc 签名、未公证、未启用 Hardened Runtime，签名/公证由维护者本地配置与验收。SmartScreen/Gatekeeper 信任提示与应用启动故障分别诊断。
- **系统安全存储**：桌面端凭据只写入 `safeStorage` 密文；不可用时失败关闭，不接受旧版 `plain:`/未标记明文文件，也不把凭据暴露给渲染进程。
- **macOS 媒体工具合规门**：`scripts/fetch-mac-media-tools.sh` 从 Martin Riedl 的固定 build `1795207104_9.1` 下载并校验 SHA-256，要求 configuration 同时含 `--enable-gpl`、`--enable-version3` 且不含 `--enable-nonfree`、arm64、动态库仅系统路径；输出 `LICENSE.txt`、`SOURCE-OFFER.txt`、`VERSION.txt` 随包。不使用 `ffmpeg-static` 的 darwin 构建。
- **长文件名边界**：Node/Python 两侧对文件名按 UTF-8 字节截断（120/240 上限），不会因字节截断产生无效 UTF-8 或半个代理对。
- **许可证边界**：MITNC-1.0 限制 Anthropic/Claude 相关方使用；第三方 FFmpeg 二进制为 GPL-3.0-or-later（Windows 6.1.1；macOS arm64 9.1），详见 [许可证说明](license.md) 与 [第三方声明](../THIRD_PARTY_NOTICES.md)。

## 10. 扩展方向

- 统一 Electron 与 Python 的协议测试夹具（录播 JSON / Index.json 快照）。
- 并发分段下载调度与全局带宽限制（需保持 Range 续传和暂停语义）。
- Linux 构建与菜单/路径适配（macOS arm64 已完成；当前仅发布 Windows 与 macOS）。
- 可选的多账号隔离配置文件、代理支持与更细的日志级别。
- 从站点 `config.json` 自动更新 `csrkKey`，降低站点轮换后的维护成本。
- 按 [video-summary.md](video-summary.md) 的路线扩展跨课程语义检索、更多真实长课质量基准和说话人分离；当前已实现本地 SenseVoice、DeepSeek 校订、分层证据化总结与多 provider 适配。

## 11. 0.5 升级后的运行链路

上述 0.4.x 模块仍保留作回退路径，运行时主链路已改为以下结构：

```text
Renderer（首屏立即读取 bootstrap 本地快照）
  ├─ 课程/收藏 → Main → ContentRepository（worker + SQLite）
  ├─ 本地成片 → LocalMediaServer `/media/<token>`
  ├─ 在线流 / 分块缓存 → UnifiedMediaCacheService `/stream/<token>/<part>`
  └─ 笔记/截图 → ContentRepository + ScreenshotService（FFmpeg 源画面）
```

- **启动**：`app:bootstrap` 只返回凭据中缓存的用户、SQLite 中缓存的课程/收藏和本地下载任务，不执行 `whoami`、FFmpeg 版本探测或网络请求。渲染进程进入界面后再由独立事件校验会话、探测运行时能力并后台刷新课程。
- **内容仓库**：`desktop/src/content-repository.js` 把操作发到 `content-repository-worker.js`，worker 使用 `node:sqlite` 的 `DatabaseSync`、WAL 和外键。`media-library.js` 在构造时接收仓库并 `hydrate()`，之后内存读取接口保持同步，但写操作只排入单行 SQL 写队列，不再同步重写整份 JSON。打包时 worker 文件通过 `asarUnpack` 放到 `app.asar.unpacked`。
- **分块缓存**：`UnifiedMediaCacheService` 用「录播 + 选轨 + 分段内容标识」生成稳定 assetKey，切成 2 MiB 分块写入 `<userData>/media-cache-v2/<assetKey>/p<n>/c<n>.bin`。`FetchScheduler` 合并 demand/prefetch、按播放头预取、失败降并发；默认总并发 4、上限 6、后台并行 3，播放期间为新后台任务保留两路播放/seek 槽位。`MediaChunkStore` 使用临时文件 + fsync + rename 提交块，并在 SQLite 记录 SHA-256。元数据响应 200（忽略 Range）时转为单条顺序 GET 写入全部块；401/403/404/410/416 合并刷新签名地址后只重试失败块。
- **下载与缓存任务**：主进程把引擎填充任务投影为现有 `media:cacheUpdate` 任务结构，支持暂停（取消排队并中止顺序填充）、继续与移除；已完成资源出现在媒体库并可离线播放。新入队的 `DownloadManager` 任务（`engineVersion=2`）改由同一引擎分块取流，完成后用 `exportPart` 写出单段或分段文件，再复用原有 FFmpeg concat 与时长校验；下载进行中可通过 `downloads:playbackSource` 边下边播。升级前已存在的旧任务和分块保留旧实现路径，继续使用 `.part` 断点续传。
- **笔记与截图**：`notes`/`screenshots` 表只记录时间点、正文与索引；截图文件由主进程调用 FFmpeg 在源视频定位时间点生成 PNG，路径校验限定在 `<userData>/data/screenshots/`。渲染进程只拿令牌/索引和 data URL，不接触任意文件路径。
- **AI 摘要**：`SummaryService` 为每次内容与配置签名建立稳定工作目录，场景抽帧、统一转写、画面笔记和知识块 Map 分别落盘复用；长课分层 Reduce，正式章节通过证据编号（`F###`/`T###`）计算并校验时间。摘要任务写入 `ai_jobs` 表；本地 SenseVoice 由独立低优先级 sidecar 执行，whisper.cpp 仍可经 `BUCT_WHISPER_CLI`/`BUCT_WHISPER_MODEL` 配置。
- **发布**：CI 在 PR/main 上跑 Python、Windows/Ubuntu 桌面单元与 Windows 构包冒烟；标签发布由统一工作流汇集 Windows portable EXE、绿色 ZIP 和 CLI 包，不运行 macOS CI/CD。macOS 保留本地构建，详细见 [releasing.md](releasing.md) 与 [windows-startup.md](windows-startup.md)。

- **自动路线恢复**：分块请求在连续网络失败后调用一次轻量 `onTransportFailure` 回调；主进程用 HEAD 探测校园直连，或验证已保存 WebVPN ticket，再切换 `webvpnEnabled`、通知渲染层并刷新媒体签名地址，随后重试原请求。两个方向都受 15 秒冷却保护，避免抖动。

尚待继续处理的边界：个人账号课程与 45–90 分钟长课的 ASR 需要有效登录后补做覆盖评测；macOS 原生 sidecar 与打包仍需在 Mac 实测；升级前旧下载任务仍走兼容路径。90 分钟公开双段课程已完成播放器与视觉摘要验收，多段在线媒体可不经整课导出生成复习资料，SenseVoice 与 Silero VAD 已内置到设置页的模型下载流程。

## 12. 当前开发版的学习中心架构

### 12.1 模块边界

```text
Renderer 学习中心
  ├─ 原生 video / AB / 章节 / 缩略图
  ├─ 逐字稿 / 笔记 / 自测 / Markmap
  └─ 导出与单课追问
        ↓ contextBridge IPC
Main
  ├─ ModelGateway（Magpie / DeepSeek / OpenAI-compatible）
  ├─ TranscriptionService
  │    ├─ SenseVoiceSidecar（独立低优先级进程）
  │    ├─ DeepSeek / OpenAI-compatible ASR
  │    └─ whisper.cpp
  ├─ SummaryService（场景帧 → Map → 分层 Reduce → 证据校验）
  ├─ StudyExport（Markdown / ZIP / SRT / VTT / Markmap）
  ├─ SenseVoiceModelManager（续传 / 取消 / SHA-256 / 白名单解压）
  └─ ContentRepository（AI 任务、阶段状态、复习状态）
```

- `model-providers.js` 统一 HTTP、模态、JSON 回退、截断、重试和独立 ASR 端点，不携带校园 Cookie/WebVPN ticket。
- `transcription-service.js` 统一 `{id,startMs,endMs,text}` 和 `timePrecision=segment|chunk`。`deepseek-aligned` 使用本地时间边界，DeepSeek 只校订文字，禁止增删 ID。
- `study-document.js` 负责知识块、证据校验、Markdown、字幕与思维导图数据；`study-export.js` 只在用户通过系统保存对话框选择路径后写文件。
- `sensevoice-sidecar.js` 使用 `child_process.fork`，而不是与 UI 共用识别线程；worker 默认单线程并设置低优先级。主进程取消时终止子进程。
- `sensevoice-model-manager.js` 只下载官方固定归档，按 Range 续传，验证字节数/SHA-256，只提取 `model.int8.onnx` 和 `tokens.txt`。

### 12.2 新增或扩展的 IPC

| 通道 | 作用 |
|---|---|
| `models:sensevoiceStatus` / `models:sensevoiceDownload` / `models:sensevoiceCancel` | 本地模型状态、断点下载与取消 |
| `summary:settings` / `summary:saveSettings` / `summary:models` / `summary:testProvider` | 文本、视觉、ASR 独立配置、模型模态与连接测试 |
| `summary:get` / `summary:generate` / `summary:cancel` / `summary:clear` | 可恢复的分层复习文档 |
| `summary:evidence` | 受控读取 F 类证据图；T 类证据直接定位转写，不走文件接口 |
| `media:preview` | 使用现有受控媒体解析生成临时缩略图，返回 JPEG base64 后立即清理文件 |
| `study:export` / `study:exportImage` | 系统保存对话框选择路径后导出学习文档或图像 |
| `study:ask` | 检索转写后生成带 T 证据的单课回答 |
| `review:get` / `review:set` | 自测掌握/再复习状态，存于 `ai_states` |
| 主进程 → 渲染进程 | `models:sensevoiceUpdate` 推送模型进度 |

### 12.3 缓存、迁移与资源边界

- 摘要缓存键同时包含媒体签名、文本/视觉/ASR 配置、抽帧配置和 prompt 版本。旧缓存没有配置指纹时会重新生成，旧数据仍可读。
- 转写缓存按 provider/endpoint/model/alignment model 分目录，每个块独立提交；合法静音空块也可缓存，失败不会把部分结果标为完整。
- 多分段课程需要摘要时，主进程复用当前视角的按需分块流，通过 `summary-media/<assetKey>/online.ffconcat` 声明各段 URL 与时长。画面分析探测实际分段时长、按段精确取帧并保存逐帧进度；音频处理使用连续时间轴，不预导出整课。单段直接使用回环 URL；正式本地下载仍沿用文件指纹。转写、关键帧与结果按内容签名保存，摘要结果同时写入 SQLite `ai_states`。
- 双视角由 `UnifiedMediaCacheService.openViews()` 建立，`multi-view-stream.js` 分别保存每路的分段时间轴；播放器最多解码两路，次轨静音。`TimelineFrameService` 按课程整体时间映射到正确的段内时间，单线程抽帧并限制磁盘/内存缓存，避免预览竞争资源。
- Markmap、D3 等浏览器资产从本地 `node_modules` 加载，CSP 仍不允许 renderer 直接联网；模型输出按文本字段转义。
- 同时只允许一个复习生成任务。FFmpeg/Whisper 限制线程，本地识别为低优先级独立进程，Node 测试使用 `--test-concurrency=1`。
- 真实课程、参考听写和评测输出只允许写入 Git 忽略的 `artifacts/`；公开文档只记录脱敏指标。
