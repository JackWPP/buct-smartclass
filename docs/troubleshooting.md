# 常见问题与故障排查

[← 返回文档中心](README.md)

遇到问题时，先确认**版本号（v0.7.0）**、**平台与发行形态**（Windows NSIS 安装版 / 便携单文件 EXE / 绿色 ZIP；macOS arm64 DMG / ZIP；Node CLI `buct-sc`；Python CLI）以及报错原文。

> **隐私提醒**：提交 Issue 或求助时，**绝不要**附带真实姓名、学号、Cookie、WebVPN ticket、密码、短信验证码、API Key、有效二维码、`session.json` / `webvpn.json` / `session.bin` / `webvpn.bin` 内容或真实课堂人物截图。

---

## 1. Windows 启动、权限与签名

| 现象 | 原因与处理 |
| --- | --- |
| 便携版报 `Error writing temporary file` | NSIS 外壳无法写入 `%TEMP%`；请改用 **NSIS 安装版（`-win-x64-setup.exe`）** 或完整解压的 **绿色 ZIP（`-win-x64.zip`）** |
| 关闭 UAC / 管理员运行时 `0x80000003` | 必须启动外层 `BUCT-SmartClass.exe`（由原生启动器处理沙箱）；**不要**直接运行同目录的 `BUCT-SmartClass-Electron.exe` |
| 报 `Lock file can not be created` 或目录拒绝访问 | 查看提示中的路径，换至当前用户可写目录，并检查安全软件拦截记录 |
| 从 IDE/终端运行开发版报 `Cannot read properties of undefined (reading 'isPackaged')` | 继承了 `ELECTRON_RUN_AS_NODE=1`；改用仓库根 `.\sc-gui.cmd`，或先执行 `Remove-Item Env:ELECTRON_RUN_AS_NODE` 再 `npm --prefix desktop start` |
| 本地打包/验证在 `C:\Projects\...` 下报 `EPERM` | Windows 沙箱/工作区可能带有 Low Mandatory Level；将临时安装验证、portable 解包或 FFmpeg 暂存路径放到 Medium-IL 的 `%TEMP%` 目录 |
| SmartScreen 提示“Windows 已保护你的电脑 / 未知发布者” | 未配置可信 Authenticode 证书时的信任提示，非程序崩溃。请先核对 Release 页的 `SHA256SUMS_v0.7.0.txt` 与构建证明；**不要**全局关闭 SmartScreen 或安装陌生根证书 |
| 双击应用没有新窗口 | 单实例锁会聚焦已有窗口（或重建已关闭窗口），请检查任务栏 |

> 绿色 ZIP 布局固定为根目录 `BUCT-SmartClass.exe` + `BUCT-SmartClass-Electron.exe` + `.buct-green` + `Start-BUCT-SmartClass.cmd`，升级时保留旧目录中的 `userdata\`。详见 [Windows 启动、发布与签名说明](windows-startup.md)。

## 2. macOS 启动、Gatekeeper 与钥匙串

- **提示“无法验证开发者”或“应用已损坏”**：v0.7.0 macOS arm64 包如未经 Apple 公证（ad-hoc 签名），请先用 `shasum -a 256 -c SHA256SUMS_v0.7.0.txt` 核对完整性，将 `BUCT SmartClass.app` 拖入 `/Applications` 后执行：
  ```bash
  xattr -dr com.apple.quarantine "/Applications/BUCT SmartClass.app"
  ```
  或在 macOS 13/14 右键“打开”、macOS 15+ 到“系统设置 → 隐私与安全性 → 仍要打开”。不要全局关闭 Gatekeeper。确认芯片为 **Apple Silicon（arm64）** 且系统为 **macOS 13+**。
- **提示“系统安全存储不可用”或无法保存凭据**：桌面端对 `safeStorage` 采用**失败关闭**策略，不写明文。请解锁登录钥匙串（Keychain Access）后重试；未公证/ad-hoc 版本升级后首次读取钥匙串时需重新点击“始终允许”。
- **第二实例卡死 / App Translocation 异常**：v0.7.0 已修复非 Windows 下 `SingletonLock` 软链检测与 `tinyasr-worker.js` 的 `/var`→`/private/var` 路径问题；如遇异常请升级至 v0.7.0 并确保已将 `.app` 移至 `/Applications`。

## 3. Clash / 代理、直连 DNS 与校外 WebVPN

### 系统解析到 `198.18.x.x` 或无法解析 `buct.smartclass.cn`

桌面端、Node CLI 与 Python CLI 均内置直连 DNS（优先校园 DNS `202.4.130.101`，回退 `223.5.5.5`、`119.29.29.29`），自动过滤 Clash/TUN `198.18.0.0/15` 伪 IP，固定真实 IP 建连并绕过 `HTTP(S)_PROXY/ALL_PROXY`。**通常无需关闭 Clash**，先运行诊断：

```bash
./sc doctor              # 或 buct-sc doctor --json
```

- 看到 `✓ buct.smartclass.cn → <真实IP>` 即绕过成功；若校园 DNS 不可达（校外或防火墙拦截 53 端口），改用 `--dns-server 223.5.5.5,119.29.29.29` 或启用 WebVPN。可用 `BUCT_DNS_SERVERS` 持久化，或 `--no-direct-dns` 临时对比系统 DNS。

### 校外 WebVPN 常见问题

- **CLI 启用**：先由用户本人在终端运行 `./sc webvpn login`（或 `buct-sc vpn login`），支持学号/密码（不回显、不落盘）+ 短信 2FA，或 `--cookie "wengine_vpn_ticket...=..."` 导入。Python CLI 全局 `--webvpn` 必须放在子命令之前；Node CLI 用 `buct-sc vpn config --mode webvpn`。
- **桌面端启用**：点击顶部 **WebVPN** 入口完成统一认证或 ticket 导入，凭据加密存为 `userData/data/webvpn.bin`（与 CLI 独立）。遇到 `WEBVPN_AUTH_REQUIRED` 时重新认证，失败任务会自动继续。
- **WebVPN 下扫码后回到“等待扫码”**：手机端仅识别 `test1.smartclass.cn:4430` 直连码，程序已将扫码通道与后续 WebVPN 通道分离。请点“刷新二维码”只扫最新码并在手机点确认。
- **短信验证报 `socket hang up` / 门户连接失败**：短信已发出且会话会保留，先在浏览器确认 <https://w.buct.edu.cn/> 可访问，恢复后直接重点提交即可，**不要反复获取验证码**。

## 4. 登录、二维码与课程列表

- **二维码扫不出或登录过期**：智慧课堂会话约 1 小时失效；检查本机系统时间准确（CSRF 对时间敏感），点击刷新二维码并在手机确认。CLI 可加大 `--timeout 600` 或 `--refresh 60`。
- **导入 CLI 会话提示失效**：确认 `.smartclass/session.json` 尚未过期；wheel 安装的 CLI 会话位于系统用户数据目录而非仓库 `.smartclass/`。桌面端与 CLI 会话独立维护（导入后互不影响）。
- **课程列表为空（0 条）**：先在网页端确认当前账号有录播；程序默认调用 `GetMyVideoList`，刷新或重新登录后再试。
- **课表周次/节次显示偏差**：桌面端与 `buct-sc timetable` 直连官方 `/SchoolYear/Select` 与 BUCT 错峰作息表；若学校临时调课或跨学期切换，点击课表页刷新即可同步。
- **二教 C/D 栋录播时长翻倍**：旧版会同时拉取 `ResourceMode: 1` 与 `ResourceMode: 0` 重复分段；v0.7.0 已在 JS 与 Python 双端自动去重并跳过失效 404 分段，升级后重新解析即可。

## 5. 下载、断点续传与合并

- **提示“启用了播放密码” / “没有可解析的本地视频分段” / `DownFileUrl`**：当前版本不支持加密/答题录播、纯云端点播（`CloudVod`）及单文件 `DownFileUrl`；转码中（`IsProcessSuccess=false`）请稍后重试。
- **下载中断或 HTTP 403 签名过期**：未完成文件保留为 `*.part`，**不要手工改名或拼接**。桌面端点击“继续”、CLI 重跑同一命令即可刷新签名 URL 并 Range 续传。
- **合并失败 / 找不到 ffmpeg / 时长偏差警告**：
  - 桌面端已内置媒体工具（Windows FFmpeg 6.1.1；macOS arm64 FFmpeg 9.1 位于 `Contents/Resources/media-tools/`），CLI 需在 PATH 中安装 `ffmpeg`/`ffprobe`。
  - 合并失败或时长偏差超过 `max(10 秒, 3%)` 时分段保留在 `parts/`（CLI 退出码 `2`）；流参数不一致时 CLI 可加 `--reencode` 重跑。
- **全部机位（`all`）无单个 MP4**：预期行为，保留全部原始轨道于 `parts/`，不合并。
- **“移除记录”后文件仍在 / 目录不可写**：移除记录不删本地视频；遇到目录权限错误请在下载管理更换可写目录（macOS 需在“文件与文件夹”授权）。

## 6. 播放器、纯音频直取、本地 ASR 与 PI Agent 知识库

| 现象 | 排查与处理 |
| --- | --- |
| 在线播放一直缓冲或中断 | 检查校园网或 WebVPN，点遮罩“重试”会刷新签名 URL；也可开启缓存或先下载。 |
| 纯音频直取（`/stream-audio/`）回退整段拉取 | 极少数 VOD 节点不支持 `multipart/byteranges` 或 `moov` 异常时会自动自检并安全回退，保证转写不出错。 |
| 取消转写或批量任务后磁盘仍有临时 WAV | v0.7.0 已修复 Windows `EPERM` 锁竞争并启用自动清理（`cacheFree`）；如因异常强杀遗留，重启应用或清理 `<userData>/data/summary-work/` 即可。 |
| 提示本地 SenseVoice / TinyASR 模型未安装 | 在 AI 设置页按需下载对应模型与配套 VAD（支持断点续传与 SHA-256 校验）；离线环境可用环境变量 `BUCT_SENSEVOICE_MODEL_DIR` / `BUCT_SILERO_VAD_PATH` 指定路径。 |
| 本地转写速度慢 | v0.7.0 已放开 SenseVoice 多线程（8 核及以上默认 4 线程，最高 8 线程）；如机器发热严重可在设置中调低线程数，且每次只运行一个转写/总结任务。 |
| AI 总结/PI Agent 报网络或连接错误 | 非本机 Base URL 必须为 `https://`；在 AI 设置分别点击测试文本/视觉模型，确认视觉模型支持图片输入（纯文本模型请关闭视觉或更换多模态模型）。 |
| 长课总结中断或截断 | v0.7.0 PI Agent 已内置传输层上下文压缩、16384→32768 截断自动升额重试与 8 分钟批量保活心跳；中断后重跑会自动复用已完成分段检查点与共享音频。 |
| `buct-sc` / MCP 启动报 `node:sqlite` 错误 | 升级 Node.js 至 **22.5 或更高版本**（推荐 Node 24）。 |
| `sc.cmd` / `./sc` 报 Python 版本过低 | 要求 Python **3.10+**；推荐执行 `uv sync --locked`，或设置 `BUCT_SMARTCLASS_PYTHON` 指向 3.10+ 解释器。 |
| `sc.cmd courses` 序号下错课 | 序号绑定最近一次 `.smartclass/courses.json` 缓存；建议直接传 32 位 `NewID` 或播放页 URL。 |

## 7. 隐私与本地数据清理

应用不含遥测或广告上报，账号 Cookie 仅发送给校园域（或经 WebVPN 发送至 `w.buct.edu.cn`），AI 请求与校园凭据完全隔离。彻底清理时按需移除：

| 数据位置 | 说明 |
| --- | --- |
| `<下载目录>`（默认 `Downloads/BUCT智慧课堂录播`） | 已下载的 MP4、`video.json`、`.part` 与 `parts/` |
| `userData/data/session.bin` / `webvpn.bin` / `summary-key*.bin` | 桌面端加密凭据与 API Key（删除即退出/清除） |
| `userData/data/content.db` | 收藏、标签、进度、笔记、截图索引、分块清单、AI 状态与 `knowledge_docs`（清理前先退出应用） |
| `userData/data/vault/` 与 `userData/data/screenshots/` | 本地 Markdown 知识库与课堂原画截图 |
| `userData/media-cache-v2/` 与 `userData/data/models/` | 播放分块缓存与按需下载的本地 ASR 模型 |
| 仓库 `.smartclass/` 或 `~/.buct-smartclass/` | Python CLI / Node CLI 的会话、WebVPN 与配置 |
| `%USERPROFILE%\.agents\skills\buct-smartclass` | 已安装的 Agent Skill |

- `userData` 位置：Windows 安装版/便携版在 `%APPDATA%\buct-smartclass-desktop`（与便携版 `%TEMP%` 临时解包目录分离）；Windows 绿色版在同目录 `userdata\`；macOS 在 `~/Library/Application Support/BUCT SmartClass`。

仍未解决请先阅读 [贡献指南](../CONTRIBUTING.md) 后提交 [GitHub Issues](https://github.com/JackWPP/buct-smartclass/issues)；安全漏洞请按 [安全策略](../SECURITY.md) 私下报告。
