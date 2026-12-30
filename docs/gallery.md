# 产品图库

[← 返回文档中心](README.md) · [用户指南](user-guide.md) · [项目主页](../README.md)

## 当前版本：播放器与复习助手

以下三张来自 **0.6.0 真实 Electron 界面**，使用合成课程和明确标注的复习示例。双视角视频、复习问答状态与证据图片均实际加载生成，不包含真实账号、真实人物或私有课程数据。

### 1. 聚合双视角与同步播放

![聚合双视角播放器](assets/promo/sources/player.png)

- 课件大画面与教师小窗同步显示，可切换单视角、聚合、等分对照并交换主次画面。
- 截图中的两路视频均实际解码加载，教师为矢量人物，课件为合成示例。
- 播放进度、倍速、AB 循环、标签与复习工作台使用真实控件，保留完整控制栏。

### 2. 自测问答与可回跳依据

![自测问答与复习依据](assets/promo/sources/study.png)

- 问题和答案清晰展示，可查看对应原句或课件帧，并标记“已掌握 / 再复习”。
- 图中的复习状态通过生产接口写入隔离的 SQLite 数据目录，不是后期叠加的文字。
- 支持全文搜索、逐句回跳、单课追问，以及 Markdown、Obsidian、完整学习包、SRT/VTT 和 Markmap 导出。
- 独立的真实长课验收另取得 14 个章节、35 个知识点、32 道自测题，零降级节点；该指标与合成界面示例分开说明。

### 3. 课件画面证据

![课件画面证据](assets/promo/sources/evidence.png)

- 课件帧由生产截图服务从合成视频的第 4 秒实际提取，不是播放器控制条截图。
- 证据图、转写、总结和个人笔记可保存在本机数据目录与 SQLite，未完整下载课程时也能生成。
- 多段课程按实际分段长度采样并精确取帧，导出时使用包内相对资源。

### 4. 收藏、标签与续播

![收藏、标签与继续播放](assets/promo/sources/courses.png)

- 三张真实课程卡片显示收藏状态、重点/待复习/难点标签和继续播放入口。
- 收藏和标签通过生产接口写入隔离的 SQLite 数据目录，不是后期叠加的徽章。
- 支持在线课程、已下载、已缓存和收藏筛选，便于按复习需要组织内容。

### 5. 下载与断点续传

![下载与断点续传](assets/promo/sources/downloads.png)

- 下载管理展示已完成、已暂停与失败任务，进度条和当前文件进度来自实际界面。
- 暂停与失败记录保留已有进度，可继续下载；普通下载和播放缓存分开管理。
- 图片中的保存位置使用 `D:/Courses/Demo` 演示路径，不包含本机用户名或真实下载目录。

### 6. 可搜索逐字稿与句级时间

![可搜索逐字稿](assets/promo/sources/transcript.png)

- 真实搜索“根节点”后显示 2 / 3 句结果，保留 T001、T002 证据 ID 和时间按钮。
- 支持按句搜索、原句回跳、SRT 和 VTT 导出，句级与块级时间明确区分。
- 本地 TinyASR / SenseVoice 可用于离线转写，DeepSeek 校订保留本地时间轴。

### 7. 思维导图与复习路径

![思维导图与复习路径](assets/promo/sources/mindmap.png)

- 三个分支展示先序遍历、中序遍历和复习路径，来自真实 Markmap 渲染。
- 节点文字与连线在布局稳定后捕获，避免过渡阶段的节点重叠。
- 支持节点折叠、缩放、回跳，以及 Markmap、SVG 和 PNG 导出。

### 8. CLI 与 Agent 知识库

![CLI 与 Agent 知识库](assets/promo/sources/cli.png)

- 实际执行 `sc study list` 和 `sc study export`，展示转写句段、证据图片和导出统计。
- Markdown 由生产导出模块真实生成，包含课程概览、核心知识点、章节与证据 ID。
- 其他 Agent 可通过 `sc study list/show/export` 复用桌面端成果，继续组建整门课知识库。

## 历史界面：合成演示数据

以下截图沿用旧版真实界面，课程、教师、时间、路径、进度、账号和 WebVPN 状态均为合成演示，二维码已失效。它们用于说明仍然保留的课程库和下载能力；播放器、标签、数据存储与 AI 功能以当前版本和上面的截图为准。

### 9. 课程库 · 首页

![课程库首页](assets/screenshot-courses.webp)

支持课程搜索、排序、收藏、分批加载、导入 CLI 会话和下载目录管理。当前版本的“学习中心”是默认主入口，在线课程与本地媒体在这里统一组织。

### 10. 即时搜索 · 筛选结果

![即时搜索](assets/screenshot-search.webp)

按课程名、教师、教室或标签即时筛选，支持一键清空和键盘导航。

### 11. 我的收藏

![我的收藏](assets/screenshot-favorites.webp)

收藏可跨页面筛选，当前版本持久化到 SQLite；取消收藏不会删除任何下载文件。

### 12. 录播详情 · 主画面

![录播详情 - 主画面](assets/screenshot-detail.webp)

详情面板展示分段、轨道、文件数和实际探测体积，可直接播放、仅缓存或加入普通下载队列。

### 13. 录播详情 · 课件录屏优先

![录播详情 - 课件录屏优先](assets/screenshot-detail-vga.webp)

课件录屏缺失的分段回退主画面。当前播放器进一步利用两条原始轨道，不再要求先合并成单个视频。

### 14. 下载管理 · 状态总览

![下载管理 - 状态总览](assets/screenshot-downloads.webp)

队列显示进行中、已暂停、已完成与排队状态，区分普通下载和播放缓存，互不误删。

### 15. 实时下载 · 速度与进度

![实时下载进度](assets/screenshot-downloading.webp)

实时显示速度、百分比、预计剩余时间和文件序号；支持暂停、断点续传、失败恢复和时长校验。

### 16. 下载完成 · 打开与播放

![下载完成记录](assets/screenshot-completed.webp)

完成后可播放、定位文件或移除记录；“移除记录”不删除视频文件。

### 17. 扫码登录

![扫码登录页](assets/screenshot-login.webp)

手机扫码确认，二维码过期自动刷新；会话由系统安全存储加密保存，不保存账号密码。

### 18. 校外访问 · WebVPN

![校外访问 · WebVPN 设置弹窗](assets/screenshot-webvpn.webp)

支持统一身份认证、短信二次认证和浏览器 ticket 导入。认证后课程接口、录播解析、在线播放和下载均可使用 WebVPN。

## 分享与宣传素材

`docs/assets/promo/` 提供可直接用于分享的成品图，统一使用新矢量标识、0.6.0 真实界面与合成课程，不包含二维码。可直接复制的 [小红书与朋友圈文案](promo.md) 也已提供：

| 页码 / 用途 | 文件与尺寸 |
|---|---|
| README 横幅 | `readme-banner.jpg`，1600×640 |
| 小红书 01 · 复习库封面 | `xiaohongshu-01-cover.png`，1242×1656（3:4） |
| 小红书 02 · 双视角播放 | `xiaohongshu-02-player.png`，1242×1656（3:4） |
| 小红书 03 · ASR 与总结 | `xiaohongshu-03-asr.png`，1242×1656（3:4） |
| 小红书 04 · 收藏标签下载 | `xiaohongshu-04-review.png`，1242×1656（3:4） |
| 小红书 05 · 证据化复习 | `xiaohongshu-05-evidence.png`，1242×1656（3:4） |
| 小红书 06 · Agent 知识库 | `xiaohongshu-06-agent.png`，1242×1656（3:4） |
| 朋友圈双视角 | `moments-01-player.png`，1080×1080 |
| 朋友圈证据与导出 | `moments-02-review.png`，1080×1080 |

在仓库根目录依次运行 `node scripts/render-brand.mjs`、`node scripts/capture-promo.mjs`、`node scripts/capture-cli-promo.mjs`、`node scripts/render-promo.mjs` 可重新生成，使用项目已有 Electron 和系统字体，不访问校园账号，也不需要 Pillow。`render-promo.mjs --only <名称>` 可单独生成某张。生成后仍需逐张检查文字、裁切和隐私信息。

## 截图维护与隐私

- 新版宣传与界面图使用合成课程和明确标注的复习示例；真实课程验收仅描述指标，不把合成示例冒充真实模型生成结果。
- 新版播放器、复习和证据图由 `scripts/capture-promo.mjs` 从 0.6.0 真实 Electron 页面捕获；旧版课件图由 `scripts/capture-docs.mjs` 捕获，分别说明素材来源。
- 旧版界面图统一使用 WebP；新版宣传图使用 PNG，README 横幅使用 JPEG，优先保证文字与课件清晰度。
- 不提交真实姓名、学号、账号 ID、Cookie、ticket、有效二维码、学生正脸或私有课程画面。报告问题时应先遮盖这些信息。
- 详细流程见 [开发与发布指南](development.md#7-文档与截图规范)。
