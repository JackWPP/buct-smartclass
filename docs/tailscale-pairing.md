# 双机绑定

校园电脑在校内访问智慧课堂，并通过 Tailscale 把课程接口和录播流量转发给校外电脑。两端需要运行含此功能的桌面版，并使用能彼此访问的 Tailscale 设备。校外电脑仍用自己的智慧课堂会话扫码登录。

## 配对步骤

1. 两台电脑都启动 Tailscale，并在桌面版打开「偏好与设置 → 双机绑定」。
2. 在校园电脑填写校外电脑显示的 Tailscale IPv4，点击「开启中转」，再点击「复制绑定码」。通过私下渠道把绑定码交给校外电脑。
3. 在校外电脑粘贴绑定码，点击「连接校园电脑」。应用会经中转检查智慧课堂可达性，连接成功后可扫码登录、刷新课程、播放或下载录播。
4. 点击「探测连接路径」查看最近一次探测结果。显示「P2P 直连」时，两台电脑通过 UDP 直接传输。「Tailnet 节点中继」和「DERP 中继」也可传输，播放高清录播时速度取决于中继链路。

中转运行期间保持校园电脑和桌面版在线。校园电脑重新开启中转时会生成新绑定码，旧码随本次中转停止而失效。校外电脑断开后会恢复原先的网络设置。绑定状态只保存在内存中，重启后重新配对。

若设备可见但连接超时，检查 Tailnet 访问策略和校园电脑防火墙是否允许来自校外电脑 Tailscale IPv4 的 TCP 47653，并确认校园电脑能直接访问智慧课堂。两端需要使用带系统网络接口的 Tailscale 客户端。可用 `tailscale ping <对端 IPv4>` 检查数据路径，用 `tailscale netcheck` 检查 UDP 连通性。 [Tailscale CLI 文档](https://tailscale.com/docs/reference/tailscale-cli)

## P2P 打洞调研

- **Tailscale** 用协调服务和 DERP 交换连接信息。设备探测可用的 UDP 地址和端口，双方主动发送探测包以建立 NAT 映射。直连成功后自动切换，硬 NAT 或 UDP 受限时可经已配置的 Peer Relay 或 DERP 传输。应用连接对方的 Tailscale IPv4，由 Tailscale 持续维护数据路径。 [NAT 穿透说明](https://tailscale.com/blog/how-nat-traversal-works) · [连接类型](https://tailscale.com/docs/reference/connection-types)
- **WebRTC / ICE** 通过信令交换本机、STUN 映射及 TURN 中继候选地址，再检查候选地址对的连通性。独立部署需要另行提供信令和中继。本版接入 Tailscale 的打洞与中继能力。 [ICE 规范 RFC 8445](https://www.rfc-editor.org/info/rfc8445) · [WebRTC 传输规范 RFC 8835](https://www.rfc-editor.org/info/rfc8835)

中转只监听校园电脑的 Tailscale IPv4，只接收指定对端，并用绑定码中的随机密钥通过 TLS 验证双方。转发目标限定于智慧课堂域名和已知端口（HTTP/HTTPS 默认端口、8010、4430），录播保留 HTTP Range 流式传输。应用在主进程建立中转连接，校园端按现有智慧课堂网络逻辑访问站点。
