# 桌面客户端用户指南

[← 返回文档中心](README.md)

**BUCT SmartClass（BUCT 智慧课堂 · 暖纸墨韵）** 是面向 **Windows x64** 与 **macOS Apple Silicon（arm64）** 的 Electron 桌面端，把“课表检索 → 双画面回放 → 纯音频省流转写 → PI Agent 一次课知识库 → 离线下载与复习导出”整合在一个工作区内。

![暖纸墨韵播放器与复习中心](assets/promo/sources/player.png)

> 界面主图采用真实 Electron 界面与合成课程数据，不包含真实账号、Cookie、学号或人物。

---

## 1. 安装与首次启动

### 系统要求与发行资产（v0.7.0）

| 项目 | 要求与资产 |
| --- | --- |
| **Windows 10 / 11 x64** | 推荐安装版 `BUCT-SmartClass-0.7.0-win-x64-setup.exe`（可自定义安装目录）；免安装单文件 `BUCT-SmartClass-0.7.0-portable.exe`；`%TEMP%` 受限时用绿色包 `BUCT-SmartClass-0.7.0-win-x64.zip` |
| **macOS 13+ Apple Silicon** | `BUCT-SmartClass-0.7.0-macOS-arm64.dmg`（推荐）或 `.zip`，附 FFmpeg 9.1 合规说明 `BUCT-SmartClass-0.7.0-macOS-FFmpeg-SOURCE-OFFER.txt` |
| **磁盘与依赖** | 程序约需 500 MB；桌面端已内置 Electron、FFmpeg、FFprobe，无需安装 Python 或额外依赖 |
| **安全存储** | Windows DPAPI / macOS Keychain；不可用时失败关闭，绝不写入明文凭据 |

### 安装步骤

- **Windows**：从 [GitHub Releases](https://github.com/JackWPP/buct-smartclass/releases) 下载对应产物与 `SHA256SUMS_v0.7.0.txt` 校验。安装版与绿色版均请运行外层 **`BUCT-SmartClass.exe`**，不要直接运行内部核心 `BUCT-SmartClass-Electron.exe`。未签名预发布如遇 SmartScreen 提示，核对来源与 SHA-256 后自行决定；详情见 [Windows 启动与签名说明](windows-startup.md)。
- **macOS**：核对 `shasum -a 256 -c SHA256SUMS_v0.7.0.txt`，将 `BUCT SmartClass.app` 拖入 `/Applications`。未经 Apple 公证的版本首次启动若被 Gatekeeper 拦截，在终端执行：
  ```bash
  xattr -dr com.apple.quarantine "/Applications/BUCT SmartClass.app"
  ```
  或在 macOS 13/14 右键“打开”、macOS 15+ 到“系统设置 → 隐私与安全性 → 仍要打开”。首次访问钥匙串（Keychain）时请点击“始终允许”，应用内可按 `Cmd+,` 打开设置；从 macOS GUI 客户端接入 MCP 时请直接使用 `buct-sc mcp config` 输出的配置（已自动写入 Node 与脚本绝对路径及 `BUCT_APP_DATA_DIR`，不受 launchd 精简 `PATH` 影响）。
- **源码启动**：Windows 在仓库根运行 `.\sc-gui.cmd`；macOS/Linux 在 `desktop/` 执行 `npm start`。

---

## 2. 登录与校外 WebVPN

![登录页示意图（合成演示）](assets/screenshot-login.webp)

### 登录智慧课堂

1. **手机扫码（推荐）**：启动后自动生成二维码，用手机端智慧课堂扫码并在手机上点击确认（过期自动刷新）。登录态由系统安全存储加密保存，服务端会话约 1 小时有效。
2. **导入 CLI 会话**：点击登录页或顶栏“导入会话”，选择命令行登录后的 `.smartclass/session.json`；校验通过后独立加密保存至桌面端数据目录。
3. **离线入口**：无网络或未登录时，只要本机已有下载/缓存课程，登录页提供离线进入本地媒体与知识库的入口。

### 校外访问：内置 WebVPN 透传

![WebVPN 弹窗示意图（合成演示）](assets/screenshot-webvpn.webp)

在校外或校园直连不可用时，点击顶栏 **WebVPN**（或登录页底部入口）：

- **统一身份认证**：输入学号与密码（仅用于当次 AES 加密登录，绝不落盘），若学校要求短信 2FA，按提示输入验证码即可；认证成功后保留非 ticket 的 SSO Cookie 支持静默续签。
- **导入浏览器 Ticket**：也可粘贴浏览器已登录 WebVPN 的 `wengine_vpn_ticket*` Cookie。
- 认证后自动开启透传，扫码、课表、课程列表、在线播放、纯音频直取与下载（含 `:8010` 非标准端口）全链路走 `w.buct.edu.cn`。WebVPN 凭据加密保存在独立 `webvpn.bin`，退出 WebVPN 不影响智慧课堂登录态。
- 网络切换时，连续传输失败还会自动探测校园直连 / 已存 WebVPN 并平滑切路。

---

## 3. 暖纸墨韵主界面与 7 天交互课表

v0.7.0 默认启用 **暖纸墨韵（`course-library`）** 界面，左侧导航串联以下核心工作台：

- **7 天交互课表（`#/timetable`）**：直连官方 `/SchoolYear/Select` 学期日历与 BUCT 东区/昌平/错峰 12 节次作息表。每张课表卡片代表**一次课（连堂 2–4 节）**，点击即可查看全部课节，支持**一键连播**、**整次课加入下载队列**或直接发起 **PI Agent 一次课多模态总结**。
- **课程库与课程聚合**：按 `CourseName + Teachers` 自动归并全部录播，展示录播数、总时长、已本地化/缓存/收藏/看完进度与标签；支持实时搜索、排序与星标收藏。
- **跨课程全局检索（`Cmd/Ctrl + K`）**：任意页面按 `Cmd/Ctrl + K` 即刻搜索课程、课节、标签与本地知识库文档。
- **本地知识库（`#/vault`）**：集中浏览、检索与导出所有已生成的“一次课”多模态 Markdown 讲义、概念图谱与自测题。

---

## 4. 双画面播放、在线直播与课堂笔记

点击任意录播或课表“一次课”即可进入剧场播放与复习工作台，**未缓存课程也无需等待下载即可直接在线播放**：

- **双画面同步回放**：同时存在教师主画面（`Video1`）与课件录屏（`VGA`）时，支持 **单画面切换 / 画中画聚合 / 并排对照 / 一键互换主次**；次画面自动静音，两路按各自段级时间轴与全局进度精确同步。
- **学习控制与快捷键**：支持 `0.5×–3×` 倍速、AB 难点循环、章节跳转、进度条悬停按需缩略图、暂停逐帧与自动续播（进度实时写入 `content.db`）。
  - 常用快捷键：`Space`/`K` 播放暂停、`←`/`→` ±5 秒、`J`/`L` ±10 秒、`,`/`.` 逐帧、`[`/`]` 倍速、`A` AB 循环、数字键百分比跳转、`N` 记笔记、`C` 源画截图、`M` 静音、`F` 全屏、`?` 帮助、`Cmd/Ctrl+K` 全局搜索。
- **在线播放与可选边播边存**：默认直接通过本机回环 Range 服务在线起播，不预先拉取整课；开启顶栏 **“边播边存”**（默认关闭）或点击“仅缓存/缓存本节”才会将视频写入独立分块缓存（`media-cache-v2/`），移除缓存不影响普通下载文件。
- **笔记、源画截图与标签**：笔记草稿自动保存，点击时间戳可回跳视频；截图由主进程调用 FFmpeg 直接截取源视频 PNG 存于 `userData/data/screenshots/`；控制栏可管理最多 20 个自定义标签（单标签 ≤ 24 字符）。

---

## 5. 纯音频省流转写与 PI Agent 一次课知识库

在播放页、课表“一次课”卡片或批量任务中心均可一键发起 AI 转写与多模态总结，**无需下载整节视频**：

1. **纯音频虚拟 MP4 直取（`/stream-audio/`）**：直接解析远端 MP4 音轨偏移表并按需流式拉取音频，常规课程仅消耗约 **2.4% 流量**（省流 ~97.6%）、**0 本地 MP4 缓存落盘**、转写结束或取消后自动清理临时 WAV。
2. **多引擎语音转写**（在 AI 设置中配置）：
   - **本地 SenseVoice Small**：独立低优先级进程，v0.7.0 默认按核数扩展至最多 4 线程（可配最高 8 线程），内置特殊标记清洗与短句合并，输出精确 VAD 句级时间戳。
   - **本地 TinyASR 中文 WASM**：最多 2 线程，保留逐字时间戳合并句段。
   - **DeepSeek ASR / 校订模式（`deepseek-aligned`、`tinyasr-aligned`）**：保留本地精确时间轴，由 DeepSeek 仅按原句 ID 校订专业术语；另兼容 `whisper.cpp` 与 OpenAI-compatible 端点。
   - SenseVoice / TinyASR 模型与各自 VAD 均在设置页按需下载（支持断点续传与 SHA-256 校验），不强制打入安装包。
3. **免下载双机位关键帧 + 实时补帧**：按需抽取 `VGA` 课件与 `Video1` 板书关键帧并做 16×16 RGB 感知去重；PI Agent 推理过程中如遇关键公式或板书推导，还会通过 `capture_video_frame` 实时抓取高清单帧交 VLM 核验。
4. **一次课多模态知识体系化**：以连堂 2–4 节的“一次课”为第一主单元，整合全部转写、PPT 帧与板书帧，生成含 **章节讲义、跨讲概念图谱、公式推导、考前自测、术语表与可点击内联证据锚点** 的本地 Markdown（`vault/`）与 SQLite `knowledge_docs` 索引，支持逐字稿检索回跳、Markmap 思维导图与带原文依据的单课追问。
5. **批量流水线与 4 格式导出**：支持整次课/多节排队转写与总结（运行期 8 分钟自动会话保活心跳、支持暂停恢复与即时取消）；支持导出为 **Markdown（自动拷贝配图）**、**Obsidian（YAML frontmatter + Callouts）**、**JSON**、**DEFLATE ZIP 完整学习包**（含 `index.md`、`obsidian.md`、`mindmap.md`、逐节 `.vtt`/`.srt` 与图片资产）。

> **隐私与模型边界**：默认配置指向本机 Magpie 网关（`http://127.0.0.1:3425/v1`）与百炼 `bailian/deepseek-v4.1-flash-1214`，可在设置中分别更换文本、视觉、ASR 服务。API Key 均经系统安全存储加密，仅主进程读取；非本机地址必须为 `https://`。AI 内容仅供复习参考，请核对原句与课堂画面。

---

## 6. 录播下载与多段合并

![录播详情滑出面板](assets/screenshot-detail.webp)

![下载管理页面](assets/screenshot-downloads.webp)

点击录播详情可探测各轨道体积并加入下载队列（v0.7.0 已自动对第二教学楼 C/D 栋 `ResourceMode: 1+0` 重复分段去重并跳过失效 404 分段）：

| 模式 | 轨道策略 | 合并行为 |
| --- | --- | --- |
| **主画面（推荐）** | `Video1` 优先，缺失回退其它可用轨 | 多段自动 `-c copy` 无损合并 + FFprobe 时长校验 |
| **课件录屏优先** | `VGA` 优先，缺失段回退 `Video1` | 多段自动合并（文件名标明轨迹如 `VGA-Video1`） |
| **全部机位** | 每段全部可用轨道 | 保存至 `parts/`，**不合并**，体积最大 |

- 支持 **暂停 / 断点续传（`.part`）**、下载中点击 **边下边播**（与下载共享分块缓存不重复拉流）、完成后直接调用系统播放器播放或定位文件夹。
- “移除记录”仅清理任务条目，不删除已落盘的视频文件；合并时长偏差超过 `max(10 秒, 3%)` 会保留 `parts/` 并在卡片提示警告。
- 默认下载目录：Windows `%USERPROFILE%\Downloads\BUCT智慧课堂录播`，macOS `~/Downloads/BUCT智慧课堂录播`（可在下载管理随时更改）。

---

## 7. 数据目录、更新与卸载

桌面端数据位于 `userData/data/`（Windows 安装版/便携版在 `%APPDATA%\buct-smartclass-desktop\data`；Windows 绿色版在同目录 `userdata\data`；macOS 在 `~/Library/Application Support/BUCT SmartClass/data`；可用 `--data-dir` 覆盖）：

| 路径 | 内容 |
| --- | --- |
| `session.bin` / `webvpn.bin` / `summary-key*.bin` | 系统安全存储加密的智慧课堂会话、WebVPN 凭据与 AI API Key（勿分享） |
| `content.db` | SQLite 仓库：收藏、标签、播放进度、笔记、截图索引、分块清单、AI 状态、批量任务与 `knowledge_docs` |
| `vault/` | 本地 Markdown 知识库文件与关联配图 |
| `screenshots/` / `models/` | 课堂原画截图与按需下载的本地 ASR 模型 |
| `userData/media-cache-v2/` | 独立播放分块缓存（可在播放页安全移除） |

- **更新**：退出应用后覆盖安装新版（Windows 绿色版请保留旧目录中的 `userdata\`）。
- **卸载与清理**：卸载程序或删除绿色目录不会删除你自定义目录里已下载的课程视频；若要一并清除登录态、知识库与缓存，退出应用后按需删除对应 `userData` 目录即可。

更多故障处理见 [常见问题与故障排查](troubleshooting.md)；完整图集见 [产品图库](gallery.md)。
