# 文档中心

欢迎使用 **BUCT 智慧课堂 · Classroom Recast**。项目提供三种互补的使用方式：面向普通用户的 Electron 桌面端、面向自动化的 Python CLI，以及让 AI Agent 端到端执行流程的 Agent Skill。

> 当前公开版本：**v0.3.0**（Windows x64） · `main` 分支另含尚未发版的 CLI 网络/跨平台增强（见 [Unreleased](../CHANGELOG.md)） · 许可证：[MIT + NO CLAUDE（MITNC-1.0）](../LICENSE)

## 我是新用户，从这里开始

| 我想…… | 推荐阅读 |
|---|---|
| 下载现成的 Windows 程序并马上使用 | [用户指南 · 桌面客户端](user-guide.md) |
| 在命令行里登录、搜索、下载和续传 | [CLI 使用手册](cli.md) |
| 让 AI Agent 自动完成整个流程 | [Agent Skill 说明](agent-skill.md) |
| 看界面长什么样、有哪些功能 | [产品图库](gallery.md) · [项目主页 README](../README.md) |
| 遇到报错或想找某个设置 | [常见问题与故障排查](troubleshooting.md) |
| 了解代码如何组织、数据存在哪里 | [技术架构](architecture.md) |
| 从源码运行、测试、打包和发版 | [开发与发布指南](development.md) |
| 弄清 MITNC 许可证能做什么、不能做什么 | [许可证说明](license.md) |

## 按使用方式查阅

### 1. Electron 桌面客户端

适合不想碰命令行的同学：扫码登录、搜索课程、收藏、选择主画面或课件录屏、下载队列、暂停与续传、播放成片。

→ [桌面客户端用户指南](user-guide.md)

### 2. Python CLI

适合批处理、脚本和服务器/无 Node 环境：`smartclass.py` + `buct_net.py` 完成直连 DNS、WebVPN 认证、终端二维码登录、收藏/历史、列表、解析、断点续传、多段合并与校验；Windows 用 `sc.cmd`，macOS/Linux/WSL 用 `./sc`。细节参数另见 [CLI 参数速查](../skills/buct-smartclass/references/cli-reference.md)。

→ [CLI 使用手册](cli.md)

### 3. Agent Skill

把完整工作流封装为可被 Agent 发现的 `SKILL.md` + 参考资料 + 小型 PowerShell 助手；Agent 只需要在扫码登录时请用户确认一次。

→ [Agent Skill 使用说明](agent-skill.md)

## 维护者与贡献者

- [开发与发布指南](development.md)：本地环境、测试矩阵、Electron 打包、Skill 安装器、发布检查清单。
- [技术架构](architecture.md)：Electron 主进程/渲染进程、Node 下载内核、Python CLI、IPC 与本地存储、安全边界。
- [常见问题与故障排查](troubleshooting.md)：登录过期、二维码、下载中断、合并失败、权限与缓存。
- [贡献指南](../CONTRIBUTING.md) 与 [安全策略](../SECURITY.md)：提交 Issue/PR 前请阅读。
- [版本记录](../CHANGELOG.md)：v0.3.0 首次公开发布内容与 `[Unreleased]` 增强。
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
├── development.md            # 开发、测试、构建与发布
├── troubleshooting.md        # FAQ 与故障排查
├── license.md                # MITNC 许可证说明
└── assets/                   # README/文档使用的脱敏演示截图
```

> 文档中的界面截图使用合成演示数据，不包含任何真实用户姓名、学号、Cookie 或课堂画面。
