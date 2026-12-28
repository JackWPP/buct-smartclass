# Third-Party Notices

本项目源代码以 **MIT + NO CLAUDE License (MITNC-1.0)** 发布（全文见 `LICENSE`，SPDX：`LicenseRef-MITNC-1.0`）。该许可证不改变以下第三方组件各自的许可证；便携版发行包同时包含这些组件及其许可证文本。

| 组件 | 用途 | 许可证 | 说明 |
|---|---|---|---|
| Electron 45.8.2 | 桌面应用运行时 | MIT | 许可证全文见 `third_party/licenses/electron-MIT.txt`；发行包内同时包含 Electron/Chromium 自带许可文件 |
| FFmpeg 6.1.1 essentials build (`ffmpeg-static` 5.3.0) | 无重编码分段合并、faststart 封装 | GPL-3.0-or-later | 许可证全文见 `third_party/licenses/ffmpeg-GPL-3.0.txt`；对应源码与构建信息见 <https://github.com/eugeneware/ffmpeg-static>、<https://ffmpeg.org/download.html>、<https://www.gyan.dev/ffmpeg/builds/> |
| FFprobe (`ffprobe-static` 3.1.0) | 成片时长探测 | 二进制随 FFmpeg（GPL-3.0-or-later）；包装包 MIT | 与 FFmpeg 相同许可文本；包信息见 <https://github.com/joshwnj/ffprobe-static> |
| `qrcode` (npm 1.5.4) | Electron 端二维码生成 | MIT | 许可证全文见 `third_party/licenses/qrcode-MIT.txt` |
| `qrcode` (Python 8.3.1, vendored) | CLI 二维码生成 | BSD 3-Clause | 许可证全文见 `vendor/qrcode/LICENSE` |
| Electron Builder 26.18.0 | 构建/打包（devDependency，不随源码分发） | MIT | 仅构建时使用 |

## 发行包合规说明

- 通过 GitHub Releases 分发的 `BUCT-SmartClass-0.3.0-portable.exe` 内含未修改的 FFmpeg/FFprobe 可执行文件；本仓库及 Release 附件同时提供其 GPLv3 许可证文本和上游源码入口。
- FFmpeg 与 FFprobe 作为独立可执行程序被调用（通过 `child_process.spawn`），本项目源代码按 MITNC-1.0 发布（不构成对第三方组件许可证的变更）。
- 如修改并重新分发 FFmpeg/FFprobe 二进制，请遵循其 GPLv3 条款并提供对应源代码。
- 本项目与北京化工大学、BUCT 智慧课堂平台及其运营方无隶属或官方背书关系；`BUCT` 仅用于说明兼容的站点。
