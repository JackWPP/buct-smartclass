# Third-Party Notices

本项目源代码以 **MIT + NO CLAUDE License (MITNC-1.0)** 发布（全文见 `LICENSE`，SPDX：`LicenseRef-MITNC-1.0`）。该许可证不改变以下第三方组件各自的许可证；Windows 绿色 EXE/ZIP 与 macOS arm64 发行包同时包含这些组件及其许可证文本。

| 组件 | 用途 | 许可证 | 说明 |
|---|---|---|---|
| Electron 45.8.2 | 桌面应用运行时 | MIT | 许可证全文见 `third_party/licenses/electron-MIT.txt`；发行包内同时包含 Electron/Chromium 自带许可文件 |
| FFmpeg 6.1.1 essentials build (`ffmpeg-static` 5.3.0，Windows) | 无重编码分段合并、faststart 封装 | GPL-3.0-or-later | 许可证全文见 `third_party/licenses/ffmpeg-GPL-3.0.txt`；对应源码与构建信息见 <https://github.com/eugeneware/ffmpeg-static>、<https://ffmpeg.org/download.html>、<https://www.gyan.dev/ffmpeg/builds/> |
| FFprobe (`ffprobe-static` 3.1.0，Windows) | 成片时长探测 | 二进制随 FFmpeg（GPL-3.0-or-later）；包装包 MIT | 与 FFmpeg 相同许可文本；包信息见 <https://github.com/joshwnj/ffprobe-static> |
| FFmpeg 9.1 / FFprobe 9.1（macOS arm64，Martin Riedl build `1795207104_9.1`） | 无重编码分段合并、faststart 封装、成片时长探测 | GPL-3.0-or-later | 未修改的独立可执行文件，随 DMG/ZIP 放在 `Contents/Resources/media-tools/`；许可证全文见 `third_party/licenses/ffmpeg-GPL-3.0.txt` 及包内 `Contents/Resources/media-tools/LICENSE.txt` |
| `qrcode` (npm 1.5.4) | Electron 端二维码生成 | MIT | 许可证全文见 `third_party/licenses/qrcode-MIT.txt` |
| `qrcode` (Python 8.3.1, vendored) | CLI 二维码生成 | BSD 3-Clause | 许可证全文见 `vendor/qrcode/LICENSE` |
| `sherpa-onnx-node` 2.0.4 及平台运行时 | 本地 SenseVoice Small / Silero VAD 推理 | Apache-2.0 | 上游 <https://github.com/k2-fsa/sherpa-onnx>；原生二进制按平台解包，不随安装包内嵌模型权重 |
| TinyASR WebAssembly（固定 `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`） | 本地中文识别、逐字时间戳 | Apache-2.0 | 上游 <https://github.com/dkaraush/tinyasr>；模型发布方 Telegram Messenger；许可证全文见 `third_party/licenses/tinyasr-Apache-2.0.txt` |
| SenseVoice Small int8 2025-09-09 / Silero VAD | 按需下载的本地语音识别模型与语音活动检测模型 | FunASR Model Open Source License Agreement v1.1 / 对应上游许可 | 模型协议全文见 `third_party/licenses/sensevoice-FunASR-Model-License-1.1.txt`；来源与校验值见下节 |
| Markmap (`markmap-view` 0.18.13) | 本地思维导图渲染与导出 | MIT | 上游 <https://github.com/markmap/markmap>，浏览器资产完全本地加载；不引入 HTML 解析链 |
| JSZip 3.10.2 | 完整学习包与图片归档 | MIT | 上游 <https://github.com/Stuk/jszip> |
| `tar-stream` 3.3.0 / `unbzip2-stream` 1.4.3 | 官方模型归档的安全流式解压 | MIT | 只提取白名单模型文件，不执行归档内容 |
| Electron Builder 26.18.0 | 构建/打包（devDependency，不随源码分发） | MIT | 仅构建时使用 |

## 本地 AI 模型来源与完整性

模型不内嵌在安装包中，用户在“AI 复习设置”中主动下载后保存到本机 `userData/data/models/`。下载支持 Range 断点续传、取消、字节数检查和 SHA-256 校验；损坏文件不会加载。

| 组件 | 固定来源 | 大小 | SHA-256 |
|---|---|---:|---|
| SenseVoice Small int8 2025-09-09 | <https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2> | 165,783,878 字节 | `7305f7905bfcf77fa0b39388a313f3da35c68d971661a65475b56fb2162c8e63` |
| Silero VAD | <https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx> | 643,854 字节 | `9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6` |
| TinyASR 中文模型 `zh.tzf.gz`（解压后为 `zh.tzf`） | <https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz> | 37,248,428 字节；解压后 49,852,403 字节 | 压缩包 `533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59`；模型 `77e634e6b16298862169df056b9f279dc9d4fd13f982eccc4f690c86a35e1bdd` |

- SenseVoiceSmall 名称和作者归属必须保留；模型许可以 FunASR Model Open Source License Agreement v1.1 为准，不能仅按 sherpa-onnx 代码的 Apache-2.0 推断模型权重许可。
- 解压仅接受归档内的 `model.int8.onnx` 与 `tokens.txt`，不执行模型或归档中的代码。官方测试音频不属于运行时必需内容，不随应用安装。
- TinyASR 中文模型来自 Telegram Messenger 的 Hugging Face 仓库，代码和模型均为 Apache-2.0。官方源不可用时允许使用 `hf-mirror.com` 镜像；两种来源使用完全相同的字节数与 SHA-256，校验失败不会加载。中文模型及配套 VAD 先校验 `.gz` 压缩包，再限制解压大小并校验原始文件。TinyASR VAD（`silero_vad.onnx.gz`）压缩包为 1,936,861 字节，SHA-256 `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13`；解压后为 2,204,103 字节，SHA-256 `f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31`。WASM 单线程与双线程二进制的固定版本和摘要记录于 `desktop/vendor/tinyasr/source.json`。
- DeepSeek、Magpie 或其他云端模型由用户自行配置，其服务条款、内容上传边界与费用不由本项目许可决定；本机 Magpie 网关也可能转发到云端上游。

## macOS arm64 FFmpeg / FFprobe 来源与合规

macOS v0.7.0 不采用 `ffmpeg-static` 的 darwin 构建，而由 `scripts/fetch-mac-media-tools.sh` 从 [Martin Riedl FFmpeg builds](https://ffmpeg.martin-riedl.de/) 的不可变 build `1795207104_9.1` 下载并校验：

| 文件 | 固定 URL | SHA-256 |
|---|---|---|
| FFmpeg 9.1（arm64） | <https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffmpeg.zip> | `1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1` |
| FFprobe 9.1（arm64） | <https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffprobe.zip> | `6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd` |

- 对应 FFmpeg 9.1 源码：<https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz>
- 上游构建脚本：<https://git.martin-riedl.de/ffmpeg/build-script>
- 源码请求入口：<https://github.com/JackWPP/buct-smartclass/issues>
- 脚本校验下载 SHA-256、`-version` 中的 `--enable-gpl` 与 `--enable-version3` 且必须不含 `--enable-nonfree`、`file` 为 arm64、`otool -L` 仅依赖系统路径（`/usr/lib/`、`/System/Library/`）；校验失败会中止打包。
- 随包保存 `Contents/Resources/media-tools/VERSION.txt`（两个二进制的完整 `-version`）、`LICENSE.txt`（GPLv3 文本）与 `SOURCE-OFFER.txt`（固定 URL/SHA、配置、源码与构建脚本、Issue 入口）。GitHub Release 双平台发行时同步附带 `BUCT-SmartClass-<version>-macOS-FFmpeg-SOURCE-OFFER.txt`（由 `desktop/build/macos-arm64/SOURCE-OFFER.txt` 生成）。
- macOS 包内 FFmpeg/FFprobe 的实际版本为 **9.1**（GPLv3）；Windows 绿色版的 6.1.1 版本号不适用于 macOS 包。

## 发行包合规说明

- 通过 GitHub Releases 分发的双平台（Windows x64 + macOS arm64）发行包均包含对应平台的未修改 FFmpeg / FFprobe 独立可执行文件与许可证文本：
  - Windows x64 安装包、便携版与绿色 ZIP（`BUCT-SmartClass-<version>-win-x64-setup.exe` / `-portable.exe` / `-win-x64.zip`）内含未修改的 FFmpeg 6.1.1 / FFprobe 可执行文件（`ffmpeg-static` / `ffprobe-static`）；本仓库与 Release 附件同时提供 `ffmpeg-GPL-3.0.txt` 和上游源码入口。
  - macOS arm64 发行包（`BUCT-SmartClass-<version>-macOS-arm64.dmg` / `.zip`）内含未修改的 FFmpeg 9.1 / FFprobe 9.1（arm64）；GPLv3 文本、包内 `Contents/Resources/media-tools/SOURCE-OFFER.txt` 与 Release 附件 `BUCT-SmartClass-<version>-macOS-FFmpeg-SOURCE-OFFER.txt` 共同满足对应源码提供义务。
- FFmpeg 与 FFprobe 作为独立可执行程序被调用（通过 `child_process.spawn`），本项目源代码按 MITNC-1.0 发布（不构成对第三方组件许可证的变更）。
- 如修改并重新分发 FFmpeg/FFprobe 二进制，请遵循其 GPLv3 条款并提供对应源代码。
- 本项目与北京化工大学、BUCT 智慧课堂平台及其运营方无隶属或官方背书关系；`BUCT` 仅用于说明兼容的站点。
