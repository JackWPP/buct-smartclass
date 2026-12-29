# 发布流程

GitHub CI/Release 目前只负责 **Windows x64 桌面端与 Python CLI**。macOS 应用代码和本地打包脚本继续保留，但**不在 GitHub 上运行 macOS 测试、构包、签名、公证或上传**；macOS 发行由维护者在本地完成。

## 发布前检查

```bash
node scripts/release-preflight.mjs --tag v0.5.0 --require-installer --notes-out release/RELEASE_NOTES_v0.5.0.md
```

脚本检查：

- `desktop/package.json`、`pyproject.toml`、`smartclass.py` 的版本一致，标签必须等于 `v<version>`；
- `CHANGELOG.md` 有对应 `## [version]` 段落，或 `release/RELEASE_NOTES_<tag>.md` 已写好；
- 只生成 Windows、Python 和通用许可证资产的预期清单，不再要求 macOS DMG/ZIP、macOS 校验文件或 macOS `SOURCE-OFFER`；
- 生成给 GitHub Release 使用的正文（优先使用专用 Release Notes）。版本号仍需在提交标签前同步。

本地建议先运行：

```bash
cd desktop
npm ci
npm test
npm run dist:win:installer
pwsh -NoProfile -File ../scripts/build-windows-release.ps1
cd ..
uv run --frozen python -m unittest discover -s tests -v
uv build --out-dir release
```

## 推送标签

```bash
git tag -a v0.5.0 -m "v0.5.0"
git push origin v0.5.0
```

Release 工作流依次执行：

1. **meta**：版本、标签、CHANGELOG/发布说明和 Windows 签名密钥是否齐全；
2. **windows**：测试、NSIS `setup.exe`、绿色 ZIP、ASAR/布局检查、真实启动冒烟及安装/快捷方式/卸载生命周期验收，计算 SHA-256；配置 Windows 证书时签名并校验安装包、卸载器、启动器、Electron 核心、媒体工具及绿色副本；
3. **python**：测试并构建 wheel / sdist；
4. **publish**：在仅拥有 `contents: write` 的任务中下载全部产物，生成 `SHA256SUMS.txt`，先写入 draft、核对资产数量，再公开 Release。

`workflow_dispatch` 也可手动运行：必须填写一个已经存在的标签（如 `v0.5.0`）；`publish` 默认关闭，只构建并保留 Actions artifacts，勾选后才上传到 Release。所有任务都会检出所填标签，因此标签本身必须指向待验证的新提交，而不是旧版本或当前分支名。重复运行使用 `gh release upload --clobber` 覆盖同名资产，不会重新打包或删除 Release 中不相关的历史附件。

## Windows 签名密钥（可选，但正式发布必须具备）

在仓库 Settings → Secrets and variables → Actions 中配置：

| Secret | 用途 |
|---|---|
| `WINDOWS_CERTIFICATE_PFX_BASE64` | 含私钥的 Windows 代码签名 PFX/P12 文件 Base64 |
| `WINDOWS_CERTIFICATE_PASSWORD` | PFX 密码 |

两项齐全时输出 `windows_signing=true`，并启用 `-RequireSignature` 与 Authenticode 验证。未配置时仍构建 Windows 未签名产物，但 Release 标为 **Windows 未签名预发布**，不会冒充可信签名正式包。

证书和私钥不写入仓库或 Release，仅通过 Actions Secrets 注入。签名或验签失败会使构建失败，不进入 publish。Apple Developer ID、Gatekeeper 和公证不再由 GitHub 工作流处理，也不需要配置到仓库 Secrets。

## 产物

| 类型 | 资产 |
|---|---|
| Windows | `BUCT-SmartClass-<v>-win-x64-setup.exe`（推荐安装包）+ `.sha256`、`-win-x64.zip` + `.sha256` |
| CLI | `buct_smartclass-<v>-py3-none-any.whl`、`buct_smartclass-<v>.tar.gz` |
| 许可证 | `LICENSE`、`THIRD_PARTY_NOTICES.md`、`ffmpeg-GPL-3.0.txt` |
| 统一校验 | `SHA256SUMS.txt` |

Windows 安装包为按用户安装、可选择安装目录的 NSIS；绿色 ZIP 的根目录 `BUCT-SmartClass.exe` 是原生启动器，同目录 `BUCT-SmartClass-Electron.exe` 是核心，`.buct-green` 让数据写到同目录 `userdata/`。旧式单文件 portable 需要每次启动时写入 `%TEMP%`，不再是默认发布资产；只有本地显式给构建脚本加 `-IncludePortable` 才生成。

## macOS：仅本地手动打包

macOS 的本地构建流程保持可用：

```bash
cd desktop
npm ci
npm run dist:mac
```

- 仅支持 macOS 13+ Apple Silicon（arm64），不生成 Intel/Universal 包。
- `scripts/fetch-mac-media-tools.sh` 继续校验固定版本 FFmpeg/FFprobe，并生成 `LICENSE.txt`、`SOURCE-OFFER.txt` 和 `VERSION.txt`。
- `npm run dist:mac` 继续生成 DMG 和 ZIP；完成后会运行 `scripts/verify-macos-release.sh` 核对签名、媒体工具和包内播放器源码。这些文件由维护者本地保存、校验和分发，不会由 GitHub Release 工作流收集。
- 默认 ad-hoc、未公证配置仍保留。若需要 Developer ID、Hardened Runtime 和公证，由维护者在本地证书、钥匙串和 Apple 凭据环境中配置并验证，不在仓库 CI 中处理。
- macOS 的 `SOURCE-OFFER` 应随本地发行包提供；Windows-only 的 GitHub Release 不再附带该 macOS 专用文件。

## 失败与回滚

- **某个构包失败**：先在分支修复并通过 CI，再推送指向修复提交的新标签（不要移动已公开标签）。失败时不会留下半成品公开 Release。
- **publish 中断**：Release 仍为 draft 或缺少资产；重跑 publish 任务可补齐，publish 步骤会先核对资产数再公开。
- **需要撤下错误版本**：在 GitHub 将 Release 改回 draft 或删除，再发布新的补丁版本；不要删除/移动已消费的标签，也不要在仓库中回退已发布版本的数据迁移。
- **凭据缺失**：保留 Windows 未签名预发布，待证书配置后再发新版本正式包。

## 仍需人工确认

- 真实 GitHub 托管 runner 上的工作流、可信证书签名和 Release 上传需要实际运行验证；当前 Agent 对 NSIS 注册表/快捷方式写入有限制，完整安装/卸载以 CI 门禁结果为准。
- macOS 本地构包、签名、公证、Gatekeeper 和真实启动全部由维护者验收，GitHub 不再提供相应通过记录。
- 发布前请在真实校园网、WebVPN、离线环境检查播放、缓存、笔记、截图和摘要流程，且不要提交真实账号数据或截图。
