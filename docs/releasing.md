# CI、媒体资产更新与发布流程

[← 返回文档中心](README.md)

项目通过 GitHub Actions 完成持续集成（`.github/workflows/ci.yml`）与 **Windows x64 + macOS arm64 + Python** 跨平台自动发布（`.github/workflows/release.yml`）。正式发行由推送 `v*` 标签或手动触发 `workflow_dispatch` 驱动，同时保留完整的本地构建与验收脚本。

## 1. CI 门禁（`.github/workflows/ci.yml`）

触发条件：`pull_request`、`push` 到 `main` 以及 `workflow_dispatch`。仅授予 `contents: read` 权限，不引用签名密钥，也不写入 Release。

| Job | 平台 | 内容 |
| --- | --- | --- |
| `static-checks` | `ubuntu-latest` | Node 24、`node scripts/ci-static-check.mjs`、`node scripts/release-preflight.mjs`、`course-library` UI 构建并校验产物与 `node --check` |
| `desktop-tests` | `ubuntu-latest` / `windows-latest` | Node 24、`npm --prefix desktop ci`、`npm --prefix desktop test`、`node --test cli/tests/*.test.js` |
| `python` | `ubuntu-latest` | 读取 `.python-version`、`uv sync --locked`、运行 Python 单元测试、`uv build --out-dir release` 并上传 artifact |
| `windows-package-smoke` | `windows-latest` | 构建 `course-library` 与 `dist:win`（portable + NSIS + ZIP）、运行 `verify-windows-package.mjs` 并校验体积；仅 `workflow_dispatch` 上传产物 |

## 2. 发布前媒体资产更新 SOP（README & 宣发素材）

### 触发条件

满足以下任一条件时，**必须在打发布标签前**按本 SOP 重新生成并验收媒体资产：

- 桌面端 UI/UX 布局、主题、图标或交互流程发生可见变更；
- 新增旗舰能力（如课表、双画面、PI Agent 知识库、MCP/CLI 新能力）；
- 每次 `v0.x.0`（或更高）功能版本发布前。

### 确定性生成命令（按顺序在仓库根目录执行）

```bash
# 1. 重绘品牌矢量图标、1024×1024 Retina 图标、7 尺寸 .ico 与合成课件素材
node scripts/render-brand.mjs

# 2. 在隔离数据目录中捕获当前版本真实 Electron 界面截图（纯合成数据）
node scripts/capture-promo.mjs

# 3. 捕获真实 CLI / study / MCP 输出终端素材
node scripts/capture-cli-promo.mjs

# 4. 合成 README 横幅、小红书 6 页连载与朋友圈方图
node scripts/render-promo.mjs
# 调试单页可用：node scripts/render-promo.mjs --only xiaohongshu-01-cover
```

### 提交前强制视觉与隐私门禁

1. **逐图人工目检**：用图片查看器检查所有新生成的 `docs/assets/*.png|webp` 与 `docs/assets/promo/*.png|jpg`，确认无空白画布、加载中 spinner、思维导图重叠、文字溢出或页脚裁切。
2. **隐私零泄漏核验**：确认全部截图均来自合成课程数据，**严禁**出现真实账号、学号、姓名、Cookie、WebVPN ticket、API Key、有效登录二维码或真实人物正脸。
3. **文档引用同步**：同步核对并更新 [README.md](../README.md)、[产品图库](gallery.md) 与 [宣发文案](promo.md) 中的图片路径、版本号与亮点说明。
4. **禁止提交打包归档**：`docs/assets/promo/promo.zip` 仅用于本地分发，**绝不**加入 Git 暂存区或提交（提交前用 `git status --short` 确认）。

## 3. 发布流水线（`.github/workflows/release.yml`）

触发条件：推送 `v*` 标签（自动发布），或手动触发 `workflow_dispatch`（填写已有 `tag` 如 `v0.7.0`，仅勾选 `publish` 时才发布到 GitHub Release）。顶层权限固定 `contents: read`，仅 `publish` 作业授予 `contents: write`、`id-token: write`、`attestations: write`。

| Job | 平台 | 内容 |
| --- | --- | --- |
| `meta` | `ubuntu-latest` | 运行 `scripts/release-preflight.mjs --tag ... --notes-out ... --json`，检测已配置的 Windows / macOS 签名 Secrets |
| `python` | `ubuntu-latest` | `uv sync --locked`、Python 单元测试、`uv build --out-dir release` 并上传 wheel/sdist |
| `windows` | `windows-latest` | 构建 `course-library`、运行 `desktop` 与 `cli` 测试、执行 `scripts/build-windows-release.ps1`（hashtable splatting；PFX 模式加 `-RequireSignature`；Azure 模式使用 `-c.win.azureSignOptions.*`）、完成 portable/installer/green 验收并上传三种 Windows 产物、`.sha256` 与回执 JSON |
| `macos` | `macos-latest` (`arm64`) | 断言 `uname -m == arm64`，构建 `course-library`、运行 `desktop` 与 `cli` 测试、执行 `scripts/fetch-mac-media-tools.sh` 与 `electron-builder --mac --arm64`（Developer ID 签名/可选公证，或回退 ad-hoc `-`）、运行 `verify-macos-package.mjs` 与**运行时冒烟**（`ffmpeg -version`、`ffprobe -version`、`ELECTRON_RUN_AS_NODE=1` 加载 `sherpa-onnx-node`），拷贝 `BUCT-SmartClass-<v>-macOS-FFmpeg-SOURCE-OFFER.txt` 并生成 `.sha256` |
| `publish` | `ubuntu-latest` | 汇总全部双平台与 Python 产物及许可证文件，生成并自验 `SHA256SUMS_v<v>.txt`，尝试生成 GitHub Build Provenance Attestation（`actions/attest-build-provenance@v2`），写入签名/Gatekeeper 说明与校验命令并发布 |

> [!NOTE]
> 当 Windows 未配置可信代码签名证书，或版本号为 SemVer 预发布（含 `-`）时，流水线会自动将 Release 标记为 **Pre-release**（不覆盖 Latest），并在标题与正文中显式提示未签名/未公证状态。

### 发行资产清单

| 类型 | 资产 |
| --- | --- |
| Windows 安装版（推荐） | `BUCT-SmartClass-<v>-win-x64-setup.exe` + `.sha256` |
| Windows 便携单文件 | `BUCT-SmartClass-<v>-portable.exe` + `.sha256` |
| Windows 绿色回退 | `BUCT-SmartClass-<v>-win-x64.zip` + `.sha256` |
| macOS Apple Silicon | `BUCT-SmartClass-<v>-macOS-arm64.dmg` + `.sha256`、`BUCT-SmartClass-<v>-macOS-arm64.zip` + `.sha256` |
| macOS FFmpeg 合规源码说明 | `BUCT-SmartClass-<v>-macOS-FFmpeg-SOURCE-OFFER.txt` |
| Python CLI | `buct_smartclass-<v>-py3-none-any.whl`、`buct_smartclass-<v>.tar.gz` |
| Windows 验收回执 | `windows-*-<v>.json` |
| 许可证 | `LICENSE`、`THIRD_PARTY_NOTICES.md`、`ffmpeg-GPL-3.0.txt` |
| 统一校验 | `SHA256SUMS_v<v>.txt` |

## 4. 可选签名 Secrets 配置

所有签名 Secrets 均为可选；未配置时流水线仍可完整构建、验收并生成统一校验和与构建证明。

| 路线 | GitHub Secrets | 说明 |
| --- | --- | --- |
| **Windows OV/EV PFX** | `CSC_LINK`（或 `WINDOWS_CERTIFICATE_PFX_BASE64`）、`CSC_KEY_PASSWORD`（或 `WINDOWS_CERTIFICATE_PASSWORD`） | Base64 编码的 CA PFX 证书；启用后传入 `-RequireSignature` 并校验 Authenticode |
| **Azure Artifact Signing** | `AZURE_TENANT_ID`、`AZURE_CLIENT_ID`、`AZURE_CLIENT_SECRET`、`AZURE_SIGNING_ENDPOINT`、`AZURE_SIGNING_ACCOUNT`、`AZURE_CERT_PROFILE`（可选 `AZURE_SIGNING_PUBLISHER`） | 微软云端托管代码签名，通过 `win.azureSignOptions` 签名并校验 |
| **SignPath Foundation** | 由 SignPath GitHub App / 审核流托管 | 面向符合条件的仓库的受控构建签名方案，不在仓库保存私钥 |
| **macOS Developer ID** | `MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD` | 启用 Developer ID Application 正式签名与 Hardened Runtime；未配置时回退 ad-hoc（`-`） |
| **macOS 公证（Notarization）** | `APPLE_ID`、`APPLE_TEAM_ID`、`APPLE_APP_SPECIFIC_PASSWORD` | 仅在同时配置 Developer ID 密钥时启用 Apple 公证 |

> [!WARNING]
> 严禁把自签名证书（如 `-GenerateDevCert`）用于公开发布，也不要在 Release 说明中要求用户关闭 SmartScreen、安全软件或 Gatekeeper 全局保护。

## 5. 发布前本地验证命令

推送 `v0.7.0` 标签前，确认版本文件一致（`desktop/package.json`、`desktop/package-lock.json`、`pyproject.toml`、`uv.lock`、`smartclass.py`、`CHANGELOG.md`、`THIRD_PARTY_NOTICES.md`）并运行：

```bash
# 1. 发布前版本同步、发布说明与资产契约校验
node scripts/release-preflight.mjs --tag v0.7.0 --notes-out release/RELEASE_NOTES_v0.7.0.md

# 2. JS 静态语法检查与 course-library UI 构建校验
node scripts/ci-static-check.mjs
npm --prefix desktop/course-library ci
npm --prefix desktop/course-library run build
node --check desktop/renderer/course-library/app.js

# 3. 桌面端与 Node CLI / MCP 单元测试
npm --prefix desktop ci
npm --prefix desktop test
node --test cli/tests/*.test.js

# 4. Python 单元测试与构包
uv sync --locked
uv run --frozen python -m unittest discover -s tests -v
uv build --out-dir release
```

Windows 本地完整打包与验收（若仓库位于 Low-IL 目录，建议在 Medium-IL `%TEMP%` 暂存验收路径）：

```powershell
pwsh -NoProfile -File scripts/build-windows-release.ps1 -SkipInstall -SkipTests -CleanupTestData
# 本地验证 PFX 签名链时先在当前会话设置 $env:CSC_LINK 与 $env:CSC_KEY_PASSWORD，加 -RequireSignature 后立即清除密码变量
```

macOS Apple Silicon 本地打包与运行时冒烟：

```bash
npm --prefix desktop ci
npm --prefix desktop run dist:mac
# 冒烟校验（与 CI macos job 一致）
"release/mac-arm64/BUCT SmartClass.app/Contents/Resources/media-tools/ffmpeg" -version
"release/mac-arm64/BUCT SmartClass.app/Contents/Resources/media-tools/ffprobe" -version
ELECTRON_RUN_AS_NODE=1 "release/mac-arm64/BUCT SmartClass.app/Contents/MacOS/BUCT SmartClass" \
  -e "require('./release/mac-arm64/BUCT SmartClass.app/Contents/Resources/app.asar.unpacked/node_modules/sherpa-onnx-node')"
test -s desktop/build/macos-arm64/SOURCE-OFFER.txt
```

## 6. 触发正式发布与升级为 Latest

```bash
# 确认本地与远端 main 同步后推送附注标签
git tag -a v0.7.0 -m "Release v0.7.0"
git push origin v0.7.0
```

也可在 GitHub Actions 手动运行 **Release** 工作流（取消勾选 `publish` 可仅跑全平台构包验收）。发布完成后可验证构建证明：

```bash
gh attestation verify BUCT-SmartClass-0.7.0-win-x64-setup.exe --owner JackWPP
```

### 将未签名预发布提升为 Latest Release（需维护者明确批准）

当未配置 Windows 签名 Secrets 时，流水线默认发布为 Pre-release。仅当维护者**逐项核对 `SHA256SUMS_v<version>.txt`、双平台 CI 验收回执（`windows-*-<version>.json` 与 macOS 运行时冒烟）并明确批准**后，可执行以下命令将其设为 Latest（正文仍须保留未签名/未公证与 SHA-256 校验提示）：

```bash
gh release edit v0.7.0 --prerelease=false --latest --title "BUCT SmartClass v0.7.0"
```

## 7. 失败排查与回滚

- **预检失败**：核对 `desktop/package.json`、`desktop/package-lock.json`、`pyproject.toml`、`uv.lock`、`smartclass.py`（`CLI_VERSION`）与 `CHANGELOG.md`（`## [<version>]`）完全一致。
- **构包或验收失败**：在 `main` 修复后推进新的补丁版本标签，**不要强制移动已公开标签**。
- **Attestation 告警**：仓库未开启 Artifact Attestations 时该步骤为 `continue-on-error: true`，不阻塞发布。
