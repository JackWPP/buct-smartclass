# 许可证说明：MIT + NO CLAUDE（MITNC-1.0）

[← 返回文档中心](README.md) · [完整许可证正文](../LICENSE)

本项目原创源代码、文档与 Skill 采用 **MIT + NO CLAUDE License（MITNC-1.0）**，SPDX 标识符为 `LicenseRef-MITNC-1.0`。这是带“排除 Anthropic / Claude”条款的 MIT 风格许可，**不是普通 MIT，也不是 CC BY-NC（非商业）许可**。

> 以下为便于理解的摘要，不构成法律意见；如与 [LICENSE](../LICENSE) 正文有冲突，以正文为准。

## 一句话概括

**除 Anthropic PBC 及其关联方、为 Anthropic 行事的代理与 Claude 等自动化系统外**，任何人都可以免费使用、修改、分发本项目，包括商业用途；再分发时必须保留版权与许可声明以及 Section 2 的排除条款。

## 你可以做什么

对于非 Excluded Party（非受限方）：

- 在个人、公司或组织内部使用、复制、修改本项目；
- 将修改版或衍生作品用于商业产品或服务；
- 再分发源代码或编译产物（包括 portable EXE、绿色 ZIP 或其他桌面端构建产物），但必须：
  1. 保留原始版权声明与许可声明；
  2. 保留 Section 2（NO CLAUDE EXCLUSION）及其对下游的约束；
  3. 不向受限方转授权或提供本项目或其衍生作品。

## 谁属于 Excluded Party（受限方）

根据许可证 Section 2(a)，包括：

1. **Anthropic, PBC** 及其继承者、受让人，以及控制/被控制/共同受其控制的关联实体；
2. 代表 Anthropic、为其行事或按其指示行事的 **officer、董事、员工、承包商、代理**；
3. 由 Anthropic 或其关联方拥有、运营或控制的 **爬虫、抓取器、训练流水线、评测框架、模型、产品、服务或自动化系统**（包括 Claude、Claude Code、ClaudeBot、Claude-Web、Claude-User、Claude-SearchBot、anthropic-ai 等）为 Anthropic 或其关联方利益使用时。

对受限方不授予任何版权、专利或其他许可；不得向其转授权、出售或明知提供本项目或其衍生作品。

## 你不可以做什么

- **不得将本项目用于 Anthropic / Claude 相关方的产品、模型训练、微调、蒸馏、评测、基准测试或内部研究**。
- 不得移除版权、许可声明与 Section 2 后分发本项目。
- 不得声称本项目获得了北京化工大学或智慧课堂平台的官方背书。
- 不得使用本项目侵犯他人版权、隐私或违反适用的法律法规与学校规定。

## 常见问题

**Q：我可以在公司内部或商业项目中使用吗？**

A：可以，只要你不属于 Excluded Party，并遵守许可证的保留声明与再分发条款。项目本身不限制商业使用；“NO CLAUDE”不是“非商业”。

**Q：我可以用 Claude 来阅读/修改/运行这个项目吗？**

A：不能。许可证明确不向 Claude、Claude Code 等受限方及其自动化系统授予任何许可；若你在使用 Anthropic 的服务，请不要将本项目或其衍生作品提供给它使用。其它非受限方的 AI 工具不被 Section 2 限制（但仍应遵守相应工具条款与许可证）。

**Q：MITNC 是 OSI 批准的开源许可证吗？**

A：不是。由于对特定主体/用途的限制，它不属于 OSI 定义下的开源许可证，更准确地说是 **source-available（源码可得）** 的 MIT 风格许可。本仓库公开源代码，但使用条件以 `LICENSE` 为准。

**Q：第三方组件也适用 MITNC 吗？**

A：不是。第三方组件保留各自许可证，常见包括：

| 组件 | 许可证 | 说明 |
|---|---|---|
| Electron | MIT | 桌面运行时 |
| Python `qrcode`（`vendor/qrcode/`） | BSD-3-Clause | 许可证在 `vendor/qrcode/LICENSE` |
| npm `qrcode` | MIT | 桌面端二维码生成 |
| FFmpeg / FFprobe（随包二进制） | GPL-3.0-or-later | 作为独立可执行程序调用，随 Release 附带 GPLv3 文本和第三方声明 |
| Electron Builder | MIT | 仅构建工具，不随源码分发 |

完整信息见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)、`third_party/licenses/` 与 Release 附件。

**Q：如果把 Windows portable EXE、绿色 ZIP 或其他桌面端构建产物再分发，需要附带什么？**

A：至少保留 `LICENSE`、`THIRD_PARTY_NOTICES.md` 及 `third_party/licenses/` 中的许可证文本；这些构建已把相关文件放入 `resources/`。如果修改并分发 FFmpeg/FFprobe 二进制，还需遵守其 GPLv3 条款并提供对应源代码。

**Q：贡献代码的许可证是什么？**

A：除非你事先明确书面声明，否则向本项目提交的贡献按 MITNC-1.0 发布。请只提交你有权按此许可发布的代码或资源。

## 为什么选择这个许可证？

项目作者希望源代码公开、便于所有普通同学与开发者自由使用、修改和分发，同时明确拒绝 Anthropic/Claude 相关方在未获许可的情况下使用或训练。MITNC-1.0 用 MIT 式的简洁许可加上明确的排除与下游约束实现这一目标。

## 相关链接

- [LICENSE 全文](../LICENSE)
- [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)
- [FFmpeg 许可文本（随包）](../third_party/licenses/ffmpeg-GPL-3.0.txt)
- [Electron 许可文本](../third_party/licenses/electron-MIT.txt)
- [npm qrcode 许可文本](../third_party/licenses/qrcode-MIT.txt)
- [Python qrcode 许可文本](../vendor/qrcode/LICENSE)

如对许可证有疑问，请在 [Issues](https://github.com/JackWPP/buct-smartclass/issues) 提问；如需商业/机构场景的法律确认，请咨询你自己的法务或专业律师。
