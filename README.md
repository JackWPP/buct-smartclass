# BUCT 智慧课堂 · Classroom Recast

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-orange.svg)](LICENSE)
[![Release](https://img.shields.io/badge/release-v0.3.0-blue.svg)](https://github.com/JackWPP/buct-smartclass/releases/latest)

面向北京化工大学智慧课堂（`buct.smartclass.cn`）的本地工具集：**Electron 桌面客户端 + Python CLI + 可安装 Agent Skill**。登录态只保存在本机，不保存账号密码；支持课程搜索、收藏、原始画质下载、断点续传、暂停/继续与多段合并。

> 本项目为独立的第三方开源工具，与北京化工大学、BUCT 智慧课堂平台及其运营方无隶属或官方背书关系。请仅用于自己有权访问的课程与个人学习用途。

## 三种使用方式

| 入口 | 面向 | 入口 |
|---|---|---|
| **Electron 桌面客户端**（推荐普通用户） | 扫码登录、搜索课程、收藏、选画面、下载管理、播放/打开文件夹 | [Releases 下载便携版](https://github.com/JackWPP/buct-smartclass/releases/latest) 或源码中 `sc-gui.cmd` |
| **Python CLI**（推荐自动化/Agent） | 无需 Node；命令行登录、列表、解析、断点续传、合并、校验 | `sc.cmd` / `python smartclass.py` |
| **Agent Skill** | Agent 读取后按标准流程全自动跑完，仅在扫码环节请求用户协助 | `skills/buct-smartclass/SKILL.md` |

桌面端使用独立的 Node.js 内核（`desktop/src/`），普通用户无需安装 Python；便携版内置 Electron、ffmpeg、ffprobe。CLI 使用 `smartclass.py`，会话与桌面端分开保存；桌面端“导入会话”可直接读取 CLI 登录后的 `.smartclass/session.json`。

---

## 一、Electron 桌面客户端

### 下载 / 运行

```powershell
git clone https://github.com/JackWPP/buct-smartclass.git
cd buct-smartclass

# 方式 A：从 GitHub Releases 下载并运行 BUCT-SmartClass-0.3.0-portable.exe（推荐）
# 方式 B：使用仓库根的启动封装（优先便携版，否则回退桌面端开发版）
.\sc-gui.cmd
```

- Releases 提供的 `BUCT-SmartClass-0.3.0-portable.exe` 是单文件便携版，约 197 MB，内置 Electron、FFmpeg、FFprobe；首次启动解压约 10–20 秒。
- `release/` 是构建产物，不提交到 Git。
- 当终端继承了 `ELECTRON_RUN_AS_NODE=1`（某些 Electron-based IDE/终端会这样）时，Electron 会以纯 Node 模式启动；`sc-gui.cmd` 已自动清除该变量。直接运行开发命令时可先 `$env:ELECTRON_RUN_AS_NODE=$null`。

### 页面与功能

- **安全登录**
  - 首次启动自动生成二维码并持续轮询；等待确认时不会误换码，二维码过期自动刷新。
  - 支持“导入会话”，直接读取 CLI 的 `.smartclass/session.json`（只需选文件）。
  - 桌面端会话用 Electron `safeStorage`（Windows DPAPI）加密保存为 `userData/data/session.bin`；不保存账号和密码。
- **课程库**
  - 登录后读取本人录播（`GetMyVideoList`）；支持标题/教师/教室即时搜索，“最新发布 / 最多播放”排序，“加载更多”分批展示。
  - 卡片展示真实封面、教师、时间、时长、地点、播放量；封面加载失败自动回退渐变占位。
- **我的收藏**
  - 卡片右上角星标一键收藏/取消；收藏快照持久化到 `userData/data/favorites.json`，重启不丢。
  - 独立收藏页面可搜索、排序并直接打开详情下载。
- **录播详情滑出面板**
  - 实时解析 `Index.json` 与每段大小，给出三档内容：
    - **主画面**（`Video1`，推荐）：前向摄像机，看到老师与完整课堂；
    - **课件录屏优先**（`VGA`）：看 PPT/文档，无录屏分段自动回退主画面；
    - **全部机位**（`all`）：保存所有机位/录屏源文件，体积最大。
- **下载管理**
  - 任务持久化到 `userData/data/downloads.json`，串行队列（一个完成自动下一个）。
  - 显示百分比、已下载/总大小、速度、剩余时间、当前文件序号。
  - **暂停 / 继续**：HTTP `Range` 断点续传，保留 `.part`。**移除记录不删除已下载文件**。
  - 多分段自动调用随包 FFmpeg 无损合并 + faststart，FFprobe 校验时长；偏差过大保留分段并提示。全部机位模式保存到 `parts/` 不合并。
  - 已完成任务支持“播放”“打开文件夹”；意外退出后的进行中任务会恢复为“已暂停”，可点击继续。
- **运行数据与隐私**
  - 桌面端数据位于 Electron `userData/data`（Windows 通常为 `%APPDATA%\BUCT Smart Class\data` 或对应应用数据目录）：`session.bin`、`favorites.json`、`downloads.json`、`settings.json`。
  - 默认下载目录：`%USERPROFILE%\Downloads\BUCT智慧课堂录播`，可在界面中更改。
  - 渲染进程启用 `contextIsolation`、禁用 `nodeIntegration`，仅通过 preload 暴露有限 IPC；仅对 `*.smartclass.cn` 放行站点私有证书。

### 从源码运行与打包

```powershell
cd desktop

npm install
# 若 npm 策略阻止安装脚本，导致 electron.exe 缺失，可先执行：
node node_modules\electron\install.js

npm test                 # Node 内核单测
npm start                # Electron 开发模式
npm run pack             # release\win-unpacked\
npm run dist             # release\BUCT-SmartClass-0.3.0-portable.exe
```

- 便携版使用 `electron-builder` 的 `portable` 目标；`ffmpeg-static`、`ffprobe-static` 通过 `asarUnpack` 随应用分发。
- 开发/自动化测试支持 `--data-dir <目录> --import-session <CLI会话JSON> --remote-debugging-port=9223`。
- 当前构建未做代码签名（`signExecutable: false`），Windows 可能显示未知发布者提示；可配置证书后重新打包。

---

## 二、Python CLI

### 快速开始

```powershell
.\sc.cmd whoami
.\sc.cmd login                    # 生成 .smartclass/login_qr.png 并轮询，扫码确认
.\sc.cmd courses --search "概率论"
.\sc.cmd inspect 1
.\sc.cmd download 1               # 默认主画面 Video1；多段自动合并
```

等价写法：`python smartclass.py <参数>`。`sc.cmd` 优先使用本机 DSH 自带 Python，找不到则回退 PATH 中的 `python`；核心只依赖标准库，二维码所需 `qrcode` 已放在 `vendor/qrcode/`（BSD 许可）。

### 登录

```powershell
.\sc.cmd login --force                         # 强制重新扫码
.\sc.cmd login --timeout 600 --refresh 70      # 最长等待 10 分钟，约 70 秒刷新二维码
.\sc.cmd login --qr-file D:\qr.png             # 指定二维码输出位置
.\sc.cmd login --cookie "PowerCreatorCMSAuthenticationID=..."   # 导入已有 Cookie
.\sc.cmd whoami --json
```

- 会话保存在 `.smartclass/session.json`（敏感，Git 忽略），服务端会话约 1 小时过期，之后重新 `login`。
- CLI 与桌面端各自保存会话；桌面端可直接导入 `.smartclass/session.json`。

### 课程与下载

```powershell
.\sc.cmd courses                               # 本人全部可见录播
.\sc.cmd courses --search "线性代数" --limit 20
.\sc.cmd courses --sort VideoViewTimes
.\sc.cmd courses --public                      # 公开课，无需登录
.\sc.cmd inspect 1 --track all --json
.\sc.cmd download 1 --track VGA --out D:\BUCT
.\sc.cmd download 1 --track all --out D:\BUCT
.\sc.cmd download 1 --dry-run
.\sc.cmd download 1 --no-merge
.\sc.cmd download 1 --keep-parts
.\sc.cmd download 1 --reencode
```

- `courses` 的序号来自最近一次列表缓存 `.smartclass/courses.json`；`inspect`/`download` 也接受 32 位 `NewID` 或播放页 URL。
- 每次命令重新换取时效签名 URL，无需手工复制 `authKey`。
- 输出目录：`downloads/<标题>__<NewID前8位>/`（或 `--out`）。单段生成 `<标题>.mp4`；多段生成 `parts/segNN_<Track>.mp4` 并合并成 `<标题>__<轨道序列>.mp4`，成功后默认清理分段；`--keep-parts` 保留。
- 中断后 `.part` 保留，重跑同一命令用 Range 续传；CLI 只续传 `.part`，已经完成的段文件会重新下载覆盖。
- `auto` 默认选择 `Video1 → Video2 → Video3 → VGA` 第一个可用轨道；`VGA` 优先课件录屏，没有时回退主画面；`all` 不合并。
- 带播放密码/答题的录播、纯云端点播（无 `VideoSegmentInfo`）、仅 `DownFileUrl` 的资源暂未适配，会明确报错。
- 合并需要 PATH 中的 `ffmpeg`/`ffprobe`；单段下载与列表解析不需要。没有 ffprobe 时会提示未校验时长。

### 接口要点（维护参考）

| 用途 | 请求 |
|---|---|
| 扫码 GUID | `GET /Scan/ScanLogin/CreateGuid` → `Value.guid`，TTL 90 秒 |
| 扫码状态 | `GET /Scan/ScanLogin/GetStatus?guid=...` → `WaitingScan/WaitingConfirm/Success/Expired` |
| 当前账号 | `GET /Webapi/V1/User/GetCurrentUser` |
| 本人录播 | `GET /Webapi/V1/Video/GetMyVideoList?PageSize=50&PageNumber=N&Sort=StartTime&Order=1&csrkToken=...` |
| 录播详情 | `GET /Video/GetVideoInfoDtoByID?NewId=...&isGetLink=true&isloadstudent=true&csrkToken=...` |
| 分段清单 | `VideoSegmentInfo[i].IndexJsonFileUri`（内容为 `var Info={...}`） |
| 原始 MP4 | 目录前缀 + `/Video1.mp4?timestamp=...&authKey=...`（索引查询串对同目录轨道有效） |

普通接口的 `csrkToken` 由当前毫秒时间戳 13 位数字逐位映射到 `csrkKey` 得到；当前实例 key 可通过 `--csrf-key` 覆盖。点播服务器证书链可能不完整，工具与桌面端仅对 `smartclass.cn` 子域放行。

---

## 三、Agent Skill

位置：`skills/buct-smartclass/`，符合 Agent Skills 约定（带 `name`/`description` frontmatter 的 `SKILL.md` + 参考资料 + 小型 PowerShell 助手脚本）。

### 安装 / 更新

```powershell
pwsh -File .\scripts\install-skill.ps1 -WhatIf    # 预览
pwsh -File .\scripts\install-skill.ps1            # 复制安装到 ~/.agents/skills
pwsh -File .\scripts\install-skill.ps1 -Link      # 或目录联接，改仓库立即生效
```

安装器幂等、支持修复漂移、`-TargetRoot` 自定义目录、`-Force` 覆盖冲突；拒绝静默覆盖无关同名 Skill。详细说明见 [docs/agent-skill.md](docs/agent-skill.md)。

### Agent 端到端流程

1. `whoami` 检查会话；过期则启动 `login`（或 `scripts/start-login.ps1` 后台启动）并把二维码交给用户扫码，**绝不索要密码/验证码/Cookie**。
2. `courses --search ...` 找目标；同名多节时让用户选序号。
3. `inspect` 解析分段、轨道、体积；按“主画面/VGA/全部机位”选择 `--track`。
4. `download` 长时/后台执行；失败按错误表处理。
5. `scripts/verify-download.ps1 -Path <产物或目录>` 只读校验大小、时长、残留 `.part/.merging`。
6. 汇报产物绝对路径、大小、时长、轨道与备注；失败给原始错误摘要和可重试命令。

示例提示词：

- “用 buct-smartclass 帮我看下这学期《概率论》最近的录播，先列出 5 条别下载。”
- “把《线性代数》最新一节课按课件录屏优先下载到 `D:\BUCT`，下完核对时长。”
- “上次下载中断了，帮我续传《高级财务管理》那节 3 分 21 秒的录播并校验。”

CLI 参考见 [skills/buct-smartclass/references/cli-reference.md](skills/buct-smartclass/references/cli-reference.md)。

---

## 项目结构

```text
buct-smartclass/
├── smartclass.py                 # Python CLI：API/CSRF/扫码/解析/续传/合并
├── sc.cmd                        # CLI 启动封装
├── sc-gui.cmd                    # Electron 启动封装（优先便携版）
├── skills/buct-smartclass/       # 可安装 Agent Skill
├── scripts/install-skill.ps1     # Skill 安装/更新/修复器
├── docs/agent-skill.md           # Skill 使用说明
├── desktop/                      # Electron 客户端
│   ├── main.js / preload.js      # 主进程（登录、IPC、窗口、安全）与受限桥
│   ├── src/core.js               # Node API 客户端（CSRF、Cookie、录播解析）
│   ├── src/store.js              # 原子 JSON 存储 + safeStorage 会话加密
│   ├── src/download-manager.js   # 队列、Range 续传、暂停、ffmpeg 合并
│   ├── renderer/                 # index.html / styles.css / app.js
│   ├── assets/                   # 应用图标
│   ├── tests/core.test.js        # Node 单测
│   └── package.json              # electron-builder 配置
├── tests/test_offline.py         # Python 单测
├── vendor/qrcode/                # 二维码库（BSD）
├── third_party/licenses/         # Electron / FFmpeg / npm qrcode 许可证文本
├── LICENSE                       # MIT + NO CLAUDE License (MITNC-1.0)
└── THIRD_PARTY_NOTICES.md        # 第三方组件许可说明
```

运行后会生成（均被 Git 忽略）：`.smartclass/`、`downloads/`、`artifacts/`、`desktop/node_modules/`、`release/`。

---

## 验证记录（v0.3.0 开发期间）

| 项目 | 结果 |
|---|---|
| Python 离线单测 | 8/8 通过（CSRF、文件名清理、Index JSON、轨道选择、二维码 PNG、NewID 解析等） |
| Node 内核单测 | 7/7 通过（CSRF、Cookie、轨道回退、课表清洗等） |
| 登录与列表 | CLI 扫码成功；桌面端导入同一会话成功；`GetMyVideoList` → 897 条 |
| CLI 单段下载 | 3:21 测试录播、主画面 74.94 MB；ffprobe H.264 1080p + AAC；10 MB 截断后续传 SHA-256 与原文件一致 |
| CLI 多段合并 | 90 分钟双分段合并约 1.30 GB，边界解码正常，219,302 个音视频包 PTS/DTS 全程单调 |
| Node 下载内核 | 真实下载 74.94 MB；7.3% 暂停（保留 5.75 MB `.part`）→ 续传完成，SHA-256 完全一致 |
| Node 合并内核 | 随包 `ffmpeg-static`/`ffprobe-static` 合成并合并两段测试片，时长 4.024 秒校验通过 |
| Electron 界面（CDP 实测） | 二维码生成、课程库首屏 24 卡片/真实封面、收藏页、详情三档与体积、搜索命中、通过界面真实下载 50.71 MB VGA、36% 暂停 → 继续 → 100% 完成 |
| 便携版启动 | 最终单文件便携版成功解包启动，版本 0.3.0、内置 FFmpeg 可用、二维码登录页正常显示 |
| 便携版完整下载 | 会话约 1 小时过期后未重新取得扫码，最终便携包内“新登录 → 下载”未再重复实测；同一 Node 内核/界面已在开发态和会话有效时的同源打包版完成验证 |

> 实测截图与日志保留在开发者本地 `artifacts/`（Git 忽略），不随仓库公开。

### Windows 实机注意

- `ELECTRON_RUN_AS_NODE=1` 会被 Electron 解释为“以 Node 模式运行”；`sc-gui.cmd` 已清除。普通双击便携版不受影响。
- Electron 45 的 `safeStorage` 同步 API 会产生弃用警告（仅开发控制台可见），不影响 Windows DPAPI 加密读写。
- 站点会话约 1 小时过期；桌面端发现过期会回到扫码页，下载任务保留为暂停/失败状态，重新登录后点击“继续”。
- 便携版为未签名构建，Windows SmartScreen 可能提示未知发布者。

## 隐私、回滚与清理

- `.smartclass/session.json` 与桌面端 `session.bin` 等同网页登录态，不分享、不提交；`.gitignore` 已忽略 `.smartclass/`、`downloads/`、`artifacts/`、`node_modules/`、`release/`。
- CLI 清理：删除 `.smartclass/` 退出登录并清缓存；删除 `downloads/` 移除下载。
- 桌面端清理：删除对应 `userData\data` 中会话/收藏/任务，或整个应用数据目录；不会删除已下载文件，除非你自己删除。
- 移除 Skill：删除 `%USERPROFILE%\.agents\skills\buct-smartclass`；不会修改系统设置。
- 桌面端“移除记录”仅移除任务条目，保留成片与 `.part`。

## 许可证

本项目原创源代码、文档与 Skill 采用 **[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)**，SPDX：`LicenseRef-MITNC-1.0`。你可以自由使用、修改、分发与商用，但 **Anthropic PBC 及其关联方、为 Anthropic 行事的代理，以及 Claude/Claude Code 等自动化系统不获得任何许可**；再分发时须保留版权与许可声明及 Section 2（NO CLAUDE EXCLUSION），且不得向受限方转授权。

第三方组件不因本项目许可证而改变其原许可：Electron（MIT）、Python qrcode（BSD-3-Clause）、npm qrcode（MIT）、FFmpeg/FFprobe（随包二进制为 GPL-3.0-or-later）等；完整说明与许可证文本见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 `third_party/licenses/`。旧版本若曾以其他许可标识发布，以本仓库根目录 `LICENSE` 为准。

## 贡献与问题反馈

- 欢迎提交 Issue / Pull Request：<https://github.com/JackWPP/buct-smartclass/issues>
- 提交日志、Issue 前请移除姓名/学号、Cookie、`session.json`、二维码与含个人信息的截图。
- 提交代码即表示你同意以本仓库的 MITNC-1.0 许可证发布你的贡献。
