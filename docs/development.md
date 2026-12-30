# 开发与发布指南

[← 返回文档中心](README.md)

本文面向维护者与贡献者，说明如何从源码运行、测试、打包 Electron、同步 Skill 以及发布新版本。

## 1. 环境准备

| 工具 | 版本 | 用途 |
|---|---|---|
| macOS | 13+，Apple Silicon（arm64） | macOS 桌面端构建与运行目标 |
| Windows | 10/11 x64 | Windows 桌面端构建与运行目标 |
| Node.js / npm | Node 24+（含 npm） | Electron 与桌面端测试 |
| PowerShell | 7+（`pwsh`） | Windows 一键发布脚本与 CI 校验 |
| uv | 最新稳定版 | Python 环境、锁定、测试、CLI 入口与 wheel/sdist 构建 |
| Python | 3.10+（uv 项目以 `.python-version` 固定 3.12） | CLI 与 Python 测试 |
| Python qrcode | 已 vendored（8.3.1）于 `vendor/qrcode/` | 无需安装 pip 依赖 |
| Git | 任意较新版本 | 版本管理 |
| GitHub CLI `gh` | 已认证且有 `repo` 权限 | 创建 Release（可选） |

> CLI 不依赖 Node；桌面端不依赖 Python。Python 运行时依赖为空，`uv sync --locked` 只建立锁定环境。macOS 媒体工具由 `scripts/fetch-mac-media-tools.sh` 下载并校验固定版本，不通过 npm 获取 darwin FFmpeg。

```powershell
git clone https://github.com/JackWPP/buct-smartclass.git
cd buct-smartclass
```

## 2. 仓库结构回顾

```text
smartclass.py               Python CLI 全部逻辑
buct_net.py                 直连 DNS、WebVPN URL 编码/SSO、网络异常
pyproject.toml              uv/hatchling 项目、入口点与 sdist/wheel 文件清单
uv.lock                     由 uv lock 生成的锁文件（提交）
.python-version             uv 使用的 Python 版本（3.12）
sc.cmd                      Windows CLI 启动封装（行为不变）
sc                          macOS / Linux / WSL CLI 启动器（优先 uv）
scripts/fetch-mac-media-tools.sh  macOS arm64 FFmpeg/FFprobe 获取与合规校验
scripts/build-windows-release.ps1  Windows x64 一键测试、打包、结构/启动验收与 SHA-256
scripts/verify-windows-portable.ps1  Windows 最终 EXE 双实例、媒体、SQLite、ASR 与清理验收
scripts/release-preflight.mjs  本地版本、发布说明与资产清单检查
docs/releasing.md           本地构建、校验与 gh release 直接上传流程
sc-gui.cmd                  仓库辅助入口：portable → 解包版 → 绿色目录 → 开发版
scripts/install-cli.ps1     Windows 用户级 CLI 启动器安装
scripts/install-cli.sh      POSIX 用户级 CLI 启动器安装
desktop/
  main.js                   Electron 主进程与 IPC
  preload.js                contextBridge 受限 API
  src/core.js               站点协议与解析
  src/webvpn.js             WebVPN wengine / SSO / 短信 / 凭据管理
  src/store.js              JsonStore / SecureJsonStore / CredentialStore
  src/download-manager.js   队列、Range 续传、FFmpeg 合并
  src/media-plan.js         下载/缓存/边下边播共享的解析与轨道探测
  src/media-library.js      媒体库、标签、播放进度、缓存与下载来源合并
  src/aggregation.js         课程聚合纯函数（Node 测试与渲染层共用）
  src/media-server.js        127.0.0.1 带令牌的本地 Range 媒体服务器
  src/progressive-stream.js  边下边播远端 Range 代理与签名 URL 刷新
  src/multi-view-stream.js   双视角清单与独立分段时间轴
  src/timeline-frame-service.js 精确时间点预览、单路抽帧与有界缓存
  src/online-study-input.js  在线多段连续时间轴（不预导出整课）
  src/study-cli.js           面向其他 Agent 的学习成果读取与导出
  src/summarize.js           Magpie/DeepSeek/OpenAI-compatible 转写、摘要与持久化
  renderer/                 index.html + styles.css + app.js
  tests/core.test.js        Node 单测
  tests/webvpn.test.js      WebVPN 与下载透传单测
  tests/library.test.js     聚合、媒体库、本地流媒体与边下边播测试
  tests/summary.test.js     摘要解析、关键帧、可选转写与缓存测试
  package.json              Electron Builder 配置（含 build.mac）
  build/macos-arm64/        生成的媒体工具缓存（Git 忽略）
skills/buct-smartclass/     Agent Skill（含 start-login / diagnose / verify-download 助手）
scripts/install-skill.ps1   Skill 安装/修复器
tests/                      Python 单测（offline / network / download）
docs/                       文档与脱敏截图
third_party/licenses/       第三方许可证文本
```

### 学习中心与 Agent 接口验收

```bash
cd desktop && npm test
cd .. && uv run --frozen python -m unittest discover -s tests -v
node scripts/ci-static-check.mjs

# 已启动 Electron 且打开远程调试端口后，执行真实控件点击/全屏/双视角/缩放验收
node scripts/verify-player-e2e.mjs --port 9228 --new-id <真实课程 NewID>
# 公开录播可免登录验证真实双轨、跨段截图与在线视觉摘要（会调用已配置的模型）
node scripts/verify-player-e2e.mjs --port 9228 --public-id <公开课程 NewID> --study
# 复用当前课程成果做只读笔记/思维导图/证据验收，不重新生成
node scripts/verify-player-e2e.mjs --port 9228 --public-id <公开课程 NewID> --study-read-only
# 登录事件等待与课程发现
node scripts/verify-player-e2e.mjs --port 9228 --inspect-only --wait-auth

# 其他 Agent 读取桌面已有学习成果，不读取或解密校园会话/API Key
./sc study list --data-dir <桌面 userData/data>
./sc study show <NewID> --data-dir <桌面 userData/data>
./sc study export <NewID> --format markdown --output <目标.md> --data-dir <桌面 userData/data>
```

完整 Electron 验收使用 CDP `Input.dispatchMouseEvent` 点击实际控件，并保存截图到 `artifacts/player-e2e/`。在线媒体链路的自动测试位于 `online-study-flow.test.js`，覆盖未完成缓存的多段流、跨段抽帧与 SQLite 持久化；本地 ASR、真实校园长课仍单独串行验证，避免并发重负载。

### 真实 ASR 验证

先启动桌面端并开启远程调试端口，在需要测试的课程页面运行：

```bash
# 密钥仅通过进程环境变量提供，不要写入项目、日志或命令历史
# BUCT_APP_DATA_DIR 指向桌面 userData/data；DEEPSEEK_API_KEY 由用户本人设置
node scripts/verify-asr-real-course.mjs
node scripts/verify-asr-alignment.mjs
```

`verify-asr-real-course.mjs` 默认从公开双轨课程提取 90 秒真实音频，依次调用 DeepSeek 和单线程本地 SenseVoice，模型缺失时调用现有下载/校验管理器。`verify-asr-alignment.mjs` 使用同一段音频执行本地时间轴 + DeepSeek 校订，检查句段 ID、起止时间和术语修正。结果写入 `artifacts/asr-validation/`，不包含 API Key。可用 `BUCT_ASR_TEST_START`、`BUCT_ASR_TEST_SECONDS`、`BUCT_ASR_COURSE_ID` 和 `BUCT_CDP_PORT` 调整测试片段。

长课与真实分块测速可分别运行：

```bash
node scripts/verify-deepseek-long-course.mjs
node scripts/verify-tinyasr.mjs
node scripts/verify-tinyasr-ui.mjs
node scripts/verify-download-speed.mjs
```

长课脚本打开默认公开课程，执行转写与完整复习生成，复用已完成的音频分块、关键帧和画面笔记。`BUCT_ASR_PROVIDER` 支持 `deepseek`、`deepseek-aligned`、`tinyasr`、`tinyasr-aligned` 和 `sensevoice`，`BUCT_ASR_COURSE_ID` 可替换课程，`BUCT_ASR_OUTPUT_DIR` 可修改报告目录。`BUCT_READ_ONLY=1` 仅读取已有成果并按真实转写引擎输出报告，`BUCT_STUDY_QUESTION` 可追加真实原文问答验收。超过前 500 条的字幕证据会按原句筛选并高亮，避免只渲染前 500 条导致目标不可见。文本与视觉默认使用 `bailian/deepseek-v4.1-flash-1214`，可通过 `BUCT_STUDY_MODEL` 显式替换；运行生成前会分别测试文本、真实 JPEG 视觉和 ASR。该模型的推理也占用输出 token：真实知识块使用 3967 个推理 token，原 3600 上限会截断，8192 预算实测成功。当前 Map/Reduce 上限分别为 16384/32768；这是允许推理与回答共用的上限，不代表每次都会消耗完。更换模型时应检查返回的 `usage` 与 `finish_reason`。每次生成在课程工作目录写入 `model-metrics.jsonl`，按 `metricsRunId` 区分运行，记录阶段、预算、prompt/completion/reasoning token、调用耗时、JSON mode 和结束原因，不记录请求内容或凭据。真实课程脚本将同一 runId 的指标按阶段汇总，并检查有效章节、自测题、时间戳、degraded 状态与模型身份；`meta.stageTimings` 另行保存 ASR、抽帧、视觉和归并耗时，失败时也保存部分指标。报告的 `manifest` 包含课程与转写哈希、模型/提示词/预算、代码版本和工作区状态；`modelUsage.calls` 保存节点级用量，`mapCache/reduceCache` 区分预计节点、实际网络节点与缓存节点，并提供 p50/p95 延迟。正式质量门禁要求 `fallbackSections=0`、`degradedNodes=0`、`unresolvedTruncated=0`。`study-reduce/<nodeId>.json` 按有序子结果、模型、提示词和预算分别缓存归并节点，只有完整或明确标记 degraded 的结果才能写入，不能将截断结果伪装成成功。内容较多时先尝试正常归并，不按固定章节数预压缩；真实截断或证据无效才进入 degraded 回退。健康的输入触发降级后允许一次提高预算的恢复（Reduce 32768、最终 Reduce 65536），仍失败时仅对不超过 4 个子节点的小组拆分恢复，并以 `retryCount` 防止无限重试；恢复结果标记 `recoveredFromTruncation`，不能恢复的降级不会被判为完整通过。只读历史结果没有这些指标时会在报告中标记，不能视为新 harness 已验收。测速脚本验证并行下载、暂停和缺失分块续传，结束时保持暂停，不删除已下载分块；`BUCT_SPEED_COURSE_ID` 可换成另一条未缓存公开课程。

`verify-tinyasr.mjs` 在隔离 Electron 窗口中用官方 WASM 对比单/双线程速度，`verify-tinyasr-ui.mjs` 使用真实公开课程打开播放器设置，检查 TinyASR 模型状态和真实控件点击。模型发布文件为 `.tzf.gz` / `silero_vad.onnx.gz`：先校验压缩包，再限制解压大小并校验模型本体；配套 VAD 与 SenseVoice 的 VAD 分开存放。模型及运行时来源、固定版本与摘要见 `THIRD_PARTY_NOTICES.md`。

本地引擎在课程工作目录共享 `shared-audio/pcm16-16k-mono.wav`。FFmpeg 先写入 `*.part.wav`，确认非空后原子改名，中断不会留下可被误用的正式音频。同一课程切换 TinyASR、SenseVoice 或云端分块时直接复用已完成的音频，避免重复读取整课视频；清理该课程工作目录会一并移除共享音频。原始转写缓存不随文本/视觉模型改变，旧缓存按课程目录和真实 ASR 引擎迁移；只有校订模式的输出随校订模型变化。

## 3. 运行 CLI 与测试

```bash
# 建立/同步锁定环境（修改依赖或 pyproject 后先 uv lock）
uv sync --locked

# 运行 CLI（入口点 buct-smartclass -> smartclass:main）
uv run --frozen buct-smartclass --help
uv run --frozen buct-smartclass --version    # BUCT SmartClass CLI 0.6.0
uv run --frozen buct-smartclass whoami

# 或直接调用模块 / 启动器
uv run --frozen python smartclass.py courses --search "概率论"
./sc --version                                # POSIX：BUCT_SMARTCLASS_PYTHON > uv > python3/python

# Python 离线单测
uv run --frozen python -m unittest discover -s tests -v

# 构建 wheel 与 sdist 到 release/
uv build --out-dir release
```

Windows 仍可用 `.\sc.cmd <命令>`；POSIX `sc` 在存在 `uv` 与 `pyproject.toml` 时执行 `uv run --project "$SCRIPT_DIR" --frozen python "$SCRIPT_DIR/smartclass.py" "$@"`，最后才回退到 Python（回退分支要求 3.10+）。

Python 测试覆盖：CSRF 映射、文件名清理（含 UTF-8 字节截断与 emoji 完整码点）、`default_user_data_dir` 三平台路径与回退、Index JSON 解析、显示用户、NewID/URL 解析、轨道 auto/VGA/all 选择、二维码 PNG、终端二维码半高块/字符模式、大小/时长格式化；AES-128/SSO 密码加密、wengine token 向量、WebVPN URL 重写/重定向分类/伪 IP 过滤（`test_network.py`）；本地 HTTP Range 续传、403 快速失败、已完成跳过、`--force`、既有合并成片跳过、进度打印（`test_download.py`）。不触碰真实用户会话。

## 4. 运行 Electron 开发模式

```bash
cd desktop
npm ci        # 或 npm install；按 package-lock 安装锁定依赖
```

某些 npm 配置会禁止依赖安装脚本，导致 Electron 二进制（Windows `node_modules/electron/dist/electron.exe`、macOS `Electron.app`）不存在。此时手动下载 Electron 二进制：

```bash
node node_modules/electron/install.js
```

启动：

```bash
# Windows 若从 Electron-based IDE/终端启动，先清除继承的 Node 模式标志
# $env:ELECTRON_RUN_AS_NODE = $null
npm start

# 或带 DevTools 与独立数据目录（推荐开发时使用，避免污染真实 userData）
npm run start:dev -- --data-dir "$PWD/../artifacts/dev-data"
```

> `start:dev` 现为 `electron . --devtools`（不再依赖 shell 环境变量语法）；`desktop/main.js` 在 `BUCT_DEVTOOLS === '1'` 或参数包含 `--devtools` 时打开 DevTools。`main.js` 根据 `process.argv` 解析 `--data-dir`、`--import-session`，传额外参数时用 `--`。macOS 开发态在 ready 后调用 `app.dock.setIcon` 使用 `assets/icon.png`。

### 桌面端单测

```powershell
cd desktop
npm test
```

Node 测试使用内置 `node:test`，测试文件随功能增加：`core.test.js` 覆盖 CSRF、大小/时长、文件名（含长中文 UTF-8 字节截断、emoji 完整码点与 240 字节合并名）、Index JSON、Cookie 解析、轨道回退、课程清洗、DNS 伪 IP 过滤/回退；`webvpn.test.js` 覆盖 wengine AES-CFB 向量、AES-ECB 密码向量、端口/URL 重写与重定向分类、Cookie 域/路径隔离、HTML 字段、ticket 校验、统一认证表单加密、短信二次认证状态机、错误密码、SSO 静默续签、rawRequest 注入/轮换 ticket、过期自动续签、下载器经 WebVPN 重定向并 Range 续传、`SecureJsonStore`/`CredentialStore` 加密往返与清理，以及安全存储不可用时失败关闭、拒绝 `plain:`/旧明文凭据；`library.test.js` 覆盖课程推导/聚合、媒体库标签/进度/缓存清理与目录逃逸保护、本地 Range 服务器、旧播放代理；`summary.test.js` 覆盖端点校验、JSON 解析、关键帧抽取、可选音频转写、OpenAI-compatible 调用与摘要缓存；`summary-evidence.test.js`、`content-repository.test.js`、`fetch-scheduler.test.js`、`media-cache-service.test.js`、`media-engine-repository.test.js`、`media-library-repository.test.js`、`download-manager-v2.test.js`、`screenshot-service.test.js`、`upstream-fixture.test.js` 覆盖新升级链路。测试不加载 Electron，可在纯 Node 环境运行。

### 手工功能验证清单

- 首次启动：登录页会自动生成二维码，过期后自动刷新；`等待扫码` → `已扫码，请在手机上确认` → 自动进入课程库。页面版本显示 `v0.6.0`。
- macOS：窗口完整落在工作区、Dock/Finder 图标非默认 Electron；`Cmd+F` 搜索、`Cmd+W` 关窗后应用仍在 Dock 且可重建、`Cmd+Q` 退出并暂停活动任务、`Cmd+H/M` 正常；系统安全存储不可用或 FFmpeg/FFprobe 检测失败时显示对应 Toast。
- macOS Gatekeeper：仅对未配置 Developer ID/公证的 ad-hoc 应用，需按系统版本放行（13/14 右键“打开”；15+“系统设置 → 隐私与安全性 → 仍要打开”）；已在本地完成签名/公证的包不需要手动放行。
- 下载目录指向不可写路径后，启动仍停留在登录页，点击下载目录显示“无法创建或访问下载目录…”。
- 顶部“导入会话”：选择一个有效 CLI `session.json` 后进入课程库。
- WebVPN 弹窗：顶部/登录页入口、统一认证与 ticket 导入切换、短信步骤、状态检查、启用/关闭透传、退出；无效 ticket 应显示明确错误且不启用透传。凭据仅在 `webvpn.bin`，不出现于日志/渲染状态。
- 课程库 897 条、首屏 24 张卡片、真实封面加载、搜索/排序/加载更多。
- 我的收藏：卡片星标切换、收藏页筛选与重启持久化。
- 详情面板：三档选择的文件数与大小、保存目录更改、点击“加入下载队列”。
- 下载管理：下载中进度/速度/ETA、暂停后 `.part`、继续续传、完成后“播放/打开文件夹/移除记录”。
- 选一条多段录播验证合并与时长校验（会耗费时间与磁盘，注意测试目录隔离）。
- 会话过期时：课程加载或下载任务提示重新登录，扫码后继续成功。

## 5. 构建桌面端

### Windows（x64 portable EXE + 绿色 ZIP）

```powershell
cd desktop
npm run release:win   # npm ci + 单测 + EXE/ZIP + 结构/真实功能验收 + SHA-256

# 已安装依赖且只需重建（在仓库根目录）：
cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall -SkipTests

# 单独构建：
cd desktop
npm run pack              # 解包目录：release\win-unpacked\
npm run dist              # 单文件 portable EXE
npm run dist:win          # portable EXE + 绿色 ZIP
npm run dist:win:portable # 仅单文件 EXE
npm run dist:win:zip      # 仅绿色 ZIP
```

- 主产物为 `release\BUCT-SmartClass-<version>-portable.exe` 与 `.sha256`，双击运行。绿色 ZIP 与 `.sha256` 是 TEMP 受限环境的回退，完整解压后运行根目录 `BUCT-SmartClass.exe`。不需要 NSIS 安装器。
- `portable.unpackDirName: true` 让当前 electron-builder 26.18.0 省略 `UNPACK_DIR_NAME`，使用每次启动独立的 `$PLUGINSDIR/app`。该版本的 `false` 实际会生成固定目录名，重复双击可能删除首实例文件；必须做双实例真实验收。
- `scripts/windows-launcher/prepare.mjs` 生成原生启动器与 Electron 核心。绿色版在专用 `desktop\build\windows-green\` 暂存，`.buct-green` 让数据写入同目录 `userdata\`；portable 使用独立的 Electron `userData`，不跟随 TEMP 删除。
- `build.files` 与 `win.files` 都排除 `build/` 与 `tests/`。`scripts/verify-windows-package.mjs` 设置 64 MiB ASAR 上限，拒绝嵌套 Electron，并逐个检查 TinyASR WASM/worker、SenseVoice 原生依赖、SQLite worker 和媒体工具。所有 ASR 执行文件必须在 `app.asar.unpacked`。
- `scripts/verify-windows-portable.ps1` + `verify-windows-portable.mjs` 从最终 EXE 验证初始化期/稳定期第二实例、焦点交接、视频播放/暂停/seek、时间点预览、FFmpeg 截图、SQLite 笔记/标签/进度、重启续播、退出后的 TEMP 与子进程清理。提供真实 WAV 和模型时，用 `-RequireAsr` 串行验证两种本地 ASR。
- `scripts/verify-windows-startup.ps1` 验证绿色版的启动竞态、唯一窗口、bootstrap 和正常退出；最终 ZIP 还会重新解压到中文/空格路径重复验收。跳过验收的开关只能用于诊断。
- 配置 `CSC_LINK` / `CSC_KEY_PASSWORD` 时使用 SHA-256 + RFC 3161 时间戳签名。`-RequireSignature` 验证 portable EXE、启动器、核心、绿色副本与媒体工具。没有 CA 证书时标记 Windows 未签名预发布。
- `sc-gui.cmd` 是仓库辅助入口，实际优先级为 portable → `release\win-unpacked` → 版本化绿色目录 → 开发 Electron。它设置仓库级 `userdata`，不能替代生产默认数据目录验收。

完整原理、真实 ASR 验收环境变量、故障分类和签名配置见 [Windows 启动、发布与签名说明](windows-startup.md)。

### Windows 本地构建与发布

- 项目已停用 GitHub Actions，`.github/workflows/` 不再保留 CI 或发布配置。
- `npm run release:win` 在本机完成测试、portable EXE + 绿色 ZIP 构建和真实验收；`uv build --out-dir release` 生成 CLI wheel/sdist。
- `scripts/release-preflight.mjs` 核对版本、发布说明和资产清单。所有产物在本机计算并核对 SHA-256 后，使用 `gh release create` 创建远端标签并直接上传。
- 签名使用本机 `CSC_LINK` / `CSC_KEY_PASSWORD`，不再使用 Actions Secrets。完整资产整理、上传和失败恢复见 [发布流程](releasing.md)。

### macOS（v0.6.0，Apple Silicon arm64）

```bash
cd desktop
npm ci
npm run pack:mac    # release/mac-arm64/BUCT SmartClass.app
npm run dist:mac    # release/BUCT-SmartClass-0.6.0-macOS-arm64.dmg + .zip
```

- 两条命令都会先运行 `predist:mac` / `prepack:mac` 的 `sh ../scripts/fetch-mac-media-tools.sh`，作为发布硬门槛。
- 媒体工具脚本从 Martin Riedl 固定 build `1795207104_9.1` 下载 `ffmpeg.zip` / `ffprobe.zip`，校验固定 SHA-256 后解到被 Git 忽略的 `desktop/build/macos-arm64/`；检查 `-version` 必须含 `--enable-gpl`、`--enable-version3` 且不含 `--enable-nonfree`，`file` 为 arm64，`otool -L` 无非系统动态库；生成 `LICENSE.txt`、`SOURCE-OFFER.txt`、`VERSION.txt`。任一检查失败即非零退出，不回退到 `ffmpeg-static`。
- `build.mac`：`target` 为 `dmg`+`zip`、`arch: arm64`、`artifactName: BUCT-SmartClass-${version}-macOS-${arch}.${ext}`、`minimumSystemVersion: 13.0`；默认未配置证书时为 `identity: "-"`（ad-hoc）、`hardenedRuntime: false`、`gatekeeperAssess: false`、`notarize: false`，维护者可在本地配置 Developer ID、Hardened Runtime 与公证，GitHub 不再处理这些步骤。不生成 x64/Universal。
- `build.mac.files` 包含 `vendor/**/*`，并排除 `node_modules/ffmpeg-static`、`node_modules/ffprobe-static` 以及其他平台的 sherpa-onnx 运行时；`extraResources` 把 `build/macos-arm64` 中的 `ffmpeg`、`ffprobe`、`LICENSE.txt`、`SOURCE-OFFER.txt`、`VERSION.txt` 复制到 `Contents/Resources/media-tools/`；`binaries` 指定两个媒体工具以纳入签名。
- 图标复用 `assets/icon.png`（512×512），electron-builder 自动生成 ICNS；若 26.x 未自动生成，用 `sips`/`iconutil` 生成 `assets/icon.icns` 并在 `build.mac.icon` 指向它。
- `asarUnpack`、许可证 `extraResources`（`LICENSE`、`THIRD_PARTY_NOTICES.md`、`third_party/licenses/`）与 Windows 配置保持。TinyASR WASM、ASR worker 与 `sherpa-onnx-darwin-arm64` 必须出现在 `app.asar.unpacked`。
- `pack:mac` / `dist:mac` 结束后运行 `scripts/verify-macos-package.mjs`，检查 `.app` 结构、arm64、签名、媒体工具和 ASR 解包文件；`dist:mac` 还会确认 DMG/ZIP 产物存在。
- 构建前读取 Electron 自身 plist 确认 `LSMinimumSystemVersion` 不高于 13.0；若更高需先上调版本与文档。
- 产物由 `.gitignore` 忽略（`release/`、`desktop/build/`），不提交。

### uv 构建 Python 包

```bash
uv lock && uv sync --locked
uv build --out-dir release
```

- 输出 `release/buct_smartclass-0.6.0-py3-none-any.whl` 与 `buct_smartclass-0.6.0.tar.gz`。
- Hatchling 配置在 `pyproject.toml`：wheel 包含 `smartclass.py`、`buct_net.py`、`vendor/qrcode`；sdist 额外包含 `tests`、锁文件、README、LICENSE、THIRD_PARTY_NOTICES。运行时依赖为空。
- `uv.lock` 由 `uv lock` 生成并提交，不手工编辑。

### 版本号位置

`pyproject.toml`（及 `uv.lock` 根版本）、`desktop/package.json`、`desktop/package-lock.json`（主进程 `main.js` 直接读取 package version）、`desktop/renderer/index.html` 侧栏底部版本、`smartclass.py` 的 `CLI_VERSION`、`README.md` 徽章/表格、`CHANGELOG.md`、各文档中的当前版本、文件与命令。发布前保持同步；更新 lock 时用 `npm install --package-lock-only --ignore-scripts` 只同步根版本，不要批量改第三方版本号。

### 构建产物自检

```bash
# macOS 包
APP="release/mac-arm64/BUCT SmartClass.app"
plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist"
plutil -extract LSMinimumSystemVersion raw -o - "$APP/Contents/Info.plist"
test -x "$APP/Contents/Resources/media-tools/ffmpeg" && test -x "$APP/Contents/Resources/media-tools/ffprobe"
file "$APP/Contents/Resources/media-tools/ffmpeg" "$APP/Contents/Resources/media-tools/ffprobe"
"$APP/Contents/Resources/media-tools/ffmpeg" -version
"$APP/Contents/Resources/media-tools/ffprobe" -version
codesign --verify --verbose=2 "$APP"
codesign -dv --verbose=4 "$APP" 2>&1 | grep -E 'Signature=adhoc|TeamIdentifier=not set'
test -f "$APP/Contents/Resources/media-tools/SOURCE-OFFER.txt"
test -f "$APP/Contents/Resources/media-tools/VERSION.txt"
hdiutil verify release/BUCT-SmartClass-0.6.0-macOS-arm64.dmg

# 校验和（release/ 下执行）
shasum -a 256 BUCT-SmartClass-0.6.0-macOS-arm64.dmg BUCT-SmartClass-0.6.0-macOS-arm64.zip \
  buct_smartclass-0.6.0-py3-none-any.whl buct_smartclass-0.6.0.tar.gz \
  > SHA256SUMS.txt
shasum -a 256 -c SHA256SUMS.txt
```

Windows portable EXE 与绿色 ZIP 使用 `Get-FileHash -Algorithm SHA256` 生成各自 `.sha256`。`verify-windows-package.mjs` 检查结构与 ASR 依赖，`verify-windows-portable.ps1` 验证最终 EXE 的双实例、真实播放器、SQLite、截图、重启续播与 TEMP 清理，`verify-windows-startup.ps1` 验证绿色版启动。macOS 使用 `verify-macos-package.mjs` 检查 `.app`、媒体工具和 ASR 解包文件；应用本身无需再解压运行时。界面深度冒烟可临时用 `--remote-debugging-port` 打开 DevTools 目标（注意清理隔离数据目录）。完整自动化测试：`cd desktop && npm test` 与仓库根 `uv run --frozen python -m unittest discover -s tests -v`。

## 6. Skill 安装、修复与发布

```powershell
# 预览
pwsh -File .\scripts\install-skill.ps1 -WhatIf

# 复制到 ~/.agents/skills/buct-smartclass
pwsh -File .\scripts\install-skill.ps1

# 或目录联接开发（修改仓库立即生效）
pwsh -File .\scripts\install-skill.ps1 -Link
```

安装器行为：

- 读取/写入目标目录的 `.skill-install.json` 归属标记；已有无关同名目录默认拒绝覆盖（`-Force` 才替换）。
- 复制模式额外写入 `project-root.txt`（安装技能脚本用于定位仓库）与 `.skill-install.json`。
- 内容一致时输出 `Up to date` 且不改文件；检测到漂移会恢复。
- `-WhatIf` 不做任何修改。
- 仓库移动后需重跑安装器刷新 `project-root.txt`；`-Link` 联接失效也重跑。

Skill 辅助脚本新增/修改后至少执行一次 PowerShell 语法解析（`[System.Management.Automation.Language.Parser]::ParseFile`）以及 `verify-download.ps1` 对真实/合成产物的只读测试。

## 7. 文档与截图规范

- **严禁在文档、测试、截图、Issue 中放入真实姓名、学号、账号 ID、Cookie、`session.json`、有效二维码、学生正脸或私有课程画面**。
- `docs/assets/` 中 `screenshot-player.webp`、`screenshot-study.webp`、`screenshot-evidence.webp` 使用公开课程的课件页面和真实学习成果；其余旧版界面图使用合成演示数据。两类素材必须分别说明，不能把所有图片统称为合成数据。
- 新版截图固定课件 `VGA` 主视角，检查视频实际加载和真实摘要，不包含账号或学生正脸。旧版合成截图的账号为“演示同学”，课程为通用示例，封面为渐变占位图。
- 新版截图为 1440×1000 WebP；旧版图统一为 1600px 宽 WebP。质量约 88，减少克隆体积。
- 文档链接使用相对路径（`docs/...`），便于在 GitHub、本地 Markdown 阅读器与克隆仓库中通用。
- 更新功能时同步检查 README、用户指南、CLI、架构、开发/发布、故障排查、视频总结、CHANGELOG、第三方声明和 Skill 文档。平台路径、签名状态、媒体工具版本和已验证范围需一致。

### 重新生成新版播放器截图

1. 启动 Electron 并开启 CDP：`npm start -- --remote-debugging-port=9228 --data-dir <隔离目录>`；准备公开课件课程的真实转写与总结。
2. 在仓库根目录执行 `node scripts/capture-docs.mjs`。脚本通过公开课程信息播放 `VGA`，验证真实模型、ASR 引擎和章节数，再从真实页面捕获 `player`、`study`、`evidence` 三张 WebP 到 `docs/assets/`。
3. `BUCT_CDP_PORT`、`BUCT_DOCS_COURSE_ID`、`BUCT_DOCS_OUTPUT_DIR`、`BUCT_DOCS_MODEL`、`BUCT_DOCS_EXPECT_ENGINE`、`BUCT_DOCS_EXPECT_SECTIONS` 可调整环境；`--help` 查看说明。
4. 脚本恢复原来的视角、学习页签与播放位置。运行后必须用图片查看器检查每张最终 WebP，确认无私有信息再提交。

### 生成宣传分享图

```bash
# 全新矢量标识、合成课件帧与双视角视频
node scripts/render-brand.mjs
# 在隔离数据目录中用 0.6.0 实际界面捕获播放器、复习问答和真实 FFmpeg 证据
node scripts/capture-promo.mjs
# 真实 CLI 查询、导出和知识库截图
node scripts/capture-cli-promo.mjs
# 合成宣传图
node scripts/render-promo.mjs
node scripts/render-promo.mjs --only xiaohongshu-01-cover
```

`render-brand.mjs` 生成“打开的书本 + 播放按钮”矢量标识，并同步 `docs/assets/icon.png`、`desktop/assets/icon.png` 与 `desktop/assets/icon.ico`。`capture-promo.mjs` 使用合成课程和明确标注的复习示例，验证双视角视频解码、0.6.0 页面、收藏标签、下载状态、问答、思维导图与证据图片，不复用旧课程截图或真实账号；思维导图截图会等待布局稳定，避免把过渡中的节点重叠带入素材。`capture-cli-promo.mjs` 实际执行 `sc study list` 与 `sc study export`，保存真实 Markdown 和统计输出；系统不允许原生窗口捕获时，使用相同真实输出渲染终端风格图片，并明确标注。`render-promo.mjs` 输出 README 横幅、六页 1242×1656 小红书连载和两张 1080×1080 朋友圈方图，不包含二维码。使用项目已有 Electron 与系统字体，不需要 Pillow；每张图在独立进程中串行渲染，并检查文字溢出、截图与页脚重叠。生成后仍须逐张人工检查。

旧版合成图仍可通过 CDP 注入合成课程/收藏/任务后捕获。不要把含真实登录态的 `artifacts/` 或测试 data-dir 提交进仓库。

## 8. 发布新版本流程

1. 更新版本号：`pyproject.toml` + `uv lock`、`desktop/package.json` + lock 根版本、`desktop/renderer/index.html` 页脚、`smartclass.py` `CLI_VERSION`、README 徽章/Release 表格、CHANGELOG、SECURITY 与各文档中的当前版本/文件名；确认 README 的 Windows 下载链接与已发布资产一致。
2. 运行测试：`uv sync --locked`、`uv run --frozen python -m unittest discover -s tests -v`、`uv run --frozen buct-smartclass --version`、`./sc --version`、`cd desktop && npm ci && npm test`；再按改动范围完成 Electron/CLI 手工冒烟与隔离数据目录验证。
3. 构建：Windows 执行 `cd desktop && npm run release:win`（安装、测试、打包、包内校验与 `.sha256`）；macOS 执行 `cd desktop && npm run dist:mac`（先过 `fetch-mac-media-tools.sh` 合规门）；Python 执行 `uv build --out-dir release`。产物统一放在 Git 忽略的 `release/`。
4. 运行 `node scripts/release-preflight.mjs --tag v<version> --notes-out release/RELEASE_NOTES_v<version>.md`，核对版本、发布说明和资产清单。Windows 主资产为 portable EXE + `.sha256`，绿色 ZIP + `.sha256` 为回退。
5. 撰写面向用户的 Release Notes：下载资产、SHA-256、Windows 启动/签名状态、macOS Gatekeeper 分版本指引、已验证项与限制、许可证附件。未完成的账号或平台链路不能写成通过。
6. 只提交本次源码/配置/文档并推送 `main`：`git push origin main`。不要移动已发布标签。
7. 按 [本地发布流程](releasing.md) 整理 Windows、Python 和通用许可证资产，核对 SHA-256 后通过 `gh release create` 创建远端标签并上传本地产物。macOS 使用本地 `npm run dist:mac` 产物单独验收与分发；不要混用不同次构建的产物。
8. 验证 `gh release view v<version> --json url,isDraft,isPrerelease,assets`：资产完整且非 0，签名状态与 pre-release 标记一致；从 Release 重新下载 Windows portable EXE/ZIP，核对 SHA-256，并在普通交互式 Windows 上补做双击、默认数据目录与第二实例启动。

## 9. Git 与发布卫生

- `.gitignore` 忽略：`.smartclass/`、`downloads/`、`artifacts/`、`.venv/`、`desktop/node_modules/`、`desktop/build/`、`release/`、`__pycache__` 等。
- **不要**把 `session.bin`、`session.json`、`webvpn.bin`、`webvpn.json`、`startup-error.log`、真实截图或测试 data-dir 加入 Git。
- 本项目公开历史已经过隐私清理；日后若误提交凭据，应立即清历史并通知维护者，单纯删除最新 commit 不够。
- 提交前运行：
  ```powershell
  git status --short
  git diff --check
  git grep -n -I -E '<真实姓名>|<学号>|<账号ID>' # 替换成需要检查的字段；应无输出
  ```
  以及测试命令。
- 发布页与仓库必须保留 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`third_party/licenses/ffmpeg-GPL-3.0.txt`；macOS 本地发行包还必须保留 `Contents/Resources/media-tools/LICENSE.txt`、`SOURCE-OFFER.txt` 与 `VERSION.txt`，并由维护者随包提供 `BUCT-SmartClass-0.6.0-FFmpeg-SOURCE-OFFER.txt`，不再进入 Windows-only GitHub Release。

## 10. 贡献代码的约定

- 提交前先说明目标与影响范围；遵循现有模块划分，不把下载逻辑复制进 renderer。
- 保持 renderer 无 Node 访问、无内联脚本；新增 IPC 必须在主进程校验参数。
- 任何新增错误都应有明确中文用户提示；`AUTH_REQUIRED` 统一回归登录流程。
- 不破坏现有 CLI 退出码/输出标记（`[产物]`、`[校验]` 等 Agent 依赖它们）。
- 文件名安全处理保持 Node/Python 一致：按 UTF-8 字节截断（普通 120、完整合并名 240），不得用字符数截断破坏中文/emoji。
- 桌面端凭据必须经系统安全存储加密；不可用时失败关闭，禁止回退明文/Base64。
- macOS 媒体工具只能通过 `scripts/fetch-mac-media-tools.sh` 的固定版本与合规检查，不从 npm 引入 darwin `ffmpeg-static`。
- 贡献即视为同意以 [MITNC-1.0](../LICENSE) 发布；第三方代码需兼容并更新 `THIRD_PARTY_NOTICES.md`。

## 11. 0.6 播放器与复习助手的测试与构建变化

- `desktop/package.json` 的 `npm test` 现包含新增的 SQLite 仓库、调度器、分块缓存、引擎-仓库集成、媒体库集成、截图服务与摘要证据校验测试。需要真实 FFmpeg 的 `summary.test.js` 在限制子进程创建的环境中可能失败或被阻塞，发布前应在正常本机环境执行完整链路。
- 若要只跑不依赖 FFmpeg 的快速回归，可逐文件运行 `desktop/tests/` 下的新测试；`npm run benchmark:media` 会输出当前播放代理/后续统一引擎的源站字节与回看重复回源指标。
- Windows 推荐 `npm run release:win` 产出 portable EXE、绿色 ZIP 与各自 `.sha256`；`npm run dist` 与 `npm run dist:win:portable` 等价，`npm run dist:win` 一次生成两种产物。本机发布与签名配置见 [releasing.md](releasing.md)。
- 最终 portable 用 `scripts/verify-windows-portable.ps1` 做独立启动、双实例、真实媒体、SQLite、截图、重启和 TEMP 清理验收；真实 ASR 需要显式提供短音频和模型。普通 GUI 无窗口、自动化目录限制和可信签名缺失分别诊断。
- 本地 AI 转写可在设置页下载 TinyASR 中文模型或 SenseVoice Small；二者使用独立 VAD 与不同线程上限。也支持 whisper.cpp（`BUCT_WHISPER_CLI` / `BUCT_WHISPER_MODEL`，或 `<userData>/ai-tools/whisper/` 与 `<userData>/models/ggml-small.bin`）以及 DeepSeek/OpenAI-compatible 远程转写。`tinyasr-aligned` / `deepseek-aligned` 使用本地句段约束 DeepSeek 的文字校订。

## 12. 学习中心开发与真实课程评测

### 新模块

- `desktop/src/model-providers.js`：文本/视觉/ASR provider、模型模态、截断与重试。
- `desktop/src/transcription-service.js`：统一转写段落、静音分块、逐块缓存和 DeepSeek 校订。
- `desktop/src/sensevoice-sidecar.js` / `sensevoice-worker.js`：低优先级、默认单线程的本地识别进程。
- `desktop/src/sensevoice-model-manager.js`：固定模型下载、SHA-256 和白名单解压。
- `desktop/src/study-document.js` / `study-export.js`：严格证据、分层文档和统一导出。
- `scripts/verify-study-renderer.mjs`：连接开发版 CDP 后执行真实 renderer 深度验收。
- `scripts/study-real-course.mjs`：复用生产代码执行真实课程 ASR/总结基准。

桌面测试使用单并发：`cd desktop && npm test`。不要并行运行多个本地 ASR、长视频 FFmpeg、Electron 冒烟或完整构建；SenseVoice 默认单线程且独立低优先级进程，摘要同时只允许一个任务。

### 本地 SenseVoice 路径

生产环境在设置页下载模型即可，无需手工配置。开发评测可复用已下载模型：

```bash
export BUCT_SENSEVOICE_MODEL_DIR=/path/to/models/sensevoice-small-int8
export BUCT_SILERO_VAD_PATH=/path/to/models/silero-vad/silero_vad.onnx
# Windows PowerShell 使用 $env:BUCT_SENSEVOICE_MODEL_DIR / $env:BUCT_SILERO_VAD_PATH
```

whisper.cpp 兼容路径仍为 `BUCT_WHISPER_CLI` / `BUCT_WHISPER_MODEL`，或 `<userData>/ai-tools/whisper/` 与 `<userData>/models/ggml-small.bin`。

### 真实课程评测

```bash
# 本地 ASR
node scripts/study-real-course.mjs --stage asr --asr sensevoice \
  --work artifacts/real-course-eval/sensevoice --video /path/to/lecture.mp4

# 校订 + 总结（DeepSeek Key 只放当前进程环境，不写文件或命令输出）
node scripts/study-real-course.mjs --stage summary \
  --asr deepseek-aligned --asr-model deepseek-flash \
  --text-provider deepseek --text-model deepseek-flash \
  --vision-provider none --work artifacts/real-course-eval/aligned \
  --video /path/to/lecture.mp4

# 同一缓存上追问
node scripts/study-real-course.mjs --stage summary \
  --asr deepseek-aligned --asr-model deepseek-flash \
  --text-provider deepseek --text-model deepseek-flash \
  --vision-provider none --work artifacts/real-course-eval/aligned \
  --question "保险公司为什么能够共担风险？" --video /path/to/lecture.mp4
```

`DEEPSEEK_API_KEY` 仅由 `ModelGateway` 读取并放入 HTTPS `Authorization` 头，不写日志或结果。真实素材、参考听写和输出只放 Git 忽略的 `artifacts/`，不要提交真实姓名、学号、课程画面、Key 或带签名的媒体 URL。

评测至少记录：CER/术语错误（有参考文本时）、句段数、时间精度、RTF、峰值资源占用、失败/恢复、引用合法率、章节覆盖和人工抽样事实错误。成功返回 JSON 不能代替质量验收。

### Electron CDP 深度验收

1. 用 FFmpeg 生成短合成视频，并通过本地文件或支持 Range 的服务提供。
2. 在隔离数据目录启动：

```bash
cd desktop
npm start -- --no-sandbox --remote-debugging-port=9228 --data-dir ../artifacts/electron-study-data
```

3. 在另一个进程执行：

```bash
BUCT_SMOKE_VIDEO_URL=file:///absolute/path/test.mp4 node scripts/verify-study-renderer.mjs --port 9228
```

脚本会验证真实媒体加载、逐字稿跳转、思维导图、自测、章节、AB 状态和模型设置。结束后关闭测试应用并清理隔离数据。Windows 下 `--data-dir` 与目录必须分成两个参数，且应清除 `ELECTRON_RUN_AS_NODE` 而不是把它赋为空字符串。

### 依赖注意事项

思维导图只使用 `markmap-view` 和 D3 的本地浏览器资产，节点数据由本项目生成；不引入 `markmap-lib` 的 HTML 解析依赖链。模型下载解压使用 `tar-stream` + `unbzip2-stream`，仅允许白名单文件。安装前执行 `npm audit` 检查依赖，发布前再执行 `npm ci && npm test`。
