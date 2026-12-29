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
模型: auto/qwen4-max（可由用户在“AI 摘要设置”中修改）
```

2026-12-29 开发验证时，Magpie 网关暴露 20 个模型，其中 `auto/qwen4-max`、`auto/qwen3.8-flash`、`auto/kimi-k3.1-pro` 等支持 `text,image,video` 输入，可直接接受关键帧图片。`/v1/audio/transcriptions` 端点存在，但当时 Magpie 未配置转写模型，返回 404 并提示需在提供方编辑器中启用转写模型。因此：

- **当前立即可用**：基于视频关键帧的视觉分析 + 结构化文本总结；
- **配置转写模型后可用**：自动抽取音频（16 kHz 单声道 MP3，20 分钟分段）并逐段调用 `/audio/transcriptions`，把带时间标记的转写一并送入总结；
- **不配置 API Key**：本机 Magpie 默认无需 Key；若用户填写外部服务 Key，只通过 Electron `safeStorage` 加密保存在主进程数据目录，不进入渲染进程、日志或 URL。

### 2.2 生成流水线

`desktop/src/summarize.js` 实现：

1. 读取本地已完成视频文件，使用 ffprobe 获取真实时长，按文件路径+大小+mtime 生成缓存签名。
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

1. **指纹与时间基准**：只接受已完成下载文件，使用真实时长和文件指纹做缓存；不要相信课表元数据时长。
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
- **任务持久化**：生成过程向 SQLite `ai_jobs` 写入阶段、状态、输入签名与配置签名，取消/失败会记录状态；摘要在只有单段完整缓存或本地成片时可用，多分段缓存目前需要先生成成片。
- **仍存在的限制**：还没有随安装包自动下载 whisper.cpp 二进制与模型；固定间隔抽帧尚未替换为场景检测；摘要缓存仍以 `summaries.json` 作为快速读取索引，分阶段产物则已按内容哈希落盘。
