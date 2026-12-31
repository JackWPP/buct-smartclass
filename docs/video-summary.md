# 播放器、纯音频直取与 PI Agent 多模态知识库

[← 返回文档中心](README.md)

本文档说明 **BUCT SmartClass v0.7.0** 的流媒体播放、纯音频虚拟 MP4 直取转写、多引擎本地/云端 ASR、免下载双机位关键帧采集、**PI Agent Runtime** “一次课”多模态知识体系化与 4 格式导出的架构设计与工程实践。

---

## 1. 媒体播放与纯音频虚拟 MP4 直取

### 1.1 双视角播放与分块媒体引擎

- **统一分块缓存（`UnifiedMediaCacheService` + `FetchScheduler`）**：在线直接播放、可选边播边存与新下载任务（`engineVersion=2`）共享 2 MiB 分块存储（`<userData>/media-cache-v2/`），回看与拖动直接命中缓存块；播放期间始终保留两路高优播放/seek 槽位，避免后台预取或下载阻塞起播。
- **双视角同步（`multi-view-stream.js`）**：`Video1`（教师/板书）与 `VGA`（课件录屏）各自维护独立的段级时间轴并映射到同一全局课程时间，支持单画面、画中画聚合、并排对照与主次互换（次画面静音）。
- **精确缩略图与源画截图（`timeline-frame-service.js`、`screenshot-service.js`）**：按全局时间映射至目标分段取帧，每课每轨上限 64 张磁盘缓存并支持前后 5 秒闲时预取；课堂截图由主进程调用 FFmpeg 从源流导出无损 PNG。

### 1.2 纯音频虚拟 MP4 直取（`/stream-audio/`、`mp4-audio-extractor.js`）

针对在线录播体积大（单节 45–90 分钟常达 700 MB–1.4 GB）而语音识别只需音轨的痛点，v0.7.0 新增纯 JS **纯音频虚拟 MP4 提取器**：

1. **MOOV 探测与音轨重建**：仅通过少量 HTTP Range 请求定位远端 MP4 的 `moov` / `trak` / `stco` / `co64` 偏移表，过滤视频轨，按音频采样块重建紧凑的虚拟纯音频 MP4 字节流并通过本机回环 `/stream-audio/` 提供给转写引擎。
2. **省流与零缓存落盘**：常规课程仅拉取约 **2.4% 流量**（实测约 **17 MB vs 734 MB**，省流 **~97.6%**），**0 本地 MP4 缓存分块落盘**；转写完成或取消后自动清理临时 WAV（`cacheFree`）。
3. **节点兼容与自适应调度**：
   - 首包自动执行 **`multipart/byteranges` 逐字节一致性自检**，识别异常/限速 VOD 节点并安全降级；
   - 对高度碎片化的音频样本表自动启用**小分片宏合并（macro-coalescing）**，减少 HTTP 往返；
   - 取消任务时等待 FFmpeg 子进程完全退出后再清理临时文件，消除 Windows `EPERM` 残留。

---

## 2. 多引擎语音转写（`transcription-service.js`）

所有转写后端统一输出标准段落契约：`{ engine, model, timePrecision: 'segment'|'chunk', complete, segments: [{ id, startMs, endMs, text }], chunks, text }`。

| 引擎 | 运行方式 | 时间精度 | 特点与 v0.7.0 优化 |
| --- | --- | --- | --- |
| **SenseVoice Small** | 本地独立低优先级子进程（`sherpa-onnx-node` + Silero VAD） | `segment`（VAD 句级） | v0.7.0 放开默认单线程限制：**8 核及以上默认 4 线程（最高可配 8 线程）**，49 分钟课程实测提速 **2.36×**；新增 `<\|...\|>` 特殊标记清洗、短语气词过滤、跨窗去重与短句合并，句段精简 **45%–52%** |
| **TinyASR 中文** | 本地独立子进程（Telegram 开源 WASM + 配套 VAD） | `segment`（逐字合并句级） | 最多 2 个低优先级线程，90 秒音频约 6.36 秒完成；固定运行时摘要与双层 SHA-256 校验 |
| **DeepSeek ASR** | 云端 `/v1/tools/asr`（静音感知 ≤ 110 秒分块） | `chunk`（块级） | 术语识别准确率高；静音空块按合法空结果继续，不中断整课 |
| **`deepseek-aligned` / `tinyasr-aligned`** | 本地时间轴 + DeepSeek 文本校订 | `segment`（句级） | 按 24 句分批校订文字，**严禁增删或重排句段 ID**，兼顾术语准确与逐句精准回跳；失败批次自动保留本地原文 |
| **whisper.cpp / OpenAI-compatible** | 本地外部二进制或兼容 HTTP 端点 | `segment` / `chunk` | 支持 `BUCT_WHISPER_CLI` / `BUCT_WHISPER_MODEL` 兼容接入 |

- **共享原子音频**：同一课程的本地/云端转写复用 `shared-audio/pcm16-16k-mono.wav`（写 `*.part.wav` 确认非空后原子重命名）；原始转写缓存与文本/视觉总结模型解耦，切换总结模型不会重跑 ASR。
- **按需安全下载**：SenseVoice 与 TinyASR 模型及各自 VAD 均通过固定版本号、字节数、SHA-256 与白名单解压按需下载至 `userData/data/models/`，不强制打入安装包。

---

## 3. VideoAgent 式免下载双机位抽帧（`visual-evidence-collector.js`）

在线课程无需下载完整 MP4 即可收集多模态课堂视觉证据：

1. **双机位按需跳转抽帧**：通过 HTTP Range 配合 FFmpeg `-noaccurate_seek -ss` 前置跳转，从 `VGA`（课件 PPT）与 `Video1`（教室板书）分别采样关键帧，同时配合 RAM 头部缓存显著降低重复请求带宽。
2. **16×16 RGB 感知去重**：对候选帧进行 16×16 缩略图 RGB 感知距离过滤，剔除静止重复幻灯片，保留有效板书与翻页变化。
3. **统一证据编码**：按课节与来源分配稳定编号（如 `L1:P01` 课件帧、`L1:B01` 板书帧、`L1:S01` 学生截图、`L1:T001` 转写句段、`L1:N01` 个人笔记）。
4. **PI Agent 实时按需补帧（`capture_video_frame`）**：当 Agent 在研读转写与初筛关键帧时发现重要公式推导或模糊板书，可直接按目标课节、轨道与精确时间戳调用 `capture_video_frame` 现场抓取高清单帧并交由 VLM 核验。

---

## 4. PI Agent Runtime 与“一次课”多模态知识体系化

v0.7.0 在原有单课分层 Map/Reduce 之外，引入 **`pi-agent-runtime.js`** + **`weekly-synthesis-service.js`** + **`knowledge-vault.js`**，将复习总结升级为以**一次课（Class Meeting，连堂 2–4 节）**为第一主单元的多模态知识构建引擎：

### 4.1 工作流与上下文工程

```text
一次课（2–4 节连堂，自动按 BUCT 作息与官方学期归组）
  ├─ 音频：/stream-audio/ 纯音频直取 → SenseVoice/TinyASR/校订 → 清洗后逐字稿
  ├─ 视觉：HTTP Range 免下载抽取 VGA + Video1 关键帧（16×16 RGB 去重）
  └─ PI Agent Runtime（工具循环 + 4 路并发只读工具调度）
       ├─ 研读各节逐字稿与初筛关键帧
       ├─ 按需调用 capture_video_frame 实时补帧核验公式/板书
       ├─ 逐章写出结构化讲义（write_knowledge_section，拦截重复章节）
       └─ 落盘 KnowledgeVault（vault/*.md + 配图）与 SQLite knowledge_docs
```

- **传输层无损压缩（`compactMessagesForWire`）**：已落盘的历史章节正文在后续轮次中自动折叠为长度摘要，配合 4 路并发只读工具调度，实测 3 课时多模态总结**累计 Token 下降 54.6%、轮次减少近半**。
- **截断自愈与推理预算**：默认模型（经本机 Magpie 路由的百炼 `bailian/deepseek-v4.1-flash-1214`）的推理与回答共享输出预算；默认输出上限 **16384**，检测到 `finish_reason=length` 截断后自动升额至 **32768** 并拆分重试，同时对中途空响应原生重试。
- **可点击内联证据锚点**：正文中的 `L1:P01`、`L1:B02`、`L1:T042` 自动转为可点击锚点，并与底层证据白名单严格核验，确保所有章节时间、公式依据与自测题答案均可一键回跳原视频时间点或放大查看高清帧。
- **单课与周级兼容**：单课继续支持分层 Map/Reduce 原子检查点（`study-map.json`、`study-reduce/<nodeId>.json`、`model-metrics.jsonl`）与带原文依据的单课问答；周级/一次课统一写入 `knowledge_docs` 与 `vault/`。

### 4.2 长程批量流水线（`pipeline-service.js`）

支持从课表或课程库批量排队执行缓存、下载、转写与总结任务：

- 按资源池隔离并发（`network` / `local` / `llm`），避免重任务互抢；
- **8 分钟自动会话保活心跳**：长程批量运行期间定期保活智慧课堂会话，防止中途 1 小时过期；
- 取消/暂停即时中断底层流与子进程、进度立即归零、流式会话句柄严格关闭（0 泄漏）；
- `transcribeOnly` 自动落盘 SQLite `ai_states`；已通过 2 门课 12 课时（约 9 小时）含暂停恢复与模拟崩溃重启的端到端压测。

---

## 5. 模型配置与 4 格式导出

### 模型适配层（`model-providers.js`）

- 文本、视觉、ASR 三个角色可独立配置 **Magpie（默认 `http://127.0.0.1:3425/v1`）**、**DeepSeek 直连** 或任意 **OpenAI-compatible** 服务（含 Ollama / vLLM / 云端网关）。
- 默认路由百炼 `bailian/deepseek-v4.1-flash-1214`（支持 `text,image` 模态）；连通性测试使用真实 128×128 JPEG 样本并预留推理输出预算。
- 所有配置与提示词版本均纳入缓存指纹，换模型不误读旧摘要。

### 4 格式学习包导出（`study-export.js`、`study-cli.js`）

桌面端、`sc study export`、`buct-sc study export` 与 MCP `smartclass_export_study` 共享同一导出器，同时支持单课摘要与一次课 `knowledge_docs`：

| 格式 | 产物说明 |
| --- | --- |
| `markdown` | 标准 Markdown 讲义，自动拷贝关联课件/板书配图与课堂截图至相对资源目录 |
| `obsidian` | 含结构化 YAML frontmatter、Obsidian Callouts 与双链友好的图片引用 |
| `json` | 完整结构化文档、转写、证据索引、笔记与元数据，便于二次加工 |
| `zip` | `DEFLATE` 压缩完整学习包：含 `index.md`、`obsidian.md`、`mindmap.md`、逐节 `.vtt` 与 `.srt` 字幕、结构化 JSON 及全部图片资产 |

---

## 6. 安全、隐私与参考来源

- **网络与凭据隔离**：AI 请求全部在主进程经独立 `fetch` 发出，**绝不复用** `SmartClassClient`、校园 Cookie 或 WebVPN ticket；渲染进程保持 CSP `connect-src 'none'`；非本机端点强制 `https://`；API Key 经 `safeStorage` 加密，仅主进程可读。
- **提示注入与幻觉防御**：课件文字与逐字稿一律作为受控证据数据，PI Agent 仅开放只读课程/抓帧/写章节白名单工具（`workspaceReader` 严格限制沙箱路径并拒绝 `.smartclass`/`.env`）；渲染端全部转义，输出固定标注“仅供复习参考，请核对原文”。
- **本机网关说明**：`http://127.0.0.1:3425/v1` 表示 Magpie 网关位于本机，实际模型推理仍可能路由至用户配置的云端上游；切换到云端服务前请结合学校与个人隐私要求决定是否启用纯本地 ASR。
- **主要开源与学术借鉴**：[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)、[TinyASR](https://github.com/dkaraush/tinyasr)、[whisper.cpp](https://github.com/ggml-org/whisper.cpp)、[VideoRAG](https://github.com/HKUDS/VideoRAG)、[VideoMind](https://github.com/yeliudev/VideoMind)、[Open Notebook](https://github.com/lfnovo/open-notebook)、[BiliNote](https://github.com/JefferyHcool/BiliNote)、[BiliSum](https://github.com/lycohana/BiliSum)、[OWASP LLM Top 10](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)。
