# 文档中心

欢迎使用 **BUCT 智慧课堂 · Classroom Recast**。项目提供三种互补的使用方式：面向普通用户的 Electron 桌面端、面向自动化的 Python CLI，以及让 AI Agent 端到端执行流程的 Agent Skill。

> 当前版本：**v0.6.0**。Windows 主产物为双击运行的 portable EXE，绿色 ZIP 为 TEMP 受限环境的回退，CLI 提供 wheel/sdist；macOS 由维护者本地生成 Apple Silicon DMG/ZIP。项目已停用 GitHub Actions，所有发行产物由维护者本地构建、验收并上传。Windows 签名与预发布状态以 Release 页面为准。启动、签名与发布流程见 [Windows 专项说明](windows-startup.md)。许可证：[MIT + NO CLAUDE（MITNC-1.0）](../LICENSE)

## 我是新用户，从这里开始

| 我想…… | 推荐阅读 |
|---|---|
| 下载现成的 macOS / Windows 桌面程序并马上使用 | [用户指南 · 桌面客户端](user-guide.md) |
| 在命令行里登录、搜索、下载和续传 | [CLI 使用手册](cli.md) |
| 让 AI Agent 自动完成整个流程 | [Agent Skill 说明](agent-skill.md) |
| 看界面长什么样、有哪些功能 | [产品图库](gallery.md) · [项目主页 README](../README.md) |
| 用本地播放器、课程聚合、缓存、标签与 AI 摘要 | [播放器、课程聚合与 AI 视频总结](video-summary.md) |
| 遇到报错或想找某个设置 | [常见问题与故障排查](troubleshooting.md) |
| 了解代码如何组织、数据存在哪里 | [技术架构](architecture.md) |
| 从源码运行、测试、打包和发版 | [开发与发布指南](development.md) · [Windows 启动与签名](windows-startup.md) |
| 弄清 MITNC 许可证能做什么、不能做什么 | [许可证说明](license.md) |

## 按使用方式查阅

### 1. Electron 桌面客户端

适合不想碰命令行的同学：扫码登录、WebVPN 统一认证/短信 2FA/浏览器 ticket 导入、搜索课程、收藏、选择主画面或课件录屏、下载队列、暂停与续传；新增 **课程聚合**、**学习中心**（续播/倍速/AB 循环/章节/缩略图/快捷键）、**未缓存课程直接在线播放**、**播放缓存与标签**、**可选边播边存（后台缓存）**，以及基于 TinyASR、SenseVoice、DeepSeek、Magpie / OpenAI-compatible 的 **AI 复习助手**（逐字稿、证据化笔记、思维导图、自测问答与 Markdown/学习包导出）。凭据使用系统安全存储（Windows DPAPI / macOS Keychain）加密，不可用时失败关闭。

→ [桌面客户端用户指南](user-guide.md)

### 2. Python CLI

适合批处理、脚本和服务器/无 Node 环境：`smartclass.py` + `buct_net.py` 完成直连 DNS、WebVPN 认证、终端二维码登录、收藏/历史、列表、解析、断点续传、多段合并与校验；Windows 用 `sc.cmd`，macOS/Linux/WSL 用 `./sc`（启动优先级 `BUCT_SMARTCLASS_PYTHON` > `uv` > `python3`/`python`）。推荐 `uv sync --locked` 后使用 `uv run --frozen buct-smartclass ...`，或用 `uv build --out-dir release` 构建 wheel/sdist。细节参数另见 [CLI 参数速查](../skills/buct-smartclass/references/cli-reference.md)。

→ [CLI 使用手册](cli.md)

### 3. Agent Skill

把完整工作流封装为可被 Agent 发现的 `SKILL.md` + 参考资料 + 小型 PowerShell 助手；Agent 按诊断 → 登录/WebVPN → 检索 → 下载 → 校验执行，账号密码与短信验证码只由用户本人在终端输入。

→ [Agent Skill 使用说明](agent-skill.md)

## 维护者与贡献者

- [开发与发布指南](development.md)：uv/Python 与 Node 环境、测试、Electron Windows/macOS 打包、macOS 媒体工具合规门、Skill 安装器、发布检查清单。
- [Windows 启动、发布与签名说明](windows-startup.md)：portable EXE、绿色 ZIP 回退、TEMP/数据目录、双实例与本地 ASR 实际验收、Authenticode 证书与验签边界。
- [发布流程](releasing.md)：本地构建与验收、SHA-256、`gh release` 直接上传、签名状态与失败恢复。
- [技术架构](architecture.md)：Electron 主进程/渲染进程、Node 下载内核、Python CLI、IPC 与本地存储、安全边界。
- [播放器、课程聚合与 AI 视频总结](video-summary.md)：新增媒体库/流媒体/摘要架构、Magpie 接入与 LLM/Agent 视频总结调研。
- [常见问题与故障排查](troubleshooting.md)：登录过期、二维码、下载中断、合并失败、权限与缓存。
- [贡献指南](../CONTRIBUTING.md) 与 [安全策略](../SECURITY.md)：提交 Issue/PR 前请阅读。
- [版本记录](../CHANGELOG.md)：v0.6.0 与历史版本记录。
- [许可证说明](license.md) 与 [第三方组件声明](../THIRD_PARTY_NOTICES.md)。

## 目录速览

```text
docs/
├── README.md                 # 本文档索引
├── gallery.md                # 产品图库（脱敏截图 + 逐图说明）
├── user-guide.md             # Electron 桌面端操作指南
├── cli.md                    # Python CLI 使用手册
├── agent-skill.md            # Agent Skill 安装与使用
├── architecture.md           # 架构与安全设计
├── video-summary.md          # 播放器、课程聚合、AI 摘要与调研
├── development.md            # 开发、测试、构建与发布
├── releasing.md              # 标签、签名与 Release 工作流
├── windows-startup.md        # Windows 启动、验收与 Authenticode
├── troubleshooting.md        # FAQ 与故障排查
├── license.md                # MITNC 许可证说明
└── assets/                   # 公开课件截图与合成演示截图，隐私边界见产品图库
```

> 新版界面与宣传图使用 0.6.0 真实 Electron 界面和合成课程，不包含账号、Cookie、学号或真实人物；旧版示意图使用合成演示数据。分享配文见 [六页小红书连载与朋友圈文案](promo.md)。
