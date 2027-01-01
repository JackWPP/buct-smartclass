# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的基本格式，版本号使用语义化版本。

## [Unreleased]

## [0.8.0] - 2027-01-02

### Added

- **Tailscale 双机绑定**让校外电脑经校园电脑访问智慧课堂和播放录播。支持探测 P2P 直连、Tailnet 节点中继及 DERP 中继，并在重启后恢复已保存的配对。
- **共享登录与后台运行**支持任一端扫码、加密保存校园端会话、关窗后驻留托盘和每 15 分钟保活。可以在设置里启用随系统登录启动。
- **校园主机 AI**支持转写、录播与课次摘要、知识库综合生成。客户端显示任务进度，下载完成后的成果可离线查看和导出。

### Fixed

- 中转连接失效后自动重试可安全重放的请求。录播转发保留 Range 和缓存校验头，签名链接刷新后可复用缓存。
- AI 成果在客户端保存后才会标记为完成。保存失败和缺少副本的既有任务可重新同步成果。
- 播放器返回进入前的页面，知识库讲义可返回列表，从扫码登录打开双机绑定设置后可返回登录。
- macOS 桌面应用可以识别安装在 GUI PATH 之外的 Tailscale CLI。检测失败时在双机绑定面板提供诊断详情。

## [0.7.0] - 2026-12-31

### Added

- **纯音频虚拟 MP4 直取与零缓存转写（`/stream-audio/`）**：新增纯 JS `mp4-audio-extractor.js`，直接解析远端 MP4 的 `moov`/`stco`/`co64` 音轨偏移表并重建紧凑纯音频流送入转写，常规课程仅拉取约 **2.4% 流量**（省流 ~97.6%）、**0 本地 MP4 缓存落盘**、转写完成或取消后自动清理临时 WAV；内置首包 `multipart/byteranges` 逐字节一致性自检与小分片宏合并自适应调度，兼容智慧课堂不同 VOD 节点的限速与边界特性。
- **PI Agent Runtime 内核与“一次课”多模态知识体系化**：新增 `pi-agent-runtime.js`、`visual-evidence-collector.js`、`weekly-synthesis-service.js` 与 `knowledge-vault.js`，以**一次课（连堂 2–4 节）**为第一主单元，融合全部课节转写、`VGA` 课件与 `Video1` 板书实拍帧，生成含章节讲义、跨讲概念图谱、公式推导、考前自测、术语表与可点击内联证据锚点的本地 Markdown 知识库（`vault/`）与 SQLite `knowledge_docs` 索引。
- **VideoAgent 式免下载双机位抽帧与实时按需抓帧**：在线课程无需下载视频，通过 HTTP Range `-noaccurate_seek -ss` 前置跳转按需抽取 `VGA` 与 `Video1` 关键帧，结合 16×16 RGB 感知去重与 RAM 头部缓存大幅削减带宽；向 PI Agent 开放 `capture_video_frame` 实时补帧工具，遇到关键公式或板书推导时现场按时间戳抓取高清单帧送 VLM 核验。
- **暖纸墨韵旗舰主界面与校园网核心体验**：正式将暖纸墨韵（`course-library`）设为默认主界面；新增 **7 天交互课表（`#/timetable`）**（直连官方 `/SchoolYear/Select` 学期与 BUCT 错峰作息节次、每卡代表一次课、支持一键连播/整次课下载/PI 总结）、**双画面同步回放**（单画面/画中画/并排对照/一键互换）、**本地知识库（`#/vault`）** 与跨课程 `Cmd/Ctrl+K` 全局检索。
- **Agent-native 可安装 Node CLI 与内置 MCP Server（`buct-sc`）**：新增 `cli/` 独立包与 `scripts/install-node-cli.{ps1,sh}`，支持终端扫码登录、`doctor`、`whoami`、`courses --by-day/--by-week`、`timetable`、`inspect`、`study`、`pipeline` 以及标准 stdio MCP Server（`buct-sc mcp`），向第三方 Agent 安全暴露课程、课表、转写与知识库。
- **全格式学习包导出与品牌视觉重构**：`study-cli` 与 MCP 完整打通一次课 `knowledge_docs` 的 `markdown`（自动拷贝配图）、`obsidian`（专属 YAML frontmatter 与 Callouts）、`json`、`DEFLATE zip`（含 `index.md`、`obsidian.md`、`mindmap.md`、逐节 `.vtt`/`.srt` 与图片资产）4 种导出；同步重绘暖纸墨韵矢量图标、1024×1024 Retina 图标、7 尺寸 `.ico` 与全套宣传素材。
- **Windows x64 + macOS arm64 双平台自动构建与发布**：恢复并加固 GitHub Actions CI & Release 双端流水线，同时发布 Windows 安装版（NSIS 自定义目录）、便携单文件 EXE、绿色 ZIP、macOS arm64 DMG/ZIP、Python wheel/sdist 及统一 `SHA256SUMS` 与构建证明。

### Changed

- **SenseVoice 本地多核提速与转写清洗**：解除本地 SenseVoice 默认单线程与 2 线程硬上限（8 核及以上自动扩展至 4 线程，实测 49 分钟课程提速 2.36×）；新增 `<|...|>` 特殊标记清洗、短语气词过滤、跨窗去重与短句合并，句段数量精简约 45%–52%。
- **PI Agent 长课上下文压缩与截断自愈**：新增无损传输层消息压缩、4 路并发只读工具调度、默认输出上限提升至 16384（遇截断自动升至 32768 并拆分重试）、中途空响应原生重试与重复章节拦截，3 课时多模态总结累计 Token 下降 54.6%、轮次减少近半。
- **长程批量任务稳定性升级**：`PipelineService` 新增运行期 8 分钟自动会话保活心跳、取消/暂停即时中断与进度归零、`transcribeOnly` 自动落盘 SQLite `ai_states`、流式会话句柄严格关闭（0 泄漏），通过两门课 12 课时（约 9 小时）含暂停恢复与模拟崩溃重启的端到端压测。

### Fixed

- **修复第二教学楼 C/D 栋 19.2% 课程时长翻倍问题（JS + Python 双端）**：自动识别并去重 `ResourceMode: 1` 与 `ResourceMode: 0` 重复录播分段，准确还原 45 分钟单节时长并避免重复下载与转写；跳过已过期 404 的冗余分段。
- **修复 macOS 第二实例启动卡死与 App Translocation 兼容**：`desktop/main.js` 在非 Windows 平台改用 `fs.lstatSync` 检测 Chromium `SingletonLock` 软链；`tinyasr-worker.js` 改用 `require.main === module` 避免 `/var` → `/private/var` 路径不匹配；修复 `fetch-mac-media-tools.sh` 的 `otool -L` 非系统动态库检查，修复 `release.yml` macOS ad-hoc / Developer ID 签名分支配置与 Gatekeeper 提示。
- **修复 Windows 打包、FFmpeg 取消锁竞争与 CLI/MCP 多项缺陷**：修复 `runProcess` 取消时不等子进程退出导致的 Windows `EPERM` 临时文件残留；修复 `buct-sc inspect`、`login` 二维码渲染、`vpn login` 密码回显、`mcp-server` 非对象 JSON 崩溃、`smartclass_get_session` 参数与路径脱敏，以及 `smartclass.py` 损坏会话报错与 `study help` 转发问题。

## [0.6.0] - 2026-12-30

### Added

- **双视角学习中心**：播放器成为默认入口，合并在线课程与本地媒体；教师画面/课件录屏支持单视角切换、主画面加同步小窗聚合、等分对照和主次交换，两路使用各自的段级时间轴并共享课程整体进度。
- **免完整下载的 AI 学习链路**：在线课程无需完整缓存即可分析当前视角；多段通过 `online.ffconcat` 按需连续读取，转写/关键帧/总结保存到数据目录，结果同步持久化到 SQLite。
- **Agent 学习成果接口**：`sc study list/show/export` 以纯 JSON 发现、读取并导出已有转写、总结、笔记与带图学习包，复用桌面端数据与导出模块。
- **精确时间点画面**：预览与正式截图按整体时间选择正确分段，快速 seek 后精确取帧；缩略图单线程、有界缓存并隔离过期请求。
- **学习中心与复习工作台**：播放器升级为播放/复习统一界面，新增 0.5×–3× 倍速、AB 难点循环、章节标记、按需缩略图、暂停逐帧、数字百分比定位、快捷键帮助，以及“复习笔记 / 逐字稿 / 思维导图 / 自测问答”四个联动视图。
- **TinyASR 本地中文转写**：接入 Telegram 开源 TinyASR 官方 WebAssembly，支持中文逐字时间戳、逐句分段与回跳、最多两个低优先级工作线程；固定运行时摘要，中文模型和配套 VAD 按需下载，分别校验 `.gz` 压缩包与解压后的模型。支持 TinyASR 单独初转或 `tinyasr-aligned` 的本地时间轴 + DeepSeek 校订。
- **多后端转写**：新增本地 SenseVoice Small + Silero VAD sidecar、DeepSeek ASR、OpenAI-compatible 转写与 whisper.cpp 统一段落契约；本地句级与云端块级时间精度显式区分，支持静音空块、逐块缓存、取消、失败恢复与多分段课程内部无损合并。
- **本地时间轴 + DeepSeek 校订**：可选 `deepseek-aligned` 模式先由 SenseVoice 建立真实句段边界，再由 DeepSeek 只按原 ID 校订文字；校验编号完整性与异常长度，兼顾术语准确性和逐句回跳。
- **真实长课 harness**：每次生成以 `metricsRunId` 记录 Map/Reduce/视觉/问答的预算、prompt/completion/reasoning/answer token、节点、尝试次数、耗时和截断；`meta.stageTimings` 保存阶段耗时，Reduce 有独立原子检查点。真实课程报告检查有效章节、自测题、时间戳、degraded 状态和模型身份，并保留失败结果与恢复记录。
- **上下文工程与内容驱动归并**：Map 使用课程定位、逐句原文、证据白名单和相关画面的结构化 JSON，章节与知识点按内容组织，不按固定数量预压缩；真实截断才进入 degraded 回退。
- **分层课程复习文档**：转写按知识块执行 Map/分层 Reduce，支持场景切换/相似帧去重/定时兜底抽帧，正式章节和知识点必须引用真实 F/T 证据；不再接受无证据章节使用模型自填时间。文本、视觉、ASR 和 prompt 配置均进入缓存指纹。
- **百炼多模态学习模型**：默认通过 Magpie 使用 `bailian/deepseek-v4.1-flash-1214` 处理课程文本、关键帧与校订，旧默认模型配置自动迁移；文本与真实 JPEG 视觉连通已分别实测。Map/Reduce 为推理 token 与结构化回答预留 16384/32768 输出上限，避免只计算答案长度造成截断。
- **独立模型适配层**：文本、视觉、ASR 分别配置 Magpie、DeepSeek 或 OpenAI-compatible provider、Base URL、模型和加密 Key；支持模型模态展示、连接测试、JSON mode 回退、截断检测、限流重试和独立 DeepSeek `/v1/tools/asr` 端点。
- **复习导出与问答**：自测题含答案、依据和掌握状态，单课追问先检索原句再回答并引用；支持 Markdown、Obsidian、完整学习包 ZIP、JSON、SRT、WebVTT、Markmap Markdown、SVG 与 PNG 导出。
- **本地模型管理**：SenseVoice 官方固定归档和 Silero VAD 支持断点下载、取消、SHA-256 校验与白名单解压，安装包不强制携带模型；sherpa-onnx 与 sidecar 按平台解包。
- **Windows portable 真实验收**：从最终 EXE 验证初始化期/稳定期第二实例、离线入口、真实课程卡片、播放器可见性、全屏点击、视频 seek、时间点预览、SQLite 重启续播、TEMP 清理，以及两种本地 ASR 的真实短音频与线程数。
- 新增 `scripts/study-real-course.mjs` 真实课程基准入口与 `scripts/verify-study-renderer.mjs` Electron CDP 深度验收脚本。

### Changed

- **Windows 交付改为单文件 EXE + 绿色 ZIP**：`BUCT-SmartClass-<version>-portable.exe` 双击即可运行，无需安装；每次启动在 TEMP 的唯一目录解包完整运行时。绿色 ZIP 作为 TEMP 受限环境的回退，不再生成或要求 NSIS 安装器。
- **发布改为本机直接上传**：停用 GitHub Actions 并移除工作流配置，Windows 与 Python 产物均由维护者本地构建、验收、计算校验值后通过 `gh release` 上传。
- 同时只允许一个复习生成任务；本地 ASR 改为独立低优先级子进程，默认单线程、较短 VAD 句段；FFmpeg/Whisper 限制线程，桌面测试改为单并发，避免高负载并行导致系统卡顿。
- 模型连通测试使用真实 128×128 JPEG 和足够的输出预算，兼容带推理的 Magpie/DeepSeek 模型；静音 ASR 空文本按合法空块继续处理，不再中断整课。
- 多分段缓存和在线课程均不要求用户先手工合并成片；在线 AI 使用连续时间轴按需取流，显式下载仍保留无损合并与时长校验。
- 本地 ASR 共用按课程内容签名隔离的 16 kHz 单声道音频，原子写入避免半截 WAV 被复用；切换引擎或云端分块无需重复提取整课音频。普通转写缓存与文本/视觉模型解耦，只有校订结果随校订模型变化，切换总结模型不会重跑 ASR。校订按 24 句分批执行，失败批次保留本地原文；课程问答扩展概念检索，模型引用不可信时返回真实原文和可跳转依据。

### Fixed

- 修复控制栏横向溢出导致全屏按钮不可点击的问题，增加窄窗口/高缩放布局、全屏内双视角控制，并采用真实 Electron CDP 点击验收。
- 修复在线摘要被旧缓存门禁隐藏、视觉摘要缺少思维导图，以及隐藏面板初始化导图产生 `scale(0)` 空白的问题；旧结果会补齐并持久化导图。
- 修复不同分段长度的双视角直接比较段内时间、截图将全局时间误用于当前分段，以及仅解析在线课程便显示为已缓存的问题。
- 真实 90 分钟公开课验收发现整课顺序抽帧和模型输出截断问题：改为按实际分段时长定点取帧、重复图片去重、逐帧断点缓存，视觉批次可降批恢复，汇总限制输出结构并提高预算。
- 修复 Electron 原生运行时的 `External buffers are not allowed`：本地 sidecar 改为在 JS 中解析 PCM16 WAV 并复制样本，VAD 使用复制模式，确保安装包内也能执行识别。
- 修复视觉笔记变化仍复用旧知识块、DeepSeek 校订失败丢失本地转写、静音空块被误判为失败，以及在线播放签名 URL 刷新计数提前递增的问题。
- 修复首次点击本地播放时媒体服务尚未建立导致误判不可播放的问题；修复摘要任务 Promise 的登记与退出等待，TinyASR 模型下载支持取消，本地识别完成或取消后等待子进程实际退出，避免 portable 清理 TEMP 时仍占用文件。
- 修复 portable 重复启动共用固定 TEMP 目录、可能删除首实例文件的问题：当前 electron-builder 26.18.0 使用 `unpackDirName: true` 省略 `UNPACK_DIR_NAME`，每次启动进入独立 `$PLUGINSDIR/app`；发布前实际验证初始化期与稳定运行期第二实例。
- 修复 Windows PowerShell 5 按 ANSI 读取含中文 `package.json` 导致一键构建无法开始的问题，发布脚本显式使用 UTF-8；损坏的 NSIS 中间归档不再复用。
- 修复绿色 ZIP 先由 electron-builder 生成、又被 7-Zip 追加而造成的重复文件与体积翻倍；最终压缩前清理中间包并重新创建。
- 修复长文本 Map/Reduce 截断导致整课失败的问题：按真实句段保留分块转写并缓存，归并失败时保留已验证的分块内容与信息缺口，不重复请求已完成音频。降级归并允许一次提高预算的恢复，仍失败则拆小组，成功后清除降级状态。
- 修复超过前 500 条的字幕证据无法定位的问题：打开这类证据时按原句筛选并高亮，同时保留播放位置跳转。真实 Electron 验收分别覆盖字幕证据、图片弹窗和 150% 缩放控制栏。
- 修复总结缓存未包含转写内容而跨 ASR 引擎错配句段时间的问题：缓存键同时绑定完整转写、画面笔记和提示词内容；限制每块输出长度，章节证据无效时保留原文并生成有依据的回退自测题。

### Verified

- 桌面端 152 项、Python 27 项测试通过，88 个 JavaScript 文件静态检查通过；在线多段媒体实测保持未完成缓存状态，仍能生成带证据摘要并写入 SQLite。
- 真实分块下载达到 3 路并行并保留播放槽位，实测首轮约 9.47 MB/s、恢复后区间约 12.54 MB/s；暂停后只补缺失 Range。
- 真实 89 分 58 秒公开双视角课程完成播放器与视觉摘要验收：36 张分时段画面、8 个校验章节、10 个知识点、6 道自测题和 51 个思维导图节点；修复低分辨率内容误读后重新生成，Agent 成功导出带图 Markdown。本轮未启用 ASR。
- Electron CDP 实际点击覆盖双路同步、单视角/聚合/等分布局、主次交换、全屏进出与 150% 缩放控制栏，控制台无异常。
- 真实 90 秒法律课程音频：DeepSeek ASR 约 3 秒返回 2 个块级时间段；SenseVoice Small 约 11.6 秒返回 26 个句级时间段；DeepSeek 校订将“周志权”纠正为“留置权”且保持 `8870–10092ms` 时间戳不变。
- TinyASR 官方 WASM 单/双线程约 8.10 / 5.78 秒完成同一段音频；正式 `TranscriptionService` 双线程约 6.36 秒返回 14 个句级时间段，播放器内真实点击设置验收通过。完整 89 分 58 秒 DeepSeek 课程生成 63 个完整块级转写、7 章、12 个知识点、6 道自测题与 5 个导图分支。
- 百炼 `deepseek-v4.1-flash-1214` + TinyASR 完成同一节完整课程：834 个句级时间段、5 个有效章节、10 个知识点、6 道带依据自测题、5 个思维导图分支，用时约 9 分 9 秒；搜索并点击 T600 精确跳转至 3980.84 秒的第二分段，实际画面加载与控制台检查通过。
- 新上下文契约与恢复验收：最终得到 14 个章节、35 个知识点、32 道带依据自测题，零降级节点。一个 Reduce 截断组经提高预算恢复成功，14 个 Map 全部命中缓存，恢复归并约 161 秒；指标文件、逐节点检查点、问答、Markdown 和真实页面验收均通过。
- 完整 SenseVoice 同课验收：1460 个句级时间段，覆盖至 5395.712 秒，3 个章节、6 个知识点、4 道自测题、5 个导图分支；百炼 19 次调用零截断，112,651 个输出 token 中 77,412 个为推理 token，约 18 分 32 秒完成全链路，严格质量门禁通过。
- 标签已嵌入播放器工具栏并验证添加/删除与 SQLite 持久化；缩略图支持前后 5 秒闲时预取、请求复用、每轨 64 张磁盘缓存，思维导图修复隐藏初始化空白与长文本过度缩小。
- 真实 3 分 21 秒中文课程完成四轮对比：SenseVoice 句级转写、DeepSeek 块级转写、DeepSeek 校订 + 本地时间轴、DeepSeek 视觉融合；最终生成 6 个校订句段、3 个章节、5 个知识点与 5 道自测题，全部章节证据有效，视觉版生成 4 个章节。
- Magpie 路由 DeepSeek 的文本与真实 JPEG 视觉连通通过；DeepSeek 直连 ASR、文本总结与带证据问答通过；SenseVoice 官方模型下载校验和低优先级单线程识别通过。
- Electron CDP 合成视频验收覆盖真实媒体加载、逐字稿跳转、思维导图、自测、章节、AB 状态和模型设置，未发现渲染异常。
- Windows 0.6.0 portable EXE 完整构建与真实验收通过：初始化期/稳定期第二实例、焦点交接、离线课程卡片、可见播放器、播放/暂停/seek、全屏点击、时间点 JPEG 预览、源画面 PNG、SQLite 笔记/标签/进度及重启续播均通过；两次正常退出均清理 TEMP 且无核心或 ASR 子进程残留。最终 EXE 中 SenseVoice 以单线程、TinyASR 以双线程完成真实 5 秒课程音频识别。
- 绿色 ZIP 回退包在中文/空格路径完成结构、首窗、初始化期第二实例、单窗口、renderer bootstrap 和正常退出验收；EXE/ZIP 的 SHA-256 均已核对。当前构建没有 CA 代码签名，明确标记 Windows 未签名预发布。

## [0.5.0] - 2026-12-29

### Added

- **SQLite 内容仓库**：标签、课程收藏、播放进度、临时笔记、截图索引、分块缓存清单与 AI 任务改存 `<userData>/data/content.db`，由独立 worker 通过内置 `node:sqlite` 访问；首次启动自动备份并迁移旧 `favorites.json`、`downloads.json`、`cache-tasks.json`、`media-library.json`，重复启动不会重复导入。
- **统一分块媒体引擎**：在线播放、边播边存与显式缓存共享同一份分块数据，拖动和回看直接命中已缓存块；请求按播放头优先级合并，支持并发自适应、断流重试、签名地址刷新、服务器忽略 Range 时单次顺序填充、暂停/继续及 SQLite 清单恢复。
- **下载任务接入统一引擎**：新入队的桌面端下载任务先通过同一分块引擎取流，完成的单段/分段导出到原下载目录，再走 FFmpeg 合并与校验；下载进行中或暂停时可在下载管理点击“边下边播”，按已完成分块播放并让其余分块按需补齐。历史任务保持旧路径兼容。
- **直连 / WebVPN 自动路线恢复**：媒体请求连续传输失败后，主进程探测校园直连或验证已保存 WebVPN ticket，切换可用路线、更新设置并向渲染层提示，再刷新签名地址重试一次；带冷却以避免频繁抖动。
- **临时笔记与课堂截图**：播放器新增笔记面板，草稿自动保存、可转为正式笔记并按时间点跳转；截图由主进程通过 FFmpeg 从源画面生成 PNG，保存于 `<userData>/data/screenshots/`，支持缩略图列表、预览、删除和定位文件。
- **AI 摘要证据链与阶段恢复**：摘要章节必须引用程序验证过的关键帧/转写证据编号，时间由证据计算并钳制到视频时长；抽帧、转写与画面笔记按工作目录分阶段缓存，中途退出后再次生成可复用已完成阶段；新增可选本地 whisper.cpp 转写路径（`transcribeModel=local` 或检测到用户数据目录下的工具与模型时自动使用）。
- **本地播放器与媒体库**：新增顶栏“本地播放器”，自定义视频控制条（进度/缓冲、±10 秒、音量、0.5×–2×、画中画、全屏）、自动续播、同课程播放列表/自动连播、键盘快捷键与离线播放入口；统一索引普通下载与播放缓存，支持收藏同步、标签增删/筛选与缓存队列管理。
- **直接在线播放 + 播放缓存 + 可选边播边存**：未缓存课程在课程库详情和课程聚合里都显示“直接播放”，点击即通过本机回环带令牌 Range 服务器在线起播，无需先下载；播放器页“边播边存（后台缓存）”为可选开关（默认关闭），开启后播放的同时在后台完成整节缓存与校验，也可按需“仅缓存”或“缓存本节”。支持签名 URL 过期自动刷新一次；关闭边播边存仍可直接在线播放。
- **课程聚合顶层能力**：按 `CourseName + Teachers` 自动把全部录播归并为课程，展示录播数、总时长、本地化/缓存/收藏/已看完数量、平均学习进度和标签；课程详情可逐节直接播放、仅缓存或打开完整下载选项。
- **AI 课堂摘要（Magpie / OpenAI-compatible）**：默认连接本机 Magpie 网关，抽取关键帧进行视觉 map-reduce，可选 `/audio/transcriptions` 语音转写，输出概览/知识点/时间线/术语/自测题/限制说明的结构化中文摘要；支持时间线跳转播放、文件指纹缓存、进度/取消、API Key 系统安全存储、HTTPS 校验与独立主进程网络请求。详见 `docs/video-summary.md`。
- 新增统一 CI / Release 工作流与 Windows 发布验收：`scripts/verify-windows-package.mjs` 检查 ASAR/布局，`verify-windows-startup.ps1` 实际验证首窗、第二实例与正常退出，`verify-windows-installer.ps1` 覆盖安装、快捷方式、启动和卸载。
- 新增 `scripts/build-windows-release.ps1` 与 `npm run release:win`：一键完成 `npm ci`、桌面端单测、Electron 打包、随包媒体工具校验与 SHA-256 生成。

### Changed

- 首屏启动不再等待登录态网络验证与 FFmpeg 同步探测：先展示本地缓存课程和媒体库，再并行校验会话、探测运行时能力；媒体服务、AI 服务按首次使用延迟初始化，窗口清理改为退出前异步刷新数据库。
- 渲染层列表默认分批展示并启用离屏内容跳过渲染，课程聚合每批加载 12 门；下载进度继续使用局部节点更新，播放器旁新增笔记区不参与离屏绘制。
- Windows 默认发布 NSIS 安装包（推荐）与绿色 ZIP，旧式单文件 portable 仅在显式传入 `-IncludePortable` 时构建，不再进入公开 Release；安装包、绿色 ZIP 均生成独立 `.sha256`。
- Windows x64 发布包只保留 `win32-x64\ffprobe.exe`；`build.files` 与 `win.files` 同时排除构建目录和测试，修复整套自定义 Electron 被重复打入 ASAR 的回归（本次从约 378 MB 降回约 2.55 MB），安装包由约 281 MB 降至约 153 MB。
- `sc-gui.cmd` 明确作为仓库开发辅助入口，依次尝试 `release\win-unpacked`、版本化绿色目录、旧 portable，最后回退 Electron 开发版；不再声称它优先选择最新便携版。
- GitHub CI/Release 仅负责 Windows + Python；macOS 应用与本地 `dist:mac` 脚本保留，但不再运行 macOS CI/CD，不再由 GitHub 上传 DMG/ZIP 或处理 Apple 签名/公证，改由维护者本地验收与分发。Windows 配置证书后使用 SHA-256 + RFC 3161 时间戳，并验证安装包、启动器、核心与绿色副本，不再固定 `signExecutable: false`。

### Fixed

- 修复 Windows 关闭 UAC（`EnableLUA=0`）/高完整性管理员令牌下 Electron 沙箱直接以 `0x80000003` 退出的问题：公开入口统一为原生 `BUCT-SmartClass.exe`，同目录核心命名为 `BUCT-SmartClass-Electron.exe`；启动器在创建核心前处理沙箱、清除 `ELECTRON_RUN_AS_NODE`，并对早期非零退出给出错误。
- 修复自定义 `userData` 首次创建、锁目录失败仍返回成功、异步 `setup()` 期间重复双击提前建窗/创建两个窗口，以及内容仓库 worker 无初始化超时的问题。
- 绿色版统一为平铺布局并用 `.buct-green` 启用同目录 `userdata`；安装版与绿色版复用同一个已签名启动器。绿色 ZIP 改用独立暂存目录，避免同版本重建删除真实 `userdata`，并在压缩前检查不含测试数据。
- 不再宣称启动器修复了 NSIS portable 的 `%TEMP%` 解压失败：该故障发生在外壳阶段，启动器尚未运行；新发布流程以安装包和绿色 ZIP 取代默认 portable，详见 `docs/windows-startup.md`。

### Security

- 构建依赖使用按漏洞版本区间限定的 `tar`、`minimatch`、`semver` 覆盖补丁，不影响其他大版本；重新执行 `npm ci` 后依赖树有效，完整 npm 审计为 0 vulnerabilities，运行时依赖审计也为 0。

### Verified

- Node 65 项、Python 25 项测试通过；JavaScript、PowerShell、YAML 与 Release preflight 检查通过。
- 同源码干净构建通过 ASAR/布局门禁；最终绿色 ZIP 在 `EnableLUA=0`、中文/空格路径下完成实际首窗、初始化期第二实例、唯一主窗口、`window.smartclass.bootstrap()` 和正常退出，ZIP 不含测试 `userdata`。
- 当前仓库未配置签名 Secrets，本地构建为 `NotSigned`；可信 CA 签名、GitHub 托管 runner 的完整安装/卸载与 Release 上传不作为本轮本地已验证项。

## [0.4.1] - 2026-12-29

**macOS Apple Silicon 桌面端、uv 项目环境与可安装 Python 发行包。**

### Added

- 新增 macOS 13+ arm64 的 DMG/ZIP 构建，保留 Windows x64 便携版构建；macOS 使用 ad-hoc 签名，不做 Apple 公证。
- macOS 使用固定版本与 SHA-256 的 Martin Riedl FFmpeg/FFprobe 9.1 静态二进制，打包前强制检查 GPL/version3、nonfree、架构、动态库依赖与源码获取信息。
- 新增 `pyproject.toml`、`.python-version` 与 `uv.lock`：Python 3.10+、uv 环境/测试/构建、`uv run buct-smartclass` 入口及 wheel/sdist 产物。
- wheel 安装后，CLI 数据写入平台用户数据目录；源码检出仍使用仓库 `.smartclass/` 与 `downloads/`。
- POSIX `sc` 启动器支持 `BUCT_SMARTCLASS_PYTHON > uv > python3/python` 优先级，并检查回退解释器为 Python 3.10+。
- 桌面端启动时实际检查 FFmpeg 与 FFprobe 是否可执行，版本号由主进程同步到侧栏。

### Fixed

- macOS 恢复应用/编辑/窗口菜单和标准 `Cmd` 快捷键；窗口按工作区限制尺寸，关窗后可通过 Dock 或第二次启动重建，退出时暂停活动下载并终止媒体子进程。
- `start:dev` 改用跨平台 `--devtools` 参数，不再依赖 Windows `set` 语法。
- Node 与 Python 文件名清理改为按 UTF-8 字节截断，长中文/emoji 标题及完整合并文件名不会突破 APFS 255 字节限制。
- 下载目录只在实际使用时创建；macOS 下载目录权限失败不再被误报为登录状态读取失败。
- `ffmpegAvailable` 同时验证 FFmpeg/FFprobe 的真实启动结果，PATH 回退不再无条件报告可用。
- 短信二次认证跳转 WebVPN 门户失败时保留本次短信会话，并明确提示门户恢复后直接重试，无需重新输入学号密码。
- 修复桌面端 WebVPN 模式下手机扫码流程：手机二维码与扫码状态轮询保持 `test1` 直连，登录成功后的 `whoami`、课程、解析和下载继续走 WebVPN，避免手机无法识别包装地址及跨通道状态不一致。
- WebVPN 模式不再使用回源站点可能严重偏差的 `Date` 校准 CSRF，统一使用本机时间，修复登录后课程接口持续“验证不通过”。

### Security

- 桌面端系统安全存储不可用时拒绝保存凭据，不再降级为 `plain:` Base64；旧明文/未标记凭据文件不再读取，需重新登录。
- macOS 凭据由基于 Keychain 的 Electron `safeStorage` 保护；未使用 Developer ID 签名的构建仍需用户按 Gatekeeper 指引放行。

### Verified

- Python 25 项、Node 27 项测试通过；wheel 独立安装与平台数据目录验证通过。
- 最终 arm64 应用及媒体二进制 ad-hoc 签名、DMG/ZIP 完整性和四个主资产 SHA-256 校验通过。
- 最终包内确认 Keychain 与媒体工具可用；实际完成 WebVPN 下手机扫码确认并进入主界面，随后课程列表经 WebVPN 返回 897 条。
- 随包 FFmpeg 在中文/空格/单引号路径下完成两段合并，FFprobe 时长为 2 秒；长中文目录/合并名在 APFS 实际创建与重命名通过。
- 未使用真实账号完成课程文件全量下载，未验证 Intel Mac、Windows 0.4.1 安装包或 Apple 公证。

### Notes

- 本次 GitHub Release 提供 macOS arm64 与 Python 产物；Windows 0.4.1 安装包未重建，Windows 下载继续使用 v0.4.0。
- macOS 不再打包 npm `ffmpeg-static`/`ffprobe-static`，避免将 nonfree 构建随公开 Release 再分发；随包提供 GPLv3 文本与 `FFmpeg-SOURCE-OFFER`。

## [0.4.0] - 2026-12-28

**全量 WebVPN、跨平台 CLI 与新版桌面端。** 桌面端与 CLI 现在都能只认证一次 WebVPN，并以 `w.buct.edu.cn` 透传扫码登录、课程列表、录播解析、轨道探测与 MP4 下载；同时升级桌面端界面、CLI 下载体验与发布版本。

### Added

- **Electron 桌面端 WebVPN（全链路）**
  - 新增 `desktop/src/webvpn.js`：纯 Node 实现 AES-128-CFB wengine 主机编码（含非标准端口）、AES-128-ECB/PKCS7 统一身份认证密码加密、Cookie 域/路径隔离与 ticket 轮换。
  - 顶部 WebVPN 入口与品牌化弹窗：支持**统一身份认证（学号 + 密码 + 短信二次认证）**、**导入浏览器 `wengine_vpn_ticket*`**、状态检查/静默续签、启用/关闭透传与退出 WebVPN。
  - 一次认证后自动启用；`auth:startQr` / `pollQr` / `whoami` / `courses` / `inspect` / 下载队列全部透传，下载器复用同一通道并支持 302 重定向、ticket 轮换与 `Range` 断点续传。
  - 密码只用于本次认证且不落盘；ticket 与可选 SSO Cookie 由 Electron `safeStorage` 加密保存在独立 `userData/data/webvpn.bin`，渲染进程不接触凭据值。
  - WebVPN 认证失效时下载任务标记 `WEBVPN_AUTH_REQUIRED`，界面提供“重新认证 WebVPN”；成功后自动继续因此失败的任务。正在运行的任务保留启动时的通道，新任务使用最新开关状态。
  - 新增“校外访问 · WebVPN”界面截图与使用指南；版本升级至 `0.4.0`。
- **CLI 智能网络层（`buct_net.py`）**
  - 直连 DNS：默认直接询问校园 DNS `202.4.130.101`，回退 `223.5.5.5`、`119.29.29.29`；过滤 `198.18.0.0/15` 等 Clash/TUN 伪 IP，系统 DNS 仅作兜底。
  - 固定真实 IP 的 HTTPS 连接保留原 Host/SNI，并显式绕过 `HTTP(S)_PROXY/ALL_PROXY` 环境变量，降低代理对校园站点解析与下载的干扰。
  - BUCT wengine WebVPN：AES-128-CFB 主机名编码与任意端口改写、跨主机重定向处理、ticket 保存到权限受控的 `.smartclass/webvpn.json`。
  - 统一身份认证：学号密码（AES-128-ECB 加密）与可选短信二次认证换取 ticket；支持导入浏览器 `wengine_vpn_ticket*` Cookie；SSO Cookie 仅用于静默续签，绝不打印密码、验证码或 ticket。
- **CLI 新能力**
  - `doctor`（含 `--json`）诊断直连/系统 DNS、直连 HTTPS、WebVPN、登录会话、代理环境变量、FFmpeg/FFprobe 与磁盘空间。
  - `webvpn login|status|logout|url` 与全局 `--webvpn`：API 与点播 MP4（含 `:8010` 非标准端口）自动经 `w.buct.edu.cn` 透传，已有智慧课堂会话可直接复用。
  - `favorites list|add|remove|clear` 本地课程收藏与 `history` 下载历史（`--json`、`--limit`、`--clear --yes`）；清空只影响记录，不删除视频。
  - 全局 `--dns-server/--dns-servers`、`--no-direct-dns`、`--version`；环境变量 `BUCT_DNS_SERVERS`。
  - `login` 在交互终端直接绘制可扫码二维码（UTF-8 ANSI 半高块/无颜色字符，`--qr-render auto|block|plain|none`），过期自动重绘；`--open-qr` 可选调用系统查看器；非 TTY 自动只保存 PNG。
  - 跨平台入口：POSIX `sc` 启动器、`scripts/install-cli.sh`（macOS/Linux/WSL）与 `scripts/install-cli.ps1`（Windows）；支持 `BUCT_SMARTCLASS_PYTHON` 指定解释器。
- **下载体验**
  - 终端实时进度（总百分比、字节、速度、ETA）；非 TTY/Agent 每约 10% 输出 `[进度]`；`--quiet` 静音；计划阶段 HEAD 探测大小并检查目标磁盘可用空间。
  - 大小匹配的成片/分段默认直接跳过；多段最终成片已存在且 ffprobe 时长正常时整条任务 `[跳过]`；`--force` 强制重新下载/处理；`--dry-run` 展示本次仍需字节。
- **Electron 内核 DNS 绕过**：`desktop/src/core.js` 与下载器注入直连解析器，过滤伪 IP 并回退下一个服务器；网络请求统一走 `openRequest` / `rawRequest` / `openStream`，支持 WebVPN 重定向改写与一次失效续签重试。
- **Agent Skill**：新增 `diagnose.ps1`、`start-login.ps1 -WebVpn`；SKILL.md 与 CLI 参考补齐网络诊断、WebVPN、终端二维码、收藏/历史与跨平台说明。
- **测试与文档**：Python 22 项（新增 `test_network.py`、`test_download.py`、终端二维码用例），Node 23 项（新增 `tests/webvpn.test.js` 15 项：加密向量、URL/重定向、Cookie 域隔离、SSO/短信流程 mock、静默续签、直连/透传请求、ticket 轮换、WebVPN 媒体续传、加密凭据存储往返）；README、CLI 手册、用户指南、故障排查、架构、产品图库、开发指南同步更新为 `0.4.0`。

### Fixed

- 断点续传 HTTP 206 校验 `Content-Range` 起点；HTTP 416 自动重置无效断点；HTTP 401/403（签名过期）快速失败并保留 `.part`，404 不再无意义重试；`.part` 大于预期大小时重置。
- 修正仓库中 `wct.smartclass.cn` 拼写为 `buct.smartclass.cn`。
- 修复 WebVPN 请求在跨主机/绝对路径重定向下丢失目标前缀、ticket 未随响应轮换及失效后不自动重试的问题。

### Notes

- 发布产物为 `BUCT-SmartClass-0.4.0-portable.exe`，内置 Electron、FFmpeg 与 FFprobe；标签 `v0.4.0` 对应本次提交，旧版 `v0.3.0` 保持不变。
- 真实学号/密码/短信验证码登录未使用真实凭据做自动化测试；协议、加密向量、表单加密、短信挑战状态机与 IPC 交互已通过单元测试/mock 与无效 ticket 实测覆盖。首次使用请在本人终端/桌面端完成认证。
- WebVPN 透传仅面向本项目所需的校园站点（`*.smartclass.cn` 与 `w.buct.edu.cn` / `sidportal.buct.edu.cn`）；不会把凭据发往其它域名。

## [0.3.0] - 2026-12-28

首个公开版本（Windows x64），包含 Electron 桌面端、Python CLI 与 Agent Skill。

### Added

- **Electron 桌面客户端**
  - 现代卡片式界面：课程库、我的收藏、下载管理、录播详情滑出面板。
  - 手机扫码登录；二维码自动刷新；支持导入 CLI `.smartclass/session.json`；会话使用 Electron `safeStorage`（Windows DPAPI）加密为本机 `session.bin`。
  - 课程搜索（课程名/教师/教室）、按最新/播放量排序、分批加载。
  - 收藏课程并持久化到 `favorites.json`。
  - 三档下载内容：主画面 `Video1`、课件录屏优先 `VGA`（缺失回退主画面）、全部机位 `all`。
  - 下载队列、实时进度/速度/ETA、串行执行、失败自动重试。
  - 暂停与继续：HTTP `Range` 断点续传，保留 `.part`；应用重启后中断任务恢复为暂停状态。
  - 多段录播：随包 FFmpeg 无损合并 + `faststart`，FFprobe 校验时长；全部机位保存到 `parts/` 不合并。
  - 已完成任务播放、打开文件夹；移除记录不删除本地文件。
  - 内置 FFmpeg/FFprobe 的单文件便携版：`BUCT-SmartClass-0.3.0-portable.exe`。
- **Python CLI**
  - `whoami`、`login`、`courses`、`inspect`、`download` 子命令。
  - 自动 CSRF token；扫码登录；Cookie 导入；课程列表缓存与序号/`NewID`/URL 解析。
  - 单段/多段下载、Range 续传、并发无关的稳定顺序流、ffmpeg 合并与 ffprobe 时长校验。
  - 8 项离线单元测试。
- **Agent Skill**
  - 可移植 `skills/buct-smartclass/`（SKILL.md、CLI 参考、后台登录/只读校验助手脚本）。
  - 幂等安装/修复脚本 `scripts/install-skill.ps1`，支持复制、目录联接、`-WhatIf` 与冲突保护。
- **工程与文档**
  - Node 7 项单元测试与 Python 8 项单元测试。
  - MIT + NO CLAUDE License（MITNC-1.0）；第三方许可证文本与 `THIRD_PARTY_NOTICES.md`。
  - 产品型 README、用户指南、CLI 手册、架构、开发/发布、FAQ、许可证说明、贡献与安全策略。
  - 9 张由合成演示数据生成的产品截图（WebP，位于 `docs/assets/`）与完整产品图库 `docs/gallery.md`。

### Verified

- CLI：登录后读取 897 条可见录播；3:21 录播下载 74.94 MB，10 MB 截断后续传 SHA-256 与完整文件一致；90 分钟双段合并约 1.30 GB 且时间戳单调。
- Node 内核：真实下载 74.94 MB；7.3% 暂停后续传完成且 SHA-256 一致；随包 FFmpeg/FFprobe 合并/时长探测通过。
- Electron 界面：收藏、搜索、详情解析、50.71 MB VGA 真实下载、36% 暂停 → 继续 → 100% 完成；下载记录持久化。
- 最终便携版：成功启动，版本 0.3.0，内置 FFmpeg 可用，二维码登录页正常。

### Known limitations

- 站点会话约 1 小时过期；过期后需重新扫码。最终打包版在测试会话过期后未再次完成“全新扫码 → 完整下载”的端到端复测。
- 不支持带播放密码/答题的录播、纯云端点播（无本地分段）或仅 `DownFileUrl` 的资源。
- 仅适配 `buct.smartclass.cn` 当前接口；站点升级可能需要更新。
- 桌面端当前未代码签名；仅提供 Windows x64 便携版。

### Security & privacy

- 公开 Git 历史不包含真实姓名、学号、账号 ID、Cookie、二维码或课堂截图。
- `.smartclass/`、`downloads/`、`artifacts/`、`desktop/node_modules/`、`release/` 均在 `.gitignore` 中。
- 站点私有证书仅在 `*.smartclass.cn` 范围内兼容放行。

[0.5.0]: https://github.com/JackWPP/buct-smartclass/releases/tag/v0.5.0
[0.4.1]: https://github.com/JackWPP/buct-smartclass/releases/tag/v0.4.1
[0.4.0]: https://github.com/JackWPP/buct-smartclass/releases/tag/v0.4.0
[0.3.0]: https://github.com/JackWPP/buct-smartclass/releases/tag/v0.3.0
