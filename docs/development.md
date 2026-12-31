# 开发指南

[← 返回文档中心](README.md)

本文档面向维护者与贡献者，说明如何搭建本地环境、构建 **暖纸墨韵（`course-library`）** UI、运行测试与真实课程评测、以及在本地构建 Windows / macOS / Python 产物。完整 CI/Release 流程与媒体资产更新 SOP 见 [CI、媒体资产更新与发布流程](releasing.md)；AI 编码代理规则见根目录 [AGENTS.md](../AGENTS.md)。

---

## 1. 环境准备

| 工具 | 要求 | 用途 |
| --- | --- | --- |
| **Node.js / npm** | Node **22.5+**（推荐 **Node 24**） | Electron 桌面端、`course-library` UI 构建、桌面测试及 `buct-sc` Node CLI / MCP（依赖内置 `node:sqlite`） |
| **Python / uv** | Python **3.10+**（`.python-version` 固定 3.12）+ `uv` | Python CLI 锁定环境、单元测试与 wheel/sdist 构包（运行时零第三方依赖） |
| **PowerShell** | `pwsh` 7+ | Windows 本地打包验收脚本与 Skill 安装/助手脚本 |
| **目标平台** | Windows 10/11 x64 或 macOS 13+ Apple Silicon (`arm64`) | 桌面端打包与运行验收 |

> 桌面端不依赖 Python；Python CLI 不依赖 Node。macOS 媒体工具通过 `scripts/fetch-mac-media-tools.sh` 下载固定版本 FFmpeg/FFprobe 9.1，不通过 npm 引入 darwin FFmpeg。

---

## 2. 仓库核心目录

```text
AGENTS.md                           # AI 编码代理操作规范与发版速查
smartclass.py / buct_net.py         # Python CLI、直连 DNS、WebVPN、下载与合并
pyproject.toml / uv.lock            # uv/hatchling 配置与锁文件
sc.cmd / sc / sc-gui.cmd            # Windows/POSIX CLI 与桌面开发启动器
cli/                                # Node CLI (buct-sc) 与 stdio MCP Server (9 tools + 3 resources)
desktop/
  main.js / preload.js              # Electron 45 主进程、IPC 网关与安全边界
  package.json / package-lock.json  # Electron Builder 配置（Windows x64 + macOS arm64）
  course-library/                   # 默认暖纸墨韵 UI 源码（src/*.jsx + build.mjs）
  renderer/course-library/          # UI 构建产物（app.js 等，修改源码后必须重建）
  src/                              # 核心协议、SQLite 仓储、/stream-audio/、ASR、PI Agent、Vault、Pipeline
  tests/                            # 桌面端 node:test 单元测试（单并发）
skills/buct-smartclass/             # Agent Skill 与 PowerShell 助手
scripts/                            # 静态检查、预检、双端打包验收、品牌/截图/宣发生成脚本
tests/                              # Python CLI 离线/网络/下载单元测试
```

---

## 3. 日常开发与 UI 构建

### 3.1 重建默认界面（修改 `course-library/src/*` 后必做）

```bash
npm --prefix desktop/course-library ci
node desktop/course-library/build.mjs
# 或：npm --prefix desktop run build:ui
node --check desktop/renderer/course-library/app.js
```

### 3.2 运行 Electron 开发模式

```bash
npm --prefix desktop ci
# 若本机 npm 禁用了 install 脚本导致缺少 Electron 二进制：
node desktop/node_modules/electron/install.js

# Windows：从 IDE/Electron 终端启动前先清除继承变量（勿设为 ""）
# Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue

# 推荐带独立隔离数据目录启动，避免污染真实 userData
npm --prefix desktop run start:dev -- --data-dir "$PWD/artifacts/dev-data"
```

> **Windows Low Mandatory Level 提示**：若仓库位于带低完整性标签的工作区目录（如部分沙箱中的 `C:\Projects\...`），NSIS 安装器验证、portable 解包或 FFmpeg 临时文件可能触发 `EPERM`。请把打包验证的临时目录暂存在 Medium-IL 的 `%TEMP%` 路径中。

### 3.3 运行 Python / Node CLI

```bash
# Python CLI（uv 锁定环境）
uv sync --locked
uv run --frozen buct-smartclass --version     # BUCT SmartClass CLI 0.7.0

# Node CLI & MCP（仓库免安装直跑）
node cli/bin/buct-sc.js doctor --json
node cli/bin/buct-sc.js mcp config
```

---

## 4. 自动化测试与真实课程评测

### 4.1 标准本地验证套（提交前执行）

```bash
# 1. JS 静态语法检查（覆盖 desktop/ 与 scripts/）
node scripts/ci-static-check.mjs

# 2. 桌面端单元测试（内置 --test-concurrency=1，避免并行重负载）
npm --prefix desktop test

# 3. Node CLI & stdio MCP 测试（Node >= 22.5）
node --test cli/tests/*.test.js

# 4. Python CLI 单元测试
uv run --frozen python -m unittest discover -s tests -v

# 5. 发布前版本同步与资产清单契约校验
node scripts/release-preflight.mjs --tag v0.7.0
```

> 不要并行运行多个本地 ASR、长视频 FFmpeg、Electron 冒烟或完整构建任务。

### 4.2 真实课程、ASR 与 Electron CDP 深度验收

需要隔离验证真实播放器交互、转写或长课总结时（素材与报告仅写入 Git 忽略的 `artifacts/`，API Key 仅通过进程环境变量传入）：

```bash
# 启动带 CDP 的隔离开发实例
npm --prefix desktop start -- --remote-debugging-port=9228 --data-dir "$PWD/artifacts/cdp-data"

# 真实播放器双视角/缩放/全屏/证据点击验收
node scripts/verify-player-e2e.mjs --port 9228 --public-id <公开课程 NewID> --study-read-only
# 合成视频学习中心渲染验收
BUCT_SMOKE_VIDEO_URL=file:///abs/path/test.mp4 node scripts/verify-study-renderer.mjs --port 9228

# ASR / 校订 / 长课基准（可选环境变量复用模型：BUCT_SENSEVOICE_MODEL_DIR / BUCT_SILERO_VAD_PATH）
node scripts/study-real-course.mjs --stage asr --asr sensevoice --work artifacts/eval/sv --video /path/to/lecture.mp4
node scripts/verify-asr-real-course.mjs
node scripts/verify-asr-alignment.mjs
node scripts/verify-tinyasr.mjs
node scripts/verify-deepseek-long-course.mjs
node scripts/verify-download-speed.mjs
```

---

## 5. 本地打包与产物校验

正式发布由 GitHub Actions `.github/workflows/release.yml` 自动完成双平台构建与上传；以下为本地开发排障与离线验证命令：

### Windows x64（NSIS 安装版 + 便携单文件 EXE + 绿色 ZIP）

```powershell
# 一键安装、测试、打包、结构/便携/安装/绿色启动验收与 SHA-256
npm --prefix desktop run release:win

# 仅重建打包（跳过重装依赖与单测）
pwsh -NoProfile -File scripts/build-windows-release.ps1 -SkipInstall -SkipTests -CleanupTestData

# 单项构建
npm --prefix desktop run dist:win             # pack + portable + installer + zip
node scripts/verify-windows-package.mjs --app-dir release/win-unpacked
```

- `portable.unpackDirName: true` 让 electron-builder 26.18.0 每次启动使用独立 `$PLUGINSDIR/app`，防止双开互删；`scripts/verify-windows-package.mjs` 强制校验 64 MiB ASAR 上限、无嵌套 Electron，且 `sherpa-onnx-*`、TinyASR、SQLite worker 与媒体工具全部正确解包在 `app.asar.unpacked`。
- Windows 启动器原理、绿色 `.buct-green` 布局与 Authenticode 配置见 [Windows 启动与签名说明](windows-startup.md)。

### macOS Apple Silicon（arm64 DMG + ZIP）

```bash
npm --prefix desktop ci
npm --prefix desktop run dist:mac
```

- 构建前自动执行 `scripts/fetch-mac-media-tools.sh`，校验 Martin Riedl 固定版本 FFmpeg/FFprobe 9.1 的 SHA-256、GPLv3 / 无 nonfree、`arm64` 及 `otool -L` 仅系统动态库，并生成 `LICENSE.txt`、`SOURCE-OFFER.txt`、`VERSION.txt` 打包进 `Contents/Resources/media-tools/`。
- 完成后自动运行 `scripts/verify-macos-package.mjs`；本地也可补跑运行时冒烟（`ffmpeg -version`、`ffprobe -version`、`ELECTRON_RUN_AS_NODE=1` 加载 `sherpa-onnx-node`）。

### Python 发行包（wheel + sdist）

```bash
uv lock && uv sync --locked
uv build --out-dir release
```

---

## 6. 版本同步、媒体资产更新与贡献规范

### 6.1 版本号同步清单

发布新版本时以下文件必须完全同步（`scripts/release-preflight.mjs` 会强制核对）：

1. `desktop/package.json`（`version`）
2. `desktop/package-lock.json`（通过 `npm --prefix desktop install --package-lock-only --ignore-scripts` 同步根版本）
3. `pyproject.toml`（`[project].version`）
4. `uv.lock`（通过 `uv lock` 同步根包版本，勿手工编辑）
5. `smartclass.py`（`CLI_VERSION`）
6. `CHANGELOG.md`（新增 `## [<version>]` 段落）
7. `THIRD_PARTY_NOTICES.md`（第三方依赖或媒体工具有变动时）

### 6.2 媒体资产与 Skill 维护

- **媒体资产更新**：每逢 UI/UX 变更、旗舰功能新增或 `v0.x.0` 发版前，按 [releasing.md 第 2 节](releasing.md#2-发布前媒体资产更新-sopreadme--宣发素材) 执行 `render-brand.mjs` → `capture-promo.mjs` → `capture-cli-promo.mjs` → `render-promo.mjs` 并逐图目检隐私与排版；**绝不提交** `docs/assets/promo/promo.zip`。
- **Skill 安装器测试**：修改 `skills/buct-smartclass/scripts/*.ps1` 后，验证 PowerShell 语法及 `pwsh -File scripts/install-skill.ps1 -WhatIf` 与 `verify-download.ps1`。

### 6.3 贡献者红线与 Git 卫生

- **严禁提交** `.smartclass/`、`downloads/`、`artifacts/`、`release/`、`desktop/build/`、`docs/assets/promo/promo.zip`，以及任何 Cookie、ticket、API Key、真实姓名/学号或私有课堂画面。
- **架构守则**：不把网络/下载/AI 逻辑写进 renderer；保持 `connect-src 'none'` 与 `safeStorage` 失败关闭；Node/Python 文件名按 UTF-8 字节（120 / 240）截断与二教 C/D 栋分段去重逻辑保持双端一致；不破坏 CLI 输出标记（`[产物]`、`[校验]`）与退出码（`0`/`1`/`2`/`130`）。
- **许可声明**：本项目采用 [MITNC-1.0](../LICENSE)（非 OSI 开源许可）；提交 PR 即视为同意按该许可发布，新增第三方依赖须同步更新 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。
