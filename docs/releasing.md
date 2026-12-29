# 发布流程

发布只由版本标签触发，PR 与 `main` 的测试、构包冒烟在 [CI 工作流](../.github/workflows/ci.yml) 中运行。旧的 `Windows Release` 工作流已合并到统一的 [Release 工作流](../.github/workflows/release.yml)，避免两个工作流同时改写同一个 GitHub Release。

## 发布前检查

```bash
node scripts/release-preflight.mjs --tag v0.5.0 --notes-out release/RELEASE_NOTES_v0.5.0.md
```

脚本检查：

- `desktop/package.json`、`pyproject.toml`、`smartclass.py` 的版本一致，标签必须等于 `v<version>`；
- `CHANGELOG.md` 有对应 `## [version]` 段落，或 `release/RELEASE_NOTES_<tag>.md` 已写好；
- 生成给 GitHub Release 使用的正文（优先使用专用 Release Notes）。版本号仍需要在提交标签前手动同步到各处；脚本只读，不改版本。

本地建议先运行：

```bash
cd desktop
npm ci
npm test
npm run dist:win:installer   # Windows：NSIS 安装包
pwsh -NoProfile -File ../scripts/build-windows-release.ps1   # Windows：installer + 绿色 ZIP + 实际启动验收
npm run dist:mac             # macOS arm64：DMG + ZIP（会校验固定版本 FFmpeg）
```

## 推送标签

```bash
git tag -a v0.5.0 -m "v0.5.0"
git push origin v0.5.0
```

Release 工作流依次执行：

1. **meta**：版本、标签、CHANGELOG/发布说明和签名密钥是否齐全；
2. **windows**：测试、NSIS `setup.exe`、绿色 ZIP、ASAR/布局检查、真实启动冒烟及安装/快捷方式/卸载生命周期验收，计算 SHA-256；配置 Windows 证书时签名并校验安装包、卸载器、启动器、Electron 核心、媒体工具及绿色副本；
3. **macos**：arm64 DMG/ZIP，配置证书时导入 Developer ID、开启 Hardened Runtime + notarization，并验证 `codesign`、`spctl` 与 stapler；
4. **python**：测试并构建 wheel / sdist；
5. **publish**：在仅拥有 `contents: write` 的任务中下载全部产物，生成 `SHA256SUMS.txt`，先写入 draft、核对资产数量，再公开 Release。

`workflow_dispatch` 也可手动运行：必须填写一个已经存在的标签（如 `v0.5.0`）；`publish` 默认关闭，只构建并保留 Actions artifacts，勾选后才上传到 Release。重复运行使用 `gh release upload --clobber` 覆盖同名资产，不会重新打包或删除 Release 中不相关的历史附件。

## 签名密钥（可选，但正式发布必须具备）

在仓库 Settings → Secrets and variables → Actions 中配置：

| Secret | 用途 |
|---|---|
| `WINDOWS_CERTIFICATE_PFX_BASE64` | Windows 代码签名 PFX 的 Base64 |
| `WINDOWS_CERTIFICATE_PASSWORD` | PFX 密码 |
| `MACOS_CERTIFICATE_P12_BASE64` | Developer ID Application 证书 P12 的 Base64 |
| `MACOS_CERTIFICATE_PASSWORD` | P12 密码 |
| `APPLE_ID` | Apple ID（公证） |
| `APPLE_APP_SPECIFIC_PASSWORD` | App 专用密码（公证） |
| `APPLE_TEAM_ID` | Apple Developer Team ID |

Windows 与 macOS 独立判断：`WINDOWS_*` 两项齐全即输出 `windows_signing=true`；`MACOS_*` / `APPLE_*` 五项齐全即输出 `macos_signing=true`。只有两类签名都齐全时，合并的 `signing` 才为 `true`。macOS 构包会在其签名条件满足时临时修改 package.json 为 `hardenedRuntime: true`、`notarize: true` 并删除 ad-hoc `identity` 后重新打包。

任一平台的凭据缺失时：该平台仍可构建未签名产物，但不执行对应的“签名必须有效”门禁；publish 会把 Release 标为 **pre-release**，正文分别注明 Windows/macOS 的未签名状态，不会冒充完整签名正式包。

签名证书/Apple 凭据不写入仓库或 Release，也不会进入构建日志；仅通过 Actions Secrets 注入对应任务。证书或公证失败会使构建/验证步骤失败，不进入 publish。

## 产物

| 平台 | 资产 |
|---|---|
| Windows | `BUCT-SmartClass-<v>-win-x64-setup.exe`（推荐安装包）+ `.sha256`、`-win-x64.zip` + `.sha256` |
| macOS | `BUCT-SmartClass-<v>-macOS-arm64.dmg`、`BUCT-SmartClass-<v>-macOS-arm64.zip`、`BUCT-SmartClass-<v>-macOS-SHA256SUMS.txt` |
| CLI | `buct_smartclass-<v>-py3-none-any.whl`、`buct_smartclass-<v>.tar.gz` |
| 统一校验 | `SHA256SUMS.txt` |

Windows 安装包为按用户安装、可选择安装目录的 NSIS；绿色 ZIP 的根目录 `BUCT-SmartClass.exe` 是原生启动器，同目录 `BUCT-SmartClass-Electron.exe` 是核心，`.buct-green` 让数据写到同目录 `userdata/`。macOS 当前只支持 Apple Silicon arm64。

旧式单文件 portable 需要每次启动时写入 `%TEMP%`，不再是默认发布资产；只有本地显式给构建脚本加 `-IncludePortable` 才生成。完整启动链路、ZIP 数据清理和签名边界见 [Windows 启动、发布与签名说明](windows-startup.md)。

> 本地 Windows 构建使用 Windows PowerShell 5.1 时，含中文的 `.ps1` 必须保留 UTF-8 BOM；PowerShell 7 可直接读取 UTF-8。构建脚本会实际启动暂存绿色版，因此不是纯无界面文件打包。如果当前执行上下文禁止 GUI 或限制子进程写目录，可暂时用 `-SkipStartupTest` 诊断构建，但该产物不能据此宣称启动验收通过，仍须在普通交互式 Windows 或 CI 上补测。

## 失败与回滚

- **某个构包失败**：先在分支修复并通过 CI，再推送指向修复提交的新标签（不要移动已公开标签）。`workflow_dispatch` 的所有构建任务都会检出所填标签，必须确保该标签本身指向待验证的新提交；它不会使用当前分支源码。失败时不会留下半成品公开 Release。
- **publish 中断**：Release 仍为 draft 或缺少资产；重跑 publish 任务可补齐，publish 步骤会先核对资产数再公开。
- **需要撤下错误版本**：在 GitHub 将 Release 改回 draft 或删除，再发布新的补丁版本；不要删除/移动已消费的标签，也不要在仓库中回退已发布版本的数据迁移。
- **凭据缺失**：删除未签名 Release 或保留为预发布，待证书配置后再发新版本正式包。

## 仍需人工确认

- 真实 GitHub 托管 runner 上的首次工作流运行、可信证书签名、Developer ID 公证和 GitHub Release 上传无法在开发沙箱中代替验证；当前 Agent 对 NSIS 注册表/快捷方式写入有限制，本地只能证明安装目录中的应用可启动，完整安装/卸载必须以 CI 门禁结果为准；
- 发布前请在真实校园网、WebVPN、离线环境检查播放、缓存、笔记、截图和摘要流程，且不要提交真实账号数据或截图。
