# GitHub Actions CI 与发布流程

项目通过 GitHub Actions 完成持续集成（`.github/workflows/ci.yml`）与跨平台发布（`.github/workflows/release.yml`）。正式发行由推送 `v*` 标签或手动触发 `workflow_dispatch` 驱动，同时保留完整的本地构建与验收命令用于开发和排障。

## 1. CI 门禁（`.github/workflows/ci.yml`）

触发条件：`pull_request`、`push` 到 `main` 以及 `workflow_dispatch`。工作流仅授予 `contents: read` 权限，不引用任何签名密钥，也不写 Release。

| Job | 平台 | 内容 |
| --- | --- | --- |
| `static-checks` | `ubuntu-latest` | Node 24、`node scripts/ci-static-check.mjs`、`node scripts/release-preflight.mjs`、`course-library` UI 构建并校验产物与 `node --check` |
| `desktop-tests` | `ubuntu-latest` / `windows-latest` | Node 24、`npm --prefix desktop ci`、`npm --prefix desktop test` |
| `python` | `ubuntu-latest` | 读取 `.python-version`、`uv sync --locked`、运行 Python 单元测试、`uv build --out-dir release` 并上传 artifact |
| `windows-package-smoke` | `windows-latest` | 缓存 Electron 下载、构建 `course-library` 与 `dist:win`（portable + NSIS + ZIP）、运行 `verify-windows-package.mjs`；仅在 `workflow_dispatch` 时上传打包产物 |

## 2. 发布流水线（`.github/workflows/release.yml`）

触发条件：

- 推送 `v*` 标签（自动构建并发布 GitHub Release）；
- 手动触发 `workflow_dispatch`，填写 `tag`（如 `v0.6.0`），勾选 `publish` 时才执行最终发布。

权限遵循最小原则：工作流顶层为 `contents: read`，仅 `publish` 作业授予 `contents: write`、`id-token: write` 与 `attestations: write`。

| Job | 平台 | 内容 |
| --- | --- | --- |
| `meta` | `ubuntu-latest` | 运行 `scripts/release-preflight.mjs --tag ... --notes-out ... --json`，检测已配置的签名 Secrets（Windows PFX / Azure Artifact Signing、macOS Developer ID / 公证） |
| `python` | `ubuntu-latest` | `uv sync --locked`、Python 单元测试、`uv build --out-dir release` 并上传 wheel/sdist |
| `windows` | `windows-latest` | 构建 `course-library`、运行 `desktop` 单元测试、调用 `scripts/build-windows-release.ps1`（使用 hashtable 参数 splatting，仅在配置签名时加 `-RequireSignature`；Azure Artifact Signing 模式使用 `-c.win.azureSignOptions.*` 打包并校验）并上传三种 Windows 产物、`.sha256` 与 JSON 验收回执 |
| `macos` | `macos-latest` (`arm64`) | 构建 `course-library`、运行 `desktop` 单元测试、执行 `dist:mac`（若配置 Developer ID 密钥则启用正式签名与可选公证，否则回退为 ad-hoc `-` 签名）并上传 DMG/ZIP 与 `.sha256` |
| `publish` | `ubuntu-latest` | 汇总全部产物，复制许可证文件，生成并验证统一 `SHA256SUMS_v<version>.txt`，尝试生成 GitHub Build Provenance Attestation（`actions/attest-build-provenance@v2`，未启用时 `continue-on-error: true`），追加签名状态与校验命令后通过 `softprops/action-gh-release@v2` 发布 |

> [!NOTE]
> 当 Windows 未配置可信代码签名证书或版本号为 SemVer 预发布（含 `-`）时，流水线会自动将 Release 标记为 **Pre-release**（不覆盖 Latest），并在标题与正文中显式标注“未签名预发布”。

### 发行资产清单

| 类型 | 资产 |
| --- | --- |
| Windows 安装器 | `BUCT-SmartClass-<v>-win-x64-setup.exe` + `.sha256` |
| Windows 便携版 | `BUCT-SmartClass-<v>-portable.exe` + `.sha256` |
| Windows 绿色回退 | `BUCT-SmartClass-<v>-win-x64.zip` + `.sha256` |
| macOS Apple Silicon | `BUCT-SmartClass-<v>-macOS-arm64.dmg` + `.sha256`、`BUCT-SmartClass-<v>-macOS-arm64.zip` + `.sha256` |
| CLI | `buct_smartclass-<v>-py3-none-any.whl`、`buct_smartclass-<v>.tar.gz` |
| 验收回执 | `windows-*-<v>.json` |
| 许可证 | `LICENSE`、`THIRD_PARTY_NOTICES.md`、`ffmpeg-GPL-3.0.txt` |
| 统一校验 | `SHA256SUMS_v<v>.txt` |

## 3. 可选签名 Secrets 配置

所有签名 Secrets 均为可选；未配置时流水线仍可完整构建、验收、生成 `SHA256SUMS_v<version>.txt` 并尝试生成 GitHub 构建证明。

| 路线 | GitHub Secrets | 说明 |
| --- | --- | --- |
| **Windows OV/EV PFX** | `CSC_LINK`（或 `WINDOWS_CERTIFICATE_PFX_BASE64`）、`CSC_KEY_PASSWORD`（或 `WINDOWS_CERTIFICATE_PASSWORD`） | 传统 CA 颁发的 PFX 证书（Base64 编码）。`meta` 检测到后，Windows 作业会向 `build-windows-release.ps1` 传入 `-RequireSignature` |
| **Azure Artifact Signing**（原 Trusted Signing） | `AZURE_TENANT_ID`、`AZURE_CLIENT_ID`、`AZURE_CLIENT_SECRET`、`AZURE_SIGNING_ENDPOINT`、`AZURE_SIGNING_ACCOUNT`、`AZURE_CERT_PROFILE`（可选 `AZURE_SIGNING_PUBLISHER`） | 微软云端托管代码签名服务，无需硬件令牌。检测到全部必填项后启用 `win.azureSignOptions` 签名并校验 Authenticode |
| **SignPath Foundation（开源免费签名）** | 由 SignPath 项目集成与 GitHub App / 审核流托管 | 面向符合条件的开源仓库的成熟免费签名方案；建议在提交正式版时通过 SignPath 的受控构建-签名工作流接入，不在仓库保存私钥 |
| **macOS Developer ID** | `MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD` | 启用 Developer ID Application 正式签名与 Hardened Runtime；未配置时回退为 ad-hoc（`-`） |
| **macOS 公证（Notarization）** | `APPLE_ID`、`APPLE_TEAM_ID`、`APPLE_APP_SPECIFIC_PASSWORD` | 仅在同时配置 `MAC_CSC_LINK` / `MAC_CSC_KEY_PASSWORD` 时启用 Apple 公证 |

> [!WARNING]
> 不要把自签名证书（包括 `build-windows-release.ps1 -GenerateDevCert` 生成的临时证书）用于公开发布，也不要在 Release 说明中要求用户关闭 SmartScreen、安全软件或 UAC。

## 4. 发布前检查与本地测试命令

在推送 `v*` 标签前，建议在本地运行以下检查：

```bash
# 1. 发布前元数据与资产契约校验
node scripts/release-preflight.mjs --tag v0.6.0 --notes-out release/RELEASE_NOTES_v0.6.0.md

# 2. JS 语法检查与 course-library UI 构建
node scripts/ci-static-check.mjs
npm --prefix desktop/course-library ci
npm --prefix desktop/course-library run build

# 3. 桌面端单元测试
npm --prefix desktop ci
npm --prefix desktop test

# 4. Python 单元测试与构包
uv sync --locked
uv run --frozen python -m unittest discover -s tests -v
uv build --out-dir release
```

Windows 完整本地打包与验收：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall -SkipTests -CleanupTestData
```

如需本地验证 PFX 签名链：

```powershell
$env:CSC_LINK = '<PFX 路径或 Base64>'
$env:CSC_KEY_PASSWORD = '<在本地安全设置，勿写入仓库>'
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall -RequireSignature
Remove-Item Env:CSC_KEY_PASSWORD
```

macOS Apple Silicon 本地打包与验收：

```bash
npm --prefix desktop ci
npm --prefix desktop run dist:mac
```

- 仅支持 macOS 13+ Apple Silicon，不生成 Intel/Universal 包。
- `scripts/fetch-mac-media-tools.sh` 会校验固定版本 FFmpeg/FFprobe，并生成许可证、源码提供说明和版本文件。
- `pack:mac` / `dist:mac` 结束后会运行 `scripts/verify-macos-package.mjs`，确认 TinyASR、SenseVoice 原生依赖和媒体工具均完整打入包内。

## 5. 触发正式发布

```bash
# 确认本地与远端 main 同步后推送标签
git tag -a v0.6.0 -m "Release v0.6.0"
git push origin v0.6.0
```

也可以在 GitHub Actions 页面手动运行 **Release** 工作流，填写已有 `tag`；取消勾选 `publish` 可在不改动 Release 的情况下先完成全平台构包与验收。

验证已发布的 GitHub Build Provenance（仓库启用 Attestations 后）：

```bash
gh attestation verify BUCT-SmartClass-0.6.0-win-x64-setup.exe --owner JackWPP
```

## 6. 失败与回滚

- **预检失败**：核对 `desktop/package.json`、`pyproject.toml`、`smartclass.py`、`CHANGELOG.md`（或 `release/RELEASE_NOTES_<tag>.md`）与标签一致。
- **构包或验收失败**：修复后提交并创建新的补丁标签，不要强制移动已公开标签。
- **部分平台签名缺失**：未配置 Windows 可信证书时，流水线会自动以预发布形式发布并附带校验和与构建证明提示，待 Secrets 就绪后再发新版本。
- **Attestation 步骤告警**：若仓库尚未启用 Artifact Attestations，`publish` 中该步骤设为 `continue-on-error: true`，不会阻塞 Release 发布。
