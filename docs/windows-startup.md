# Windows 启动、发布与签名说明

[← 返回文档中心](README.md)

当前版本为 **0.6.0**。Windows 同时提供三种发行产物：

1. **NSIS 安装器**（`BUCT-SmartClass-<version>-win-x64-setup.exe`）：常规安装体验，支持自定义安装目录与桌面/开始菜单快捷方式；
2. **单文件 portable EXE**（`BUCT-SmartClass-<version>-portable.exe`）：免安装双击即用（仍需要可写 `%TEMP%`）；
3. **绿色 ZIP**（`BUCT-SmartClass-<version>-win-x64.zip`）：受限环境的回退，完整解压后直接运行并把数据保存在同目录 `userdata/`。

## 1. NSIS 安装器

下载 `BUCT-SmartClass-<version>-win-x64-setup.exe` 与 `SHA256SUMS_v<version>.txt`（或同名 `.sha256`），核对校验值后运行安装向导。

- 非一键安装（`oneClick: false`），允许用户自定义安装目录（`allowToChangeInstallationDirectory: true`）。
- 默认当前用户安装（`perMachine: false`），并在向导中允许按需提权切换（`allowElevation: true`）。
- 自动创建桌面与开始菜单快捷方式，快捷方式名称为 **BUCT SmartClass**，目标指向原生启动器 `BUCT-SmartClass.exe`。
- 卸载时**保留用户数据**（`deleteAppDataOnUninstall: false`）：登录态、笔记、标签、播放进度和 SQLite 数据库（`<userData>/data/content.db`）不会被删除。
- 静默安装到自定义目录时，NSIS 的 `/D=` 必须是最后一个参数且不加引号，例如：

  ```powershell
  .\BUCT-SmartClass-<version>-win-x64-setup.exe /S /D=C:\Custom Path\BUCT SmartClass
  ```

## 2. 双击运行的 portable EXE

下载 `BUCT-SmartClass-<version>-portable.exe` 与校验文件，核对后双击 EXE 即可运行。无需安装或管理员权限，执行级别为 `user`。

单文件不代表完全没有临时文件：

1. NSIS portable 外壳每次启动都会把完整应用解包到当前用户 `%TEMP%` 下的唯一临时目录（通常位于 `$PLUGINSDIR\app`）。在 `electron-builder` 26.18.0 的实现中，`unpackDirName: true` 才会省略 `UNPACK_DIR_NAME` 并生成每次启动唯一的临时目录；设为 `false` 会退化为固定目录名，导致第二实例删除首实例运行中的文件。双实例实际验收是这个配置的硬门槛。
2. 启动器随后拉起解包目录中的 Electron 核心。启动、退出和清理均针对实际运行目录验收。
3. 正常退出时，外壳删除临时解包目录；应用先停止本地 ASR 子进程，再关闭媒体服务与 SQLite。
4. 登录态、笔记、标签、播放进度、AI 转写/总结与缓存位于 Electron `userData`，不跟随 `%TEMP%` 清理。数据库为 `<userData>/data/content.db`，下载视频仍使用用户选择的目录。

`%TEMP%` 必须有足够空间，并允许当前用户写入和执行程序。每次启动都要解包，首次启动可能稍慢。受限环境（如禁止执行 `%TEMP%`）可使用安装器或下节绿色 ZIP，不要直接运行 portable 临时目录里的内部核心。

## 3. 绿色 ZIP 回退

下载 `BUCT-SmartClass-<version>-win-x64.zip` 与校验文件，完整解压到当前用户可写目录，双击根目录 **`BUCT-SmartClass.exe`**。不要在 ZIP 预览窗口内运行，也不要双击 `BUCT-SmartClass-Electron.exe`。

```text
BUCT-SmartClass-<version>-win-x64/
├─ BUCT-SmartClass.exe             # 对外入口：原生启动器
├─ BUCT-SmartClass-Electron.exe    # 内部 Electron 核心
├─ Start-BUCT-SmartClass.cmd       # 备用启动脚本（清除 ELECTRON_RUN_AS_NODE，兼容空格/中文路径）
├─ .buct-green                     # 启用同目录 userdata
├─ resources/
│  ├─ app.asar
│  ├─ app.asar.unpacked/           # 媒体工具、ASR worker 与原生依赖
│  ├─ LICENSE
│  ├─ THIRD_PARTY_NOTICES.md
│  └─ licenses/
├─ *.dll / *.pak / locales/
└─ userdata/                       # 首次启动后生成，不会预先打入 ZIP
```

绿色版把用户数据放在同目录 `userdata/`（若显式传入 `--data-dir`，启动器会尊重用户参数而不强制覆盖）。升级前关闭应用并备份该目录；不要把新版直接覆盖到正在使用的工作区。安装版与 portable 使用独立的 Electron `userData`，已有绿色版用户需要迁移数据时应先备份，不要同时让两个版本写同一个数据库。

`Start-BUCT-SmartClass.cmd` 默认保留原生启动器的沙箱决策逻辑；仅在排障时显式设置 `BUCT_FORCE_NO_SANDBOX=1` 才会附加 `--no-sandbox`。

## 4. 原生启动器

三种发布形态都经过同一个 `BUCT-SmartClass.exe` 原生启动器：

- 清除继承的 `ELECTRON_RUN_AS_NODE`，避免 Electron 退化为 Node。
- 高完整性令牌或关闭 UAC 时，在创建核心进程前附加 `--no-sandbox`；其他环境优先保留 Chromium 沙箱，并对启动阶段的同类崩溃重试一次。
- 正确检查 token SID 子权限数量，避免异常令牌下越界访问。
- 设置明确的工作目录并正确转义中文、空格和参数；绿色模式下不覆盖用户显式传入的 `--data-dir`。
- 绿色版预先创建 `userdata`，权限错误会显示真实路径。
- 仅在同目录实际存在 `Start-BUCT-SmartClass.cmd` 时才在错误弹窗中提示该备用脚本。
- 核心启动失败显示非零退出码；核心与启动器共存亡，避免残留进程占用文件。

渲染层保持 `contextIsolation: true`、`nodeIntegration: false` 和严格 CSP。`--no-sandbox` 只用于已证实不兼容的浏览器进程环境。

## 5. 构建与验收

```powershell
cd desktop
npm ci
npm test

# 同时生成 NSIS 安装器、portable EXE 与绿色 ZIP，并执行全部验收
cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall
```

主要发行产物与校验文件：

```text
release/BUCT-SmartClass-<version>-win-x64-setup.exe
release/BUCT-SmartClass-<version>-win-x64-setup.exe.sha256
release/BUCT-SmartClass-<version>-portable.exe
release/BUCT-SmartClass-<version>-portable.exe.sha256
release/BUCT-SmartClass-<version>-win-x64.zip
release/BUCT-SmartClass-<version>-win-x64.zip.sha256
release/SHA256SUMS_v<version>.txt
```

其中 `SHA256SUMS_v<version>.txt` 统一汇总上述三种 Windows 产物，以及 `release/` 中同时存在的 Python wheel/sdist。

npm 脚本：

- `npm run build:ui`：构建 `course-library` 界面（若存在 `desktop/course-library/node_modules`，`build-windows-release.ps1` 会自动调用；可用 `-SkipUiBuild` 跳过）。
- `npm run dist:win:installer`：仅构建 NSIS 安装器。
- `npm run dist:win:portable`：仅构建 portable EXE。
- `npm run dist:win:zip`：仅构建绿色 ZIP。
- `npm run dist:win`：一次构建三者。
- `npm run release:win`：执行完整构建、验收、Authenticode 检查与校验和生成。

`build-windows-release.ps1` 常用开关：

- `-SkipInstall` / `-SkipTests` / `-SkipUiBuild`
- `-SkipInstallerTest` / `-SkipPortableTest` / `-SkipStartupTest`（仅用于本地诊断，跳过的项目不能作为发布验收通过）
- `-RequireSignature`：要求安装器、portable、启动器、核心、绿色副本、FFmpeg/FFprobe 及 `sherpa-onnx-win-x64` 原生 `.node`/`.dll` 全部通过 Authenticode 验证
- `-GenerateDevCert`：**仅用于本地签名流水线测试**。未设置 `CSC_LINK` 时临时生成不受公众信任的自签名代码签名证书并在脚本结束时清理；严禁用于公开发布

### 结构与媒体工具

`scripts/verify-windows-package.mjs` 检查 ASAR 体积、版本一致性（与 `desktop/package.json` 匹配）和布局，拒绝嵌套 Electron、开发依赖、其他平台的 FFprobe/sherpa-onnx，以及以下文件的缺失：

- 主入口与 React 课程库产物（`/renderer/course-library/{index.html,app.js,ink.css,favicon.svg}`）；
- TinyASR 两个 WASM、官方 `worker.js` / `threads.js` / `helper.js`、本地 sidecar/worker 和 `source.json`；
- SenseVoice 的 `sherpa-onnx-node`（`package.json`、`index.js`）与 `sherpa-onnx-win-x64` 原生模块与运行库；
- SQLite worker、FFmpeg 与 FFprobe；
- `resources/LICENSE`、`resources/THIRD_PARTY_NOTICES.md` 与非空的 `resources/licenses/` 目录。

### 安装器验收

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-windows-installer.ps1 `
  -InstallerPath release/BUCT-SmartClass-<version>-win-x64-setup.exe `
  -WorkDir desktop/build/windows-installer-verify `
  -InstallDir "desktop/build/windows-installer-verify/安装 目录" `
  -ReceiptPath release/windows-installer-<version>.json
```

覆盖自定义中文/空格路径静默安装、HKCU/HKLM 卸载注册信息、桌面与开始菜单快捷方式目标、包结构、启动检查、静默卸载后移除安装目录/注册项/快捷方式，以及保留 `userData`。

### portable 实际功能验收

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-windows-portable.ps1 `
  -ExePath release/BUCT-SmartClass-<version>-portable.exe `
  -DataDir desktop/build/windows-portable-verify/data `
  -VideoPath <合成视频.mp4> `
  -OutputDir desktop/build/windows-portable-verify/out `
  -ReceiptPath release/windows-portable-<version>.json
```

验收从**最终 EXE** 开始，动态记录实际 `%TEMP%` 解包目录（不硬编码路径），覆盖注入 `ELECTRON_RUN_AS_NODE=1`、初始化期与稳定运行期双实例、真实播放/seek/全屏/截图/SQLite 持久化、正常退出与 TEMP 清理。

### 两种本地 ASR 的真实短音频验收

仅在显式提供以下环境变量并给验收脚本加 `-RequireAsr` 时执行，不读取或输出 API Key 和识别原文：

```text
BUCT_ASR_TEST_AUDIO             真实 WAV，绝对路径、不超过 20 MiB
BUCT_SENSEVOICE_MODEL_DIR       sensevoice-small-int8 模型目录
BUCT_SILERO_VAD_PATH            SenseVoice 配套 silero_vad.onnx
BUCT_TINYASR_MODEL_DIR          tinyasr-zh 模型目录
BUCT_TINYASR_VAD_PATH           TinyASR 配套 silero_vad.onnx
```

### 绿色 ZIP 验收

`verify-windows-startup.ps1` 验证启动器、初始化竞态、单窗口、renderer bootstrap 和正常退出。构建脚本还会使用 `$env:ELECTRON_BUILDER_CACHE` 或 `%LOCALAPPDATA%\electron-builder\Cache` 中的 `7za.exe` 重新打包，再解压到中文/空格路径启动验收，并确认 ZIP 不包含 `userdata`。

## 6. 代码签名、CI 与 SmartScreen 现实方案

构建配置使用 SHA-256 与 RFC 3161 时间戳（`http://timestamp.digicert.com`）。仓库通过 `.github/workflows/ci.yml` 执行跨平台 CI 门禁，通过 `.github/workflows/release.yml` 执行正式构建、验收与发布（详见 [releasing.md](releasing.md)）。

对于开源 Electron 桌面应用，成熟的代码签名与供应链信任路径主要有以下三条：

1. **SignPath Foundation（开源免费签名）**：符合条件的开源仓库可申请 SignPath Foundation 的免费代码签名计划，由受控审批流程为正式发行二进制签名，避免私钥落入仓库或 CI 环境变量。
2. **Azure Artifact Signing（原 Trusted Signing）**：微软云端托管签名服务，无需维护物理硬件令牌，按月订阅，适合持续发布并可逐步积累 SmartScreen 信誉。在 `release.yml` 中配置 `AZURE_TENANT_ID`、`AZURE_CLIENT_ID`、`AZURE_CLIENT_SECRET`、`AZURE_SIGNING_ENDPOINT`、`AZURE_SIGNING_ACCOUNT` 与 `AZURE_CERT_PROFILE` 后自动启用。
3. **传统 OV / EV 代码签名证书（PFX / HSM）**：通过 CA 颁发的证书，经 `CSC_LINK` / `CSC_KEY_PASSWORD`（或 `WINDOWS_CERTIFICATE_PFX_BASE64` / `WINDOWS_CERTIFICATE_PASSWORD`）注入，流水线会自动向 `build-windows-release.ps1` 传入 `-RequireSignature` 并校验 Authenticode。

在尚未配置上述可信证书期间：

- **GitHub Artifact Build Provenance Attestations**：`release.yml` 会在 `publish` 作业尝试生成构建来源证明（`actions/attest-build-provenance@v2`），即使安装包尚未签名，用户仍可通过 `gh attestation verify <file> --owner JackWPP` 核验其确由本仓库官方工作流构建。
- **未签名预发布 + `SHA256SUMS_v<version>.txt`**：未配置可信证书时，Release 会自动标为**未签名预发布**（不覆盖 Latest），并提供统一 SHA-256 校验文件。SmartScreen 可能提示“未知发布者”；自签证书（包括 `-GenerateDevCert` 生成的临时证书）**不会**让公众 Windows 自动信任，项目也不要求用户关闭 SmartScreen、安全软件或 UAC。

## 7. 故障分类

| 现象 | 处理 |
|---|---|
| `Error writing temporary file` | portable 外壳无法写入或执行 `%TEMP%`；检查空间和系统策略，改用 NSIS 安装器或完整解压的绿色 ZIP |
| 双击后窗口迟迟不出现 | portable 首次解包需要时间；若出现错误，保留错误文本与对应验收回执，不要混用旧核心 |
| `Lock file can not be created` / 数据目录拒绝访问 | 检查实际数据目录权限与安全软件拦截记录，或换用全新隔离工作区 |
| 直接运行内部核心出现 `0x80000003` | 使用外层 `BUCT-SmartClass.exe`，不要直接运行 `BUCT-SmartClass-Electron.exe` |
| “Windows 已保护你的电脑 / 未知发布者” | 未配置可信证书或信誉尚未建立；核对来源与 `SHA256SUMS_v<version>.txt` |
| 从 IDE 启动后变成纯 Node | 清除 `ELECTRON_RUN_AS_NODE`，使用原生启动器、`Start-BUCT-SmartClass.cmd` 或 `sc-gui.cmd` |
| 第二次点击没有反应 | 新版本会记录初始化期的唤起请求；成品验收同时覆盖初始化期与稳定运行期的第二次启动 |
| 本地 ASR 提示缺少 worker / 原生模块 | 重新构建完整包，检查 `app.asar.unpacked`，不要只复制 EXE 内的某个入口文件 |

## 8. 多平台边界

Windows 10/11 x64 是本轮重点验收平台。仓库已启用 GitHub Actions CI（`.github/workflows/ci.yml`）与跨平台发布流水线（`.github/workflows/release.yml`），覆盖 Windows x64、macOS arm64 与 Python CLI 包的自动化构建和发布（详见 [releasing.md](releasing.md)）。macOS 13+ Apple Silicon 仍可在本地构建、签名、公证和验收。CLI 可在 macOS/Linux/WSL 使用，但不因此承诺桌面端支持 Linux。
