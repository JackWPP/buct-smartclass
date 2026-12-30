# 常见问题与故障排查

[← 返回文档中心](README.md)

遇到问题时先确认具体版本与发行形态（桌面端在左下角查看版本号；CLI 看 `sc.cmd --help`、`./sc --version` 或 `uv run --frozen buct-smartclass --version`）。Windows 还要注明 setup、绿色 ZIP 还是旧 portable；公开资产以 Releases 页面为准。不要把真实 Cookie、ticket、密码、短信验证码、二维码或 `session.json` 内容粘贴到 Issue 中。

## 0. Windows 双击无窗口、TEMP 或签名问题

先按现象区分，不要混用旧启动器、绿色目录和 Electron 核心：

| 现象 | 当前处理 |
|---|---|
| 旧 portable 报 `Error writing temporary file` | NSIS 外壳无法写 `%TEMP%`；原生启动器在外壳之后运行，无法修复它。换完整解压的 `-win-x64.zip` 绿色版 |
| 关闭 UAC / 管理员运行时 `0x80000003` | 必须运行外层 `BUCT-SmartClass.exe`，由它在创建核心前处理沙箱；不要直接运行 `BUCT-SmartClass-Electron.exe` |
| 报 `Lock file can not be created` 或数据目录拒绝访问 | 查看错误框中的真实路径；换当前用户可写的安装/解压目录，并检查安全软件拦截记录 |
| “未知发布者 / Windows 已保护你的电脑” | 属于 Authenticode 信任问题，不等同于启动崩溃。配置可信证书的 Release 会验证安装包、启动器和核心；未签名版本需核对来源与 SHA-256 |
| 第二次点击后页面异常或出现多个窗口 | 当前版本已修复异步初始化与 `second-instance` 竞态；请使用同一次完整构建的产物 |

绿色版布局为：根目录 `BUCT-SmartClass.exe`（启动器）+ 同目录 `BUCT-SmartClass-Electron.exe`（核心）+ `.buct-green` + `Start-BUCT-SmartClass.cmd`。旧的 `app\` 嵌套说明已废弃。ZIP 内不应预置 `userdata`；升级时保留旧绿色目录中的 `userdata\`。

完整原理、构建验收与证书配置见 **[Windows 启动、发布与签名说明](windows-startup.md)**。不要通过关闭 SmartScreen、安装陌生根证书或全局关闭安全防护来“修复”。

## 0. Clash / 代理导致 DNS 解析失败

### 现象：浏览器/脚本提示无法解析 `buct.smartclass.cn`、点播子域或 `w.buct.edu.cn`，或系统解析到 `198.18.x.x`

CLI 与桌面端 Node 内核均已内置直连 DNS：默认直接询问校园 DNS `202.4.130.101`，回退 `223.5.5.5`、`119.29.29.29`；过滤 Clash/TUN 常用的 `198.18.0.0/15` 伪 IP，并用解析出的真实 IP 建立 HTTPS（保留原 Host/SNI）。同时显式绕过 `HTTP(S)_PROXY/ALL_PROXY` 环境变量。

先运行：

```powershell
.\sc.cmd doctor
.\sc.cmd doctor --json
```

- `直连 DNS 服务器：202.4.130.101...` 且 `✓ buct.smartclass.cn → ... (dns:202.4.130.101)` 表示绕过成功；系统解析若为 198.18.x 会标注“伪 IP，被忽略”，不需要关闭 Clash。
- 若校园 DNS 不可达（校外网络或网络策略限制）：先尝试 `--dns-server 223.5.5.5,119.29.29.29`；仍不可用则使用 WebVPN（见下）。
- 显式指定 DNS：`.\sc.cmd --dns-server 202.4.130.101,223.5.5.5 courses --public`；可用环境变量 `BUCT_DNS_SERVERS` 持久化。
- 排查系统 DNS 行为：`.\sc.cmd --no-direct-dns doctor`（通常不建议日常用；仍保留伪装 IP 过滤与直连无代理）。
- 若提示 `[DNS/网络] 无法直接解析 ...`：检查当前网络是否能访问 UDP/TCP 53 到校园 DNS，企业防火墙/校园认证未登录时也可能阻断；切换到手机热点/校内网络排查。

### 校外访问：WebVPN 透传

CLI 支持通过 `w.buct.edu.cn` 访问智慧课堂 API 与视频点播，需要用户本人完成一次统一身份认证：

```powershell
.\sc.cmd webvpn login
# 或导入浏览器已登录 WebVPN 的 Cookie 中 wengine_vpn_ticket*= 条目：
.\sc.cmd webvpn login --cookie "wengine_vpn_ticketw_buct_edu_cn=..."

.\sc.cmd webvpn status
.\sc.cmd --webvpn whoami
.\sc.cmd --webvpn courses --search "概率论" --limit 10
.\sc.cmd --webvpn download 1 --track VGA
```

- 学号/密码通过 `getpass` 交互输入，不保存；按学校要求可能触发短信二次认证，同样不回显。**不要把密码或短信验证码发到 Issue/聊天。**
- `--webvpn` 是全局参数，必须放在子命令前；它会同时重写 API、点播 HEAD 与 MP4 下载 URL（含 `:8010`）。
- 已有有效智慧课堂 session 通常会直接复用（只需多一步 WebVPN 认证）。若站点 session 过期，执行 `.\sc.cmd --webvpn login` 重新扫码。
- `webvpn status` 提示 `expired`：ticket 过期且 SSO 无法静默续签，重新运行 `webvpn login`；`missing`：尚未认证；`offline`：当前无法验证/续签（网络问题）。
- `webvpn logout` 仅清除 `.smartclass\webvpn.json` 的 ticket，不删除智慧课堂登录会话。

桌面端同样支持完整 WebVPN：

1. 点击顶部 **WebVPN**（或登录页底部“校外访问 · 配置 WebVPN 透传”）。
2. 在弹窗中选择 **统一身份认证** 输入学号/密码，按提示完成短信验证码；或选择 **导入浏览器 Ticket** 粘贴 `wengine_vpn_ticket*` Cookie 条目。
3. 认证成功后自动启用透传，顶部入口显示“WebVPN 已启用”；扫码登录、列表、解析、下载都会走 `w.buct.edu.cn`。
4. 弹窗内可“检查 ticket 状态”、切换透传开关、更新凭据或退出 WebVPN。凭据由 Electron `safeStorage`（Windows DPAPI / macOS Keychain）加密保存在桌面端 `userData/data/webvpn.bin`，不写日志。安全存储不可用时拒绝保存（不再写明文），需要先解锁系统安全存储。
5. 若状态显示 `expired` 或任务提示 `WEBVPN_AUTH_REQUIRED`：打开 WebVPN 弹窗点“更新凭据”重新认证；认证成功后，因此失败的下载任务会自动继续。若状态 `offline`，先检查 WebVPN/校园网络连通性，已保存凭据不会被删除。

> 桌面端与 CLI 的 WebVPN 凭据相互独立：CLI 认证不会自动写入桌面端 `webvpn.bin`，反之亦然。桌面端认证密码不会保存；如令牌/密码疑似泄露，请在弹窗点击“退出 WebVPN”并修改学校统一身份认证密码。

### WebVPN 下扫码并确认后重新回到“等待扫码”

手机智慧课堂的扫码页只识别 `test1.smartclass.cn:4430` 直连地址，不能把二维码改成 `w.buct.edu.cn` 包装地址。0.4.1 将手机扫码与后续校园 API 通道分离：二维码内容、创建和状态轮询保持直连，登录成功后的课程、解析和下载继续走 WebVPN。

- 在 WebVPN 已启用时点击“刷新二维码”，只扫描最新二维码，并在手机端确认；不要混用其它窗口或此前保存的旧二维码。
- 如果页面仍无变化，只记录“等待扫码 / 已扫码，请在手机上确认 / 登录已过期”等状态文字排障，不要分享二维码、GUID、Cookie 或 ticket。
- 登录后若课程接口持续提示“验证不通过”，0.4.1 已在 WebVPN 模式改用本机时间生成 CSRF，避免回源站点的偏差 `Date` 造成错误；升级后重新点击“刷新”即可，不需要重新扫码。

### 短信验证时提示 `socket hang up` / WebVPN 门户连接失败

短信已经成功发送，说明统一身份认证站点与短信接口可用；该错误通常发生在验证后跳转 `w.buct.edu.cn` 换取 WebVPN ticket 的阶段，不表示验证码错误。

- 0.4.1 会保留本次短信认证会话。门户连接恢复后直接点击“验证并启用 WebVPN”重试即可，**不需要重新输入学号密码，也不要反复获取验证码**。
- 先在浏览器打开学校官方入口 <https://w.buct.edu.cn/>。如果浏览器同样出现空响应、连接重置或无法访问，说明门户或当前网络路径暂时不可用，应用无法在本地绕过；等待服务恢复或切换网络后重试。
- 不要向 Issue 或聊天发送短信验证码、学号、Cookie 或 ticket；排障只需要脱敏后的错误文字和官方入口是否可访问的结果。

## 1. 桌面端启动问题

### 程序没有界面 / 终端报 `Cannot read properties of undefined (reading 'isPackaged')`

这是 Electron 被当作纯 Node 运行的典型症状。常见于从 Electron-based IDE 或 DSH 终端直接执行 `electron` 时继承了 `ELECTRON_RUN_AS_NODE=1`。

处理：

```powershell
# 方法一：用仓库封装，它会自动清除该变量
.\sc-gui.cmd

# 方法二：手动清除后运行开发版
$env:ELECTRON_RUN_AS_NODE = $null
cd desktop
npm start
```

当前 portable 和绿色版都应通过外层 `BUCT-SmartClass.exe` 启动，启动器会清除该变量；直接运行内部 Electron 核心不在此保证范围内。

### Windows 提示“Windows 已保护你的电脑 / 未知发布者”

配置可信 `WINDOWS_CERTIFICATE_PFX_BASE64` / `WINDOWS_CERTIFICATE_PASSWORD` 后，Release 会用 SHA-256 + RFC 3161 时间戳签名并验证 portable EXE、启动器、Electron 核心、绿色副本和媒体工具。没有证书时仍可能显示“未知发布者”，Release 会标为未签名预发布。请确认来源并核对 `.sha256`；不要安装自签根证书或关闭 SmartScreen。配置与验签范围见 [Windows 专项说明](windows-startup.md)。

### macOS 提示“无法打开，因为来自身份不明的开发者 / 无法验证开发者”

v0.5.0 的 macOS arm64 包默认仍为 **ad-hoc 签名、未公证**（除非维护者本地配置 Developer ID/公证），Gatekeeper 可能拦截。macOS 不再由 GitHub CI/CD 构建，请确认 DMG/ZIP 来自维护者本地正式构建，并核对本地生成的 `BUCT-SmartClass-0.5.0-macOS-SHA256SUMS.txt`：

- **macOS 13 / 14**：在“应用程序”或 DMG 中右键点击 `BUCT SmartClass` →“打开”→ 在弹窗中再次点击“打开”。
- **macOS 15 及以上**：双击打开被拦截后，进入“系统设置 → 隐私与安全性”，在“已阻止打开”处点击“仍要打开”。

不要关闭 Gatekeeper 全局保护；如仍被拒绝，确认系统为 macOS 13+ 且芯片为 Apple Silicon（arm64）。

### macOS 提示“系统安全存储不可用”或凭据无法保存

登录或导入 ticket 时若 Electron `isEncryptionAvailable()` 为 false，程序会失败关闭并提示“系统安全存储不可用，无法安全保存登录凭据。请解锁系统安全存储后重试。”，不会写入 `plain:` Base64。处理：解锁登录钥匙串（Keychain Access）或确认系统钥匙串可用后重试；旧版本留下的 `plain:`/未标记明文凭据会被忽略，需要重新登录或重新导入 ticket。

### 首次启动等待较久或看起来没反应

当前 portable 每次启动需要把完整运行时解包到 TEMP 的独立目录，绿色版则直接从解压目录运行；首次初始化数据库可能需要几秒，但有 30 秒初始化超时。如果 portable 报 `Error writing temporary file` 或 TEMP 无法执行，应改用绿色 ZIP。若当前版本无窗口，记录启动器错误框中的路径/退出码，并检查 `userData/data/startup-error.log`（命令行导入会话失败时生成）。重复启动应聚焦已有窗口，不能通过同时运行两个核心排查。macOS 无法启动时，查看“控制台”日志并用 `codesign --verify --verbose=2 "/Applications/BUCT SmartClass.app"` 检查应用完整性。

### 报错包含 `(electron) 'safeStorage.*' is deprecated`

Electron 45 的同步 safeStorage API 弃用提示，仅开发控制台可见，不影响 Windows DPAPI / macOS Keychain 加密读写与功能。后续版本会迁移到异步 API。

### 同时打开多个实例没有新窗口

应用启用单实例锁；第二次启动会激活已有窗口，若窗口已被关闭（macOS `Cmd+W` 或 Windows 关闭按钮）会重建窗口。请查看任务栏/Dock 或已有的“BUCT 智慧课堂录播下载器”窗口。

## 2. 登录与二维码

### 二维码显示“等待扫码”但手机扫不出来

- 点击“刷新二维码”或等待过期自动刷新。
- 确认手机端登录的是有权限的 BUCT 智慧课堂账号。
- 关闭系统代理/切换网络后重试；确认系统时间准确（CSRF/会话对时间敏感）。
- 扫码后必须在手机上点“确认”；仅扫描不会登录。

### 提示“登录已过期 / 会话无效，请重新扫码登录”

站点登录态约 1 小时失效。点击“刷新二维码”或账号卡片切换按钮扫码；成功后：

- 在课程库：点击“刷新”。
- 在下载管理：失败任务会显示“继续 / 重新登录”，重新登录后点击“继续”即可续传。

### 点“导入会话”后提示“导入的会话已失效”

CLI 的 `.smartclass/session.json` 过期或不是本账号的当前会话。先在 CLI 中执行 `.\sc.cmd login`（或 `uv run --frozen buct-smartclass login`），再在桌面端重新导入；或直接使用桌面端扫码。若 CLI 是通过 wheel 安装运行的，会话位于对应用户数据目录而非仓库 `.smartclass/`。

### 为什么桌面端和 CLI 不能共用登录？

安全边界：桌面端用系统安全存储（Windows DPAPI / macOS Keychain）加密保存，CLI 用简洁的 `.smartclass/session.json`。可单向从 CLI 导入到桌面端，但两边独立维护会话；这避免 Electron 直接读取明文文件。若导入后 CLI 退出登录，桌面端已保存的会话仍可继续使用直到过期。

## 3. 课程列表与详情

### 登录成功但课程列表是空的（0 条）或提示“没有找到课程”

- 先在智慧课堂网页确认该账号能看到相关录播。
- 当前默认接口是 `GetMyVideoList`（学生/教师账号的“录播课堂”）。`GetLoginVisibleVideos` 在某些账号返回 0 条，所以桌面端与 CLI 默认不用它。
- 点顶部“刷新”；若刚换账号，重新登录后再刷新。
- 如果浏览器里能看到课程但这里看不到，可能是学校调整了列表接口或账号权限；请提交 Issue（附脱敏截图与版本号）。

### 详情面板一直“正在解析可用轨道…”

可能网络慢或点播节点证书/连接失败。等待几秒；若失败会显示“暂时无法解析这条录播 / 重新解析”。检查网络后重试。`inspect` 仅发 HEAD 探测大小，不会下载视频。

### 预计大小是“— / 约数”或与最终文件略不同

部分点播服务器不允许 HEAD 或未返回 `Content-Length`，此时大小以下载开始后的 GET 响应为准。合并后的 MP4 因容器封装/索引可能略大或略小，属正常现象。

## 4. 下载与合并

### 提示“该录播启用了播放密码”/“没有可下载的本地视频分段”

- 启用播放密码/答题限制的录播：当前未实现密码/答题流程，工具会明确报错，不会绕过。
- 纯云端点播（`CloudVod`，无 `VideoSegmentInfo` 本地 MP4）或仅 `DownFileUrl` 单文件资源：尚未适配，请更换录播或等待站点转码完成。
- 视频仍在转码（`IsProcessSuccess=false`）：稍后刷新课程再试。

### 网络中断 / 应用被关闭后如何继续？

- 未完成的文件保留为 `*.part`；打开应用，下载管理里任务会显示“已暂停”，点击“继续”即可从已有字节发送 Range 续传。
- 多个文件的下载任务：之前已完整的段/文件会保留；继续时因文件大小匹配会直接复用，不重复下载。
- **不要手工编辑 `.part` 或把 `.part` 改名成 `.mp4`**，否则会得到损坏文件。
- 如果 `.part` 大小已等于远端大小但任务仍显示失败，重试通常会完成重命名。

### 提示“下载失败：HTTP 403 / 下载链接已失效”

签名链接有时效。点击“继续”会重新获取详情与最新链接；不要复制旧链接到别处重试。

### 提示“ffmpeg 合并失败”/“找不到 ffmpeg”/“多段合并与时长校验不可用”

- 确认使用的是官方桌面包：macOS arm64 应包含 `Contents/Resources/media-tools/ffmpeg` 与 `ffprobe`（9.1）；Windows 绿色 ZIP 内置 FFmpeg 6.1.1 与 FFprobe。源码开发请分别使用 `npm run dist:mac` 或 `npm run dist` 构建。
- CLI 则需要 PATH 中有 `ffmpeg`/`ffprobe`（`BUCT_FFMPEG_PATH`/`BUCT_FFPROBE_PATH` 仅对桌面端生效）。
- 分段文件仍在 `parts/`，不会丢失；可点击“继续”重试，或查看任务错误/本地日志中的 FFmpeg 信息。
- 某些录播各段流参数不完全一致，CLI 可尝试 `--reencode`。桌面端当前合并使用无损 `-c copy`，失败时保留分段；可先保留分段并用 FFmpeg 手动处理，或在桌面端重新下载。

### 合并后时长偏差警告

桌面端将成片时长与分段总时长对比，偏差超过 `max(10 秒, 3%)` 会在任务卡片显示警告并保留 `parts/`。此时不要当成功删除分段：检查成片最后几秒是否完整，或重新下载该录播。

### 全部机位模式为什么没有单个 MP4？

`all` 模式的目的是保留每个机位/录屏的原始文件，不进行自动合并；文件都在任务工作目录的 `parts/` 下。若需要单文件，请选择“主画面”或“课件录屏优先”。

### “移除记录”后文件还在吗？

在。移除仅删除任务记录，不删除已下载的 MP4、`.part` 或 `parts/` 目录。需要释放空间请点“打开文件夹”后手动删除。

### 下载目录不可写 / 提示“无法创建或访问下载目录”

应用启动、bootstrap 和读取设置时不会创建下载目录；只有在加入下载、打开目录或更改目录时才验证。若目录不可写（`EACCES`/`EPERM` 等），界面显示“无法创建或访问下载目录“<目录>”：<原因>。请在下载管理中更改保存位置。”。请在“下载管理”选择当前用户可写的目录；macOS 还需在“系统设置 → 隐私与安全性 → 文件与文件夹”中允许应用访问对应位置。

### 下载进度显示 100% 后还在“合并中”

说明正在执行 FFmpeg 合并与时长校验。大文件/慢磁盘可能需要几十秒；不要关闭应用。只有状态变成“已完成”且卡片显示时长/大小才是真正完成。

## 5. CLI 与 Agent Skill

### `python` 找不到或运行 `sc.cmd` / `./sc` 报错

`sc.cmd` 优先使用本机 DSH 运行时，否则要求 PATH 有 `python`（3.10+）。可通过 `where python` 检查；或直接指定完整 Python 路径运行 `smartclass.py`。

macOS / Linux 的 `./sc` 优先顺序为 `BUCT_SMARTCLASS_PYTHON` > `uv`（存在 `uv` 与 `pyproject.toml`）> `python3`/`python`。若系统 Python 过旧，执行 `uv sync --locked` 后重试；或设置 `BUCT_SMARTCLASS_PYTHON` 指向 3.10+ 解释器。低于 3.10 会打印 `Python 3.10+ is required...` 并退出 1。Windows `sc.cmd` 行为不变。

### 登录 `sc.cmd login` 一直等待或超时

- 终端保持运行，把 `.smartclass/login_qr.png` 给用户扫码；二维码约 70–80 秒刷新，已扫码等待确认时不会换码。
- 加 `--timeout 600` 延长等待；或在 Agent 场景用 `skills/buct-smartclass/scripts/start-login.ps1` 后台启动并轮询日志。
- 若二维码打开但手机提示无效，等待自动刷新或用 `--refresh 60` 缩短刷新；检查系统时间。

### `sc.cmd courses` 序号下载到了别的课？

`inspect 1`/`download 1` 依赖 `.smartclass/courses.json` 的**最近一次**列表。使用 `--search` 或 `--limit` 会改变缓存，序号随之变化。稳妥做法：直接用 `NewID` 或播放页 URL；或每次先 `courses` 再操作。

### Agent 无法定位仓库 / Skill 脚本报 `Cannot locate ... repository root`

- 在仓库根目录执行，或 `scripts/install-skill.ps1` 重新安装以刷新 `project-root.txt`。
- 设置 `BUCT_SMARTCLASS_HOME=<仓库根>`，或给脚本传 `-ProjectRoot`。
- 仓库移动后复制安装的 pointer 会过期，重跑安装器即可；联接模式重跑安装器更新目标。

### 校验脚本 `verify-download.ps1` 退出码 2

表示有残留 `.part`/`.merging` 或缺少完整成片。查看脚本输出的残留文件与 ffprobe 时长；确认下载任务真正完成后重新校验。不要把它当作成功。

## 5.5 播放器、缓存与 AI 摘要

| 现象 | 排查与处理 |
|---|---|
| 播放器页没有本地视频 | 本地媒体库只列出已下载/已缓存内容；未缓存课程可直接在“课程库详情”或“课程聚合详情”点击“直接播放”在线起播，无需先缓存 |
| 视频一直“正在缓冲”或在线播放中断 | 检查校园网/WebVPN；点击错误遮罩的“重试”，程序会刷新一次签名 URL；仍失败可在播放页点击“缓存本节”或返回媒体库改用已缓存文件 |
| 缓存无法移除 | 正在下载/合并的任务需先暂停；点击播放页“移除缓存”只删 `media-cache` 内的副本，不会删除普通下载文件 |
| 播放进度没有保留 | 确认使用的是同一系统用户与 `--data-dir`；进度保存在 `userData/data/content.db`，每约 4 秒与暂停/离开时写入 |
| Magpie 模型加载成功但摘要生成失败 | 在 AI 设置中分别测试文本和视觉模型；纯文本模型不能接收关键帧，请关闭视觉或换支持图片的模型。非本机地址必须使用 HTTPS |
| 提示“本地 SenseVoice 模型尚未安装” | 在 AI 设置中下载 SenseVoice Small 和 Silero VAD；下载支持断点续传和 SHA-256 校验。磁盘不足或网络失败后可继续，无需重复下载已完成文件 |
| 摘要缺少口头讲解 | 检查 ASR 是否已启用；本地选 SenseVoice，云端选 DeepSeek，若既要准确术语又要逐句回跳可选 `deepseek-aligned`。不要只依赖固定间隔画面 |
| 切换 ASR/模型后摘要没有变化 | 当前开发版会把模型与 prompt 配置纳入缓存指纹，请确认设置已保存；旧缓存缺少配置指纹时会自动重建，也可用“重新生成”强制刷新 |
| 标签/收藏与聚合数量不一致 | 返回页面或点击“刷新”；收藏与课程标签由主进程实时汇总，普通下载与缓存完成也会刷新媒体库 |

## 6. 隐私与数据清理

### 我的姓名/学号会发送到哪里？

账号信息只在请求 `buct.smartclass.cn` 时附带 Cookie；不会发送到第三方统计/广告服务。桌面端不包含遥测或崩溃上报。公开仓库/Release 仅包含程序与示例文档。

### 如何彻底清理本机数据？

| 位置 | 清理影响 |
|---|---|
| Windows `%USERPROFILE%\Downloads\BUCT智慧课堂录播`；macOS `~/Downloads/BUCT智慧课堂录播`（或自定义目录） | 删除已下载视频、`.part`、分段 |
| Electron `userData/data/session.bin` | 桌面端退出登录 |
| Electron `userData/data/webvpn.bin` | WebVPN 弹窗“退出 WebVPN”（仅清理 WebVPN，不影响智慧课堂登录） |
| Electron `userData/data/favorites.json` | 清空收藏 |
| Electron `userData/data/downloads.json` | 清空下载任务记录（不删文件） |
| Electron `userData/data/media-library.json`、`cache-tasks.json`、`media-cache/` | 清空播放进度、标签、媒体库索引与播放缓存（不删普通下载文件） |
| Electron `userData/data/summaries.json`、`summary-settings.json`、`summary-key*.bin` | 清空 AI 摘要缓存、模型设置与加密 API Key；`models/` 则单独控制本地 ASR 模型，删除后需要重新下载 |
| 仓库 `.smartclass/` | 清除 CLI 会话、二维码与列表缓存 |
| `%USERPROFILE%\.agents\skills\buct-smartclass` | 卸载 Agent Skill |

Windows portable 的 `userData` 由 Electron 管理，通常位于 `%APPDATA%` 下，与 `%TEMP%` 解包目录分离；绿色版位于同目录 `userdata`；macOS 位于 `~/Library/Application Support/BUCT SmartClass`。portable 的 `%TEMP%` 运行时由应用退出时清理，用户笔记、标签、进度、转写和下载文件不放在该临时目录。CLI 通过 wheel 安装时，数据位于平台用户数据目录（Windows `%LOCALAPPDATA%\BUCTSmartClass`、macOS `~/Library/Application Support/BUCTSmartClass`、Linux `$XDG_DATA_HOME/BUCTSmartClass` 或 `~/.local/share/BUCTSmartClass`）。

### 提交 Issue 前需要附什么？

- 操作系统与芯片（macOS arm64 / Windows x64）、应用版本（v0.5.0）、发行形态（setup / 绿色 ZIP / 旧 portable）与使用入口（桌面端 / CLI / Skill）。
- 复现步骤、预期与实际结果、错误文字。
- **必须打码**：姓名、学号、账号 ID、课程链接中的私有参数、Cookie、WebVPN ticket、密码、短信验证码、二维码、任何 `session.json` / `webvpn.json` / `webvpn.bin` 内容、真实课堂截图。

仍然无法解决？请到 [GitHub Issues](https://github.com/JackWPP/buct-smartclass/issues) 搜索或新建（先阅读 [贡献指南](../CONTRIBUTING.md)）。安全漏洞请不要公开提交，按 [安全策略](../SECURITY.md) 私下报告。
