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
scripts/build-windows-release.ps1  Windows x64 一键安装、测试、打包、校验与 SHA-256
.github/workflows/windows-release.yml  Windows Release 构建与发布工作流
sc-gui.cmd                  优先启动便携版，否则启动桌面端开发模式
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
  src/summarize.js           Magpie/OpenAI-compatible 关键帧/可选转写摘要服务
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

## 3. 运行 CLI 与测试

```bash
# 建立/同步锁定环境（修改依赖或 pyproject 后先 uv lock）
uv sync --locked

# 运行 CLI（入口点 buct-smartclass -> smartclass:main）
uv run --frozen buct-smartclass --help
uv run --frozen buct-smartclass --version    # BUCT SmartClass CLI 0.4.1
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

Node 测试使用内置 `node:test`，当前 34 项：`core.test.js` 覆盖 CSRF、大小/时长、文件名（含长中文 UTF-8 字节截断、emoji 完整码点与 240 字节合并名）、Index JSON、Cookie 解析、轨道回退、课程清洗、DNS 伪 IP 过滤/回退；`webvpn.test.js` 覆盖 wengine AES-CFB 向量、AES-ECB 密码向量、端口/URL 重写与重定向分类、Cookie 域/路径隔离、HTML 字段、ticket 校验、统一认证表单加密、短信二次认证状态机、错误密码、SSO 静默续签、rawRequest 注入/轮换 ticket、过期自动续签、下载器经 WebVPN 重定向并 Range 续传、`SecureJsonStore`/`CredentialStore` 加密往返与清理，以及安全存储不可用时失败关闭、拒绝 `plain:`/旧明文凭据；`library.test.js` 覆盖课程推导/聚合、媒体库标签/进度/缓存清理与目录逃逸保护、本地 Range 服务器、多分段边下边播代理与签名 URL 刷新；`summary.test.js` 覆盖端点校验、JSON 解析、关键帧抽取、可选音频转写、OpenAI-compatible 调用与摘要缓存。测试不加载 Electron，可在纯 Node 环境运行。

### 手工功能验证清单

- 首次启动：登录页会自动生成二维码，过期后自动刷新；`等待扫码` → `已扫码，请在手机上确认` → 自动进入课程库。页面版本显示 `v0.4.1`。
- macOS：窗口完整落在工作区、Dock/Finder 图标非默认 Electron；`Cmd+F` 搜索、`Cmd+W` 关窗后应用仍在 Dock 且可重建、`Cmd+Q` 退出并暂停活动任务、`Cmd+H/M` 正常；系统安全存储不可用或 FFmpeg/FFprobe 检测失败时显示对应 Toast。
- macOS Gatekeeper：从 DMG 启动 ad-hoc 未公证应用需按系统版本放行（13/14 右键“打开”；15+“系统设置 → 隐私与安全性 → 仍要打开”）。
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

### Windows（x64 便携版）

```powershell
cd desktop
npm run release:win   # 一键：npm ci + 单测 + dist + 包内校验 + SHA-256

# 已安装依赖且只需快速重建：
pwsh -NoProfile -File ..\scripts\build-windows-release.ps1 -SkipInstall -SkipTests

# 仍可单独执行原有打包命令：
npm run pack    # 仅解包目录：release\win-unpacked\
npm run dist    # 单文件便携版：release\BUCT-SmartClass-0.4.1-portable.exe
```

- 一键脚本会先清理旧的 `release\win-unpacked\` 与同版本产物，再执行 `npm ci`、`npm test`、`npm run dist`，验证随包 `ffmpeg.exe`/`ffprobe.exe` 可运行，并生成 `release\BUCT-SmartClass-<version>-portable.exe.sha256`。
- 一键脚本还会把解包版复制到绿色目录 `release\BUCT-SmartClass-<version>-win-x64\app\`，在根目录用 .NET `csc.exe` 编译 `scripts/windows-launcher/Launcher.cs` 生成原生 **`BUCT-SmartClass.exe` 启动器**（同时保留 `Start-BUCT-SmartClass.cmd` 备用），并压缩为 `BUCT-SmartClass-<version>-win-x64.zip`（附 `.sha256`）。根目录 exe 可直接双击；它只在 `EnableLUA=0` 时追加 `--no-sandbox`（普通机器保持默认沙箱），传入 `--data-dir userdata` 并通过 `BUCT_APP_DATA_DIR` 把数据写到本地 `userdata\`，不写 `%TEMP%`/`%APPDATA%`。不要直接双击 `app\BUCT-SmartClass.exe`。
- `build.win.files` 会排除 `ffprobe-static` 随 npm 包携带的 macOS、Linux 与 Windows ia32 二进制，Windows x64 包内只保留 `win32\x64\ffprobe.exe`，避免无效体积。
- 仍使用 `ffmpeg-static@5.3.0` / `ffprobe-static@3.1.0`；便携壳首次启动会把运行文件解压到系统临时目录，因此需要可写的 `%TEMP%`。
- `win.executableName` 固定为 `BUCT-SmartClass`；`sc-gui.cmd` 同样设置 `ELECTRON_DISABLE_SANDBOX=1`、`BUCT_APP_DATA_DIR=%~dp0userdata`，优先启动 `release\win-unpacked\BUCT-SmartClass.exe` 或版本化绿色目录的 `app\BUCT-SmartClass.exe`，找不到时才回退到单文件便携版。

### Windows 自动构建与发布（GitHub Actions）

- 工作流：`.github/workflows/windows-release.yml`，运行环境为 `windows-latest` + Node.js 24。
- 推送 `v*` 标签时自动执行测试、打包、包内校验和 SHA-256 计算，并把 Windows 单文件便携版、绿色 ZIP 及各自校验文件上传到同名 GitHub Release；标签必须与 `desktop/package.json` 的版本号一致。
- 在 Actions 页面手动运行 `Windows Release`（`workflow_dispatch`）时，默认只构建并上传工作流 Artifact；勾选 `publish` 后会把产物上传到对应 Release，必要时可填写已有标签（如 `v0.4.1`）。
- 工作流会更新 Windows 单文件便携版与绿色 ZIP 及其校验文件，不删除 Release 中已有的 macOS、Python 或许可证附件。本地构建不会改动 GitHub Release。

### macOS（v0.4.1，Apple Silicon arm64）

```bash
cd desktop
npm ci
npm run pack:mac    # release/mac-arm64/BUCT SmartClass.app
npm run dist:mac    # release/BUCT-SmartClass-0.4.1-macOS-arm64.dmg + .zip
```

- 两条命令都会先运行 `predist:mac` / `prepack:mac` 的 `sh ../scripts/fetch-mac-media-tools.sh`，作为发布硬门槛。
- 媒体工具脚本从 Martin Riedl 固定 build `1795207104_9.1` 下载 `ffmpeg.zip` / `ffprobe.zip`，校验固定 SHA-256 后解到被 Git 忽略的 `desktop/build/macos-arm64/`；检查 `-version` 必须含 `--enable-gpl`、`--enable-version3` 且不含 `--enable-nonfree`，`file` 为 arm64，`otool -L` 无非系统动态库；生成 `LICENSE.txt`、`SOURCE-OFFER.txt`、`VERSION.txt`。任一检查失败即非零退出，不回退到 `ffmpeg-static`。
- `build.mac`：`target` 为 `dmg`+`zip`、`arch: arm64`、`artifactName: BUCT-SmartClass-${version}-macOS-${arch}.${ext}`、`minimumSystemVersion: 13.0`、`identity: "-"`（ad-hoc）、`hardenedRuntime: false`、`gatekeeperAssess: false`、`notarize: false`。不生成 x64/Universal。
- `build.mac.files` 排除 `node_modules/ffmpeg-static` 与 `node_modules/ffprobe-static`；`extraResources` 把 `build/macos-arm64` 中的 `ffmpeg`、`ffprobe`、`LICENSE.txt`、`SOURCE-OFFER.txt`、`VERSION.txt` 复制到 `Contents/Resources/media-tools/`；`binaries` 指定两个媒体工具以纳入签名。
- 图标复用 `assets/icon.png`（512×512），electron-builder 自动生成 ICNS；若 26.x 未自动生成，用 `sips`/`iconutil` 生成 `assets/icon.icns` 并在 `build.mac.icon` 指向它。
- `asarUnpack`、许可证 `extraResources`（`LICENSE`、`THIRD_PARTY_NOTICES.md`、`third_party/licenses/`）与 Windows 配置保持。
- 构建前读取 Electron 自身 plist 确认 `LSMinimumSystemVersion` 不高于 13.0；若更高需先上调版本与文档。
- 产物由 `.gitignore` 忽略（`release/`、`desktop/build/`），不提交。

### macOS 自动构建与发布（GitHub Actions）

- 在 Actions 中手动运行 [macOS Release](../.github/workflows/macos-release.yml)，选择要测试的分支。下载并解压 `macos-arm64` 工作流产物即可试用，保留 14 天。手动运行不会修改 Release。
- 推送与 `desktop/package.json` 版本一致的 `v*` 标签时，macOS 和 Windows 从同一标签构建。两个发布任务按标签串行写入 GitHub Release。macOS 上传 DMG、ZIP、各自的 `.sha256` 和 FFmpeg 源码说明，不覆盖已有同名附件。已有版本需要更新时，建议递增版本并打新标签。
- macOS CI 用 `npm ci --ignore-scripts` 跳过 npm 的媒体工具下载，再通过 `BUCT_FFMPEG_PATH` 和 `BUCT_FFPROBE_PATH` 指定项目固定的 arm64 工具运行 `npm test`。打包时由 electron-builder 获取 Electron。
- `npm run dist:mac` 完成后自动运行 [成品校验](../scripts/verify-macos-release.sh)。脚本只读挂载 DMG，检查签名、媒体工具、ZIP 完整性和两份 `app.asar` 的一致性，再将包内播放器相关文件与当前源码逐一比对。可在 `desktop/` 下执行 `npm run postdist:mac` 重新校验。

### uv 构建 Python 包

```bash
uv lock && uv sync --locked
uv build --out-dir release
```

- 输出 `release/buct_smartclass-0.4.1-py3-none-any.whl` 与 `buct_smartclass-0.4.1.tar.gz`。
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
hdiutil verify release/BUCT-SmartClass-0.4.1-macOS-arm64.dmg

# 校验和（release/ 下执行）
shasum -a 256 BUCT-SmartClass-0.4.1-macOS-arm64.dmg BUCT-SmartClass-0.4.1-macOS-arm64.zip \
  buct_smartclass-0.4.1-py3-none-any.whl buct_smartclass-0.4.1.tar.gz \
  > BUCT-SmartClass-0.4.1-SHA256SUMS.txt
shasum -a 256 -c BUCT-SmartClass-0.4.1-SHA256SUMS.txt
```

Windows 便携版首次启动会解压内置运行时（约 10–20 秒），可用 `Get-FileHash -Algorithm SHA256` 生成 `.sha256`。macOS 应用无需解压运行时。自动化冒烟可临时用 `--remote-debugging-port` 打开 DevTools 目标并验证版本、FFmpeg 可用性、二维码登录页与 WebVPN 弹窗/无效 ticket 错误（注意清理隔离数据目录）。完整自动化测试：`cd desktop && npm test` 与仓库根 `uv run --frozen python -m unittest discover -s tests -v`。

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

- **严禁在文档、测试、截图、Issue 中放入真实姓名、学号、账号 ID、Cookie、`session.json`、未过期二维码、真实课堂画面**。
- README/用户指南使用的截图位于 `docs/assets/`，使用合成演示数据通过 Electron DevTools 注入状态后截取；账号显示为“演示同学”，课程为通用示例，封面为渐变占位图。
- 截图统一缩小到 1600px 宽并转为 WebP（质量 ~88），单张约 45–90 KB，减少克隆体积。
- 文档链接使用相对路径（`docs/...`），便于在 GitHub、本地 Markdown 阅读器与克隆仓库中通用。
- 更新功能时同步检查：README 功能表、`docs/user-guide.md`、`docs/cli.md`、`docs/architecture.md`、`docs/development.md`、`docs/troubleshooting.md`、`docs/video-summary.md`、`CHANGELOG.md`、`THIRD_PARTY_NOTICES.md`、Skill 的 SKILL/CLI 参考。平台差异（macOS/Windows 路径、Gatekeeper、签名状态、媒体工具版本）需在各文档保持一致。

### 重新生成演示截图（建议流程）

1. 启动 Electron 开发模式：`$env:ELECTRON_RUN_AS_NODE=$null; npm start -- --remote-debugging-port=9228 --data-dir <临时目录>`。
2. 通过 CDP `Runtime.evaluate` 向 renderer 的全局 `state` 注入合成课程/收藏/任务数据，调用 `enterApp()` / `switchPage()` / `renderDrawer()` / `renderDownloads()`。
3. 使用 `Page.captureScreenshot` 保存 PNG；立刻停止测试 Electron 进程。
4. 用 Pillow 缩放/转 WebP 到 `docs/assets/`，打开检查无真实信息后再提交。

> 不要把含真实登录态的 `artifacts/` 目录或测试用户 data-dir 提交进仓库。

## 8. 发布新版本流程

1. 更新版本号：`pyproject.toml` + `uv lock`、`desktop/package.json` + lock 根版本、`desktop/renderer/index.html` 页脚、`smartclass.py` `CLI_VERSION`、README 徽章/Release 表格、CHANGELOG、SECURITY 与各文档中的当前版本/文件名；确认 README 的 Windows 下载链接与已发布资产一致。
2. 运行测试：`uv sync --locked`、`uv run --frozen python -m unittest discover -s tests -v`、`uv run --frozen buct-smartclass --version`、`./sc --version`、`cd desktop && npm ci && npm test`；再按改动范围完成 Electron/CLI 手工冒烟与隔离数据目录验证。
3. 构建：Windows 执行 `cd desktop && npm run release:win`（安装、测试、打包、包内校验与 `.sha256`）；macOS 执行 `cd desktop && npm run dist:mac`（先过 `fetch-mac-media-tools.sh` 合规门）；Python 执行 `uv build --out-dir release`。产物统一放在 Git 忽略的 `release/`。
4. 校验与许可证附件：生成 `release/BUCT-SmartClass-0.4.1-SHA256SUMS.txt`（按实际发布范围列入 DMG、ZIP、Windows 便携版、wheel、sdist；Windows 另有同名 `.exe.sha256`），复制 `desktop/build/macos-arm64/SOURCE-OFFER.txt` 为 `release/BUCT-SmartClass-0.4.1-FFmpeg-SOURCE-OFFER.txt`，并用 `shasum -a 256 -c` 验证。
5. 撰写 `release/RELEASE_NOTES_v0.4.1.md`（面向用户：macOS 功能与 Gatekeeper 分版本指引、uv 安装/运行、下载资产与校验方式、ad-hoc 未公证说明、本次 Windows 发布范围与校验方式、已验证项与限制、许可证附件）。不具备的有效账号链路要明确未验证，不能写成通过。
6. 提交并推送（只提交本次源码/配置/文档，避免 `git add -A` 混入个人文件）：
   ```bash
   git push origin main
   git tag -a v0.4.1 -m "v0.4.1"
   git push origin v0.4.1
   ```
7. 发布 GitHub Release（附件按实际发布范围包含主资产、校验文件、FFmpeg SOURCE-OFFER 与许可证附件；Windows 便携版与 `.exe.sha256` 也可由推送 `v*` 标签的 `Windows Release` 工作流自动上传）：
   ```bash
   gh release create v0.4.1 \
     release/BUCT-SmartClass-0.4.1-macOS-arm64.dmg \
     release/BUCT-SmartClass-0.4.1-macOS-arm64.zip \
     release/buct_smartclass-0.4.1-py3-none-any.whl \
     release/buct_smartclass-0.4.1.tar.gz \
     release/BUCT-SmartClass-0.4.1-SHA256SUMS.txt \
     release/BUCT-SmartClass-0.4.1-FFmpeg-SOURCE-OFFER.txt \
     LICENSE THIRD_PARTY_NOTICES.md third_party/licenses/ffmpeg-GPL-3.0.txt \
     --title "v0.4.1" --notes-file release/RELEASE_NOTES_v0.4.1.md --latest
   ```
8. 验证：`gh release view v0.4.1 --json url,isLatest,assets` 所有附件非 0、`isLatest=true`；从原始 URL 下载校验文件与 wheel 与本地 `cmp` 一致；`git ls-remote origin refs/tags/v0.4.1^{} refs/heads/main` 与本地 HEAD 一致。若资产上传中断，只补传缺失资产，不使用 `--clobber`，不删除重建 Release。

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
- 发布页与仓库必须保留 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`third_party/licenses/ffmpeg-GPL-3.0.txt`；macOS 发布包还必须保留 `Contents/Resources/media-tools/LICENSE.txt`、`SOURCE-OFFER.txt` 与 `VERSION.txt`，Release 附件包含 `BUCT-SmartClass-0.4.1-FFmpeg-SOURCE-OFFER.txt`。

## 10. 贡献代码的约定

- 提交前先说明目标与影响范围；遵循现有模块划分，不把下载逻辑复制进 renderer。
- 保持 renderer 无 Node 访问、无内联脚本；新增 IPC 必须在主进程校验参数。
- 任何新增错误都应有明确中文用户提示；`AUTH_REQUIRED` 统一回归登录流程。
- 不破坏现有 CLI 退出码/输出标记（`[产物]`、`[校验]` 等 Agent 依赖它们）。
- 文件名安全处理保持 Node/Python 一致：按 UTF-8 字节截断（普通 120、完整合并名 240），不得用字符数截断破坏中文/emoji。
- 桌面端凭据必须经系统安全存储加密；不可用时失败关闭，禁止回退明文/Base64。
- macOS 媒体工具只能通过 `scripts/fetch-mac-media-tools.sh` 的固定版本与合规检查，不从 npm 引入 darwin `ffmpeg-static`。
- 贡献即视为同意以 [MITNC-1.0](../LICENSE) 发布；第三方代码需兼容并更新 `THIRD_PARTY_NOTICES.md`。
