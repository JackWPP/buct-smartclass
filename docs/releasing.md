# 发布流程

GitHub CI/Release 负责 **Windows x64 桌面端与 Python CLI**。macOS 应用代码和本地打包脚本继续保留，由维护者在本地构建、签名、公证、验收和分发。

## 发布前检查

```bash
node scripts/release-preflight.mjs --tag v0.6.0 --notes-out release/RELEASE_NOTES_v0.6.0.md
```

脚本检查：

- `desktop/package.json`、`pyproject.toml`、`smartclass.py` 的版本一致，标签等于 `v<version>`；
- `CHANGELOG.md` 有对应 `## [version]` 段落，或 `release/RELEASE_NOTES_<tag>.md` 已写好；
- Windows portable EXE、绿色 ZIP、各自 `.sha256`、Python wheel/sdist 和许可证资产的清单完整且不重名；
- portable 使用每次启动独立的 `$PLUGINSDIR`。当前 electron-builder 26.18.0 必须配置 `unpackDirName: true` 才会省略 `UNPACK_DIR_NAME`，不能按旧说明配置 `false`；
- 生成 Release 正文，优先使用专用 Release Notes。

本地建议先运行：

```bash
cd desktop
npm ci
npm test
cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-release.ps1 -SkipInstall
uv run --frozen python -m unittest discover -s tests -v
uv build --out-dir release
```

Windows 一键构建会从**最终 portable EXE** 验证首窗、初始化期/稳定期第二实例、焦点交接、真实视频、时间点预览、FFmpeg 截图、SQLite 写入和重启续播、TEMP 清理。脚本会用随包 FFmpeg 生成短合成视频。真实短音频与模型通过环境变量提供时，还会串行验证 SenseVoice 和 TinyASR；没有这些测试资源时，不能声称 CI 已验证离线 ASR。

绿色 ZIP 另行检查包结构、中文/空格路径启动及是否混入测试数据。`-SkipPortableTest` / `-SkipStartupTest` 只用于诊断，不是发布通过。

## 标签与 GitHub Actions

发布标签必须由维护者明确创建并推送，普通功能提交与 `main` 推送不会自动创建公开 Release。

```bash
git tag -a v0.6.0 -m "v0.6.0"
git push origin v0.6.0
```

Release 工作流依次执行：

1. **meta**：版本、标签、CHANGELOG/发布说明和 Windows 签名密钥检查；
2. **windows**：测试、portable EXE + 绿色 ZIP、ASAR/布局检查、实际启动与离线功能验收、SHA-256；配置证书时签名并验签；
3. **python**：测试并构建 wheel / sdist；
4. **publish**：下载全部产物，核对清单，生成 `SHA256SUMS.txt`，先写 draft，核对资产数量后公开。

`workflow_dispatch` 需要填写一个已有标签。`publish` 默认关闭，只保留 Actions artifacts，勾选后才上传 Release。所有任务检出所填标签，标签必须指向待验收的提交。重复运行使用 `gh release upload --clobber` 覆盖同名资产，不重新打包或删除无关历史附件。

## Windows 签名密钥

在仓库 Settings → Secrets and variables → Actions 中配置：

| Secret | 用途 |
|---|---|
| `WINDOWS_CERTIFICATE_PFX_BASE64` | 含私钥的 Windows 代码签名 PFX/P12 文件 Base64 |
| `WINDOWS_CERTIFICATE_PASSWORD` | PFX 密码 |

两项齐全时启用 `-RequireSignature` 和 Authenticode 验证，覆盖 portable EXE、原生启动器、Electron 核心、绿色副本与媒体工具。未配置时产物标为 **Windows 未签名预发布**，不会冒充可信签名正式包。

证书和私钥不写入仓库或 Release，仅通过 Actions Secrets 注入。自签证书不作为公共分发信任方案，不要求用户关闭 SmartScreen、安全软件或 UAC。

## 产物

| 类型 | 资产 |
|---|---|
| Windows 主产物 | `BUCT-SmartClass-<v>-portable.exe`（双击运行）+ `.sha256` |
| Windows 回退 | `BUCT-SmartClass-<v>-win-x64.zip`（完整解压后运行）+ `.sha256` |
| CLI | `buct_smartclass-<v>-py3-none-any.whl`、`buct_smartclass-<v>.tar.gz` |
| 许可证 | `LICENSE`、`THIRD_PARTY_NOTICES.md`、`ffmpeg-GPL-3.0.txt` |
| 统一校验 | `SHA256SUMS.txt` |

portable 每次启动解包到 TEMP 的唯一 `$PLUGINSDIR/app`，正常退出清理，数据保存在独立的 Electron `userData`。绿色 ZIP 通过 `.buct-green` 把数据放在同目录 `userdata/`，适用于 TEMP 不可写或不可执行的环境。两种形态都不需要安装或卸载注册信息。

## macOS：本地手动打包

```bash
cd desktop
npm ci
npm run dist:mac
```

- 仅支持 macOS 13+ Apple Silicon，不生成 Intel/Universal 包。
- `scripts/fetch-mac-media-tools.sh` 校验固定版本 FFmpeg/FFprobe，并生成许可证、源码提供说明和版本文件。
- DMG/ZIP 由维护者本地保存、校验和分发，GitHub Release 工作流不收集。
- 默认 ad-hoc、未公证配置仍保留；正式签名、Hardened Runtime 和公证需要维护者本地 Apple 凭据与实际验收。

## 失败与回滚

- **构包或验收失败**：修复后重新验证，再创建指向修复提交的新标签；不要移动已公开标签。
- **publish 中断**：保留 draft，重跑 publish 补齐清单后再公开。
- **需要撤下错误版本**：在 GitHub 改回 draft 或删除，再发布新的补丁版本；不要回退已发布版本的数据迁移。
- **凭据缺失**：标为 Windows 未签名预发布，待可信证书配置后再发新版本。

## 发布前仍需人工确认

- GitHub 托管 runner 的工作流、可信证书签名和实际上传，需要真实运行验证；本地通过记录不能替代这些项目。
- portable 的本地回执必须对应最终 EXE，不能复用绿色 ZIP 或旧外壳的通过记录。
- macOS 本地构建、签名、公证、Gatekeeper 和真实启动由维护者验收。
- 发布前检查真实校园网、WebVPN、离线播放、缓存、笔记、截图、ASR 和摘要流程，不提交真实账号数据、私有课堂画面或密钥。
