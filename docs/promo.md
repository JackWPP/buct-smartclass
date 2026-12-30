# 分享文案与配图

[← 返回文档中心](README.md) · [产品图库](gallery.md)

以下文案可直接复制后按自己的语气调整。发布页：<https://github.com/JackWPP/buct-smartclass/releases/tag/v0.6.0>

## 小红书 · 六页连载

### 标题

一学期录播，变成能回跳的复习库

### 正文

```text
复习一门长课，最花时间的往往不是理解，而是反复拖进度条、找老师刚刚讲过的那句话。

所以我们做了 Classroom Recast，把 BUCT 智慧课堂的录播接入一套完整的复习工作流：

1. 先把上课变得顺手
教师画面和课件录屏可以切换、聚合、对照，还支持在线播放、WebVPN、倍速、AB 循环和时间点预览。

2. 用 ASR 和总结整理知识
TinyASR / SenseVoice 在本地完成转写，也可以用 DeepSeek 校订术语。章节、知识点、术语和自测题都会和原句、课件帧建立联系。

3. 为复习收藏、打标签、下载和续传
喜欢的课可以收藏，难点、重点、待复习可以打标签。普通下载和播放缓存分开管理，暂停后可以继续，进度保存在本地 SQLite。

4. 让 Agent 组建整门课的知识库
通过 CLI 的 sc study list / show / export，其他 Agent 可以读取桌面端已经生成的转写、总结、原句、画面证据和复习状态，继续检索、整理和导出，而不需要重新跑一遍完整课程。

真实长课验收中，最终得到 14 个章节、35 个知识点、32 道自测题，零降级节点。

你可以先在线看课，再让播放器生成带证据的复习笔记，最后导出 Markdown / Obsidian / 完整学习包，或者交给 Agent 继续利用。

这是一个独立第三方开源项目，欢迎试用和提建议。

#北化 #智慧课堂 #数据结构 #复习方法 #开源工具 #学习效率 #AI学习
```

### 六页配图

1. [封面：一学期录播，变成能回跳的复习库](assets/promo/xiaohongshu-01-cover.png)
2. [双视角：先把上课这件事，变得顺手](assets/promo/xiaohongshu-02-player.png)
3. [ASR 与总结：让每句话，都长成复习资料](assets/promo/xiaohongshu-03-asr.png)
4. [复习管理：收藏、标签、下载，把重点留在自己手里](assets/promo/xiaohongshu-04-review.png)
5. [证据化复习：每个结论，都能回到那一秒](assets/promo/xiaohongshu-05-evidence.png)
6. [CLI 与 Agent：把一门课，交给 Agent 建成知识库](assets/promo/xiaohongshu-06-agent.png)

## 微信朋友圈

### 正文

```text
给智慧课堂的录播加了一套复习工作流：Classroom Recast。

双视角播放教师画面和课件，支持本地 ASR、证据化总结、收藏、标签、下载与断点续传。复习时可以点击原句或课件帧，回到视频对应的那一刻。

还有 CLI 和 Agent Skill：sc study list / show / export 可以读取桌面端已经生成的转写、总结和证据图，让 Agent 继续组建整门课的知识库，不用重复生成。

支持 Markdown / Obsidian / 完整学习包导出，Windows EXE 可直接运行。

独立第三方开源项目，欢迎试用。
```

### 配图顺序

1. [双视角，看清课堂重点](assets/promo/moments-01-player.png)
2. [结论，都能回到那一秒](assets/promo/moments-02-review.png)

## README 横幅

![Classroom Recast 宣传横幅](assets/promo/readme-banner.jpg)

## 素材说明

- 图片使用新矢量标识与 0.6.0 真实 Electron 界面，不包含二维码。
- 双视角视频、课件帧、课程卡片和复习示例均为合成内容，不包含真实账号或真实人物。
- CLI 图片使用实际 `sc study list` 与 `sc study export` 的返回结果，以及真实生成的 Markdown；不把终端输出写成虚构的成功记录。
- 长课指标来自独立的实际课程验收，与合成界面示例分开说明。
- 依次运行 `node scripts/render-brand.mjs`、`node scripts/capture-promo.mjs`、`node scripts/capture-cli-promo.mjs`、`node scripts/render-promo.mjs` 可生成全部素材。
