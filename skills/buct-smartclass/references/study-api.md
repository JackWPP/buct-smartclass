# 本地学习成果 CLI / JSON API

`sc study` 与 `scripts/study-cli.mjs` 让其他 Agent 读取桌面端**已经生成**的课程转写、总结、个人笔记、证据画面和截图，并导出带图 Markdown、Obsidian 笔记、JSON 或 ZIP 学习包。它是本地命令行接口，不是 MCP server，也不创建智能体或智能体框架。

## 数据目录与前置条件

`--data-dir` 必须直接指向桌面 `ContentRepository` 的数据目录，即 Electron `userData/data`；也可由 `BUCT_APP_DATA_DIR` 提供。直接运行 Node 脚本时没有目录猜测逻辑：

```powershell
node .\scripts\study-cli.mjs list --data-dir "D:\BUCT-Desktop\userdata\data"
.\sc.cmd study list --data-dir "D:\BUCT-Desktop\userdata\data"
```

macOS/Linux/WSL 使用 `node scripts/study-cli.mjs ...` 或 `./sc study ...`。`sc study` 会定位支持 `node:sqlite` 的 Node.js，或复用 `desktop/node_modules/electron` 的 Electron Node 运行时；可用 `BUCT_SMARTCLASS_NODE` 指定可执行文件。通过 `sc` 的 `uv` 启动方式不影响该子命令。

`sc study` 未收到 `--data-dir` 且环境变量为空时，只会从以下已存在的桌面常用位置选择目录：Windows 安装版 `%APPDATA%\buct-smartclass-desktop\data`、绿色版 `userdata\data`，macOS `~/Library/Application Support/BUCT SmartClass/data`，以及对应的桌面应用名变体。找不到时按错误提示显式传目录，不要改为搜索仓库中的会话或私有文件。

注意：桌面 GUI 自己的 `--data-dir` / `BUCT_APP_DATA_DIR` 指向 `userData` 根目录；本学习 CLI 的参数直接指向其 `data` 子目录。使用 GUI 的目录值调用 Node 脚本时，需要自行追加 `data`。

实际缓存布局：

```text
<data-dir>/
├── content.db                 # 课程、笔记、截图元数据（Node SQLite）
├── summaries.json             # SummaryService.cache
├── summary-work/              # 证据画面
└── screenshots/               # 用户课堂截图
```

`SummaryService.cachePath` 是 `<data-dir>/summaries.json`。当前 `getSummaryService()` 直接把 `userData/data` 传给 `SummaryService`，没有额外的父级 `ai-summaries` 目录。

## 命令与退出码

```powershell
# 发现本地已有学习成果
.\sc.cmd study list --data-dir "<userData/data>"

# 读取完整结构化内容
.\sc.cmd study show "<NewID>" --data-dir "<userData/data>"

# 导出带图 Markdown / Obsidian / ZIP / JSON
.\sc.cmd study export "<NewID>" --format markdown --output "D:\review\lesson.md" --data-dir "<userData/data>"
.\sc.cmd study export "<NewID>" --format obsidian --output "D:\vault\lesson.md" --data-dir "<userData/data>"
.\sc.cmd study export "<NewID>" --format zip --output "D:\review\lesson.zip" --data-dir "<userData/data>"
.\sc.cmd study export "<NewID>" --format json --output "D:\review\lesson.json" --data-dir "<userData/data>"
```

等价 Node 写法是 `node scripts/study-cli.mjs <list|show|export> ...`。

- 成功时 stdout 只有**一个 JSON 对象**，没有进度行或日志前缀。
- 参数或业务错误时 stdout 为空，stderr 为 `{"schemaVersion":1,"error":{"code":"...","message":"..."}}`。
- 退出码：`0` 成功；`1` 数据目录、缓存、课程或导出错误；`2` 命令参数错误；`130` 中断。
- `schemaVersion` 当前为整数 `1`。调用方应按字段名读取，并忽略后续兼容版本新增的字段。

## `list` schema

```json
{
  "schemaVersion": 1,
  "count": 1,
  "items": [
    {
      "newId": "0123456789abcdef0123456789abcdef",
      "course": {
        "newId": "0123456789abcdef0123456789abcdef",
        "title": "第一讲",
        "courseName": "信号与系统",
        "teachers": "教师姓名",
        "startTime": "2026-12-01 08:00:00",
        "stopTime": "2026-12-01 09:35:00",
        "duration": 5700,
        "classRoomName": "教室",
        "teachingBuildingName": "教学楼"
      },
      "summaryCreatedAt": "2026-12-01T12:00:00.000Z",
      "artifacts": {
        "summary": true,
        "transcriptSegments": 42,
        "notes": 2,
        "screenshots": 1,
        "evidenceImages": 8
      }
    }
  ]
}
```

`items` 按 `newId` 排序。列表枚举 `summaries.json` 中已有 `result` 的课程，并通过 `ContentRepository.getCourseMap()` 合并课程元数据。`transcriptSegments` 是逐字稿片段数（旧缓存无 `segments` 时为块数）；`notes` 是未删除笔记数；`screenshots` 与 `evidenceImages` 只计当前存在、格式受支持且位于各自数据目录内的图片。

## `show` schema

```json
{
  "schemaVersion": 1,
  "newId": "0123456789abcdef0123456789abcdef",
  "course": { "newId": "0123456789abcdef0123456789abcdef", "title": "第一讲" },
  "summaryCreatedAt": "2026-12-01T12:00:00.000Z",
  "summary": {
    "overview": "课程概览",
    "keyPointItems": [{ "text": "知识点", "evidence": ["T001"] }],
    "keyPoints": ["知识点"],
    "sections": [
      {
        "title": "章节",
        "summary": "章节内容",
        "evidence": ["T001"],
        "start": "0:00",
        "end": "1:00",
        "startMs": 0,
        "endMs": 60000,
        "verified": true
      }
    ],
    "terms": [{ "term": "术语", "explanation": "解释", "evidence": ["T001"] }],
    "questionItems": [{ "question": "问题", "answer": "答案", "evidence": ["T001"] }],
    "questions": ["问题"],
    "limitations": "需要人工核对的信息缺口",
    "evidence": [
      {
        "id": "T001",
        "kind": "transcript",
        "time": 0,
        "end": 5,
        "startMs": 0,
        "endMs": 5000,
        "label": "片段摘要",
        "text": "真实转写原文"
      }
    ],
    "mindmap": {},
    "meta": {}
  },
  "transcript": {
    "used": true,
    "complete": true,
    "reason": "",
    "model": "模型元数据",
    "text": "完整转写文本",
    "timePrecision": "segment",
    "segments": [
      { "id": "T001", "startMs": 0, "endMs": 5000, "start": 0, "end": 5, "text": "真实转写原文" }
    ]
  },
  "notes": [
    {
      "id": "note-id",
      "assetKey": "default",
      "positionMs": 12000,
      "body": "个人笔记",
      "draft": false,
      "createdAt": "2026-12-01T12:01:00.000Z",
      "updatedAt": "2026-12-01T12:01:00.000Z"
    }
  ],
  "screenshots": [
    {
      "id": "screenshot-id",
      "assetKey": "default",
      "positionMs": 12000,
      "width": 1280,
      "height": 720,
      "noteId": "note-id",
      "createdAt": "2026-12-01T12:01:00.000Z",
      "available": true
    }
  ],
  "evidenceImages": [{ "id": "F001", "positionMs": 1000 }]
}
```

`summary` 保留已生成学习文档的概览、章节、证据、术语、自测答案、思维导图和安全元数据；`transcript` 单独提供完整转写。某些旧缓存可能包含 `chunks` 或缺少可选字段，应以实际 JSON 为准。`startMs`、`endMs`、`positionMs` 均为毫秒；证据的 `time`、`end` 为秒。截图只暴露 ID、位置与尺寸等元数据，不暴露本机文件路径。

## `export` 结果与产物

成功输出：

```json
{
  "schemaVersion": 1,
  "newId": "0123456789abcdef0123456789abcdef",
  "format": "markdown",
  "output": { "path": "D:\\review\\lesson.md", "bytes": 12345 },
  "attachments": { "evidenceImages": 8, "screenshots": 1 }
}
```

`output.path` 是调用方指定的导出目标，不是缓存或截图源路径。

- `markdown`：通过桌面 `writeStudyExport` 生成完整复习笔记和转写，再附个人笔记、证据画面及课堂截图。图片复制到 `<文件名>.assets/evidence/` 与 `<文件名>.assets/notes/`，Markdown 使用相对链接；移动笔记时应一起移动该资源目录。
- `obsidian`：与 Markdown 附件布局相同，正文包含桌面导出的 Obsidian frontmatter。
- `zip`：沿用桌面完整学习包，包含 `study-document.json`、`transcript.vtt`、`transcript.srt`、`mindmap.md`、复习 Markdown、`assets/evidence/`、`assets/notes/` 和可选 `personal-notes.json`。
- `json`：保留桌面结构化学习数据与笔记，并增加 `schemaVersion`、`newId`、`course`、`summaryCreatedAt`、安全的 `screenshots` 和 `evidenceImages` 元数据。JSON 不嵌入图片；需要图片时选 Markdown 或 ZIP。

## 给其他 Agent 的使用方式

1. 用 `list` 按课程名、教师、时间与成果数量选择 `newId`。
2. 用 `show` 取得原文、章节、证据与自测，再进行比较课程、整理复习计划、生成额外练习题或回答后续问题。后续结论应保留 `T...` / `F...` 证据编号和时间戳，并查看 `limitations`；不要把模型总结当作已核验事实。
3. 需要交付或跨工具继续处理时，用 `export` 生成自包含学习包或带相对图片链接的 Markdown。Agent 可直接读取导出 JSON/Markdown 再工作，无需了解 SQLite 或缓存布局。

## 安全与只读边界

- 不读取或解密 `session.bin`、`webvpn.bin`、Cookie、API Key，不调用登录、网络、ASR 或 LLM，也不会生成缺失的总结。
- `list` / `show` 不写摘要缓存；仅当 `content.db` 已存在时打开 `ContentRepository`，且始终在 `finally` 中关闭。无数据库时仍可读取摘要，课程/笔记/截图字段为空或为零。
- 不输出缓存索引中的 `filePath`、`workDir`、签名、配置指纹、原始媒体 URL，以及 Cookie/token/API Key 等字段。课程封面等 URL 也不进入输出。
- 证据图和截图只允许从各自既定目录导出，且仅接受 JPG/JPEG/PNG/WebP 文件；`show/list` 不输出其源路径。
- 只有 `export` 会创建或覆盖 `--output` 及其 Markdown 附件目录。调用方应选择明确的导出位置。
