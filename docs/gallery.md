# 产品图库 · Paper & Ink（v0.8.0）

[← 返回项目主页](../README.md) · [用户指南](user-guide.md) · [分享文案](promo.md)

本版图库基于 **BUCT SmartClass v0.8.0** 真实 React 暖纸墨韵（Paper & Ink）桌面界面、`buct-sc` Node CLI 与内置 `buct-sc mcp` stdio JSON-RPC 2.0 Server 实录生成。课程名称、教师字段、教室、日期、进度、笔记、自测、任务与示意人物均为隔离合成内容；**不含**真实校园账号、Cookie、学号、真实姓名、二维码或私有课堂画面。

## 双机绑定

![双机绑定面板，显示合成共享会话与 P2P 直连状态](assets/promo/sources/pairing.png)

在「偏好与设置 → 双机绑定」查看配对与共享会话状态，或探测到校园主机的连接路径。图中的地址与状态均为合成演示。

---

## 一、14 张真实界面与终端源图（`docs/assets/promo/sources/`）

### 1. 7 天智能课表 · 一次课聚合（`timetable.png`）

![7 天智能课表与连堂一次课聚合](assets/promo/sources/timetable.png)

- 对应 `#/timetable` 视图，按周次与节次自动将连堂 2–3 节合并为一张**一次课（Class Meeting）**卡片。
- 卡片直接展示时间段、课时数、学习进度条，并提供**一键连播 / PI 总结 / 整次课下载**入口。

### 2. 板书 + PPT 双画面同步对照（`dualview.png`）

![板书与 PPT 双画面并排对照播放](assets/promo/sources/dualview.png)

- 课件录屏（VGA）与教师黑板画面（Video1）毫秒级同步播放，支持**单画面 / 画中画 / 并排对照 / 互换主副视角**。
- 下方无缝衔接五页签学习工作台与一键导出菜单，支持倍速与 A/B 难点循环。

### 3. PI Agent 一次课知识库（`vault.png`）

![PI Agent 一次课知识库与 MCP 配置入口](assets/promo/sources/vault.png)

- 对应 `#/vault` 视图，集中浏览嵌入式 PI Agent 合成的一次完整课结构化讲义（课程章节、板书与推导、考前要点）。
- 内联跨讲证据锚点（如 `L1:P01`、`L1:T004`、`L2:P02`）点击即可回跳至对应课时的精确秒数；顶部提供**打开 Markdown 知识库目录**与**查看并复制 Agent MCP 配置**按钮。

### 4. 我的课程（`courses.png`）

![纸墨风课程库](assets/promo/sources/courses.png)

- 按课程聚合录播与一次课，展示讲数、天数、当前课时、学习进度、标签与本地/缓存状态。
- 支持全局搜索（`Ctrl K`）、进度筛选、标签筛选、列表/网格视图、收藏与继续学习。

### 5. 按天课程目录与极简播放器（`player.png`）

![按天课程目录与播放器](assets/promo/sources/player.png)

- 同一天的连堂录播自动归组，支持整天连播、下载与流式总结。
- 视频画面由本地合成课件生成，截图前等待真实解码完成与加载层消失。

### 6. AI 导读与内联证据关键帧（`study.png`）

![AI 导读、知识点和证据关键帧](assets/promo/sources/study.png)

- 导读整合核心知识点、课堂时间线、术语解释与限制说明；`F001`/`F002` 与 `T001` 原句锚点点击可回跳核验。
- AI 内容仅供复习参考，关键公式与数字仍应核对课堂原文与画面。

### 7. 笔记、截图与课时标签（`notes.png`）

![时间点笔记、课堂截图和课时标签](assets/promo/sources/notes.png)

- 时间点笔记、视频源画面原分辨率截图与课时标签统一管理，不与临时缓存混放。

### 8. 可搜索逐字稿（`transcript.png`）

![逐字稿与句级时间](assets/promo/sources/transcript.png)

- 展示证据 ID、起止时间与逐句文本，支持关键词过滤、跟随播放、原句跳转及 SRT / WebVTT 导出。
- 明确区分本地 SenseVoice / TinyASR 句级时间戳与云端块级时间戳。

### 9. 交互思维导图（`mindmap.png`）

![可折叠思维导图](assets/promo/sources/mindmap.png)

- 分支可展开或折叠，带时间戳的节点支持点击回跳原课；支持 Markmap Markdown、SVG 与 PNG 导出。

### 10. 自测卡与课程问答（`review.png`）

![自测卡、答案与依据](assets/promo/sources/review.png)

- 每张自测卡附带 `T…` / `F…` 原句或画面依据，记录“已掌握 / 再复习”，并支持围绕本讲继续追问。

### 11. 统一任务与纯音频免缓存 12 课时队列（`tasks.png`）

![统一下载、缓存与 12 课时纯音频免缓存夜间队列](assets/promo/sources/tasks.png)

- 统一编排下载、分块缓存、纯音频转写、AI 总结与导出任务，支持导出后自动释放缓存分片。
- 展示 **12 课时纯音频免缓存批量队列（仅拉取 2.4% 流量 / 省流 97.6%）**，单节纯音频约 10–17 MB 替代数百 MB 整课视频。

### 12. 课件证据源帧（`evidence.png`）

![合成课件证据帧](assets/promo/sources/evidence.png)

- 1280×720 合成纸墨课件由 `render-brand.mjs` 生成，用于合成视频与 `F001` 证据图，零真实课件或人物。

### 13. Node CLI 实录：`buct-sc` 查询、Obsidian 导出与 `mcp config`（`cli.png`）

![纸墨深色终端：buct-sc study list、Obsidian 导出与 mcp config](assets/promo/sources/cli.png)

- 由 `scripts/capture-cli-promo.mjs` 在隔离合成数据目录中真实执行 `buct-sc study list`、`buct-sc study export --format obsidian` 与 `buct-sc mcp config --json` 后渲染。

### 14. 内置 MCP Server 实录：`buct-sc mcp` 9 工具 + 3 资源（`mcp.png`）

![内置 stdio JSON-RPC 2.0 MCP Server：9 个注册工具、3 个只读资源与实时逐字稿检索](assets/promo/sources/mcp.png)

- 真实调用内置 `buct-sc mcp` stdio JSON-RPC 2.0 服务，展示 `initialize` 握手、`tools/list`（9 个工具）、`resources/list`（`smartclass://courses`、`smartclass://notes`、`smartclass://vault`）与 `smartclass_search_transcripts` 实时检索响应。
- **只读脱敏边界**：内置 MCP 与学习接口仅读取已保存的学习成果与笔记，不访问会话 Cookie、WebVPN ticket 或 API Key。

---

## 二、2 张定制暖纸墨韵插画（`docs/assets/promo/illustrations/`）

| 文件 | 比例 | 用途与画面说明 |
|---|---|---|
| [`hero-desk-v07.jpg`](assets/promo/illustrations/hero-desk-v07.jpg) | 16:9 | 等轴测暖纸墨韵学习书桌插画（笔记本电脑、展开的知识笔记与青柠叶脉，无任何文字），用于小红书封面主视觉 |
| [`audio-stream-editorial.jpg`](assets/promo/illustrations/audio-stream-editorial.jpg) | 4:3 | 胶片录播经植物青柠声波棱镜转化为三张知识卡片（无任何文字），用于 README 架构图与小红书纯音频省流页 |

---

## 三、13 张宣传与文档成品清单（`docs/assets/promo/`）

| 组别 | 用途 | 文件 | 尺寸 |
|---|---|---|---|
| **README** | 主页 Hero 横幅 | [`readme-banner.jpg`](assets/promo/readme-banner.jpg) | 1600×800（2:1 JPEG） |
| **README** | 2×2 四大核心特性矩阵 | [`readme-feature-grid.png`](assets/promo/readme-feature-grid.png) | 1600×980（PNG） |
| **README** | 纯音频零缓存流水线架构图 | [`readme-architecture-v07.png`](assets/promo/readme-architecture-v07.png) | 1600×680（PNG） |
| **小红书** | 01 · 封面：17MB 免下载转写 + AI 写讲义 | [`xiaohongshu-01-cover.png`](assets/promo/xiaohongshu-01-cover.png) | 1242×1656（3:4 PNG） |
| **小红书** | 02 · 7 天课表：连堂三节自动聚成一次课 | [`xiaohongshu-02-timetable.png`](assets/promo/xiaohongshu-02-timetable.png) | 1242×1656（3:4 PNG） |
| **小红书** | 03 · 双画面同步：板书 + PPT 并排对照 | [`xiaohongshu-03-dualview.png`](assets/promo/xiaohongshu-03-dualview.png) | 1242×1656（3:4 PNG） |
| **小红书** | 04 · 纯音频省流 97.6% + 12 课时夜间队列 | [`xiaohongshu-04-audiostream.png`](assets/promo/xiaohongshu-04-audiostream.png) | 1242×1656（3:4 PNG） |
| **小红书** | 05 · PI Agent 一次课知识库与按需补帧 | [`xiaohongshu-05-vault.png`](assets/promo/xiaohongshu-05-vault.png) | 1242×1656（3:4 PNG） |
| **小红书** | 06 · 五页签工作台与 4 格式导出 | [`xiaohongshu-06-review.png`](assets/promo/xiaohongshu-06-review.png) | 1242×1656（3:4 PNG） |
| **小红书** | 07 · Node CLI + 内置 MCP（深墨色主题） | [`xiaohongshu-07-agent.png`](assets/promo/xiaohongshu-07-agent.png) | 1242×1656（3:4 PNG） |
| **小红书** | 08 · Win & Mac 双端三步上手与下载矩阵 | [`xiaohongshu-08-download.png`](assets/promo/xiaohongshu-08-download.png) | 1242×1656（3:4 PNG） |
| **朋友圈** | 01 · 连堂课表 + 双画面对照 | [`moments-01-player.png`](assets/promo/moments-01-player.png) | 1080×1080（1:1 PNG） |
| **朋友圈** | 02 · 17MB 纯音频转写 + PI 知识库 + MCP | [`moments-02-review.png`](assets/promo/moments-02-review.png) | 1080×1080（1:1 PNG） |

全套成品严格遵守暖纸墨韵设计规范（`#F8F9F5` 纸白、`#FFFFFF` 卡片、`#141513` 墨色、`#8BC41C`/`#466A0A` 植物青柠、1px `#E5E7E0` 细线）；仅小红书 07（Agent / MCP 页）使用 `#181A17` 深墨色主题。无蓝紫渐变、无二维码、无真实个人信息。

---

## 四、重新生成

```bash
node scripts/render-brand.mjs
node scripts/capture-promo.mjs
node scripts/capture-cli-promo.mjs
node scripts/render-promo.mjs

# 单独重建某一张
node scripts/render-promo.mjs --only xiaohongshu-01-cover
```

- `render-brand.mjs`：品牌图标（SVG / 1024px / 512px / 多尺寸 ICO / favicon）、合成课件帧与合成测试视频。
- `capture-promo.mjs`：隔离 BrowserWindow 加载真实纸墨前端与合成 API，捕获 UI 源图。
- `capture-cli-promo.mjs`：执行真实 `buct-sc` CLI 与 `buct-sc mcp` stdio JSON-RPC 握手/查询并渲染终端源图。
- `render-promo.mjs`：加载 14 张源图 + 2 张定制插画，执行严格图片加载、`[data-fit]` 横向文字溢出、`[data-bound]` 边界与页脚净空断言，输出 13 张固定尺寸成品。

## 五、隐私维护红线

- 严禁提交真实姓名、学号、账号 ID、Cookie、WebVPN ticket、API Key、有效二维码、学生正脸或私有课堂画面。
- 不将本机绝对路径或真实下载目录带入合成截图。
- `docs/assets/promo/promo.zip` 不属于 Git 提交内容；`artifacts/`、`desktop/build/`、`.smartclass/` 保持 Git 忽略。
