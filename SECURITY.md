# 安全策略

[项目主页](README.md) · [文档中心](docs/README.md)

## 支持的版本

| 版本 | 支持状态 |
|---|---|
| v0.3.x | ✅ 接收安全报告与修复 |
| 更早版本 / 未发布分支 | ❌ 不保证 |

## 报告安全问题

请**不要**通过公开 Issue、讨论或 Pull Request 披露未修复的安全问题，也不要附带真实 Cookie、`session.json`、二维码、姓名/学号或课堂截图。

优先方式：

1. 使用本仓库的 **GitHub Security Advisory / Private vulnerability reporting**（仓库 Security 页面）私密提交；如该入口暂不可用，请通过 GitHub 联系维护者 [@JackWPP](https://github.com/JackWPP)，先只发送问题摘要与影响范围，等待安全渠道确认后再提供细节。
2. 报告中请包含：受影响版本、组件（Electron / CLI / Skill）、复现条件、影响说明、建议修复方向（如有）。
3. 请给我们合理的时间验证和修复后再公开；修复发布后会致谢（如你愿意）。

## 范围

欢迎报告（包括但不限于）：

- Electron IPC 参数校验缺失导致的任意文件读写、命令执行或越权打开本地路径；
- 渲染进程隔离/CSP/preload 暴露面绕过，或可被远端课程数据触发的 XSS/脚本注入；
- 证书校验放行范围被滥用（应仅限 `*.smartclass.cn`）；
- 会话存储、Cookie 导入、日志/错误消息中的凭据泄露；
- 下载路径穿越、文件名注入、FFmpeg 参数注入、本地 HTTP 响应处理问题；
- CLI 的 CSRF/登录处理、Cookie 文件权限、命令/参数注入；
- Agent Skill 的脚本在非预期目录执行、覆盖无关文件、泄露敏感信息；
- 依赖组件的已知高危漏洞（请附版本/公告链接）。

不在范围内的例子：

- 需要用户主动把真实 `session.json`/Cookie 发到公开地方的误用；
- 纯站点侧功能变更、验证码策略、学校账号权限问题（可提普通 Issue）；
- 社会工程或物理访问攻击；
- 已公开且无实际影响的版本号/依赖提示（可提普通 Issue）；
- 第三方站点的漏洞（请报告给对应平台）。

## 安全设计提醒

- 桌面端 Cookie 用 Electron `safeStorage`（Windows DPAPI）加密；仍请保护好本机账户与 `userData/data/session.bin`。
- CLI 的 `.smartclass/session.json` 是明文凭据，仅保存在你本机；不要提交、分享或贴入日志。
- 便携版 / 源码不包含任何作者或用户的真实 Cookie、账号或课程数据。
- 公开仓库的 Release 二进制目前未做代码签名；请从本仓库 Releases 下载并核对 `.sha256`。

## 依赖与许可证

第三方组件（Electron、FFmpeg/FFprobe、qrcode 等）的安全问题请同时参考其上游公告；许可证与分发义务见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 和 [docs/license.md](docs/license.md)。
