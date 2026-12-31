# 文档中心

欢迎使用 **BUCT SmartClass（BUCT 智慧课堂 · 暖纸墨韵）**。项目覆盖三种协同工作流：面向日常学习的 **Electron 桌面端**、面向自动化与 AI 宿主的 **Node CLI + 内置 MCP Server（`buct-sc`）与 Python CLI（`sc.cmd` / `./sc`）**，以及可复用的 **Agent Skill**。

> 当前版本：**v0.7.0**。GitHub Releases 通过 GitHub Actions 自动构建并发布 **Windows x64**（NSIS 安装版 + 便携单文件 EXE + 绿色 ZIP）、**macOS Apple Silicon arm64**（DMG + ZIP + FFmpeg 9.1 `SOURCE-OFFER.txt`）与 **Python wheel/sdist**，附统一 `SHA256SUMS` 与构建证明。许可证：[MIT + NO CLAUDE（MITNC-1.0）](../LICENSE)（详见 [许可证说明](license.md)）。

## 快速导航

| 我想…… | 推荐阅读 |
| --- | --- |
| 下载 Windows / macOS 客户端并立即上手 | [桌面客户端用户指南](user-guide.md) |
| 用 `buct-sc` Node CLI、MCP Server 或 Python CLI | [CLI 与 MCP 使用手册](cli.md) |
| 让 AI Agent 接入 MCP 或执行 Agent Skill | [Agent Skill 与 MCP 说明](agent-skill.md) |
| 查看界面截图与宣发素材 | [产品图库](gallery.md) · [宣发文案](promo.md) · [项目主页 README](../README.md) |
| 了解纯音频省流转写、双机位抽帧与 PI Agent 知识库 | [播放器、AI 转写与 PI Agent 知识库](video-summary.md) |
| 排查登录、WebVPN、Clash DNS、下载或启动故障 | [常见问题与故障排查](troubleshooting.md) · [Windows 启动与签名](windows-startup.md) |
| 了解系统模块、SQLite 存储与安全边界 | [技术架构](architecture.md) |
| 从源码构建、测试、更新媒体资产并发布新版本 | [开发指南](development.md) · [CI、媒体资产与发布流程](releasing.md) · [AGENTS.md](../AGENTS.md) |
| 弄清 MITNC-1.0 许可边界与第三方声明 | [许可证说明](license.md) · [第三方组件声明](../THIRD_PARTY_NOTICES.md) |

## 四种使用方式

1. **Electron 桌面客户端**：默认采用**暖纸墨韵（`course-library`）**界面，集成了 **7 天交互课表（`#/timetable`）**、**双画面同步回放**（单画面/画中画/并排对照/互换）、**纯音频虚拟 MP4 直取转写（省流 ~97.6%，0 MP4 缓存落盘）**、**VideoAgent 免下载双机位关键帧**、**PI Agent “一次课”多模态知识体系化**、**本地知识库（`#/vault`）**与 4 格式学习包导出，并内置直连 DNS 与全链路 WebVPN。→ [用户指南](user-guide.md)
2. **Node CLI & 内置 stdio MCP Server（`buct-sc`）**：需要 Node >= 22.5，提供终端扫码登录、课程/课表查询、WebVPN 配置、任务流查询与标准 JSON-RPC stdio MCP（`buct-sc mcp`，9 个工具 + 3 个只读资源），让第三方 AI 客户端安全访问本地课表、逐字稿与知识库。→ [CLI 与 MCP 手册](cli.md)
3. **Python CLI（`smartclass.py`）**：零第三方依赖（仅 Python 3.10+ 标准库 + vendored `qrcode`），提供 `sc.cmd` / `./sc` / `uv run --frozen buct-smartclass`，适合批处理、SSH 与无 Node 环境的检索、下载、断点续传、合并校验及 `sc study` 学习成果导出。→ [CLI 与 MCP 手册](cli.md)
4. **Agent Skill（`skills/buct-smartclass/`）**：把诊断 → 登录/WebVPN → 检索 → 下载 → 校验 → 复用学习成果编排为规范工作流，账号密码与短信验证码始终由用户本人在终端输入。→ [Agent Skill 说明](agent-skill.md)

## 文档目录速览

```text
AGENTS.md                     # AI 编码代理操作规范与校验/发版速查
docs/
├── README.md                 # 本文档索引
├── user-guide.md             # Electron 桌面端操作指南
├── cli.md                    # Node CLI / MCP Server 与 Python CLI 手册
├── agent-skill.md            # Agent Skill 安装、工作流与 MCP 协作
├── video-summary.md          # 纯音频直取、双机位抽帧、PI Agent 知识库与导出
├── architecture.md           # 系统架构、SQLite/Vault 存储与安全边界
├── development.md            # 开发环境、测试、UI 构建与打包验证
├── releasing.md              # GitHub Actions CI/Release 与媒体资产更新 SOP
├── windows-startup.md        # Windows 安装版/便携版/绿色版、验收与 Authenticode
├── troubleshooting.md        # 常见问题与故障排查
├── gallery.md                # 产品图库（脱敏与合成截图）
├── promo.md                  # 宣发配文与分享素材说明
├── license.md                # MITNC-1.0 许可证解读
└── assets/                   # 图标、产品截图与宣发图片（不含敏感信息）
```

> 另请参阅：[贡献指南](../CONTRIBUTING.md) · [安全策略](../SECURITY.md) · [版本记录](../CHANGELOG.md)
