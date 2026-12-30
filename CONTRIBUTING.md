# 贡献指南

感谢你愿意改进 **BUCT 智慧课堂 · Classroom Recast**！无论是文档修正、Bug 报告、UI 建议还是代码贡献，都很有价值。

- [项目主页](README.md) · [文档中心](docs/README.md) · [Issue](https://github.com/JackWPP/buct-smartclass/issues)
- 参与本项目即表示你同意以 [MITNC-1.0](LICENSE) 发布你的贡献，并遵守基本的尊重与友善原则。

## 1. 提交 Issue 前

1. 搜索现有 Issues，避免重复。
2. 确认使用最新 Release（公开版本与 Windows portable EXE / 绿色 ZIP 以 Releases 页面为准；当前源码的新版本可能尚未发布）；旧版本问题可能已修复。
3. 准备好最小复现信息：系统版本、入口（桌面端 / CLI / Skill）、操作步骤、实际与预期结果、完整报错文字。
4. **先脱敏**：删除姓名、学号、账号 ID、Cookie、二维码、`session.json`、带有个人信息的截图。请不要把 `session.json` 或二维码内容贴进 Issue。

选择模板：[Bug 报告](https://github.com/JackWPP/buct-smartclass/issues/new?template=bug_report.yml) · [功能建议](https://github.com/JackWPP/buct-smartclass/issues/new?template=feature_request.yml)。

安全问题请勿公开提交，按 [SECURITY.md](SECURITY.md) 处理。

## 2. 开发环境

详细的环境、命令、截图与发布流程见 [docs/development.md](docs/development.md)。最短路径：

```bash
git clone https://github.com/JackWPP/buct-smartclass.git
cd buct-smartclass

# 建立锁定 Python 环境并运行 CLI 离线测试
uv sync --locked
uv run --frozen python -m unittest discover -s tests -v
uv run --frozen buct-smartclass --version     # BUCT SmartClass CLI 0.6.0
./sc --version                                # POSIX 启动器（BUCT_SMARTCLASS_PYTHON > uv > python3/python）

# Electron 桌面端测试
cd desktop
npm ci
node node_modules/electron/install.js   # 仅当 npm 禁止安装脚本、Electron 二进制缺失时
npm test
npm start
```

需要 uv（Python 3.10+，项目固定 3.12）与 Node 24+（仅桌面端）。CLI 本体跨平台支持 Windows、macOS、Linux 与 WSL，不需要 Node；桌面端构建目标为 macOS 13+ Apple Silicon（arm64）与 Windows 10/11 x64，运行不需要 Python。macOS 媒体工具通过 `scripts/fetch-mac-media-tools.sh` 固定版本获取与校验，不使用 npm 的 darwin `ffmpeg-static`；`uv build --out-dir release` 生成 wheel/sdist。

## 3. 代码与分支约定

- 从 `main` 创建特性分支，例如 `feat/download-queue-filter`、`fix/login-qr-refresh`、`docs/user-guide`。
- 提交信息建议使用祈使句和类型前缀：`feat:`、`fix:`、`docs:`、`test:`、`refactor:`、`chore:`、`release:`。
- 一个 PR 聚焦一个主题；附带行为变化说明与验证步骤。
- 保持现有架构边界：
  - 站点请求、Cookie、Token 逻辑只在主进程/Node 核心与 Python CLI 层；
  - 渲染进程不获得 Node 权限，不直接访问网络，不写内联脚本（CSP 禁止）；
  - 新 IPC 必须在主进程校验参数，避免任意文件路径/任意命令执行；
  - 不把下载/合并逻辑复制到 renderer；桌面端与 Python CLI 遵循相同协议规则，修改协议时两边同步并各自加测试。
- 文件编码 UTF-8；PowerShell 脚本若有中文建议带 BOM 以兼容 Windows PowerShell 5.1（仓库 `.gitattributes` 会在签出时处理换行）。
- 保持 `smartclass.py` 仅依赖标准库；新增 Python 运行时依赖需先讨论，并同步更新 `pyproject.toml`、`uv.lock`、Skill 与发布说明。
- 不破坏 Agent Skill 依赖的输出标记（如 `[产物]`、`[校验]`）与退出码语义。
- 文件名清理在 Node/Python 两侧都按 UTF-8 字节截断（普通 120、完整合并名 240）；桌面端凭据必须走系统安全存储并失败关闭，不得新增明文/Base64 回退。
- macOS 相关变更需保持签名/公证说明与 Gatekeeper 分版本指引一致；Windows portable EXE、绿色 ZIP 与实际签名状态以当前 Release 资产为准。

## 4. 测试与验证要求

提交 PR 前至少运行：

```bash
# 在仓库根
uv sync --locked
uv run --frozen python -m unittest discover -s tests -v
cd desktop
npm test
```

如改动涉及 Electron 界面/下载管理，请在 PR 描述中补充：

- 使用的系统与版本（macOS 13+ Apple Silicon 或 Windows 10/11 x64）及显示缩放；
- 手动验证步骤（登录/导入会话、课程搜索、收藏、详情三档、下载/暂停/继续/完成）；
- macOS 相关改动：安全存储不可用时的失败关闭、Gatekeeper 行为、菜单与 `Cmd` 快捷键、长中文文件名/APFS 路径、随包媒体工具版本与合规检查；
- 是否测试多段合并、ffprobe 校验、重启后任务恢复；
- 若无法完成某项（例如手头没有有效账号），请如实说明，而不是声称已验证。

不需要真实账号的测试可以构建 fake course/Index JSON 夹具；**不要**把真实 Cookie 或课程视频提交为测试数据。

## 5. 文档贡献

- 文档入口：[docs/README.md](docs/README.md)；产品主页为 [README.md](README.md)。
- 新功能/参数变化需同步更新相关文档、`CHANGELOG.md`，以及（如影响 Agent）`skills/buct-smartclass/` 与 `docs/agent-skill.md`。涉及平台差异时同时检查 macOS/Windows 路径、Gatekeeper 指引、媒体工具版本与 `THIRD_PARTY_NOTICES.md`。
- 截图使用合成数据、脱敏数据或不含隐私信息的公开课件页面，不能包含真实姓名、学号、头像、有效二维码、Cookie、学生正脸或私有课堂画面；放到 `docs/assets/` 并压缩为 WebP，同时在图库说明素材来源。
- 文档内部链接使用相对路径；修改标题时检查锚点/链接。
- 许可证相关表述必须明确：**MIT + NO CLAUDE（MITNC-1.0），SPDX `LicenseRef-MITNC-1.0`**，不是普通 MIT，也不是非商业（NC）许可。第三方组件保留各自许可。

## 6. 提交 Pull Request

1. 确认 `git status` 只包含本次改动，未混入 `.smartclass/`、`downloads/`、`artifacts/`、`.venv/`、`node_modules/`、`desktop/build/`、`release/`、会话或测试用户数据。
2. 推送到你的 fork/分支并创建 PR；描述中写明：变更内容、原因、验证结果、截图（如 UI 变更，使用脱敏数据）。
3. 维护者可能会请求小幅修改或补充测试；保持讨论聚焦、友善。
4. 合并后你的贡献会在 `CHANGELOG.md` 中致谢/记录（如适用）。

## 7. 安全与隐私提醒

- 不要提交任何真实用户信息或学校内部敏感数据。
- 发现安全问题请走私密渠道，不要公开曝光 Cookie/会话/漏洞细节，见 [SECURITY.md](SECURITY.md)。
- 本项目的维护者是无偿的个人维护者，回复可能有所延迟，感谢理解。
