# Third-Party Notices

本项目源代码以 **MIT + NO CLAUDE License (MITNC-1.0)** 发布（全文见 `LICENSE`，SPDX：`LicenseRef-MITNC-1.0`）。该许可证不改变以下第三方组件各自的许可证；Windows 安装包/绿色 ZIP 与 macOS arm64 发行包同时包含这些组件及其许可证文本。

| 组件 | 用途 | 许可证 | 说明 |
|---|---|---|---|
| Electron 45.8.2 | 桌面应用运行时 | MIT | 许可证全文见 `third_party/licenses/electron-MIT.txt`；发行包内同时包含 Electron/Chromium 自带许可文件 |
| FFmpeg 6.1.1 essentials build (`ffmpeg-static` 5.3.0，Windows) | 无重编码分段合并、faststart 封装 | GPL-3.0-or-later | 许可证全文见 `third_party/licenses/ffmpeg-GPL-3.0.txt`；对应源码与构建信息见 <https://github.com/eugeneware/ffmpeg-static>、<https://ffmpeg.org/download.html>、<https://www.gyan.dev/ffmpeg/builds/> |
| FFprobe (`ffprobe-static` 3.1.0，Windows) | 成片时长探测 | 二进制随 FFmpeg（GPL-3.0-or-later）；包装包 MIT | 与 FFmpeg 相同许可文本；包信息见 <https://github.com/joshwnj/ffprobe-static> |
| FFmpeg 9.1 / FFprobe 9.1（macOS arm64，Martin Riedl build `1795207104_9.1`） | 无重编码分段合并、faststart 封装、成片时长探测 | GPL-3.0-or-later | 未修改的独立可执行文件，随 DMG/ZIP 放在 `Contents/Resources/media-tools/`；许可证全文见 `third_party/licenses/ffmpeg-GPL-3.0.txt` 及包内 `Contents/Resources/media-tools/LICENSE.txt` |
| `qrcode` (npm 1.5.4) | Electron 端二维码生成 | MIT | 许可证全文见 `third_party/licenses/qrcode-MIT.txt` |
| `qrcode` (Python 8.3.1, vendored) | CLI 二维码生成 | BSD 3-Clause | 许可证全文见 `vendor/qrcode/LICENSE` |
| Electron Builder 26.18.0 | 构建/打包（devDependency，不随源码分发） | MIT | 仅构建时使用 |

## macOS arm64 FFmpeg / FFprobe 来源与合规

macOS v0.5.0 不采用 `ffmpeg-static` 的 darwin 构建，而由 `scripts/fetch-mac-media-tools.sh` 从 [Martin Riedl FFmpeg builds](https://ffmpeg.martin-riedl.de/) 的不可变 build `1795207104_9.1` 下载并校验：

| 文件 | 固定 URL | SHA-256 |
|---|---|---|
| FFmpeg 9.1（arm64） | <https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffmpeg.zip> | `1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1` |
| FFprobe 9.1（arm64） | <https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffprobe.zip> | `6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd` |

- 对应 FFmpeg 9.1 源码：<https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz>
- 上游构建脚本：<https://git.martin-riedl.de/ffmpeg/build-script>
- 源码请求入口：<https://github.com/JackWPP/buct-smartclass/issues>
- 脚本校验下载 SHA-256、`-version` 中的 `--enable-gpl` 与 `--enable-version3` 且必须不含 `--enable-nonfree`、`file` 为 arm64、`otool -L` 仅依赖系统路径（`/usr/lib/`、`/System/Library/`）；校验失败会中止打包。
- 随包保存 `Contents/Resources/media-tools/VERSION.txt`（两个二进制的完整 `-version`）、`LICENSE.txt`（GPLv3 文本）与 `SOURCE-OFFER.txt`（固定 URL/SHA、配置、源码与构建脚本、Issue 入口）。macOS 本地发行时另附 `BUCT-SmartClass-0.5.0-FFmpeg-SOURCE-OFFER.txt`；Windows-only GitHub Release 不包含该 macOS 专用文件。
- macOS 包内 FFmpeg/FFprobe 的实际版本为 **9.1**（GPLv3）；Windows 安装包/绿色版的 6.1.1 版本号不适用于 macOS 包。

## 发行包合规说明

- 通过 GitHub Releases 分发的 Windows 安装包与绿色 ZIP（如 `BUCT-SmartClass-0.5.0-win-x64-setup.exe`、`BUCT-SmartClass-0.5.0-win-x64.zip`）内含未修改的 FFmpeg 6.1.1 / FFprobe 可执行文件（`ffmpeg-static` / `ffprobe-static`）；本仓库、Release 附件及 `SOURCE-OFFER` 说明同时提供其 GPLv3 许可证文本和上游源码入口。
- macOS v0.5.0 的 `BUCT-SmartClass-0.5.0-macOS-arm64.dmg` / `.zip` 内含未修改的 FFmpeg 9.1 / FFprobe 9.1（arm64）；GPLv3 文本、随包 `SOURCE-OFFER.txt` 与 Release 附件中的源码说明共同满足对应源码提供义务。
- FFmpeg 与 FFprobe 作为独立可执行程序被调用（通过 `child_process.spawn`），本项目源代码按 MITNC-1.0 发布（不构成对第三方组件许可证的变更）。
- 如修改并重新分发 FFmpeg/FFprobe 二进制，请遵循其 GPLv3 条款并提供对应源代码。
- 本项目与北京化工大学、BUCT 智慧课堂平台及其运营方无隶属或官方背书关系；`BUCT` 仅用于说明兼容的站点。
