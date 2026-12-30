# 分享文案与配图

[← 返回文档中心](README.md) · [产品图库](gallery.md)

以下文案可直接复制后按自己的语气调整。发布页：<https://github.com/JackWPP/buct-smartclass/releases/tag/v0.6.0>

## 小红书

### 标题

把课堂录播，做成可以回跳的复习资料

### 正文

```text
最近我们在做一个面向 BUCT 智慧课堂的小工具：Classroom Recast。

它把“看录播”和“复习”放在了同一个窗口里：

- 教师画面 + 课件录屏，支持切换、聚合和对照，讲解和板书可以同步看。
- TinyASR / SenseVoice 本地转写，也可以用 DeepSeek 校订术语。
- 章节、知识点、思维导图和自测题，都能回到对应原句或课件帧。
- 笔记、标签和播放进度保存在本机，下次打开可以继续。
- 在线课程不需要先下载整课，也能按需生成带证据的复习笔记。

真实长课验收中，最终得到了 14 个章节、35 个知识点和 32 道自测题，零降级节点。

复习时可以先看课件和讲解，再点一下依据回到那一秒，不用反复拖进度条找内容。

支持 Windows EXE、Markdown / Obsidian / 完整学习包导出，也有 CLI 和 Agent 接口可以复用已有学习成果。

这是独立第三方开源项目，欢迎试用和提建议。

#北化 #智慧课堂 #数据结构 #复习方法 #开源工具 #学习效率
```

### 配图顺序

1. [把课堂录播变成复习资料](assets/promo/xiaohongshu-01-cover.png)
2. [一节长课，最后留下什么？](assets/promo/xiaohongshu-02-study.png)

## 微信朋友圈

### 正文

```text
给课堂录播加了一个复习工作台：Classroom Recast。

教师画面和课件录屏可以切换、聚合、对照。还能把课程转写、原句和课件帧串起来，生成带证据的笔记、思维导图和自测题，点击依据就能回到视频对应时刻。

支持本地 ASR、在线课程直接分析、SQLite 持久化，以及 Markdown / Obsidian 学习包导出。

北化智慧课堂的录播，现在有了更清楚的复习路径。

项目已开源，Windows EXE 可直接运行，欢迎试用。
```

### 配图顺序

1. [双视角，看清课堂重点](assets/promo/moments-01-player.png)
2. [结论，都能回到那一秒](assets/promo/moments-02-review.png)

## README 横幅

![Classroom Recast 宣传横幅](assets/promo/readme-banner.jpg)

## 素材说明

- 图片使用新矢量标识与 0.6.0 真实 Electron 界面，不包含二维码。
- 双视角视频、课件帧和复习示例均为合成内容，不包含真实账号或真实人物。
- 长课指标来自独立的实际课程验收，与合成界面示例分开说明。
- 运行 `node scripts/render-brand.mjs`、`node scripts/capture-promo.mjs`、`node scripts/render-promo.mjs` 可按顺序重新生成全部素材。
