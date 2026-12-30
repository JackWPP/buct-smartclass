# 本地构建与发布流程

项目已在仓库设置中**停用 GitHub Actions**，并移除 `.github/workflows/ci.yml` 与 `release.yml`。Release 由维护者在本机完成构建、验收、校验和上传，GitHub 用于托管 Release 与发行资产。

macOS 应用仍由维护者在 macOS 上单独构建、签名、公证、验收和分发；Windows 与 Python 资产可以直接在同一台 Windows 构建机上准备。

## 1. 发布前检查

```bash
node scripts/release-preflight.mjs --tag v0.6.0 --notes-out release/RELEASE_NOTES_v0.6.0.md
```

`release-preflight.mjs` 检查：

- `desktop/package.json`、`pyproject.toml`、`smartclass.py` 版本一致，标签等于 `v<version>`；
- `CHANGELOG.md` 有对应版本段落，或 `release/RELEASE_NOTES_<tag>.md` 已写好；
- Windows portable EXE、绿色 ZIP、各自 `.sha256`、Python wheel/sdist 和许可证资产的名称完整且不重名；
- portable 使用每次启动独立的 `$PLUGINSDIR`。当前 electron-builder 26.18.0 必须配置 `unpackDirName: true` 才会省略 `UNPACK_DIR_NAME`；
- 生成 Release 正文；已经写好的专用 Release Notes 优先于 CHANGELOG 摘要。

## 2. 本地测试与构建

```bash
cd desktop
npm ci
npm test
cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall
uv run --frozen python -m unittest discover -s tests -v
uv build --out-dir release
node scripts/ci-static-check.mjs
```

Windows 一键构建从**最终 portable EXE** 验证首窗、初始化期/稳定期第二实例、焦点交接、真实课程卡片、播放器可见性、全屏点击、视频播放/seek、时间点预览、FFmpeg 截图、SQLite 写入、重启续播与 TEMP 清理。未提供测试视频时，脚本用随包 FFmpeg 生成短合成视频。

提供真实短音频与本地模型时，还会串行验证 SenseVoice 单线程和 TinyASR 双线程识别；未提供这些资源时，回执会明确记录未执行真实 ASR，不能声称已验证。

绿色 ZIP 另行检查包结构、中文/空格路径启动及是否混入测试数据。`-SkipPortableTest` / `-SkipStartupTest` 只用于诊断，不是发布通过。

## 3. 整理本地发行资产

以下命令在 Git Bash 中执行。使用带时间戳的新目录，避免把历史产物或测试数据混入 Release。

```bash
version=$(node -p "require('./desktop/package.json').version")
tag="v${version}"
stage="release/local-${tag}-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$stage"

cp "release/BUCT-SmartClass-${version}-portable.exe" "$stage/"
cp "release/BUCT-SmartClass-${version}-portable.exe.sha256" "$stage/"
cp "release/BUCT-SmartClass-${version}-win-x64.zip" "$stage/"
cp "release/BUCT-SmartClass-${version}-win-x64.zip.sha256" "$stage/"
cp "release/buct_smartclass-${version}-py3-none-any.whl" "$stage/"
cp "release/buct_smartclass-${version}.tar.gz" "$stage/"
cp LICENSE THIRD_PARTY_NOTICES.md "$stage/"
cp third_party/licenses/ffmpeg-GPL-3.0.txt "$stage/"

# 先核对 Windows 构建脚本生成的校验文件
(
  cd release
  sha256sum -c "BUCT-SmartClass-${version}-portable.exe.sha256"
  sha256sum -c "BUCT-SmartClass-${version}-win-x64.zip.sha256"
)

# 统一校验清单包含主要二进制、CLI 包与许可证
(
  cd "$stage"
  sha256sum \
    "BUCT-SmartClass-${version}-portable.exe" \
    "BUCT-SmartClass-${version}-win-x64.zip" \
    "buct_smartclass-${version}-py3-none-any.whl" \
    "buct_smartclass-${version}.tar.gz" \
    LICENSE THIRD_PARTY_NOTICES.md ffmpeg-GPL-3.0.txt \
    > SHA256SUMS.txt
  sha256sum -c SHA256SUMS.txt
)
```

| 类型 | 资产 |
|---|---|
| Windows 主产物 | `BUCT-SmartClass-<v>-portable.exe`（双击运行）+ `.sha256` |
| Windows 回退 | `BUCT-SmartClass-<v>-win-x64.zip`（完整解压后运行）+ `.sha256` |
| CLI | `buct_smartclass-<v>-py3-none-any.whl`、`buct_smartclass-<v>.tar.gz` |
| 许可证 | `LICENSE`、`THIRD_PARTY_NOTICES.md`、`ffmpeg-GPL-3.0.txt` |
| 统一校验 | `SHA256SUMS.txt` |

portable 每次启动解包到 TEMP 的唯一 `$PLUGINSDIR/app`，正常退出清理，数据保存在独立的 Electron `userData`。绿色 ZIP 通过 `.buct-green` 把数据放在同目录 `userdata/`，适用于 TEMP 不可写或不可执行的环境。两种形态都不需要安装或卸载注册信息。

## 4. 直接创建 GitHub Release

先推送源码和文档，确保 Release 指向远端已有的提交：

```bash
git push origin main
gh auth status
```

`gh release create` 会直接创建远端标签并上传本地产物，不需要 GitHub Actions：

```bash
version=$(node -p "require('./desktop/package.json').version")
tag="v${version}"
stage="release/local-${tag}-<构建时间戳>"

gh release create "$tag" \
  --target "$(git rev-parse HEAD)" \
  --title "BUCT SmartClass $tag（Windows 未签名预发布）" \
  --prerelease \
  --notes-file "release/RELEASE_NOTES_${tag}.md" \
  "$stage"/*
```

没有可信 Authenticode 签名时使用 **Windows 未签名预发布** 标题并保留 `--prerelease`。有可信签名且已完成验签时，去掉这些预发布标记，并在 Release Notes 写明证书与验证状态。

上传后核对：

```bash
gh release view "$tag" --json url,isDraft,isPrerelease,assets
```

补传或更新同名资产使用：

```bash
gh release upload "$tag" "$stage"/* --clobber
gh release edit "$tag" --notes-file "release/RELEASE_NOTES_${tag}.md"
```

`--clobber` 只覆盖同名资产，不会自动删除 Release 中多余的旧文件；资产清单必须单独核对。

## 5. Windows 签名与 Secrets

签名在构建机上完成，不再使用 Actions Secrets：

```powershell
$env:CSC_LINK = '<PFX 路径或 Base64>'
$env:CSC_KEY_PASSWORD = '<在本地安全设置，勿写入仓库>'
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall -RequireSignature
Remove-Item Env:CSC_KEY_PASSWORD
```

`-RequireSignature` 检查 portable EXE、原生启动器、Electron 核心、绿色副本与媒体工具。自签证书不作为公共分发信任方案，不要求用户关闭 SmartScreen、安全软件或 UAC。

## 6. macOS：本地手动打包

```bash
cd desktop
npm ci
npm run dist:mac
```

- 仅支持 macOS 13+ Apple Silicon，不生成 Intel/Universal 包。
- `scripts/fetch-mac-media-tools.sh` 校验固定版本 FFmpeg/FFprobe，并生成许可证、源码提供说明和版本文件。
- `pack:mac` / `dist:mac` 结束后会运行 `scripts/verify-macos-package.mjs`，确认 TinyASR、SenseVoice 原生依赖和媒体工具都在包内。
- DMG/ZIP 由维护者本地保存、校验和分发；Windows 构建机上的 Release 不包含这些资产。
- 默认 ad-hoc、未公证配置仍保留；正式签名、Hardened Runtime 和公证需要维护者本地 Apple 凭据与实际验收。

## 7. 失败与回滚

- **构包或验收失败**：修复后重新验证，再创建指向修复提交的新标签；不要移动已公开标签。
- **上传中断**：用 `gh release view` 检查已存在资产，再用 `gh release upload --clobber` 补齐；必要时先转为 draft，核对后再公开。
- **需要撤下错误版本**：在 GitHub 改回 draft 或删除，再发布新的补丁版本；不要回退已发布版本的数据迁移。
- **凭据缺失**：标为 Windows 未签名预发布，待可信证书配置后再发新版本。

发布前必须确认 portable 回执对应最终 EXE，不能复用绿色 ZIP 或旧外壳的通过记录。真实校园网、WebVPN、离线播放、缓存、笔记、截图、ASR 和摘要按改动范围验收，不提交真实账号数据、私有课堂画面或密钥。
