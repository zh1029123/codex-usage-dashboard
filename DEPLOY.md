# 部署和维护

## 最短安装流程

在实际运行 Codex 的机器上，使用同一个普通账号。进入解压或克隆后的项目根目录，先阅读本地 `deploy`。脚本只为当前用户安装应用，不需要修改 Codex 或系统软件。

```bash
python3 deploy
python3 deploy --status
```

- 已验证的目标环境为 Ubuntu 24.04 x86_64。需要 Python 3.9+、Git 和支持解压 xz 的 tar。首次安装需访问 GitHub 和 npm，在缺少合适的 Node.js 时还需访问 nodejs.org。
- 首次安装优先复用支持 SQLite 和 Zstandard 的 Node.js 24+ 及 npm，否则下载校验 SHA-256 后的项目专用运行时。安装器按提交号取回上游代码，仅提取需要的文件。npm 依照锁文件安装并跳过安装脚本。
- 安装器先在临时目录用合成会话和本地模拟接口测试，再启用看板与定时报表。只想先做自检，可执行 `python3 deploy --check`。自检不需要真实会话或可用的额度接口。
- 默认读取 `$CODEX_HOME`，未设置时读取 `~/.codex`。首次部署后会记住目录和端口。若 Codex 用了其他目录，请在首次运行时给安装命令设置正确的 `CODEX_HOME`。不要把会话复制到仓库。
- 已有同名外部服务时安装会停止。确实需要另一套时用 `python3 deploy --instance second`，后续查看、更新和移除时都带上同一参数。不要给相同账号重复开启采集。可用 `--port 18900` 指定空闲端口。
- 未连接 systemd 用户服务时，用 `python3 deploy --foreground` 可在前台运行，按 Ctrl+C 停止。该方式关闭终端会退出。不要为了安装而擅自提权、修改登录设置、开放远程监听或启用网络转发服务。

## 确认部署结果

1. 以终端输出的地址为准。打开首页，再打开「数据来源」。第一次整理大量历史日志可能需要几分钟。看板每分钟自动更新，刷新页面不会强制调用账号接口。
2. 「本机会话日志」显示最新检查时间。没有使用记录时会提示等待第一次使用。已有会话却读不到时，检查运行看板的用户和 Codex 会话目录是否一致。不要为测试发送付费请求。
3. 「账号额度」必须有实际记录和时间才算读到。看板通过当前用户的 Codex App Server 本地控制接口查询，不索要登录文件，也不会主动刷新登录凭据。如果本机 Codex 未运行、没有提供该接口或登录方式不支持，页面会显示原因，保留本机统计并自动重试。请勿把测试样例当作账号额度。
4. 「每日报表」首次在后台生成，以后每天北京时间 04:40 更新。确认每日、每月、会话三个标签可切换。新用量先出现在总览，大量日志需要等待离线报表跑完。运行 `python3 deploy --status` 可再次核对。
5. 若由 Codex 代为部署，只汇报本机地址、运行状态和缺失数据的原因。不要输出原始会话、项目详情、账号信息、环境变量清单或完整接口返回值。

## 从另一台电脑打开

看板只监听 IPv4 回环地址。浏览器和服务在同一台机器，直接打开终端打印的链接。若看板装在服务器，在自己的电脑运行下面的命令，把 `USER` 和 `HOST` 换为 SSH 用户和主机。最后一个端口应与服务器上实际输出的端口一致。

```bash
ssh -N -L 127.0.0.1:18893:127.0.0.1:18893 USER@HOST
```

保持 SSH 窗口打开，在电脑访问 [本机看板](http://127.0.0.1:18893/)。浏览器所在电脑的端口被占用时，可将第一个 18893 换成其他端口，并用新端口打开页面。手机可使用支持本地端口转发的 SSH 客户端。安装器不配置 Tailscale、公网端口或共享链接。看板没有独立登录页，同一主机上能访问该端口的其他用户也可能看到数据，请在可信环境运行。

## 常用操作

下列命令对应默认实例。前台模式无需运行 systemctl。

```bash
# 查询、启动、停止、重启
systemctl --user status codex-usage-dashboard.service codex-usage-ccusage.timer
systemctl --user start codex-usage-dashboard.service codex-usage-ccusage.timer
systemctl --user stop codex-usage-ccusage.timer codex-usage-ccusage.service codex-usage-dashboard.service
systemctl --user restart codex-usage-dashboard.service

# 查看最近日志，手动重新生成报表
journalctl --user -u codex-usage-dashboard.service -u codex-usage-ccusage.service -n 50 --no-pager
systemctl --user start --no-block codex-usage-ccusage.service

# 检查退出登录后用户服务是否继续运行
loginctl show-user "$(id -u)" -p Linger
```

看板异常退出会自动重启。服务已设为随 systemd 用户管理器启动。`Linger=yes` 时可在开机后、登录前运行，并在 SSH 断开后持续运行。若显示 `no`，默认随用户登录启动，最后一个会话退出后可能停止。需要全天运行时，请先由机器所有者确认是否为该账号启用 linger。安装器不改这项系统设置。

**更新**　Git 安装可先运行 `git pull --ff-only`，ZIP 安装则把新版解压到新目录。在新源码目录再次运行 `python3 deploy`。已有数据会保留。相同版本重复运行会复用本地安装，程序未改变且服务正常时不会将它重启。下载或测试失败后，解决报错再重试即可。

**移除服务**　运行 `python3 deploy --remove-services` 仅停用并移除本安装器生成的用户服务和计时器，程序和数据会保留。备份前先停止看板和报表任务，完整保存 `data/` 目录。不要把备份加入源码仓库。

## 存储与统计口径

默认安装在 `~/.local/share/codex-usage-dashboard/`，若设置了 `XDG_DATA_HOME` 则以其为根目录。程序在 `releases/`，本机配置在 `settings.json`，额度、提醒、报表及会话统计在 `data/`。服务文件位于用户的 systemd 配置目录。移动或删除源码目录不会删除已安装的服务数据。

| 数据 | 来源及限制 |
| --- | --- |
| 账号额度 | [AI Usage Tracker](https://github.com/Danielw412/AI-usage-tracker) 处理 Codex 返回的额度。默认每 60 秒采样，限流后延长到最多 15 分钟。记录中断时趋势图断开。只展示实际返回的额度周期。 |
| 本机 Token | [codex-monitor](https://github.com/tabztggg/codex-monitor) 解析会话和归档日志，支持压缩日志。输入包含命中缓存的部分。并行任务的活跃时间合并计算，未记录的时长不会凭空补齐。 |
| 估算 | 同期活动按可用的模型价格权重分摊周额度。缺价时该时段统一按 Token 权重分摊。无法分配的部分单列。API 等价成本用于比较，不代表订阅账单。 |
| 离线报表 | [ccusage](https://github.com/ccusage/ccusage) 用离线模式独立读取日志，生成每日、每月和会话统计。看板对照已结束的日期，显示统计差异。两套结果不会相加。 |

上游版本见 [versions.json](versions.json) 和 [package-lock.json](package-lock.json)。Tracker 和 Monitor 仅作为组件使用，不启动它们的独立 Web 服务。兼容补丁只写入下载的 Monitor 副本。许可状态见下节。

运行期间只在本机分析数据。看板通过本地 Codex 接口查询账号额度，由 Codex 自身处理账号请求。看板使用账号摘要区分额度历史，不把邮箱发给前端。本机日志可能跨越多个登录账号，Token 统计反映整个会话目录。项目名称、会话标题、统计缓存与截图仍应视作私人信息。

## 第三方组件与许可范围

本项目原创代码按根目录 [MIT 许可证](LICENSE)授权。本说明记录第三方来源，不为第三方组件新增授权。不能从仓库公开或能安装推断可再分发。

| 组件 | 当前用法和许可情况 |
| --- | --- |
| [AI Usage Tracker](https://github.com/Danielw412/AI-usage-tracker) | 安装器按 [固定提交](https://github.com/Danielw412/AI-usage-tracker/commit/4a98ff5aed4cc2af62c27585fabdcc356b761e52)下载所需文件。上游当前主分支有 [MIT 许可证](https://github.com/Danielw412/AI-usage-tracker/blob/main/LICENSE)；固定提交本身的授权及声明需核实，不能以最新版替代。 |
| [codex-monitor](https://github.com/tabztggg/codex-monitor) | 安装器按 [固定提交](https://github.com/tabztggg/codex-monitor/commit/dc759adc4280f7cd10607cb1cf06f656de56f405)下载，并用 `ops/patch-monitor.py` 修改本地副本。固定提交的 README 说明没有 LICENSE，也不声称使用 MIT 或 Apache。当前未核实该版本的再分发许可，不要把下载的副本或补丁产物当作本项目授权的一部分。 |
| [ccusage](https://github.com/ccusage/ccusage) 及 npm 依赖 | 依照 `package-lock.json` 获取，不包含在源码仓库内；各依赖遵循其原许可。 |

如果将依赖或修改过的副本打进发行包，需要先确认相应版本的许可，并保留要求的声明。此说明不改变安装行为。

## 再次分享源码

使用 Git 的源码归档或仓库提供的 ZIP。提交前运行 `python3 ops/check-share.py` 检查暂存区，再人工核对 `git diff --cached`。检查脚本只能发现常见问题，无法替代人工检查。不要直接压缩工作目录或安装目录。
