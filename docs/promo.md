# 分享文案与配图 · Paper & Ink

[← 返回项目主页](../README.md) · [产品图库](gallery.md)

以下文案与当前六页小红书、两张朋友圈图片一一对应。下载与版本信息以 **[最新 Release](https://github.com/JackWPP/buct-smartclass/releases/latest)** 的实际资产和验收说明为准。

## 小红书 · 六页连载

### 标题

一天的课，一次学完｜把录播读成自己的知识

### 正文

```text
复习录播最耗时间的，往往不是理解，而是找课、逐节点、反复拖进度条，再把笔记搬到另一个软件。

Classroom Recast 把这些步骤放进一个纸墨风学习工作台：

1. 一天的课，一组处理
同一天的三节课自动聚合，可以整天连播，也可以一次加入下载或免下载转写总结。

2. 五个页签，把课堂读薄
AI 导读、笔记与截图、可搜索逐字稿、交互思维导图、自测与问答共享同一条时间轴。原句 T… 和课件帧 F… 都能回跳核对。

3. 队列挂上，明早接着复习
下载、分块缓存、转写、总结和导出统一编排。支持暂停恢复、失败重试，以及不强制保存整课的 stream-no-cache 在线处理。

4. 课程离开播放器，进入自己的知识库
收藏、标签、时间点笔记和课件截图留在本机。CLI 的 sc study list / show / export 可以读取已有学习成果，导出 Markdown、Obsidian、JSON 或完整学习包，交给外部 Agent 继续整理。

支持 Windows NSIS 安装包与 Portable EXE；macOS Apple Silicon 由维护者本地构建分发。CLI 支持 Windows / macOS / Linux。

这是独立第三方源码可得项目，仅用于本人有权访问的课程。AI 内容要核对课堂原文。MCP 客户端可通过 shell 工具调用 CLI；项目当前不内置 MCP Server。

#北化 #智慧课堂 #复习方法 #学习效率 #AI学习 #知识库 #开源工具
```

> “开源工具”是平台话题标签，不改变许可证事实：项目采用带主体 / 用途排除的 MITNC-1.0，并非 OSI 定义的开源许可证。正式发布时可删去该标签，直接使用 `#源码可得`。

### 六页配图

1. [封面：一天的课，一次学完](assets/promo/xiaohongshu-01-cover.png)
2. [三节连播，把一天读成一条线](assets/promo/xiaohongshu-02-player.png)
3. [五个页签，把课堂读薄](assets/promo/xiaohongshu-03-asr.png)
4. [队列挂上，明早接着复习](assets/promo/xiaohongshu-04-review.png)
5. [思维导图、自测卡与课程问答](assets/promo/xiaohongshu-05-evidence.png)
6. [CLI + Agent：进入自己的知识库](assets/promo/xiaohongshu-06-agent.png)

## 微信朋友圈

### 正文

```text
给智慧课堂录播做了一套纸墨风学习工作台：Classroom Recast。

同一天三节课可以一键连播，也能一次加入下载或免下载转写总结。AI 导读、笔记截图、逐字稿、思维导图、自测问答共用时间轴，结论能回到原句和课件帧。

下载、缓存、转写和导出放进统一任务队列；学习成果还能通过 CLI 导出 Markdown / Obsidian / 完整学习包，交给外部 Agent 继续整理。

Windows 提供 NSIS 与 Portable 形态，macOS arm64 和 Python CLI 可按 Release 说明获取。独立第三方项目，仅用于有权访问的课程。
```

### 配图顺序

1. [一天的课，一次学完](assets/promo/moments-01-player.png)
2. [每个答案，都能回到那一秒](assets/promo/moments-02-review.png)

## README 横幅

![Classroom Recast 纸墨风横幅](assets/promo/readme-banner.jpg)

横幅为 **1600×800 JPEG**，六页连载为 **1242×1656 PNG**，两张朋友圈图为 **1080×1080 PNG**。完整源图与逐图说明见 [产品图库](gallery.md)。

## 素材事实与隐私

- 页面来自真实 React 纸墨 UI；课程、教师字段、日期、教室、进度、笔记、任务、自测和人物全部为合成内容。
- 视频与证据帧由本地 SVG 生成，再经 FFmpeg 转为合成 MP4 / PNG；没有真实课堂或真实人物。
- CLI 页的命令和 JSON / Markdown 是实际执行结果，但输入学习成果仍是合成数据。
- 宣传图不包含二维码、账号、Cookie、学号、真实姓名、真实下载目录或有效媒体地址。
- AI 页不展示虚构模型指标；合成示例与真实课程验收严格分开。
- MCP 只描述外部客户端通过 shell 调用 CLI 的接入方式，不宣称仓库自带 MCP Server。

## 重建命令

```bash
node scripts/render-brand.mjs
node scripts/capture-promo.mjs
node scripts/capture-cli-promo.mjs
node scripts/render-promo.mjs
```

`render-promo.mjs --only <名称>` 可重建单张。不要提交 `docs/assets/promo/promo.zip`。生成后逐张检查加载状态、文字、裁切与隐私，再用于发布。
