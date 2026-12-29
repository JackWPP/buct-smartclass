# Windows 启动、发布与签名说明

[← 返回文档中心](README.md)

本文是当前源码的 Windows 启动链路基准。旧文档中“根启动器 + `app\BUCT-SmartClass.exe`”的布局已废弃；新版本使用下述平铺布局。

## 1. 支持的两种入口

### 推荐：NSIS 安装包

下载 `BUCT-SmartClass-<version>-win-x64-setup.exe`，完成安装后从开始菜单或桌面快捷方式启动。

- 按当前用户安装，不要求关闭 UAC，也不要求以管理员身份运行。
- 安装后运行不需要 NSIS 单文件便携壳在每次启动时解压到 `%TEMP%`。
- 程序与工作区分离：登录态、设置、数据库和播放缓存使用 Electron 默认 `userData`（当前为 `%APPDATA%\buct-smartclass-desktop`），默认下载目录为当前用户“下载”下的 `BUCT智慧课堂录播`；不在安装目录创建运行数据。卸载默认不删除用户数据。
- 安装包、卸载包、安装目录中的启动器和 Electron 核心都纳入签名检查（配置证书时）。

### 免安装：绿色 ZIP

1. 下载 `BUCT-SmartClass-<version>-win-x64.zip` 及 `.sha256`。
2. **完整解压**到当前用户可写的目录；不要在 ZIP 预览窗口里直接运行。
3. 双击根目录的 **`BUCT-SmartClass.exe`**。

目录结构固定为：

```text
BUCT-SmartClass-<version>-win-x64/
├─ BUCT-SmartClass.exe             # 对外入口：原生启动器
├─ BUCT-SmartClass-Electron.exe    # 内部 Electron 核心，不要直接双击
├─ Start-BUCT-SmartClass.cmd       # 诊断备用入口
├─ .buct-green                     # 启用同目录 userdata 的标记
├─ resources/
│  ├─ app.asar
│  └─ app.asar.unpacked/
├─ *.dll / *.pak / locales/
└─ userdata/                       # 首次启动后生成，不应预先存在于 ZIP
```

绿色版把登录态、设置、媒体库和缓存写入同目录 `userdata\`。升级时先关闭应用，保留并迁移该目录；不要把新版直接解压到旧目录后覆盖数据库文件。

### 旧式单文件 portable.exe

默认构建和 Release **不再发布** `BUCT-SmartClass-<version>-portable.exe`。只有显式执行以下命令才生成兼容产物：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall -IncludePortable
```

它的 NSIS 外壳必须先把运行时解压到 `%TEMP%`。原生启动器在外壳解压完成后才运行，因此无法修复外壳自身的 `Error writing temporary file`。在 `%TEMP%` 不可写、磁盘不足或安全软件拦截解压的环境中，应使用安装包或绿色 ZIP，而不是继续叠加启动器补丁。

## 2. 为什么需要原生启动器

在关闭 UAC（`EnableLUA=0`）或高完整性管理员令牌下，当前 Electron/Chromium 可能在 JavaScript 执行前以 `0x80000003` 退出。仅在 `main.js` 中调用 `app.commandLine` 太晚，无法可靠处理这个阶段的崩溃。

因此，所有公开 exe 入口统一先经过 `BUCT-SmartClass.exe`：

1. 清除继承的 `ELECTRON_RUN_AS_NODE`；
2. 高完整性令牌或关闭 UAC 时，在创建核心进程前附加 `--no-sandbox`；
3. 其他环境优先保留 Chromium 沙箱，并对启动阶段的同类崩溃重试一次；
4. 设置明确的工作目录，正确转义中文、空格和参数；
5. 绿色版预先创建 `userdata`，失败时显示系统错误；
6. 核心在启动阶段以非零码退出时显示退出码，不再静默假装成功。

`--no-sandbox` 只针对已证实不兼容的浏览器进程环境。渲染层仍保持 `contextIsolation: true`、`nodeIntegration: false` 和严格 CSP。

## 3. 已修复的启动/打包回归

- `build.files` 与 `win.files` 都明确排除 `build/`、`tests/`，并排除开发期 Electron。此前自定义 `electronDist` 被再次打入 ASAR，造成约 375 MB 的嵌套重复运行时，显著增加解压、扫描和启动失败概率；Windows 平台过滤会覆盖全局规则，所以两层都必须有门禁。
- `userData` 在请求单实例锁之前创建并检查可写性；目录错误与“正常第二实例”分流，前者非零退出。
- `second-instance` 在异步 `setup()` 完成前不再提前创建窗口；初始化和 IPC 注册结束后才允许建窗，窗口显示逻辑幂等。
- 内容仓库初始化有 30 秒超时，不会无限持有单实例锁而没有窗口或错误。
- 安装版与绿色版复用同一个启动器文件。绿色标记只改变数据目录，不再额外复制一个未签名编译副本。
- 绿色 ZIP 在专用暂存目录生成；同版本重建不再删除用户可能正在使用的 `release\BUCT-SmartClass-<version>-win-x64\userdata`。

## 4. 构建与实际启动验收

```powershell
cd desktop
npm ci
npm test
cd ..

# 默认：安装包 + 绿色 ZIP + SHA-256 + 结构检查 + 实际启动检查
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall

# 有证书时，任何应签文件未通过 Authenticode 都会使构建失败
$env:CSC_LINK = '<PFX 路径或 Base64>'
$env:CSC_KEY_PASSWORD = '<在本地安全设置，勿写入仓库>'
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall -RequireSignature
Remove-Item Env:CSC_KEY_PASSWORD
```

结构验收可单独运行：

```powershell
node scripts/verify-windows-package.mjs --app-dir release/win-unpacked
node scripts/verify-windows-package.mjs --app-dir desktop/build/windows-green/BUCT-SmartClass-<version>-win-x64 --green
```

实际启动验收不是“文件存在”检查。`scripts/verify-windows-startup.ps1` 会：

1. 故意注入 `ELECTRON_RUN_AS_NODE=1`；
2. 启动最终原生启动器，在首实例刚创建单实例锁、首窗口尚未出现时立即再启动一次；
3. 验证第二实例正常退出、初始化完成后只有一个真实主窗口，并通过仅回环 CDP 执行 `window.smartclass.bootstrap()` 检查 renderer 与 IPC；
4. 关闭主窗口并检查启动器正常退出；
5. 写入可选 JSON 验收回执。

示例：

```powershell
# 解包版：使用隔离数据目录
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-windows-startup.ps1 `
  -AppDir release/win-unpacked `
  -DataDir artifacts/windows-startup-data `
  -CleanupData `
  -ReceiptPath artifacts/windows-startup.json

# 安装版默认系统 userData：仅用于全新测试用户/CI，不传 --data-dir
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-windows-startup.ps1 `
  -AppDir <安装目录> `
  -CleanupData

# 绿色版：在全新暂存目录运行，无额外启动参数，覆盖默认 userdata 行为
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-windows-startup.ps1 `
  -AppDir <全新绿色目录> `
  -CleanupData
```

> `-CleanupData` 只允许用于全新测试目录。脚本拒绝清理非空或不是本次创建的数据目录；不要对真实用户目录使用。安装版无 `-DataDir` 时会检查真实系统 `%APPDATA%\buct-smartclass-desktop`，若已有工作区会拒绝测试；本地隔离验证请显式使用 `-DataDir`，完整默认工作区验收放在干净 CI/测试用户中。

最终安装包另有独立生命周期验收：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-windows-installer.ps1 `
  -InstallerPath release/BUCT-SmartClass-<version>-win-x64-setup.exe `
  -WorkDir artifacts/windows-installer-e2e `
  -ReceiptPath artifacts/windows-installer.json
```

该脚本拒绝在检测到已有 BUCT 安装或同名快捷方式时运行；`WorkDir` 必须不存在。它验证含空格的自定义安装路径、注册路径、桌面与开始菜单快捷方式、安装后真实启动，以及卸载后的安装目录、注册信息和快捷方式清理。绿色 ZIP 另在中文 + 空格的全新路径做启动验收。NSIS 外层可能先返回，脚本会等待内层安装真正完成，最长 5 分钟。安装后的启动不传 `--data-dir`，在干净测试用户中验证默认系统 `userData`；只清理本次新建的工作区，已有默认工作区会拒绝测试。有证书的发布构建追加 `-RequireSignature`，同时验证外层安装包、安装后的启动器/核心和卸载器。

发布 ZIP 前还会检查：不含 `userdata`、锁文件、缓存或测试数据库；ASAR 不超过 64 MiB，且不含嵌套 Electron、构建目录或测试目录。默认构建随后会**从最终 ZIP 重新解压到中文 + 空格路径**，再次执行结构、实际首窗、初始化期第二实例、renderer bootstrap 和正常退出验收，而不是只启动压缩前的暂存目录。

## 5. Authenticode 签名：能与不能解决什么

### 正确的解决方式

使用受 Windows 信任的**代码签名证书**及其私钥，通过 GitHub Actions Secrets 注入：

| Secret | 内容 |
|---|---|
| `WINDOWS_CERTIFICATE_PFX_BASE64` | 含私钥的 PFX/P12 文件 Base64 |
| `WINDOWS_CERTIFICATE_PASSWORD` | PFX 密码 |

可在本机生成待粘贴到 Secret 的 Base64（不要把 PFX 或密码提交到仓库）：

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\secure\codesign.pfx')) | Set-Clipboard
```

GitHub Release 目前只构建 Windows 与 Python，因此签名门禁只判断 `WINDOWS_*` 两项 Secret；macOS 的签名/公证完全由维护者本地处理，不进入仓库 CI。配置 Windows 证书后：

- electron-builder 使用 SHA-256 和 RFC 3161 时间戳签名；
- 验证外层安装包，以及安装生命周期中实际落地的卸载器；
- 验证安装目录的 `BUCT-SmartClass.exe` 与 `BUCT-SmartClass-Electron.exe`，并检查随包 FFmpeg/FFprobe；
- 验证绿色暂存目录中的同名启动器和核心；绿色启动器与安装版哈希一致；
- 任一应签文件为 `NotSigned` 或签名无效时，`-RequireSignature` 使发布失败。

证书应向受信任的 CA 或组织认可的代码签名服务申请。EV 证书/云签名服务能否立即减少 SmartScreen 提示取决于其类型、信任和微软信誉机制，项目不作“所有机器永远没有提示”的承诺。

### 不能作为公共发布方案的方式

- 自签证书：只对明确安装了对应根证书的测试机有效，不会让公众 Windows 自动信任。
- 修改 exe 名称、图标或版本资源：不会形成 Authenticode 信任。
- 只签外层 setup.exe：安装后的核心和绿色启动器仍可能显示未签名，必须全部覆盖。
- 让用户关闭 SmartScreen、安装陌生根证书或关闭安全软件：不属于本项目的修复方案。

没有 Windows 证书时仍可构建和运行，Release 会明确标为“Windows 未签名预发布”。此时 SmartScreen 的“未知发布者”是签名信任问题，不等同于启动器崩溃；核对来源与 SHA-256 后是否继续由用户决定。

## 6. 故障分类

| 现象 | 分类与处理 |
|---|---|
| 直接运行 Electron 核心时 `0x80000003` | 高完整性令牌/UAC 环境的核心启动问题；必须运行外层 `BUCT-SmartClass.exe` |
| `Error writing temporary file` | 旧式 portable 的 NSIS 外壳无法写 `%TEMP%`；换安装包或绿色 ZIP |
| `Lock file can not be created` / 数据目录拒绝访问 | 数据目录权限或安全软件策略；查看错误框中的实际路径，使用可写目录，不要关闭安全防护 |
| 双击后静默退出且没有窗口 | 新版本应显示非零启动错误；重新构建完整产物，不要混用旧 ZIP、新核心和旧启动器 |
| “Windows 已保护你的电脑 / 未知发布者” | 未配置可信证书或信誉尚未建立；属于签名信任提示，见上节 |
| 从 IDE 启动后变成纯 Node / `isPackaged` 错误 | `ELECTRON_RUN_AS_NODE` 污染；统一经原生启动器或 `sc-gui.cmd` |
| 第二次点击没有反应 | 单实例可能正在初始化；新版本会等待首实例完成，再显示唯一主窗口，不会提前创建未初始化页面 |

Agent/CI 启动与普通桌面双击还必须分开判断：某些自动化执行上下文会限制子进程写入 `%TEMP%` 或 `%APPDATA%`。在仓库隔离目录成功只能证明应用链路可运行，不能代替普通 Windows 用户默认数据目录和桌面快捷方式验收。

## 7. 多平台边界

| 平台 | 桌面端 | CLI / Agent Skill | 当前边界 |
|---|---|---|---|
| Windows 10/11 x64 | NSIS 安装包、绿色 ZIP；原生启动器处理高完整性/UAC 环境 | `sc.cmd` / `python smartclass.py` | 本轮重点验收对象；不声称支持 ARM64 或 32 位 |
| macOS 13+ Apple Silicon | 本地 DMG/ZIP，系统 Keychain、菜单/Dock 与独立媒体工具 | `./sc` / `python3 smartclass.py` | 当前仅 arm64；GitHub 不再运行 macOS CI/CD，构包、签名、公证与发行由维护者本地完成 |
| macOS/Linux/WSL CLI | 不要求 Electron | `./sc`，优先项目 uv 环境，回退 Python 3.10+ | 核心网络、下载和续传逻辑跨平台；GUI 不承诺 Linux 发行包 |

Windows 原生启动器只在 Windows 打包命令中编译，macOS 继续走独立 `dist:mac` 与媒体工具获取脚本；平台差异不应渗入课程解析、下载和媒体缓存核心。GitHub CI/Release 构建 Windows 和 Python，macOS 只保留本地手动构建。新增平台时必须先明确工作区、媒体工具、签名和真实启动验收，不能只改产物扩展名。
