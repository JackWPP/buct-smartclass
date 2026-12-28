# Python CLI 使用手册

[← 返回文档中心](README.md)

`smartclass.py` 是项目的命令行客户端，也是 Agent Skill 的默认执行内核。它只使用 Python 标准库，不依赖 Node/Electron；适合脚本、自动化与不想安装桌面端的场景。

> 需要某一参数的逐项说明、退出码表或接口速查？见 [CLI 参数速查](../skills/buct-smartclass/references/cli-reference.md)。

## 1. 环境要求

- Windows + PowerShell 或 CMD（脚本和示例按 Windows 编写；核心标准库代码可在其它系统运行，但启动封装针对 Windows）。
- Python 3.10 或更高版本。`sc.cmd` 会优先使用本机 DSH 自带 Python，否则回退到 PATH 中的 `python`。
- 可选：`ffmpeg` 与 `ffprobe` 在 PATH 中。仅多段合并和时长校验需要；单段下载、列表与解析不需要。
- 能访问 `https://buct.smartclass.cn` 及返回的 `.smartclass.cn` 点播子域。

## 2. 第一次使用

```powershell
git clone https://github.com/JackWPP/buct-smartclass.git
cd buct-smartclass

.\sc.cmd whoami
.\sc.cmd login
.\sc.cmd courses --search "概率论" --limit 10
.\sc.cmd inspect 1
.\sc.cmd download 1
```

- `sc.cmd <参数>` 等价于 `python smartclass.py <参数>`。
- `login` 会在 `.smartclass/login_qr.png` 生成二维码并在终端轮询；用手机端扫码并确认后，会话写入 `.smartclass/session.json`。
- 首次下载前先 `inspect`，确认分段数、可用轨道与各档体积。

## 3. 命令速查

### 3.1 登录与账号

| 命令 | 作用 |
|---|---|
| `sc.cmd whoami` | 检查当前会话并打印姓名/用户 ID |
| `sc.cmd whoami --json` | 输出账号 JSON（供脚本解析） |
| `sc.cmd login` | 扫码登录，保存会话；默认等待 240 秒 |
| `sc.cmd login --timeout 600 --refresh 70` | 等待最多 10 分钟，约 70 秒刷新二维码 |
| `sc.cmd login --force` | 当前会话有效时也强制重新扫码 |
| `sc.cmd login --qr-file D:\qr.png` | 指定二维码 PNG 输出路径 |
| `sc.cmd login --cookie "PowerCreatorCMSAuthenticationID=..."` | 从已有 Cookie 导入会话（请勿在共享终端/日志中暴露） |

会话默认保存在 `.smartclass/session.json`，服务端会话约 1 小时过期；过期后重新 `login` 即可。

### 3.2 查找课程

```powershell
sc.cmd courses                               # 当前账号可见的全部录播（GetMyVideoList）
sc.cmd courses --search "线性代数"            # 标题/教师/课程名等关键词过滤
sc.cmd courses --search "概率论" --limit 10
sc.cmd courses --sort VideoViewTimes         # 按播放量排序
sc.cmd courses --public                      # 公开录播，无需登录
sc.cmd courses --include-public              # 登录列表附带公开录播
sc.cmd courses --json                        # 原始 JSON 输出
```

`courses` 会把最近一次查询结果写到 `.smartclass/courses.json`。`inspect 1` / `download 1` 的序号只对这份**最近缓存**有效；传 `--limit` 会截断缓存。传 32 位 `NewID` 或播放页 URL 可以绕过序号缓存：

```powershell
sc.cmd inspect 697836100616472d9c05f83353814488
sc.cmd inspect "https://buct.smartclass.cn/PlayPages/Video.aspx?NewID=..."
```

### 3.3 解析录播

```powershell
sc.cmd inspect 1
sc.cmd inspect 1 --track all --json
```

`inspect` 读取 `VideoSegmentInfo` 及每段的签名 `Index.json`，列出：

- 分段数量与每段时长；
- 每段所有轨道：`Video1`、`Video2`、`Video3`、`VGA`；
- 分辨率、`StartTime` 偏移与真实文件大小（如可探测）。

实例：48 分钟的《概率论与数理统计 B》通常为 1 段，包含 `Video1`（主画面）、`Video2`（学生席）、`VGA`（课件录屏）三个 1080p 原始轨道。90 分钟的跨节补课可能为 2 段，第二段可能仅有 `Video1`。

### 3.4 下载与选轨

```powershell
sc.cmd download 1                          # 默认 auto（主画面）
sc.cmd download 1 --track VGA              # 课件录屏优先，缺失段回退主画面
sc.cmd download 1 --track all --out D:\BUCT
sc.cmd download 1 --dry-run                # 只解析并展示计划，不下载
sc.cmd download 1 --no-merge               # 多段只下载，不合并
sc.cmd download 1 --keep-parts             # 合并成功后仍保留分段
sc.cmd download 1 --reencode               # 合并时重新编码（流参数不一致时使用）
```

轨道选择规则：

| 参数 | 顺序 | 结果 |
|---|---|---|
| `auto`（默认） | `Video1 → Video2 → Video3 → VGA` | 每段取第一个可用轨道；单段直接成片，多段自动合并 |
| `VGA` | `VGA → Video1 → Video2 → Video3` | 适合课件录屏；没有录屏的段回退主画面 |
| `all` | 全部轨道 | 不合并，保存到 `parts/`，体积最大 |
| 自定义 | 如 `Video1,VGA` | 按优先级为每段选轨 |

输出结构（默认 `downloads/`，可用 `--out` 改变）：

```text
downloads/
└── <标题>__<NewID 前 8 位>/
    ├── video.json                         # 分段、轨道、文件大小与解析时间
    ├── parts/                             # 多段或 all 模式的分段缓存
    │   ├── seg01_Video1.mp4
    │   └── seg02_Video1.mp4
    └── <标题>__Video1-Video1.mp4          # 合并后的成片（已清理分段）
```

### 3.5 下载中断与续传

- 下载中的文件名为 `*.part`，完成后才去掉 `.part`。
- 重新运行**同一条** `download` 命令即可从已有字节续传；服务端不支持 Range 时自动从头开始。
- CLI 当前只续传 `.part`：已经完成的段文件（不带 `.part`）会重新下载覆盖。修复问题后重跑一次即可。
- 网络错误会自动重试（默认 4 次）；也可用 `--retries N` 调整。
- 长时下载建议放后台/终端复用；按 `Ctrl+C` 退出码为 130，`.part` 会保留。
- 关于多线程：当前下载为单连接顺序流，稳定且易于续传；不要同时启动多个相同输出目录的下载进程。

## 4. 退出码

| 退出码 | 含义 |
|---|---|
| `0` | 成功（包括 `--dry-run`、`--list-tracks`、`--track all` 完成） |
| `1` | 业务、登录、网络或参数错误（看 stderr） |
| `2` | 下载已落盘但合并/时长校验失败，分段保留；或 argparse 用法错误 |
| `130` | 用户按 `Ctrl+C` 中断，`.part` 保留可续传 |

## 5. 常见场景示例

```powershell
# 把《线性代数》最新一节课按课件录屏优先下载到 D:\BUCT
sc.cmd courses --search "线性代数" --limit 10
sc.cmd download 1 --track VGA --out D:\BUCT

# 公开课下载全部机位并保存到当前目录
sc.cmd courses --public --search "急救"
sc.cmd inspect <NewID> --track all
sc.cmd download <NewID> --track all --out .

# 用已有 Cookie 导入（避免把值写进命令历史？可改用交互式扫码更安全）
sc.cmd login --cookie "PowerCreatorCMSAuthenticationID=..."

# 只读核对已有产物（需要 ffprobe）
pwsh -File .\skills\buct-smartclass\scripts\verify-download.ps1 -Path "D:\BUCT\<录播目录>"
```

## 6. 状态文件与检查

| 路径 | 作用 | 是否可安全删除 |
|---|---|---|
| `.smartclass/session.json` | 登录 Cookie（敏感） | 仅在要退出登录/重建会话时删除 |
| `.smartclass/courses.json` | 最近课程列表缓存 | 可随时删除，`courses` 会重建 |
| `.smartclass/login_qr.png` | 最近登录二维码（过期无效） | 可删除 |
| `.smartclass/verification.json` | 开发/测试摘要（可能含账号昵称；Git 忽略） | 可删除 |
| `<录播目录>/video.json` | 该次下载的解析计划 | 保留便于排查 |
| `*.part` | 未完成下载的断点 | 仅在不再续传时删除 |

## 7. 限制

- 启用了播放密码/答题流程的录播暂未支持，会明确报错。
- 纯云端点播（没有 `VideoSegmentInfo`/本地分段）或只提供 `DownFileUrl` 的资源暂未适配。
- 仅针对 `buct.smartclass.cn` 当前网页接口实现；若站点更换 CSRF 算法、接口字段或登录方式，需要更新代码。
- 遵守你的学校/平台使用条款，仅下载你有权访问的课程供个人学习。

返回：[文档中心](README.md) · [Agent Skill 说明](agent-skill.md) · [故障排查](troubleshooting.md)
