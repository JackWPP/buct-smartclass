# 产品图库 · Paper & Ink

[← 返回项目主页](../README.md) · [用户指南](user-guide.md) · [分享文案](promo.md)

本版图库来自**真实 React 纸墨界面**，由 `scripts/capture-promo.mjs` 在隔离 BrowserWindow 中加载生产页面与合成 API 数据后捕获。课程、教师字段、教室、日期、进度、笔记、自测、任务和人物均为合成内容；没有校园账号、Cookie、学号、真实姓名或私有课堂画面。

## 1. 我的课程

![纸墨风课程库](assets/promo/sources/courses.png)

- 课程按名称与教师聚合，列表呈现讲数、天数、当前课时、进度、标签和本地状态。
- 支持搜索、进度筛选、标签筛选、排序、列表 / 网格视图、收藏与继续学习。
- 浅色纸面、`#141513` 墨色文字、1px 分隔线和植物青柠标记与桌面旗舰 UI 一致。

## 2. 按天课程与极简播放器

![按天课程目录与播放器](assets/promo/sources/player.png)

- 同一天的三节课自动归为一组，直接看到课时数与总时长。
- 日期组提供 **连播 / 下载 / 总结**，无需逐节重复操作。
- 播放控制包含倍速、A/B 循环、音量、课件 / 教师视角切换与全屏；下方连接五页签学习工作台。
- 视频是本地生成的合成课件，截图前会等待真实解码完成和加载层消失。

## 3. AI 导读与证据关键帧

![AI 导读、知识点和证据关键帧](assets/promo/sources/study.png)

- 导读组织概览、知识点、课堂时间线、术语与限制说明。
- `F001` / `F002` 是真实读取的合成课件帧，`T001` 等是带时间的原句编号。
- 点击证据可回到对应播放位置；AI 内容仍需与课堂原文核对。

## 4. 笔记、截图与课时标签

![时间点笔记、课堂截图和课时标签](assets/promo/sources/notes.png)

- 笔记与截图共享当前播放时间，可从记录回跳源画面。
- 截图不是播放器控制条，而是视频源画面的合成课件内容。
- 标签用于课程库筛选与搜索，收藏课程和收藏单节录播互不影响。

## 5. 可搜索逐字稿

![逐字稿与句级时间](assets/promo/sources/transcript.png)

- 显示证据 ID、起止时间与逐句文本，支持关键词过滤和跟随播放。
- 本地 TinyASR / SenseVoice 可提供句级时间；云端块级时间与本地校订模式在数据中明确区分。
- 可导出 SRT / WebVTT，或交给 CLI 继续检索。

## 6. 交互思维导图

![可折叠思维导图](assets/promo/sources/mindmap.png)

- 分支可展开、折叠；带时间的节点可回跳。
- 导图与导读、自测、逐字稿来自同一份合成学习结果，不是后期叠加的装饰图。
- 支持 Markmap Markdown、SVG 和 PNG 导出。

## 7. 自测卡与课程问答

![自测卡、答案与依据](assets/promo/sources/review.png)

- 自测卡显示答案与 `T…` / `F…` 依据，并记录“已掌握 / 再复习”。
- 课程追问优先检索已有转写与总结，模型引用不可信时应保留原文与限制说明。
- 图为明确标注的合成复习示例，不冒充真实模型基准结果。

## 8. 统一任务与夜间批处理

![统一下载、缓存与批量流水线](assets/promo/sources/tasks.png)

- 下载、分块缓存、转写、总结和导出统一展示，不再分散在多个队列。
- `免下载流式` 标记对应 `stream-no-cache`：在线按需读取音频与关键帧，不要求先保存整课。
- 日期组可一次创建多课时批处理，支持暂停、恢复、取消、失败重试和缓存清理。

## 9. 课件证据源帧

![合成课件证据帧](assets/promo/sources/evidence.png)

- 1280×720 合成课件由 `render-brand.mjs` 生成，同时用于视频与 `F001` 证据图。
- 采用与品牌一致的纸面、墨色、青柠色和细线，不使用真实课件或真实人物。

## 10. CLI 与外部 Agent 知识库

![纸墨风 CLI 学习成果查询与导出](assets/promo/sources/cli.png)

- `capture-cli-promo.mjs` 实际执行 `sc study list` 与 `sc study export`，再使用真实 JSON / Markdown 输出渲染纸墨终端。
- 其他 Agent 可通过 `sc study list/show/export` 复用转写、总结、证据和笔记，输出 Markdown、Obsidian、JSON 或完整学习包。
- 支持 shell 工具的 MCP 客户端可调用 CLI；**本仓库不内置 MCP Server**。学习接口不读取会话或 API Key。

## 宣传成品与尺寸

| 用途 | 文件 | 尺寸 |
|---|---|---|
| README 横幅 | `readme-banner.jpg` | 1600×800（2:1） |
| 小红书 01 · 按天课程封面 | `xiaohongshu-01-cover.png` | 1242×1656（3:4） |
| 小红书 02 · 连播与极简播放器 | `xiaohongshu-02-player.png` | 1242×1656（3:4） |
| 小红书 03 · 五页签 AI 工作台 | `xiaohongshu-03-asr.png` | 1242×1656（3:4） |
| 小红书 04 · 统一任务与夜间批处理 | `xiaohongshu-04-review.png` | 1242×1656（3:4） |
| 小红书 05 · 思维导图、自测与问答 | `xiaohongshu-05-evidence.png` | 1242×1656（3:4） |
| 小红书 06 · CLI + Agent 知识库 | `xiaohongshu-06-agent.png` | 1242×1656（3:4） |
| 朋友圈 01 · 按天连播 | `moments-01-player.png` | 1080×1080 |
| 朋友圈 02 · 证据化复习 | `moments-02-review.png` | 1080×1080 |

成品统一使用纸白 / 米白表面、墨色排版、植物青柠和 1px 细线；仅 Agent 页使用规范中的深墨色主题。无蓝紫渐变、重投影、二维码或真实个人信息。

## 重新生成

```bash
node scripts/render-brand.mjs
node scripts/capture-promo.mjs
node scripts/capture-cli-promo.mjs
node scripts/render-promo.mjs

# 单张重建
node scripts/render-promo.mjs --only xiaohongshu-01-cover
```

- `render-brand.mjs`：品牌 SVG、1024px 文档图标、512px 应用图标、16/24/32/48/64/128/256 多尺寸 ICO、favicon、合成课件帧与本地视频。
- `capture-promo.mjs`：真实纸墨 UI + 隔离合成 API；`capture-docs.mjs` 是同一管线的兼容入口，不连接真实账号。
- `capture-cli-promo.mjs`：真实 CLI 查询与导出，输入仍为合成学习成果。
- `render-promo.mjs`：检查图片加载、文字横向溢出和元素画布越界，并输出固定尺寸成品。

依赖项目已有 Electron、FFmpeg 和系统 CJK 字体，不使用专有 HEYTEA 字体，不需要 Pillow。生成后仍须逐张检查文字、裁切、加载状态和隐私信息。

## 隐私维护

- 不提交真实姓名、学号、账号 ID、Cookie、ticket、有效二维码、学生正脸或私有课程画面。
- 不把本机绝对路径、真实下载目录或真实 Release 验收数据带入合成截图。
- 图库中的 AI 内容明确标为合成示例；真实模型指标只能在对应验收文档中单独陈述。
- `docs/assets/promo/promo.zip` 不属于提交内容；`artifacts/`、`desktop/build/` 与测试数据目录保持 Git 忽略。
