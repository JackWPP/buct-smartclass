# Windows 启动、发布与签名说明

[← 返回文档中心](README.md)

当前版本为 **0.6.0**。Windows 主产物是单文件 EXE，绿色 ZIP 是受限环境的回退；不再生成 NSIS 安装器。

## 1. 双击运行的 EXE

下载 `BUCT-SmartClass-<version>-portable.exe` 与同名 `.sha256`，核对后双击 EXE 即可运行。无需安装、管理员权限或卸载流程，普通用户执行级别为 `user`。

单文件不代表完全没有临时文件：

1. NSIS portable 外壳把完整应用解包到当前用户 `%TEMP%` 的唯一 `$PLUGINSDIR/app` 目录。当前 electron-builder 26.18.0 的实现中，`unpackDirName: true` 才会省略 `UNPACK_DIR_NAME` 并使用这个独立目录；`false` 会退化为固定目录名，导致第二实例删除首实例文件。双实例实际验收是这个配置的硬门槛。
2. 启动器随后拉起解包目录中的 Electron 核心。启动、退出和清理均针对这个实际运行目录验收。
3. 正常退出时，外壳删除临时解包目录；应用先停止本地 ASR 子进程，再关闭媒体服务与 SQLite。
4. 登录态、笔记、标签、播放进度、AI 转写/总结与缓存位于 Electron `userData`，不跟随 TEMP 清理。数据库为 `<userData>/data/content.db`，下载视频仍使用用户选择的目录。

TEMP 必须有足够空间，并允许当前用户写入和执行程序。每次启动都要解包，首次启动可能稍慢。受限环境可使用下节绿色 ZIP，不要直接运行 portable 临时目录里的内部核心。

## 2. 绿色 ZIP 回退

下载 `BUCT-SmartClass-<version>-win-x64.zip` 与 `.sha256`，完整解压到当前用户可写目录，双击根目录 **`BUCT-SmartClass.exe`**。不要在 ZIP 预览窗口内运行，也不要双击 `BUCT-SmartClass-Electron.exe`。

```text
BUCT-SmartClass-<version>-win-x64/
├─ BUCT-SmartClass.exe             # 对外入口：原生启动器
├─ BUCT-SmartClass-Electron.exe    # 内部 Electron 核心
├─ Start-BUCT-SmartClass.cmd       # 诊断备用入口
├─ .buct-green                     # 启用同目录 userdata
├─ resources/
│  ├─ app.asar
│  └─ app.asar.unpacked/           # 媒体工具、ASR worker 与原生依赖
├─ *.dll / *.pak / locales/
└─ userdata/                       # 首次启动后生成，不会预先打入 ZIP
```

绿色版把用户数据放在同目录 `userdata/`。升级前关闭应用并备份该目录；不要把新版直接覆盖到正在使用的工作区。portable 使用独立的 Electron `userData`，已有绿色版用户需要迁移数据时应先备份，不要同时让两个版本写同一个数据库。

## 3. 原生启动器

两种发布形态都经过同一个 `BUCT-SmartClass.exe` 原生启动器：

- 清除继承的 `ELECTRON_RUN_AS_NODE`，避免 Electron 退化为 Node。
- 高完整性令牌或关闭 UAC 时，在创建核心进程前附加 `--no-sandbox`；其他环境优先保留 Chromium 沙箱，并对启动阶段的同类崩溃重试一次。
- 设置明确的工作目录并正确转义中文、空格和参数。
- 绿色版预先创建 `userdata`，权限错误会显示真实路径。
- 核心启动失败显示非零退出码；核心与启动器共存亡，避免残留进程占用文件。

渲染层保持 `contextIsolation: true`、`nodeIntegration: false` 和严格 CSP。`--no-sandbox` 只用于已证实不兼容的浏览器进程环境。

## 4. 构建与验收

```powershell
cd desktop
npm ci
npm test

# 同时生成 portable EXE 与绿色 ZIP，再分别验收
cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall
```

主产物：

```text
release/BUCT-SmartClass-<version>-portable.exe
release/BUCT-SmartClass-<version>-portable.exe.sha256
release/BUCT-SmartClass-<version>-win-x64.zip
release/BUCT-SmartClass-<version>-win-x64.zip.sha256
```

`npm run dist:win:portable` 只构建 EXE；`npm run dist:win:zip` 只构建 ZIP；`npm run dist:win` 一次构建两者。`npm run release:win` 还负责依赖、测试、校验和及验收。

### 结构与媒体工具

`scripts/verify-windows-package.mjs` 检查 ASAR 体积和布局，拒绝嵌套 Electron、开发依赖、其他平台的 FFprobe/sherpa-onnx，以及以下文件的缺失：

- TinyASR 两个 WASM、官方 `worker.js` / `threads.js` / `helper.js`、本地 sidecar/worker 和 `source.json`；
- SenseVoice 的 sherpa-onnx 原生模块与运行库；
- SQLite worker、FFmpeg 与 FFprobe。

本地 ASR 模型按需下载，不随 EXE 强制携带。安装包也不能只包含 ASR 入口：Electron `child_process.fork` 不能直接从 ASAR 执行 worker，所以相关 JavaScript、WASM 和原生依赖必须实际存在于 `app.asar.unpacked`。

### portable 实际功能验收

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verify-windows-portable.ps1 `
  -ExePath release/BUCT-SmartClass-<version>-portable.exe `
  -DataDir desktop/build/windows-portable-verify/data `
  -VideoPath <合成视频.mp4> `
  -OutputDir desktop/build/windows-portable-verify/out `
  -ReceiptPath release/windows-portable-<version>.json
```

一键构建会自动用随包 FFmpeg 生成短合成视频。验收从**最终 EXE** 开始，覆盖：

1. 注入 `ELECTRON_RUN_AS_NODE=1` 后仍能启动；初始化期第二实例正常退出，首窗只有一个。
2. 稳定运行期最小化窗口后再次双击，已有窗口恢复并获得焦点。
3. 从实际进程识别 TEMP 解包目录，检查它与数据目录分离，并检查运行中的完整包结构。
4. 通过真实离线入口进入学习中心，从本地播放入口加载视频，验证解码、播放/暂停、seek、播放器可见性和时间点预览，并用 CDP 实际点击全屏按钮进入和退出全屏。
5. 通过生产 IPC 写入笔记、标签和进度，实际用 FFmpeg 截图并读取 PNG；同时直接核对 SQLite。
6. 正常关闭、使用同一数据目录重启，核对笔记/截图/进度并实际续播；再次退出后检查 TEMP 已清理且没有核心或 ASR 子进程残留。

`-CleanupData` 只能用于本次新建的空数据目录。不要传入真实用户工作区。`desktop/build/windows-portable-verify/out/` 保存合成视频帧和验收截图，`release/windows-portable-<version>.json` 保存 portable 自己的回执，不复用绿色 ZIP 的通过记录。

### 两种本地 ASR 的真实短音频验收

仅在显式提供以下环境变量时执行，不读取或输出 API Key 和识别原文：

```text
BUCT_ASR_TEST_AUDIO             真实 WAV，绝对路径、不超过 20 MiB
BUCT_SENSEVOICE_MODEL_DIR       sensevoice-small-int8 模型目录
BUCT_SILERO_VAD_PATH            SenseVoice 配套 silero_vad.onnx
BUCT_TINYASR_MODEL_DIR          tinyasr-zh 模型目录
BUCT_TINYASR_VAD_PATH           TinyASR 配套 silero_vad.onnx
```

随后给验收脚本加 `-RequireAsr`。程序截取真实音频第 8–13 秒，转为 16 kHz 单声道 PCM16，依次调用生产转写服务，要求非空完整转写和句级时间。SenseVoice 必须实际为单线程，TinyASR 必须实际为两个线程；初始化后退回单线程也算失败。输出只有引擎、线程数、时间精度和句段数。

普通界面的“测试转写”仍只做模型就绪检查，不会因点击测试就加载大模型。真实 ASR 验收使用已有模型与短音频，不需要重新跑完整长课。没有这些测试资源时，回执会记录 `asrRequested=false`，不能据此声称已验证离线识别。

### 绿色 ZIP 验收

`verify-windows-startup.ps1` 验证启动器、初始化竞态、单窗口、renderer bootstrap 和正常退出。构建脚本还会从最终 ZIP 重新解压到中文/空格路径再启动，检查 ZIP 不包含 `userdata`、测试账号或缓存。

`-SkipPortableTest` / `-SkipStartupTest` 只用于诊断；跳过的项目不是发布验收通过。

## 5. 签名与 SmartScreen

有可信代码签名证书时，在构建机通过 `CSC_LINK` / `CSC_KEY_PASSWORD` 安全注入私钥，electron-builder 使用 SHA-256 与 RFC 3161 时间戳签名。`-RequireSignature` 检查 portable EXE、启动器、核心、绿色副本和媒体工具。项目已停用 Actions，不再依赖 Actions Secrets。

没有 CA 证书时，本地构建与 Release 应明确标为 **Windows 未签名预发布**，SmartScreen 可能提示“未知发布者”。自签证书不会让公众 Windows 自动信任；项目不要求关闭 SmartScreen、安全软件或 UAC，也不承诺所有机器永远没有提示。

## 6. 故障分类

| 现象 | 处理 |
|---|---|
| `Error writing temporary file` | portable 外壳无法写入或执行 `%TEMP%`；检查空间和系统策略，改用完整解压的绿色 ZIP |
| 双击后窗口迟迟不出现 | 首次解包需要时间；若出现错误，保留错误文本与 portable 回执，不要混用旧核心 |
| `Lock file can not be created` / 数据目录拒绝访问 | 检查实际数据目录的权限与安全软件拦截记录，或换用全新隔离工作区 |
| 直接运行内部核心出现 `0x80000003` | 使用外层 `BUCT-SmartClass.exe`，不要直接运行 `BUCT-SmartClass-Electron.exe` |
| “Windows 已保护你的电脑 / 未知发布者” | 未配置可信证书或信誉尚未建立；核对来源与 SHA-256，见签名说明 |
| 从 IDE 启动后变成纯 Node | 清除 `ELECTRON_RUN_AS_NODE`，使用原生启动器或 `sc-gui.cmd` |
| 第二次点击没有反应 | 新版本会记录初始化期的唤起请求；成品验收同时覆盖初始化期与稳定运行期的第二次启动 |
| 本地 ASR 提示缺少 worker / 原生模块 | 重新构建完整包，检查 `app.asar.unpacked`，不要只复制 EXE 内的某个入口文件 |

## 7. 多平台边界

Windows 10/11 x64 是本轮重点验收平台。项目已停用 GitHub Actions，Windows 与 Python 发行资产由维护者本地构建、验收并上传。macOS 13+ Apple Silicon 继续由维护者本地构建、签名、公证和验收。CLI 可在 macOS/Linux/WSL 使用，但不因此承诺桌面端支持这些平台。
