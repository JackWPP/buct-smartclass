## 改动内容

<!-- 这个 PR 做了什么？为什么？关联 Issue 可写 Fixes #123 -->

## 涉及范围

- [ ] Electron 桌面端
- [ ] Python CLI
- [ ] Agent Skill / 安装脚本
- [ ] 文档 / 截图 / 发布配置
- [ ] 其它（请说明）

## 验证

请列出实际执行的命令或手动步骤：

- [ ] Python：`uv sync --locked && uv run --frozen python -m unittest discover -s tests -v`
- [ ] Node：`cd desktop && npm test`
- [ ] Electron 手工冒烟 / 截图核对（如涉及界面；macOS 需注明 Gatekeeper 放行、Keychain、`Cmd` 快捷键与 `npm run dist:mac` 结果）
- [ ] 真实下载、暂停续传或合并验证（如涉及下载管理，注明是否受限于有效账号/会话）
- [ ] 文档链接与截图脱敏检查（如涉及文档）

<!-- 没有执行的验证请如实注明原因，不要勾选未验证项。 -->

## 隐私确认

- [ ] 不包含 Cookie、`session.json`、二维码、真实姓名/学号、账号 ID 或未脱敏截图/课程画面
- [ ] 未提交 `.smartclass/`、`downloads/`、`artifacts/`、`.venv/`、`node_modules/`、`desktop/build/`、`release/` 或测试用户数据
- [ ] 新增或修改的第三方资源已更新 `THIRD_PARTY_NOTICES.md`（如适用；macOS 媒体工具保持固定版本与校验，Windows 公开下载链接仍指向 v0.4.0）

## 许可

- [ ] 我同意本贡献以项目当前的 [MITNC-1.0](../LICENSE) 许可证发布，并确认我有权提交这些内容
