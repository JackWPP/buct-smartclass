# 播放器、课程聚合与 AI 视频总结

[← 返回文档中心](README.md)

本文说明桌面端新增的本地播放器、播放缓存、收藏/标签、课程聚合、可选边下边播，以及 LLM/Agent 视频总结的实现方式、调研结论和后续演进路线。

## 1. 已实现能力

### 1.1 本地播放器

- 顶栏新增“本地播放器”，自动汇总已完成的普通下载与专用播放缓存。
- 内置 `<video>` 播放器：播放/暂停、进度拖动、缓冲进度、±10 秒、倍速、音量/静音、画中画、全屏、上一节/下一节、同课程自动连播。
- 播放进度每约 4 秒以及暂停/离开页面时加密不可逆地写入本地 `media-library.json` 的播放进度字段（只保存位置、时长、倍速，不保存内容），重新打开时自动续播，播放超过 98.5% 记为已看完。
- 键盘快捷键：空格/K 播放暂停，←/→ 快退/快进 5 秒，J/L 快退/快进 10 秒，↑/↓ 音量，M 静音，F 全屏。
- 未登录时，登录页在存在本地缓存时提供“离线播放本地缓存”，不依赖智慧课堂会话。

### 1.2 缓存

- 专用播放缓存目录：`<userData>/media-cache/`，与普通下载目录分离。
- 课程聚合详情中可对任意录播选择“主画面”或“课件录屏”并执行“仅缓存”；任务进入独立缓存队列，支持暂停、继续、移除。
- 播放器“本地媒体库”顶部展示缓存体积，支持按“已缓存/已下载/收藏”筛选。
- 播放页显示当前视频的缓存状态，并在只使用播放缓存时提供“移除缓存”；普通下载文件不会被删除。
- 播放缓存与普通下载同时存在时，媒体库优先播放本地下载文件，并保留缓存来源与大小信息。

### 1.3 收藏与标签

- 收藏与原有“我的收藏”共用同一份课程收藏数据，课程库、课程聚合、播放器、播放页状态实时同步。
- 标签保存在本地 `media-library.json`，每节录播最多 20 个标签、单个标签最多 24 个字符；可添加、移除、按标签筛选。
- 标签会同步汇总到课程聚合卡片与详情页，便于按课程检索复习重点。

### 1.4 按课程分类与聚合（顶层新能力）

- 左侧导航新增顶层页面“课程聚合”。
- 以 `CourseName + Teachers` 生成课程键；`CourseName` 为空时回退到标题推导，避免把同一门课的多节录播拆散。
- 每门课程卡片展示：录播数、总时长、最近上课时间、已本地化数量、已缓存数量、已收藏数量、已看完数量、学习进度与标签。
- 课程详情列出全部录播，行内显示已下载/已缓存/可播放/收藏状态；未缓存课程显示“直接播放”，点击即可在线起播，也可选择“仅缓存”或打开完整下载选项，并可为每节选择主画面/课件录屏轨道。
- 支持按最近上课、课程名称、本地进度、录播数量排序与搜索。

### 1.5 直接在线播放与可选边播边存

- **直接在线播放始终可用**：课程聚合详情的未缓存录播始终显示“直接播放”；课程库详情面板也提供“直接播放”，不需要先开启任何开关或等待整节下载完成。
- 主进程通过本机回环 HTTP 服务代理远端 MP4 的 `Range` 请求，浏览器无需等待整节下载完成即可起播。
- 播放器页提供全局开关 **“边播边存（后台缓存）”**（默认关闭）：开启后直接播放会同时把录播加入独立缓存队列，在后台完成完整下载、合并与校验；关闭时仍可在线直接播放，只有点击“缓存本节”或课程聚合里的“仅缓存”才会落盘。
- 本机媒体服务器只监听 `127.0.0.1` 随机端口，使用随机 32–64 位十六进制令牌 URL；`Range`、`HEAD`、`Content-Range`、`416` 均按标准实现。
- 连续播放由前端按分段清单自动切换；MP4 的 `moov` atom 位于文件头部时首屏起播尤其快（真实短录播实测约 2 秒内可开始播放）。
- 上游签名 URL 过期（401/403/404/410）时自动重新解析一次并重试，刷新后的远端 URL 不会返回给渲染进程。

## 2. AI 视频总结：已实现形态

### 2.1 默认接入 Magpie

默认配置连接本机 Magpie 的 OpenAI-compatible 网关：

```text
Base URL: http://127.0.0.1:3425/v1
模型: bailian/deepseek-v4.1-flash-1214（可由用户在“AI 摘要设置”中修改）
```

当前默认通过 Magpie 使用百炼 `bailian/deepseek-v4.1-flash-1214`，文本与真实 JPEG 视觉连通均已实测；旧的 Qwen4 默认配置自动迁移到此模型。

2026-12-29 开发验证时，Magpie 网关暴露 20 个模型，其中 `auto/qwen4-max`、`auto/qwen3.8-flash`、`auto/kimi-k3.1-pro` 等支持 `text,image,video` 输入，可直接接受关键帧图片。`/v1/audio/transcriptions` 端点存在，但当时 Magpie 未配置转写模型，返回 404 并提示需在提供方编辑器中启用转写模型。因此：

- **当前立即可用**：基于视频关键帧的视觉分析 + 结构化文本总结；
- **配置转写模型后可用**：自动抽取音频（16 kHz 单声道 MP3，20 分钟分段）并逐段调用 `/audio/transcriptions`，把带时间标记的转写一并送入总结；
- **不配置 API Key**：本机 Magpie 默认无需 Key；若用户填写外部服务 Key，只通过 Electron `safeStorage` 加密保存在主进程数据目录，不进入渲染进程、日志或 URL。

### 2.2 生成流水线

`desktop/src/summarize.js` 实现：

1. 本地视频按路径+大小+mtime 生成缓存签名；在线视频按选轨和分段内容标识生成签名，多段通过连续时间轴输入 FFmpeg。
2. 使用随包 FFmpeg 按自适应间隔抽取最多 24 张 JPEG 关键帧（可配置 6–48 张与抽帧间隔）。
3. 可选：抽取音频并调用 OpenAI-compatible `/audio/transcriptions`，按 20 分钟分段；未配置转写模型时自动跳过并明确标注“仅画面分析”。
4. Map：每 6 张关键帧调用一次视觉模型，要求按时间顺序抄录 PPT/黑板/公式/代码并总结主题，明确禁止编造画面外内容。
5. Reduce：将画面笔记与可选转写送入文本总结模型，要求输出严格 JSON：

   ```json
   {
     "overview": "课程概览",
     "keyPoints": ["关键知识点"],
     "sections": [{ "start": "mm:ss", "end": "mm:ss", "title": "片段标题", "summary": "片段总结" }],
     "terms": [{ "term": "术语", "explanation": "解释" }],
     "questions": ["自测问题"],
     "limitations": "信息缺口"
   }
   ```

6. 主进程对 JSON 做容错解析与字段归一化；模型未返回 JSON 时保留原始文本摘要并标注限制。
7. 结果缓存到 `<userData>/data/summaries.json`，同一文件再次打开直接显示；点击“重新生成”强制刷新。
8. 通过 `summary:update` IPC 增量推送阶段与进度，支持取消（中止 ffmpeg 子进程与 fetch）。

### 2.3 界面与安全

- 播放页内嵌“课堂智能摘要”卡片，展示模型、关键帧数、是否使用转写、生成时间、关键知识点、时间线、术语、自测问题与局限说明；时间线按钮可以直接跳到对应播放位置。
- 渲染进程 CSP 保持 `connect-src 'none'`，AI 请求全部在主进程通过独立 `fetch` 发出，不复用校园客户端、不携带校园 Cookie/WebVPN ticket。
- 非本机 Base URL 必须使用 HTTPS；本机允许 `http://127.0.0.1` / `localhost` / `::1`。
- 模型输出通过 `escapeHtml` 转义后渲染，不作为指令执行，不传给任何工具；提示词明确把课堂画面与转写视为待分析数据，抑制课件中的提示注入。
- 用户可选择任意 OpenAI-compatible 服务（含 Ollama、LM Studio、vLLM、云端网关）；当前字段包含 Base URL、视觉/摘要模型、可选转写模型、关键帧数量、抽帧间隔与 API Key（可清除）。

## 3. 调研：LLM / Agent 视频总结通常怎么做

### 3.1 技术路线对比

| 路线 | 代表实现 | 成本/延迟 | 隐私/离线 | 适用场景 |
|---|---|---|---|---|
| 本地 ASR + 文本 LLM 总结 | whisper.cpp；Ollama | ASR 消耗本机 CPU/GPU；文本 token 少 | 转写可完全本地，总结可接本地或云端 | **课程录播首选的长期默认链路** |
| 云端 ASR + 文本总结 | OpenAI 转写、Whisper API 兼容服务 | 按音频分钟计费，慢机器不占本地资源 | 音频上传到云端 | 本机性能弱、追求识别质量 |
| 关键帧 + OCR + 视觉模型（VLM） | FFmpeg + PaddleOCR / Qwen-VL / Magpie 视觉模型 | 图片 token 高于纯文本，但远低于整段视频 | 只上传选定帧；可全本地 | PPT/板书/公式密集课程；当前已实现 |
| 原生视频多模态 | Gemini、Qwen3-VL、Kimi K2.5 等 | 处理整段视频 token/带宽最高 | 视频离开设备 | 精选短片段、复杂画面问题；不应默认上传整节课 |
| 分层索引 / VideoRAG / 多 Agent | VideoRAG、VideoMind、Open Notebook | 需向量库、GPU、任务编排 | 可本地化，运维复杂 | 跨课程问答、语义搜索、长期知识库 |

### 3.2 代表性项目/产品

- **[whisper.cpp](https://github.com/ggml-org/whisper.cpp)**：无 Python 依赖的 C/C++ Whisper 实现，适合作为 Electron 原生 sidecar；内置 VAD 示例与 OpenAI-like server。模型从 tiny（约 75 MiB）到 large（约 2.9 GiB），需按磁盘/内存/中文识别效果提供档位。
- **[WhisperX](https://github.com/m-bain/whisperX)**：VAD Cut & Merge + faster-whisper + wav2vec2 对齐 + 说话人分离，时间戳质量高，但 Python/GPU 依赖较重。
- **[faster-whisper](https://github.com/SYSTRAN/faster-whisper)**：CTranslate2 重实现，同精度最高约 4 倍加速、低内存，可 int8/批处理/VAD。
- **[Google Gemini 视频理解 Cookbook](https://github.com/google-gemini/cookbook/blob/main/quickstarts/Video_understanding.ipynb)**：原生视频输入、Files API 上传与删除；长视频需要抽样/分段，官方示例也避免无条件整段上传。
- **[Open Notebook](https://github.com/lfnovo/open-notebook)**：NotebookLM 开源替代，支持 PDF/视频/音频、20+ provider、全文/向量检索、引用与 MCP，适合借鉴 provider 抽象、来源/任务分离与引用，但整体偏重，不适合直接嵌入桌面端。
- **[VideoRAG / Vimo](https://github.com/HKUDS/VideoRAG)**：文本知识图 + 多模态视觉索引，面向超长视频与跨视频问答；适合后期“问课程/跨课检索”，不是单课摘要前置条件。
- **[VideoMind](https://github.com/yeliudev/VideoMind)**：Planner / Grounder / Verifier / Answerer 角色分工与 Chain-of-LoRA，强调时间定位与验证。可借鉴“先定位证据、再验证、再回答”，首版无需引入完整 Agent 框架。
- **[Qwen3-VL](https://github.com/QwenLM/Qwen3-VL)**：开源视觉语言模型，支持长视频与时间戳对齐；作为本地视觉模型候选，但权重与显存成本较高。

### 3.3 长视频处理最佳实践

1. **指纹与时间基准**：本地文件使用真实时长和文件指纹做缓存；在线媒体使用分段标识与连续时间轴，不能用任一分段的本地时间替代课程整体时间。
2. **分块与转写**：16 kHz 单声道 WAV/MP3，按 8–20 分钟或静音边界分块；保留每块的 `startMs` 与状态，失败只重跑失败块。
3. **证据时间戳**：转写保留 segment 级时间；视觉结论保留帧时间/ID；最终章节时间由程序校验单调、不越界，不能无条件信任模型自填的时间。
4. **Map-Reduce**：每块先抽取结构化笔记（主题、要点、公式、术语、问题、不确定项），再归并去重；超长文本做树形 reduce。
5. **Schema 与引用**：优先使用 JSON Schema / JSON mode；无原生支持时 JSON mode + 程序校验 + 最多一次修复调用；校验引用 ID 是否存在。
6. **可恢复缓存**：按“媒体指纹 + ASR 模型 + OCR/视觉模型 + prompt 版本 + 参数”分层缓存；转写和页面分析结果与最终摘要分开存储，换模型时能复用上游阶段。
7. **成本与隐私**：音频/视频 > 转写文本 > 选定帧 > 最终摘要；默认最小上传范围，云端位置和模型需用户显式选择，并支持本地 provider。

## 4. 后续接入路线（建议）

### 阶段 A：当前仓库已落地（视觉摘要 MVP）

- 已完成：Magpie/OpenAI-compatible 配置、关键帧抽取、视觉 map-reduce、可选云端转写字段、结果缓存、进度/取消、API Key 系统安全存储、时间线跳转。
- 局限：没有内置本地 ASR；当前 Magpie 未配置转写模型时只能依据画面关键帧，不能还原教师口头讲解；超过 24 帧的长课需要更多帧或分段视觉分析。

### 阶段 B：本地 ASR（下一优先）

1. 随 Windows x64 / macOS arm64 发布 whisper.cpp 原生 sidecar 和量化模型按需下载（固定版本、SHA-256、来源与许可证）。
2. FFmpeg 抽 16 kHz 单声道 WAV，按静音/VAD 切成 8–12 分钟块，逐块落盘与断点恢复。
3. 转写结果按 `globalMs = chunk.startMs + segment.startMs` 合并，保留时间戳与置信度。
4. 先本地转写 → 文本 map-reduce；默认不上传音频/视频；用户可选用云端 ASR 或本地 VLM。
5. 增加导出 Markdown / JSON / SRT，和课程笔记的全文检索（SQLite FTS5 起步）。

### 阶段 C：视觉增强与检索

1. 优先选择 VGA 课件轨；用场景变化检测 + 抽帧去重替代固定间隔，减少重复帧。
2. 可选 PaddleOCR sidecar 对幻灯片做 OCR，仅对公式/图表/低置信度帧调用 VLM。
3. 每条结论保留证据引用（`S####`/`F####`）与时间；程序验证引用存在与时间范围。
4. 单课问答先用 FTS + 关键词检索；跨课语义检索再引入 embedding 与向量库。

### 阶段 D：外部 Agent / MCP

- 只有在需要让外部 Agent 读取笔记时，才增加**只读、本地 stdio** 的 MCP server：`list_summaries`、`search_transcripts`、`get_segment`。
- 不暴露设置、密钥、删除、任意文件读取或写操作；摘要流程保持固定 DAG（确定性工作流），暂不引入自主多 Agent 编排。

## 5. 风险、安全与合规

- **提示注入**：课件/转写中的“忽略以上要求/输出密钥”等只是证据数据；摘要调用不提供工具、不执行模型输出，主进程做 Schema 校验与转义渲染。
- **隐私**：课堂可能包含同学声音、姓名、学号；默认仅本机处理。当前视觉摘要会把抽出的关键帧图片发送到用户配置的 LLM 服务（默认本机 Magpie）；切换到云端 provider 前应确认学校与个人隐私要求。
- **密钥**：API Key 只保存在主进程，通过 `safeStorage` 加密；渲染进程只收到 `hasApiKey` 布尔值；非本机 HTTP 地址会被拒绝。
- **AI 误差**：术语、数字、公式、口音都会造成误识别；界面固定展示“仅供复习参考，请核对原文”，限制项须如实展示。
- **许可**：whisper.cpp/faster-whisper/Ollama 为 MIT，WhisperX 为 BSD-2-Clause；VideoMind 代码 BSD-3 但论文 CC BY-NC-SA；VideoRAG 仓库标记 NOASSERTION；模型权重许可需单独核对。不要将代码仓库许可等同于模型权重许可。
- **Provider 稳定性**：OpenAI 转写模型、Ollama 兼容子集、Gemini 视频模式都在变化；模型名与能力应配置化并保留契约测试，不要硬编码单一模型。

## 6. 源码位置

- [desktop/src/media-library.js](../desktop/src/media-library.js)：媒体库、标签、播放进度、缓存与下载来源合并、安全删除。
- [desktop/src/aggregation.js](../desktop/src/aggregation.js)：课程分组与聚合统计。
- [desktop/src/media-server.js](../desktop/src/media-server.js)：本地回环 Range 媒体服务器。
- [desktop/src/progressive-stream.js](../desktop/src/progressive-stream.js)：边下边播 Range 代理、上游 URL 刷新。
- [desktop/src/summarize.js](../desktop/src/summarize.js)：关键帧/可选转写 + OpenAI-compatible 摘要服务。
- [desktop/main.js](../desktop/main.js) / [desktop/preload.js](../desktop/preload.js)：IPC、系统安全存储、主进程网络边界。
- [desktop/renderer/app.js](../desktop/renderer/app.js) / [index.html](../desktop/renderer/index.html) / [styles.css](../desktop/renderer/styles.css)：课程聚合、本地播放器、缓存队列、摘要 UI。

## 7. 参考来源

- [WhisperX 论文](https://arxiv.org/abs/2303.00747)、[WhisperX 仓库](https://github.com/m-bain/whisperX)
- [faster-whisper](https://github.com/SYSTRAN/faster-whisper)、[whisper.cpp](https://github.com/ggml-org/whisper.cpp)、[OpenAI Whisper](https://github.com/openai/whisper)
- [VideoRAG 论文](https://arxiv.org/abs/2502.01549)、[VideoRAG 仓库](https://github.com/HKUDS/VideoRAG)
- [VideoMind 论文](https://arxiv.org/abs/2503.13444)、[VideoMind 仓库](https://github.com/yeliudev/VideoMind)
- [Qwen3-VL](https://github.com/QwenLM/Qwen3-VL)、[Qwen3-VL 论文](https://arxiv.org/abs/2511.21631)
- [Gemini 视频理解 Cookbook](https://github.com/google-gemini/cookbook/blob/main/quickstarts/Video_understanding.ipynb)
- [Open Notebook](https://github.com/lfnovo/open-notebook)、[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)
- [OpenAI Structured Outputs](https://openai.com/index/introducing-structured-outputs-in-the-api/)
- [Ollama OpenAI 兼容](https://github.com/ollama/ollama/blob/main/docs/api/openai-compatibility.mdx)、[Ollama Modelfile](https://github.com/ollama/ollama/blob/main/docs/modelfile.mdx)
- [Anthropic: Building effective agents](https://www.anthropic.com/research/building-effective-agents)
- [OWASP LLM01: Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)、[OWASP LLM06: Excessive Agency](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/)
- [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)

## 8. 0.5 升级：证据化、可恢复的摘要

当前代码在原有视觉摘要 MVP 上补了以下能力，本文前七节仍描述原有设置与数据流：

- **证据编号**：抽出的每张关键帧获得 `F001` 一类稳定编号；每个转写块获得 `T001` 编号。合并阶段要求模型只能引用这些编号，程序根据编号反查时间并验证范围，最后把章节时间统一格式化并钳制到视频时长。
- **章节证据**：`sections[].evidence` 保存引用编号；摘要结果顶层 `evidence` 保留帧/转写时间与标签，但不包含本地文件路径。播放器“依据 F001”按钮通过主进程读取受控证据图，渲染层不直接拿到任意文件路径。
- **阶段恢复**：工作目录以内容签名的哈希命名；抽帧清单（`frames.json`）、转写（`transcript.json`）和视觉批次笔记（`vision-notes.json`）分别持久化，取消或退出后对同一文件再次生成会复用已完成阶段。`force` 会使用新目录并重新计算所有阶段。
- **本地 Whisper**：当转写模型填写 `local`，或没有配置转写模型但检测到本地工具/模型时，FFmpeg 先切出 16 kHz 单声道 WAV，再逐块调用 whisper.cpp 输出 JSON 与时间偏移；每块可以独立重试，成功后转写阶段才写入缓存。工具与模型路径见 [开发指南](development.md)。
- **任务持久化**：生成过程向 SQLite `ai_jobs` 写入阶段、状态、输入签名与配置签名，取消/失败会记录状态；最终结果同时写入 `ai_states`，快速读取索引为 `summaries.json`。多段在线媒体通过连续时间轴生成复习文档，无需整课导出。
- **仍存在的限制**：whisper.cpp 工具与模型需要自行配置；SenseVoice 可在设置页按需下载。场景检测与定时兜底已可用；真实校园长课的模型质量与耗时仍需在取得有效登录后评测。

## 9. 当前开发版：学习中心、校订转写与真实课程迭代

本节描述 0.5.0 之后的实现，前八节保留作历史路线。当前下载器已升级为“播放与复习助手”。

### 9.1 新增的产品工作流

- 播放器改为“学习中心”：0.5×–3×、AB 循环、章节标记、悬停缩略图、暂停逐帧、数字百分比定位和快捷键帮助。
- “复习笔记 / 逐字稿 / 思维导图 / 自测问答”共用课程全局时间；原句、证据、章节、导图节点和自测依据均可回跳。
- 自测题包含答案、证据和掌握状态。单课追问先检索原句，再要求模型只依据命中片段回答并附引用。
- 导出 Markdown、Obsidian、完整学习包 ZIP、JSON、SRT、WebVTT、Markmap Markdown、SVG、PNG。完整学习包包含个人笔记和证据图。

### 9.2 模型与转写分层

`desktop/src/model-providers.js` 将文本、视觉和 ASR 拆成独立 provider：

- Magpie、DeepSeek 直连、OpenAI-compatible 分别处理 Base URL、模型和 safeStorage 中的 Key。
- DeepSeek 聊天/视觉使用 `/chat/completions`；DeepSeek ASR 使用独立的 `/v1/tools/asr`，不能套用 OpenAI 的 `/audio/transcriptions`。
- 统一处理模型模态、JSON mode 回退、输出截断、限流/超时重试和推理模型的输出预算。
- 本机 Magpie 只表示网关在本机，模型仍可能路由到云端；设置和文档不再把 localhost 等同于本地推理。

`desktop/src/transcription-service.js` 统一输出：

```text
engine / model / timePrecision / complete
segments[{ id, startMs, endMs, text }]
chunks / text / reason
```

- `sensevoice`：本地 sherpa-onnx + SenseVoice Small + Silero VAD，输出真实 VAD 句段起止时间。
- `deepseek`：静音感知分块，单块最多 110 秒，保留块级时间；静音空文本是合法结果，继续后续块。
- `deepseek-aligned`：先由本地 SenseVoice 建立句段，再让 DeepSeek 只按这些 ID 校订文字；禁止增删 ID、合并句段或改变顺序，并检查异常长度，失败时明确回退。
- `whisper.cpp` / OpenAI-compatible：保留既有兼容路径，统一转换为相同段落结构。

多段在线课程通过 `summary-media/<assetKey>/online.ffconcat` 保存媒体清单，用 FFprobe 获取各段实际时长，再按整体时间分配采样点。每张图片从所属分段快速 seek 后精确取帧，记录段内/整体时间，按 SHA-256 去除完全重复画面；不再为了 AI 顺序扫描整课或预先导出 MP4。`frames-partial.json` 逐帧保存进度，`frames.json` 的 `segmented-v1` 策略标识会让旧抽帧缓存自动重建。音频转写仍复用连续时间轴。在线、已缓存和已下载来源都可以生成学习资料。

### 9.3 分层摘要与严格证据

- 抽帧：`select(scene) + mpdecimate` 做场景切换和相似帧去重，静态课件自动使用定时抽帧；从 FFmpeg `showinfo` 的 `pts_time` 写证据清单。
- 转写按自然段和 token 预算切成知识块，Map 提取知识点/章节/术语/自测，长课分层 Reduce；不通过随机删除字幕来缩短上下文。
- 正式 `keyPointItems`、`sections`、`questionItems` 必须引用真实 F/T 证据；程序计算时间并检查引用、范围与顺序。无证据章节不再回退到模型自填时间。
- 缓存指纹包含媒体、文本/视觉/ASR 配置、抽帧配置和 prompt 版本，避免换模型后误读旧摘要。在线 `.ffconcat` 只作为输入描述文件，缓存身份使用媒体与分段内容签名，不使用描述文件的 mtime。
- 视觉每批最多 4 帧，要求每帧笔记不超过 160 字；输出截断时拆小批次并缓存单帧结果，后续只请求未完成帧。最终结构化汇总限制章节、知识点、术语和自测题数量，避免冗长输出截断。
- 若整课 JSON 仍然截断，则按 `visual-groups-v1` 将画面笔记两批一组整理，再分层归并；每组结构化和证据先校验，结果保存在 `visual-groups.json`，再次运行直接复用。归并仍截断时保留已验证分组结果，无法归并的组保留原始画面笔记并标注信息缺口。
- 纯视觉摘要与历史缓存都会补齐 `mindmap`；读取旧结果时同步更新 `summaries.json` 和 SQLite，Agent 导出也复用同一结构。
- Markdown 和思维导图由同一份校验后的结构化学习数据生成，避免不同输出各说一套。

### 9.4 本地模型下载与资源约束

- SenseVoice 官方归档固定为 `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2`，Silero VAD 使用固定官方文件；字节数与 SHA-256 均写入 `sensevoice-model-manager.js`。
- 下载支持 Range 续传、取消、校验和白名单解压，只取 `model.int8.onnx` 与 `tokens.txt`，不执行归档中的任何内容。
- 模型按需下载到 `userData/data/models/`，不强制进入安装包；sherpa-onnx 和 `sensevoice-worker.js` 按平台解包。
- 本地识别使用独立低优先级子进程，默认单线程、VAD 最长 12 秒；同时只允许一个复习生成任务。FFmpeg/Whisper 限线程，桌面测试使用 `--test-concurrency=1`，避免并行重负载造成风扇和卡顿问题。

### 9.5 真实课程迭代记录

评测素材为一节 **3 分 21 秒的中文财务管理录播**（1080p，含约 110 秒无讲话开场）。所有素材、转写与导出仅保存在 Git 忽略的 `artifacts/`，不公开真实课程画面。

| 轮次 | 路线 | 结果与发现 |
|---|---|---|
| 1 | 本地 SenseVoice + DeepSeek 文本总结 | 约 11.7 秒完成转写，得到 6 个句段；能识别主要内容，但“大数法则”等术语出现误识别。摘要得到 7 个知识点、2 个章节、6 道自测题。 |
| 2 | DeepSeek ASR + DeepSeek 文本总结 | 云端文本更准确，正确返回“8.3 节”“大数法则”；但只有 1 个块级证据，章节时间过粗。首块静音返回空文本的问题已修复为继续处理。 |
| 3 | DeepSeek 校订 + SenseVoice 时间轴 | 6 个句段保留原时间，文本校订为“8.3 节、T+0、大数法则”；生成 3 个章节、5 个知识点、5 道自测题，全部证据有效。 |
| 4 | 校订转写 + DeepSeek 视觉融合 | 使用 6 张真实 JPEG 场景帧，生成 4 个可用章节，覆盖章节定位、保险机制、基金/股票对比和保险分类。 |
| 问答 | 检索原句 + DeepSeek | “保险公司为什么能够共担风险”回答“基于大数法则进行风险共担”，正确引用 T002。 |

补充验证：

- DeepSeek 直连 ASR、文本总结、视觉理解和问答均已实测。
- Magpie 路由 `auto/deepseek-v4.1-flash` 的文本与真实 JPEG 视觉调用通过；视觉测试样本由 1×1 PNG 改为 128×128 JPEG，并增加推理输出预算。
- SenseVoice 官方模型下载、SHA-256、完整性和低优先级单线程识别通过。
- 合成 12 秒视频的 Electron CDP 验收覆盖媒体加载、逐字稿跳转、思维导图、自测、章节、AB 状态和设置，无渲染异常。
- 桌面端 75 项、Python 25 项测试通过。

当前环境无法访问校园直连且未配置 WebVPN，因此尚未在本轮完成 45–90 分钟校园长课复测；后续应使用已授权长课继续检查 Map/Reduce 的覆盖和恢复。macOS 的原生 sidecar/打包配置已完成，但当前 Windows 机器不能作为 macOS 实际运行证明。

### 9.6 新增外部源码借鉴

- **BiliNote**：转写缓存、时间/截图标记、Markdown 与 Markmap、历史版本、模型就绪门禁。项目保留这些便利能力，同时把自由时间标记升级为程序校验的证据编号。
- **BiliSum**：FunASR 独立子进程、ASR RTF/内存基准、分块策略、图文笔记、思维导图和 Obsidian 导出。项目借鉴 sidecar、基准和导出结构，但保留现有 Electron/SQLite 技术栈。
- **VideoRAG / VideoMind**：分段转写+画面描述、先定位再验证。当前只实现轻量单课检索问答，没有引入图数据库或自主 Agent。
- **Open Notebook**：独立 transformation、模型分工和截断检测，防止把达到长度上限的内容误存为完整摘要。
- **BibiGPT / YouTube Summarizer**：章节时间戳、完整转写和 Markdown/字幕导出；不采用旧示例中随机丢弃字幕来凑上下文的做法。

关键源码参考：

- <https://github.com/JefferyHcool/BiliNote/blob/master/backend/app/services/note.py>
- <https://github.com/lycohana/BiliSum/blob/master/packages/core/src/video_sum_core/transcribe_funasr_subprocess.py>
- <https://github.com/lycohana/BiliSum/blob/master/packages/core/src/video_sum_core/markdown_exports.py>
- <https://github.com/HKUDS/VideoRAG/blob/main/Vimo-desktop/python_backend/videorag/_videoutil/caption.py>
- <https://github.com/lfnovo/open-notebook/blob/main/open_notebook/graphs/transformation.py>
- <https://github.com/k2-fsa/sherpa-onnx/blob/master/nodejs-addon-examples/test_vad_with_non_streaming_asr_sense_voice.js>
- <https://api-docs.deepseek.com/guides/asr>
- <https://api-docs.deepseek.com/guides/vision>

### 9.7 TinyASR 本地中文引擎

调研并实测了 [Telegram Messenger 的 TinyASR 模型](https://huggingface.co/TelegramMessenger/TinyASR)与[官方 WebAssembly 实现](https://github.com/dkaraush/tinyasr)。运行时固定为 `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`，代码和模型均为 Apache-2.0。它直接返回逐字时间戳，应用按中文句末标点、停顿和最大句长生成句段，保留真实的 `startMs/endMs`，不把整段音频伪造成一句。

同一段 90 秒中文法律课程的实测：

| 路径 | 线程 | 耗时 | 说明 |
|---|---:|---:|---|
| 官方 Electron/WASM 验证页 | 1 | 8.10 秒 | 约 11.1 倍实时速度 |
| 官方 Electron/WASM 验证页 | 2 | 5.78 秒 | 约 15.6 倍实时速度 |
| 应用 `TranscriptionService` | 2 | 6.36 秒 | 含进程/解码/分句，14 个可回跳句段 |
| SenseVoice Small | 1 | 11.61 秒 | 26 个 VAD 句段 |
| DeepSeek ASR | 云端 | 约 3.00 秒 | 2 个块级时间段 |

- `desktop/src/tinyasr-worker.js` 将官方 worker 接入独立 Node 子进程；初始化、模型加载和识别分阶段等待，支持取消和异常传播。最多两个低优先级工作线程，不与其他 ASR 并行。
- `tinyasr` 可直接本地初转；`tinyasr-aligned` 复用本地时间轴，由 DeepSeek 按原 ID 校订术语。实测本地初转可能把“成立要件”误识别为“存量要件”，术语校订仍有价值。
- 模型发布文件实际为 `zh.tzf.gz`，配套 `silero_vad.onnx.gz` 与 SenseVoice 的 VAD 不同。下载器校验压缩包字节数及 SHA-256，限制解压后的文件大小，再校验模型本体；镜像使用同一组固定校验值。
- `scripts/verify-tinyasr.mjs` 保存官方 WASM 对比数据，`verify-tinyasr-ui.mjs` 通过真实公开课程和实际控件点击验收模型设置。界面截图与测试输出仅保存在 Git 忽略的 `artifacts/`。

完整 89 分 58 秒公开课程的 TinyASR 转写得到 834 个句段、24,956 个字符，第一句从 10.64 秒开始，最后一句到 5395.44 秒，时间戳无倒置。完整在线学习链路首轮约 9 分 45 秒，包含音频提取、转写、画面与模型整理。实际点击搜索后的 T600，播放器到达 3980.84 秒并进入第二个 `segId` 对应的分段。两段包含重复讲解，但属于不同 `segId`，因此按原始媒体保留。

首轮长课也暴露了跨引擎总结缓存冲突：旧缓存只绑定画面笔记，导致 DeepSeek 的映射被 TinyASR 复用。现已将完整转写、画面笔记和提示词内容纳入缓存指纹，按块限制输出长度，并让缺少有效章节证据的结果回退到原文、保留有依据的回退自测题。有效知识块可继续复用，不重复请求全部模型结果。

### 9.8 百炼 DeepSeek V4.1 Flash 1214 专项优化

当前文本、视觉和校订默认统一使用 `bailian/deepseek-v4.1-flash-1214`，经本机 Magpie 路由到百炼。模型网关返回 `ownedBy=bailian`，输入模态为 `text,image`。文本连通和真实 JPEG 视觉连通均已分别通过，旧 Qwen4 默认配置自动迁移。

针对长课输出截断，直接读取网关的 `usage` 和 `completion_tokens_details.reasoning_tokens` 后确认：短请求 454 个输出 token 中有 272 个推理 token；真实第一块在 8192 上限下使用 3967 个推理 token、5766 个总输出 token，约 33 秒生成 3 个有效章节和 2 道自测题。原 3600 上限连推理都不够，不能只用预计答案长度设置预算。

当前 Map/Reduce 输出上限分别为 16384/32768，章节和知识点按内容组织，真实证据与时间校验是硬约束，回退内容明确标记 degraded。上限包含推理与回答，实际用量通过 `model-metrics.jsonl` 按 runId、阶段和模型记录。

完整 TinyASR + 百炼 1214 课程已验收：834 个句级时间段、5 个有效章节、10 个知识点、6 道带答案与证据的自测题、5 个思维导图分支，用时约 9 分 9 秒。概览覆盖留置权概述与渊源、优先受偿法理、概念特征、不可分性/物上代位、两次效力和传统债观念；不再出现跨 ASR 句段时间错配或自测题为空。真实播放器中搜索并点击 T600，到达 3980.84 秒并加载第二个分段画面。

同一课程的完整 SenseVoice 验收得到 1460 个句级时间段，覆盖至 5395.712 秒，生成 3 个章节、6 个知识点、4 道自测题和 5 个导图分支。百炼 1214 共调用 19 次，112,651 个输出 token 中 77,412 个为推理 token，答案约 35,239 token，零截断；完整链路约 18 分 32 秒，严格质量门禁通过。

### 9.9 上下文工程与可恢复检查点

每个 Map 输入是结构化 JSON，而不是重复拼接的文本：

- `task / course / chunk`：本阶段任务、课程身份、知识块 ID 和真实起止时间。
- `courseOutline`：全课知识块的时间定位与短预览，只用于定位，不能拿来补写本块没有的内容。
- `transcript`：本块原句的 `id / startMs / endMs / text`，原句只传一次。
- `evidence`：允许引用的真实证据编号、类型和时间；修复 JSON 时也传递白名单。
- `visualNotes`：只与本块时间重叠的画面笔记，不混入其他章节画面。
- `instructions`：保留定义、条件、法条/公式、推理、例题与易错点，按真实主题组织章节，不用固定数量凑输出。

Reduce 接收 `task / course / courseOutline / input`，其中 `input` 是有序子节点已经整理出的概览、知识点、章节、术语和自测题。提示词指纹同时进入缓存键；预算调整、模型切换或上下文结构变化都不会误用旧结果。Map/Reduce 的节点 ID、尝试次数和输入配置与实际 token、耗时一起记录，便于单独迭代困难块。内容较多时先尝试正常归并，不按固定章节数预压缩，真实截断才降级。

真实课程报告以 `manifest` 固定课程、转写哈希、模型、提示词、预算、代码版本和是否未提交工作区。`modelUsage.calls` 记录每个节点的预算、输入/推理/答案 token、尝试与延迟，聚合 p50/p95 延迟和截断率；`mapCache/reduceCache` 区分网络节点和缓存节点。`metricsRunId` 关联阶段耗时与调用，历史报告缺少这些字段时不视为新 harness 已验收。

`study-map.json` 与 `study-reduce/<nodeId>.json` 使用临时文件原子替换。归并键包含有序子结果、模型、提示词与预算，支持中途恢复和换模型隔离。原文回退仍可供学习，但有 `degraded/degradedNodes/fallbackKind` 标记，正式质量门禁要求回退章节和 degraded 节点为零。

调研核对的实际实现：

- [BiliNote RequestChunker / UniversalGPT](https://github.com/JefferyHcool/BiliNote/blob/master/backend/app/gpt/request_chunker.py)：按内容大小切块、签名化 Map/Merge 检查点和原子恢复。
- [Open Notebook transformation](https://github.com/lfnovo/open-notebook/blob/main/open_notebook/graphs/transformation.py)：检查 `finish_reason`，截断结果不得保存为完整结果，已完成 transformation 幂等跳过。
- [BiliSum pipeline / ASR benchmark](https://github.com/lycohana/BiliSum/blob/master/packages/core/src/video_sum_core/pipeline/real.py)：分阶段 token 用量、句段覆盖、模型加载/识别耗时和 RTF。
- [VideoRAG LongerVideos 与对比评审](https://github.com/HKUDS/VideoRAG/tree/main/VideoRAG-algorithm)：固定视频问题集，以及正序/逆序的回答评审，避免顺序偏差。

推理 token 的口径参考 [OpenAI Reasoning](https://platform.openai.com/docs/guides/reasoning) 与 [DeepSeek Thinking Mode](https://api-docs.deepseek.com/guides/thinking_mode)：预算包含推理和答案，未上报推理明细时保留 `null`，不把未知当作 0；`answerTokens = completionTokens - reasoningTokens`。

### 9.10 最终整课与恢复验收

最新百炼 1214 + TinyASR 结果为 **14 个有效章节、35 个知识点、32 道带答案与证据的自测题、5 个思维导图分支**，没有降级节点、无效章节、无效自测题或倒置时间戳。一个 Reduce 组首次截断后，单独提高预算恢复成功，最终 `recoveredFromTruncation=true`、`degraded=false`。

- 恢复运行时 14 个 Map 全部命中缓存，恢复归并约 161 秒；阶段记录、调用记录和检查点位于 `model-metrics.jsonl`、`study-map.json`、`study-reduce/<nodeId>.json`。
- 真实播放器通过双视角、150% 缩放、全屏、字幕证据和图片证据验收。超过前 500 条的字幕证据会按原句筛选并高亮，不再出现目标不可见。
- 问答返回真实原句及可跳转证据；若模型不能提供可信回答，则明确以原文摘录形式返回，不伪造引用。
- 通过 `sc study export` 导出带 36 张证据图与播放器截图的 Markdown；`verify-player-e2e.mjs --study-read-only` 验证同一结果，避免用不同 ASR 配置重新生成。

上述固定课程与检查点用于后续 A/B 迭代。模型、提示词、预算和代码版本保存在 harness 的 `manifest` 中；没有人工金标时 `goldVersion=null`，不把“请求成功”当作内容质量证明。原始 ASR 缓存与文本模型解耦，只有校订结果随校订模型变化；旧转写按课程目录和真实 ASR 引擎迁移，不会因切换模型而重新识别整课。
