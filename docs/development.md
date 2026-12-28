# 开发与发布指南

[← 返回文档中心](README.md)

本文面向维护者与贡献者，说明如何从源码运行、测试、打包 Electron、同步 Skill 以及发布新版本。

## 1. 环境准备

| 工具 | 版本 | 用途 |
|---|---|---|
| Windows | 10/11 x64 | 桌面端构建与运行目标 |
| Node.js / npm | Node 24+（含 npm） | Electron 与桌面端测试 |
| Python | 3.10+ | CLI 与 Python 测试 |
| Python qrcode | 已 vendored（8.3.1） | 无需安装 |
| Git | 任意较新版本 | 版本管理 |
| GitHub CLI `gh` | 已认证且有 `repo` 权限 | 创建 Release（可选） |

> 本项目的开发机使用 DSH 自带 Python/Node 运行环境；普通开发者安装官方 Node/Python 即可。CLI 不依赖 Node；桌面端不依赖 Python。

```powershell
git clone https://github.com/JackWPP/buct-smartclass.git
cd buct-smartclass
```

## 2. 仓库结构回顾

```text
smartclass.py               Python CLI 全部逻辑
buct_net.py                 直连 DNS、WebVPN URL 编码/SSO、网络异常
sc.cmd                      Windows CLI 启动封装
sc                          macOS / Linux / WSL CLI 启动器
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
  renderer/                 index.html + styles.css + app.js
  tests/core.test.js        Node 单测
  tests/webvpn.test.js      WebVPN 与下载透传单测
  package.json              Electron Builder 配置
skills/buct-smartclass/     Agent Skill（含 start-login / diagnose / verify-download 助手）
scripts/install-skill.ps1   Skill 安装/修复器
tests/                      Python 单测（offline / network / download）
docs/                       文档与脱敏截图
third_party/licenses/       第三方许可证文本
```

## 3. 运行 CLI 与测试

```powershell
.\sc.cmd --help
.\sc.cmd whoami

# 或直接调用 Python
python smartclass.py courses --search "概率论"

# Python 离线单测（22 项）
python -m unittest discover -s tests -v
```

Python 测试覆盖：CSRF 映射、文件名清理、Index JSON 解析、显示用户、NewID/URL 解析、轨道 auto/VGA/all 选择、二维码 PNG、终端二维码半高块/字符模式、大小/时长格式化；AES-128/SSO 密码加密、wengine token 向量、WebVPN URL 重写/重定向分类/伪 IP 过滤（`test_network.py`）；本地 HTTP Range 续传、403 快速失败、已完成跳过、`--force`、既有合并成片跳过、进度打印（`test_download.py`）。不触碰真实用户会话。

## 4. 运行 Electron 开发模式

```powershell
cd desktop
npm install
```

某些 npm 配置会禁止依赖安装脚本，导致 `node_modules/electron/dist/electron.exe` 不存在。此时手动下载 Electron 二进制：

```powershell
node node_modules\electron\install.js
```

启动：

```powershell
# 清除继承的 Node 模式标志（从 Electron-based IDE/终端启动时必需）
$env:ELECTRON_RUN_AS_NODE = $null
npm start

# 或带 DevTools 与独立数据目录（推荐开发时使用，避免污染真实 userData）
npm run start:dev -- --data-dir "$PWD\..\artifacts\dev-data"
```

> 注意：`desktop/main.js` 根据 `process.argv` 解析 `--data-dir`、`--import-session`。`start:dev` 中的 `set BUCT_DEVTOOLS=1` 只设置环境变量；传额外参数时用 `--`。

### 桌面端单测

```powershell
cd desktop
npm test
```

Node 测试使用内置 `node:test`，目前 **23 项**：`core.test.js` 8 项覆盖 CSRF、大小/时长、文件名、Index JSON、Cookie 解析、轨道回退、课程清洗、DNS 伪 IP 过滤/回退；`webvpn.test.js` 15 项覆盖 wengine AES-CFB 向量、AES-ECB 密码向量、端口/URL 重写与重定向分类、Cookie 域/路径隔离、HTML 字段、ticket 校验、统一认证表单加密、短信二次认证状态机、错误密码、SSO 静默续签、rawRequest 注入/轮换 ticket、过期自动续签、下载器经 WebVPN 重定向并 Range 续传、`SecureJsonStore` 加密往返与清理。测试不加载 Electron，可在纯 Node 环境运行。

### 手工功能验证清单

- 首次启动：登录页会自动生成二维码，过期后自动刷新；`等待扫码` → `已扫码，请在手机上确认` → 自动进入课程库。
- 顶部“导入会话”：选择一个有效 CLI `session.json` 后进入课程库。
- WebVPN 弹窗：顶部/登录页入口、统一认证与 ticket 导入切换、短信步骤、状态检查、启用/关闭透传、退出；无效 ticket 应显示明确错误且不启用透传。凭据仅在 `webvpn.bin`，不出现于日志/渲染状态。
- 课程库 897 条、首屏 24 张卡片、真实封面加载、搜索/排序/加载更多。
- 我的收藏：卡片星标切换、收藏页筛选与重启持久化。
- 详情面板：三档选择的文件数与大小、保存目录更改、点击“加入下载队列”。
- 下载管理：下载中进度/速度/ETA、暂停后 `.part`、继续续传、完成后“播放/打开文件夹/移除记录”。
- 选一条多段录播验证合并与时长校验（会耗费时间与磁盘，注意测试目录隔离）。
- 会话过期时：课程加载或下载任务提示重新登录，扫码后继续成功。

## 5. 构建桌面端

```powershell
cd desktop
npm run pack    # 仅解包目录：release\win-unpacked\
npm run dist    # 单文件便携版：release\BUCT-SmartClass-0.4.0-portable.exe
```

构建说明：

- `electron-builder` 配置在 `desktop/package.json` 的 `build` 字段。
- `ffmpeg-static` 与 `ffprobe-static` 通过 `asarUnpack` 放到 `resources/app.asar.unpacked`，运行时代码把 `app.asar` 替换为 `app.asar.unpacked` 以访问真实二进制。
- `extraResources` 把根目录 `LICENSE`、`THIRD_PARTY_NOTICES.md` 与 `third_party/licenses/` 复制到 `resources/`；发布时必须保留这些文件。
- 当前 `signExecutable: false`（不做代码签名）。若配置证书，可改为签名并更新 SMARTSCREEN 说明。
- 构建产物由 `.gitignore` 忽略（`release/`），不提交到 Git；通过 GitHub Releases 分发。
- 版本号位置：`desktop/package.json`、`desktop/package-lock.json`（主进程 `main.js` 直接读取 package version）、`desktop/renderer/index.html` 侧栏底部版本、`smartclass.py` 的 `CLI_VERSION`、`README.md` 徽章/表格、`CHANGELOG.md`、用户指南/排查中的便携版文件名。发布前保持同步。

### 构建产物自检

```powershell
$exe = "release\BUCT-SmartClass-0.4.0-portable.exe"
Get-Item $exe | Select-Object Length
Get-FileHash -Algorithm SHA256 $exe
# 生成校验文件
$hash = (Get-FileHash -Algorithm SHA256 $exe).Hash.ToLower()
"$hash  $(Split-Path $exe -Leaf)" | Set-Content -Encoding ascii "$exe.sha256"
```

便携版首次启动会解压内置运行时（约 10–20 秒），自动化冒烟可临时用 `--remote-debugging-port` 打开 DevTools 目标并验证版本、FFmpeg 可用性、二维码登录页与 WebVPN 弹窗/无效 ticket 错误（注意清理测试数据目录）。完整自动化测试：`cd desktop; npm test`（23 项）与仓库根 `python -m unittest discover -s tests -v`（22 项）。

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
- 更新功能时同步检查：README 功能表、`docs/user-guide.md`、`docs/cli.md`、`docs/architecture.md`、`CHANGELOG.md`、Skill 的 SKILL/CLI 参考。

### 重新生成演示截图（建议流程）

1. 启动 Electron 开发模式：`$env:ELECTRON_RUN_AS_NODE=$null; npm start -- --remote-debugging-port=9228 --data-dir <临时目录>`。
2. 通过 CDP `Runtime.evaluate` 向 renderer 的全局 `state` 注入合成课程/收藏/任务数据，调用 `enterApp()` / `switchPage()` / `renderDrawer()` / `renderDownloads()`。
3. 使用 `Page.captureScreenshot` 保存 PNG；立刻停止测试 Electron 进程。
4. 用 Pillow 缩放/转 WebP 到 `docs/assets/`，打开检查无真实信息后再提交。

> 不要把含真实登录态的 `artifacts/` 目录或测试用户 data-dir 提交进仓库。

## 8. 发布新版本流程

1. 更新版本号：`desktop/package.json`（及 lock）、`desktop/renderer/index.html` 页脚、`smartclass.py` `CLI_VERSION`、README 徽章/Release 表格、CHANGELOG 与文档中的便携版文件名。
2. 运行全部测试：Python 22 项、Node 23 项、手工/自动冒烟（含二维码页、WebVPN 弹窗与至少一次真实下载/续传，若有有效会话）。
3. 构建：`cd desktop && npm run dist`；生成 `.sha256`。
4. 撰写 Release Notes（面向用户：亮点、下载方式、校验值、已知限制、许可证/第三方声明变更）。
5. 提交并推送：
   ```powershell
   git add -A; git commit -m "release: v0.4.0"; git push origin main
   git tag -a v0.4.0 -m "v0.4.0"; git push origin v0.4.0
   ```
6. 发布 GitHub Release：
   ```powershell
   gh release create v0.4.0 release\BUCT-SmartClass-0.4.0-portable.exe `
     release\BUCT-SmartClass-0.4.0-portable.exe.sha256 `
     THIRD_PARTY_NOTICES.md LICENSE third_party\licenses\ffmpeg-GPL-3.0.txt `
     --title "v0.4.0" --notes-file release\RELEASE_NOTES_v0.4.0.md --latest
   ```
   以上为单行 PowerShell 示例（换行仅排版）。若没有新版本可先不发布。
7. 验证：`gh release view v0.4.0` 所有 assets 状态 `uploaded`；从原始 URL 下载 `.sha256` 与本地/远端哈希一致。

## 9. Git 与发布卫生

- `.gitignore` 忽略：`.smartclass/`、`downloads/`、`artifacts/`、`desktop/node_modules/`、`release/`、`__pycache__` 等。
- **不要**把 `session.bin`、`session.json`、`webvpn.bin`、`webvpn.json`、`startup-error.log`、真实截图或测试 data-dir 加入 Git。
- 本项目公开历史已经过隐私清理；日后若误提交凭据，应立即清历史并通知维护者，单纯删除最新 commit 不够。
- 提交前运行：
  ```powershell
  git status --short
  git diff --check
  git grep -n -I -E '<真实姓名>|<学号>|<账号ID>' # 替换成需要检查的字段；应无输出
  ```
  以及测试命令。
- 发布页与仓库必须保留 `LICENSE`、`THIRD_PARTY_NOTICES.md` 和 `third_party/licenses/ffmpeg-GPL-3.0.txt`。

## 10. 贡献代码的约定

- 提交前先说明目标与影响范围；遵循现有模块划分，不把下载逻辑复制进 renderer。
- 保持 renderer 无 Node 访问、无内联脚本；新增 IPC 必须在主进程校验参数。
- 任何新增错误都应有明确中文用户提示；`AUTH_REQUIRED` 统一回归登录流程。
- 不破坏现有 CLI 退出码/输出标记（`[产物]`、`[校验]` 等 Agent 依赖它们）。
- 贡献即视为同意以 [MITNC-1.0](../LICENSE) 发布；第三方代码需兼容并更新 `THIRD_PARTY_NOTICES.md`。
