# 桌面客户端用户指南

[← 返回文档中心](README.md)

**BUCT 智慧课堂 · Classroom Recast** 是一个面向 macOS（Apple Silicon）与 Windows 的 Electron 桌面客户端。它把“找录播 → 选画面 → 下载 → 管理成片”放进一个窗口，不需要打开命令行。

![课程库主界面](assets/screenshot-courses.webp)

> 截图使用合成演示数据，不代表任何真实账号或课程内容。

## 1. 安装与启动

### 系统要求

| 项目 | 要求 |
|---|---|
| macOS | macOS 13 及以上，Apple Silicon（arm64）；v0.4.1 提供 `BUCT-SmartClass-0.4.1-macOS-arm64.dmg` / `.zip` |
| Windows | Windows 10 / 11 x64；当前公开下载为 v0.4.0 的 `BUCT-SmartClass-0.4.0-portable.exe` |
| 磁盘空间 | 程序约 200 MB；另需为录播预留 1–2 GB/节 |
| 网络 | 直连可访问 `https://buct.smartclass.cn` 及其点播子域；校外/受限网络使用内置 WebVPN |
| 登录方式 | 手机端智慧课堂扫码（推荐）或导入 CLI 会话；校外可先完成 WebVPN 统一认证 |
| 安全存储 | Windows DPAPI / macOS Keychain；不可用时拒绝保存凭据，不退回到明文 |
| 额外依赖 | 无。macOS 与 Windows 包均已内置 Electron、FFmpeg、FFprobe |

### 启动方式

**macOS（v0.4.1，Apple Silicon）**

1. 打开 [Releases](https://github.com/JackWPP/buct-smartclass/releases/latest)，下载 `BUCT-SmartClass-0.4.1-macOS-arm64.dmg`（或 `.zip`）。
2. 可选：用 Release 中的 `BUCT-SmartClass-0.4.1-SHA256SUMS.txt` 和 `shasum -a 256 -c` 核对下载完整性。
3. 打开 DMG，将 `BUCT SmartClass.app` 拖入“应用程序”。
4. 首次打开时程序为 **ad-hoc 签名且未公证**（不是 Developer ID 签名，未启用 Hardened Runtime），Gatekeeper 会拦截：
   - macOS 13 / 14：在“应用程序”中右键点击 `BUCT SmartClass` →“打开”→ 再次确认“打开”。
   - macOS 15 及以上：打开“系统设置 → 隐私与安全性”，在“已阻止打开”处点击“仍要打开”。
5. 启动后进入扫码登录页。

**Windows（公开下载 v0.4.0）**

1. 打开 [Releases · v0.4.0](https://github.com/JackWPP/buct-smartclass/releases/tag/v0.4.0)，下载 `BUCT-SmartClass-0.4.0-portable.exe`。
2. 可选：用 Release 中的 `.sha256` 文件核对下载完整性。
3. 双击运行。程序为未签名构建，Windows 可能提示“未知发布者”，选择“更多信息 → 仍要运行”即可。
4. 首次启动需要解压内置运行时，通常等待 10–20 秒；之后会看到扫码登录页。

> 本次 0.4.1 只发布 macOS arm64 与 Python 包，不提供 Windows 0.4.1 在线下载；Windows 用户继续使用 v0.4.0。macOS 版仅支持 Apple Silicon，不提供 Intel/Universal 构建。

如果从源码运行，Windows 可在仓库根目录执行 `sc-gui.cmd`（优先启动便携版；没有成品时启动 Electron 开发版）；macOS 在 `desktop/` 执行 `npm start`。

> 从某些 IDE/DSH 终端直接启动 Electron 时，若继承了 `ELECTRON_RUN_AS_NODE=1`，会出现“纯 Node 模式”错误。`sc-gui.cmd` 已自动清除；手工开发命令可先执行 `$env:ELECTRON_RUN_AS_NODE=$null`。

## 2. 首次登录

![登录页示意图（演示环境）](assets/screenshot-login.webp)

> 截图为演示环境中的登录页，画面中的二维码已失效，不包含真实账号或凭据。

桌面端提供两种登录方式：

### 方式 A：手机扫码（推荐）

1. 启动后，登录页会自动生成二维码，并用大约 1.2 秒的间隔轮询登录状态。
2. 使用手机端智慧课堂扫描屏幕上的二维码，并在手机上点确认。
3. 等待期间二维码不会被误刷新；过期后程序会自动生成新码。
4. 成功后自动进入课程库，侧边栏显示姓名和“学生账号/教师账号”。

登录成功后，会话由 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密写入本机，不保存账号和密码。若系统安全存储不可用（例如 macOS 钥匙串被锁定或不可访问），程序会显示提示并拒绝保存登录凭据（`系统安全存储不可用，无法安全保存登录凭据。请解锁系统安全存储后重试。`），不会退回 Base64 明文；旧版 `plain:` 或未标记的明文凭据文件也不会被加载，需要重新登录。

### 方式 B：导入 CLI 会话

已经用命令行登录过时，可点击登录页或顶部的“导入会话”，选择仓库的 `.smartclass/session.json`。程序会校验会话是否有效，然后加密保存到桌面端自己的数据目录。

> CLI 与桌面端各自维护会话。两边的服务端登录态都约 1 小时过期，过期后分别重新扫码即可。

### 切换账号

点击左下角账号卡片右侧的切换图标：扫描新账号并确认后，新会话会替换当前登录态；若点击登录页“返回课程库”则不改变原账号。

## 2.5 校外访问：WebVPN 透传

![WebVPN 设置弹窗（合成演示状态）](assets/screenshot-webvpn.webp)

在校外或直连/Clash DNS 受限时，桌面端可以完整经 BUCT 网页版 VPN（`w.buct.edu.cn`）访问智慧课堂：

1. 点击顶部 **WebVPN**，或登录页下方的“校外访问 · 配置 WebVPN 透传”。
2. 选择 **统一身份认证**：输入学号和统一身份认证密码。密码只用于本次 AES 加密登录，不保存到本机；若学校要求，程序会自动发送短信验证码并切换到验证码输入步骤（可重新发送或返回重新登录）。
3. 也可以切换到 **导入浏览器 Ticket**：先在浏览器登录 WebVPN，再从开发者工具复制 Cookie 中 `wengine_vpn_ticket*` 条目粘贴验证。
4. 认证成功后自动启用透传，顶部入口显示 **WebVPN 已启用**。之后扫码登录、课程列表、录播解析、轨道探测与 MP4 下载（含 `:8010` 非标准端口和重定向）全部经 WebVPN；已有智慧课堂会话可直接复用。
5. 再次打开 WebVPN 弹窗可以：检查 ticket 状态、切换透传开关、更新凭据（重新认证/导入）或退出 WebVPN。

- **静默续签**：统一身份认证成功后，程序会留存非 ticket 的 SSO Cookie；ticket 过期时先尝试静默换新，失败才要求重新认证。
- **下载恢复**：WebVPN 认证失效导致的失败任务会标记 `WEBVPN_AUTH_REQUIRED`，下载卡片提供“重新认证 WebVPN”；认证成功后会自动继续这些任务。正在下载的任务沿用启动时的通道，新任务遵循最新开关。
- **凭据隔离**：WebVPN ticket 与 SSO Cookie 由 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密保存到独立 `webvpn.bin`；渲染进程与日志均不接触其值。系统安全存储不可用时同样拒绝写入。退出 WebVPN 不会退出智慧课堂账号。
- Clash/系统代理环境也可优先尝试直连 DNS；如果校园 DNS 被阻断或资源仍无法访问，再启用 WebVPN。WebVPN 仅透传本项目所需的校园站点（`*.smartclass.cn`、`w.buct.edu.cn` 等），不是通用代理。

## 3. 课程库

背景区域分为左侧导航和右侧工作区。

- **搜索**：在顶部的搜索框输入课程名、教师名或教室，例如 `概率论`、`A 阶-204`。输入过程即时过滤，无需按回车。
- **排序**：右上角“排序”下拉框支持“最新发布”和“最多播放”。
- **分批加载**：首屏显示 24 条，底部“加载更多”每次追加 24 条；顶部实时显示匹配数量和总条数。
- **课程卡片**：展示封面、时长、教师、开课时间、标题、教室和播放次数。
- **收藏**：卡片右上角的星标可以直接收藏/取消；被收藏的卡片显示橙色实心星。
- **快捷操作**：
  - `Ctrl + F`（macOS `Cmd + F`）：聚焦搜索框。
  - `Enter` 或空格：在聚焦的课程卡片上打开详情。
  - `Esc`：关闭详情面板或 WebVPN 弹窗。
  - macOS 原生行为：`Cmd + W` 关闭窗口（应用仍留在 Dock，点击 Dock 图标或再次运行应用可重建窗口）；`Cmd + Q` 退出应用并自动暂停活动下载任务；`Cmd + H` / `Cmd + M` 隐藏/最小化窗口；WebVPN 输入框支持 `Cmd + A/C/V`。

## 4. 我的收藏

![我的收藏页面](assets/screenshot-favorites.webp)

点击左侧“我的收藏”进入收藏视图。收藏以快照形式保存在本机 `favorites.json`，重启后仍然保留；可在收藏页搜索、排序，或点击卡片继续下载。

取消收藏不会删除已下载的文件。收藏列表只作为“待看/常看”书签，与下载任务独立。

## 5. 选择录播内容

点击任意课程会从右侧滑出详情面板，程序会读取录播的 `Index.json`，探测每个原始 MP4 的大小。

![录播详情滑出面板](assets/screenshot-detail.webp)

选择“课件录屏优先”时，选中态、预计大小与底部操作按钮都会同步更新：

![录播详情 - 课件录屏优先](assets/screenshot-detail-vga.webp)

| 选项 | 下载的轨道 | 适合场景 | 行为 |
|---|---|---|---|
| **主画面**（推荐） | `Video1`（缺失时回退至其它可用轨道） | 看老师、黑板和完整课堂 | 多段自动无损合并 |
| **课件录屏优先** | `VGA` 优先，缺失时回退主画面 | 看 PPT、文档、上机演示 | 多段自动合并，文件名体现轨迹如 `VGA-Video1` |
| **全部机位** | 每个分段的全部轨道（如 `Video1` + `Video2` + `VGA`） | 想同时保留不同机位/录屏原片 | 保存到 `parts/`，**不合并**，体积最大 |

详情面板还显示：开始时间、上课地点、视频分段数量、各选项预计文件数和大小。体积以实际探测的远端字节数为准，缺少大小时会显示约数或在下载时确认。

确认后点击“加入下载队列”；程序会跳转到“下载管理”页开始处理。

## 6. 下载管理

![下载管理页面](assets/screenshot-downloads.webp)

下载中的实时速度/ETA 与队列视图：

![实时下载进度与队列](assets/screenshot-downloading.webp)

完成后的记录、时长/大小与可执行操作：

![下载完成记录](assets/screenshot-completed.webp)

### 状态说明

| 状态 | 含义 | 可用操作 |
|---|---|---|
| 排队中 | 前面还有任务，完成后自动开始 | 暂停（移出队列） |
| 下载中 | 正在以 HTTP Range 拉取当前文件 | 暂停 |
| 合并中 | 分段已下载完，FFmpeg 正在合并 | 等待完成 |
| 已暂停 | `.part` 已保留，可随时继续 | 继续、移除记录 |
| 下载失败 | 网络/校验失败，错误信息显示在卡片下方 | 继续、移除记录；登录失败时可“重新登录” |
| 已完成 | 视频已完整落盘并通过校验 | 播放、打开文件夹、移除记录 |

### 暂停与断点续传

- 点击“暂停”后，程序停止当前请求并保留所有已下载字节（`.part`）。
- 再点击“继续”时，从已有字节发送 `Range: bytes=<offset>-`，服务端正常会返回 `206 Partial Content`；若返回 `200`，程序会从头下载，避免拼接损坏。
- 网络波动会按 1/2/4 秒退避重试；每个文件最多重试 4 次。
- 应用意外退出后，进行中的任务会在下次打开时标为“已暂停”，点击“继续”即可恢复。

### 移除记录与删除文件

“移除记录”只从下载列表移除条目，**不会删除磁盘上的 MP4/`.part` 文件**。要彻底释放空间，请自己打开输出目录删除对应文件与 `.part`。

### 保存位置

- 默认保存目录：Windows `%USERPROFILE%\Downloads\BUCT智慧课堂录播`；macOS `~/Downloads/BUCT智慧课堂录播`。
- 点击顶部“下载目录”可打开当前保存位置；“下载管理”右上角或详情面板的“更改”可选择其它目录。
- 新的保存目录只影响之后加入的任务；已有任务继续写入各自创建时的目录。
- 目录只在真正下载或打开时创建；若目录不可写（权限不足），界面会显示“无法创建或访问下载目录“<目录>”：<原因>。请在下载管理中更改保存位置。”，应用不会在启动时因目录权限失败，也不会退回“重新扫码”等误导提示。

### 多段合并

- 单段录播：直接生成 `<标题>.mp4`。
- 多段录播（主画面/课件录屏）：各段先下载到 `parts/segNN_<Track>.mp4`，再用 FFmpeg `-c copy` 无损合并为 `<标题>__<轨道序列>.mp4`，并执行 `-movflags +faststart`；成功后默认清理分段。文件名按 UTF-8 字节截断（单段/目录 120 字节，完整合并名 240 字节后再加 `.mp4`），长中文标题在 APFS 上也不会因超过 255 字节而失败。
- 合并完成后用 FFprobe 校验总时长；若偏差超过 `max(10 秒, 3%)`，程序保留分段并在任务卡片上给出警告。
- “全部机位”模式不自动合并，全部文件保存在 `parts/`。

### 开始播放 / 打开文件夹

- “播放”使用系统默认视频播放器打开成片。
- “打开文件夹”在资源管理器中定位到首个成片；全部机位模式会定位到工作目录。
- 若文件被移动或删除，界面会提示“文件尚未生成或已被移动”。

## 7. 数据存在哪里？

桌面端的数据位于 Electron `userData/data` 目录：Windows 通常在 `%APPDATA%\BUCT SmartClass\data`，macOS 在 `~/Library/Application Support/BUCT SmartClass/data`（可用 `--data-dir` 覆盖）：

| 文件 | 内容 |
|---|---|
| `session.bin` | 经 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密的会话 Cookie（勿分享） |
| `webvpn.bin` | 经 `safeStorage` 加密的 WebVPN ticket 与可选 SSO 续签 Cookie（勿分享） |
| `favorites.json` | 收藏课程快照 |
| `downloads.json` | 下载任务、进度、输出路径、错误/完成信息 |
| `settings.json` | 保存目录、WebVPN 透传开关等界面设置 |
| `startup-error.log` | 仅当通过命令行导入会话失败时写入的诊断信息 |

下载的成片位于你设置的保存目录或默认的 `Downloads\BUCT智慧课堂录播`（Windows） / `~/Downloads/BUCT智慧课堂录播`（macOS）。

> 更多界面截图（含即时搜索、收藏、登录页）见 [产品图库](gallery.md)。

## 8. 常见问题

| 现象 | 处理 |
|---|---|
| 启动时提示 `Cannot read properties of undefined (reading 'isPackaged')` 或进程立即退出 | 可能在 IDE/终端里继承了 `ELECTRON_RUN_AS_NODE=1`；用 `sc-gui.cmd` 启动，或清除该环境变量后重试 |
| Windows 提示“未知发布者” | 当前未做代码签名；确认来自官方 Release（Windows 目前为 v0.4.0）后选择“仍要运行” |
| macOS 提示“无法打开，因为来自身份不明的开发者”/“无法验证开发者” | v0.4.1 为 ad-hoc 签名、未公证，不是 Developer ID 签名。macOS 13 / 14 在“应用程序”右键点击应用 →“打开”→ 再点“打开”；macOS 15 及以上到“系统设置 → 隐私与安全性”点击“仍要打开”。不要使用来源不明的包。 |
| macOS 提示“系统安全存储不可用”或登录后提示无法保存凭据 | 解锁钥匙串（Keychain）后重试；应用在安全存储不可用时失败关闭，不写入明文凭据。旧版明文凭据需重新登录。 |
| 提示“多段合并与时长校验不可用” | 当前安装缺少可执行的 FFmpeg/FFprobe；请使用官方 DMG/Windows 包，或开发时执行 `npm run dist:mac` / `npm run dist` 重新构建。 |
| 下载目录报权限错误 | 按提示在下载管理中更改保存位置；确认目标目录对当前用户可写（如 macOS 的“文稿/下载”权限） |
| 二维码不显示或扫码没反应 | 点击“刷新二维码”；确认手机端登录的是有权限的账号；检查网络与系统时间 |
| 提示“登录已过期/请重新扫码” | 服务端会话约 1 小时失效；重新扫码，随后到下载管理点击失败任务的“继续” |
| 点击下载后失败，提示“需要重新登录” | 先在下载管理点“重新登录”，扫码后再点“继续” |
| 直连失败或提示 DNS/198.18 伪 IP；网络在校外 | 保持直连 DNS 默认设置；点击顶部 **WebVPN** 完成统一认证或导入 ticket，认证成功后自动切到透传，列表会自动刷新 |
| 提示“WebVPN 凭据已失效/需要重新认证” | 打开顶部 WebVPN 弹窗，点击“更新凭据”重新认证或导入新 ticket；下载失败任务认证后会自动继续 |
| 登录二维码提示需要 WebVPN 认证 | 先完成 WebVPN 弹窗认证，程序会自动重新生成扫码二维码 |
| 下载到一半暂停后继续没有反应？ | 暂停/继续有很短的状态切换时间，稍等 1 秒；若仍无变化可看任务状态是否已变回“排队中/下载中” |
| 合并失败：没有找到 ffmpeg | macOS 包内置 `Contents/Resources/media-tools/ffmpeg`、`ffprobe`（9.1 arm64）；Windows v0.4.0 内置 FFmpeg 6.1.1。请使用官方 Release；开发版 macOS 执行 `npm run dist:mac`，Windows 执行 `npm run dist` |
| 合并后时长偏差警告 | 分段保留在 `parts/`，可尝试重新下载或手动用 FFmpeg 检查；不要直接删除 `.part`/分段 |
| 课程列表为空或显示 0 条 | 确认当前账号在智慧课堂网页端能看到该课程；刷新课程或重新登录 |
| 找不到已下载文件 | 在“下载管理”的已完成任务上点“打开文件夹”，或检查 `settings.json` 中的 `downloadDir` |
| 软件很慢或黑屏 | 关闭其它 Electron 应用释放内存；确认磁盘剩余空间充足；必要时删除应用 `Cache`/`Code Cache` 目录后重启（不会影响登录会话） |

更多错误码与日志排查见 [常见问题与故障排查](troubleshooting.md)。

## 9. 更新、卸载与隐私

- **更新**：Windows 关闭应用后下载新版便携版覆盖旧文件即可；macOS 退出应用后用新版 `BUCT SmartClass.app` 替换“应用程序”中的旧版（或重新拖入 DMG 内的应用）。用户数据位于 `userData/data`，不会因替换程序而丢失。
- **清理登录状态**：在应用内切换账号只覆盖旧会话；若需彻底退出，删除 `userData/data/session.bin`。WebVPN 凭据独立保存在 `webvpn.bin`，可在 WebVPN 弹窗点击“退出 WebVPN”，或直接删除该文件。
- **清理收藏/下载记录**：删除对应 `favorites.json` / `downloads.json`；不会删除已下载文件。
- **卸载**：Windows 删除便携版 `.exe` 与 `%APPDATA%\BUCT SmartClass`；macOS 将 `BUCT SmartClass.app` 移到废纸篓并删除 `~/Library/Application Support/BUCT SmartClass`（保留下载目录中想保留的视频）。

桌面端直连时只向 `smartclass.cn` 相关站点发送智慧课堂 Cookie；启用 WebVPN 时，WebVPN ticket / SSO Cookie 仅发送给 `w.buct.edu.cn` / `sidportal.buct.edu.cn`，智慧课堂 Cookie 则经 WebVPN 透传给校园目标站点，不会发往其它第三方。原始课程学习数据仍以学校平台为准。本项目与北京化工大学及平台运营方无关，请仅用于自己有权限访问的课程。

> 首次启动若系统安全存储不可用或 FFmpeg/FFprobe 检测失败，界面会显示对应 Toast：前者提示凭据不会保存，后者提示多段合并与时长校验不可用；这些提示不替代实际的失败关闭检查。
