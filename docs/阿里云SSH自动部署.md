# 阿里云 SSH 自动部署

仅用于个人阿里云原站。1Panel 继续管理站点、OpenResty、容器与数据库。Windows 本机打包，服务器只接收发行文件和受限指令。灵通测试服与正式服尚未接入。旧版手动步骤与首次同源迁移见 [1Panel 发布清单](阿里云1Panel发布清单.md)。

## 发布前

1. 确认目标为个人阿里云，核对提交和发布范围。仅有部署脚本或文档变化时，无需重新发布应用。服务端切换要有本次停写授权，历史授权不沿用。使用 PowerShell 7.3+、Node 24、OpenSSH，构建服务端还需 Docker Buildx。
2. 查看状态，逐项核对两容器、数据库、存储、队列和渲染。首次接入前的版本以容器实际镜像和发布记录为准。后续按 current.client、current.admin、current.server 各自版本末尾的提交号比对。changedSinceRelease 统计各应用目录相对 HEAD 的已提交差异文件数，不含未提交变更、跨应用脚本及 Windows 节点变更。不要只看 latest。
3. 服务端发布时核对根目录 .env 中六项 SMTP 配置。脚本只在 SSH 标准输入中发送这六项，保留线上数据库、Redis、密钥、外部登录及站点配置。不要上传整个 .env，不输出完整编排和签名地址。Windows 的八个渲染运行文件应与当前生产任务一致，协议变化时按发布清单第 6 节单独更新。云端不运行 Blender。

~~~powershell
git status -sb
./scripts/deploy-status.ps1 -Target aliyun
~~~

**遇到超时、502 或切换失败，先看 [本次上线问题与处理](#incident-20270101)。** 发布命令断开后，先核对 `current` 和 `last.version`。预检失败时，`last` 可能仍是上一次发布的记录。

## 常用命令

以下各行按需选择。自动构建要求 Git 工作区干净。首次同源切换必须两站和服务端一起发，之后可单独发前端。只发前端保留旧目录，不重启任何容器。全量发布包中包含 renderer.tar.gz，云端只保留归档，不会替换 Windows 任务。

~~~powershell
./scripts/deploy.ps1 -Target aliyun -App client
./scripts/deploy.ps1 -Target aliyun -App admin
./scripts/deploy.ps1 -Target aliyun -App server -AllowDowntime
./scripts/deploy.ps1 -Target aliyun -AllowDowntime
~~~

要先验包再决定切换，用以下分步流程。无版本的 deploy-check 只查询状态。带版本会上传、验包、解压、生成候选编排和按需演练，不切换线上版本。用 -Uploaded 可在已完整上传后重新预检，节省传输。版本取本次 Release 目录名。前端分步发布时不传 -AllowDowntime。

~~~powershell
./scripts/package.ps1 -Target aliyun
$v = Read-Host '本次版本'
./scripts/deploy-check.ps1 -Target aliyun -Version $v
# 阿里云已完成同源迁移，日常发布无需再次运行 aliyun-render-origin.ps1。
./scripts/deploy.ps1 -Target aliyun -Version $v -AllowDowntime
~~~

- 服务器按版本锁定校验清单、原编排、数据库迁移校验和和两站入口，计划在一小时内有效。预检列出新增迁移后，先审查兼容性、备份与回退方案，明确允许迁移再给最后一条命令增加 -AllowMigrations。只读状态不需要停写。
- 同一版本只切换一次。重跑已开始的发布前先查 status 的 last。切换由 systemd 临时单元执行，SSH 中断后仍可继续，不能根据本机错误直接重发。公网验收单独重跑如下。
- 资源压力过大时状态只返回资源和最近记录。预检逐项比较镜像最后一层 SQL 与生产 schema_migrations，仅在新增迁移时做临时库恢复和迁移演练。可用内存低于 320 MiB、内存或磁盘 I/O 完全阻塞时间占比超过 5% 或 10%、一分钟负载超过 4 时，暂停发布。服务端切换前至少需 448 MiB，启动恢复演练前至少需 768 MiB，恢复后运行迁移程序前再次检查至少有 512 MiB。均为本机保护阈值，无法保证高峰期的实际性能。不要为重试关闭保护。
- API 停止接收请求后再次检查积压，排空后停止 Worker。Silo 只在备份数据目录期间停止，归档后恢复。PostgreSQL 和 Redis 保持运行。发布后核对两站入口与脚本、匿名接口 401 JSON、Silo 签名文件内容、Worker 到 Bridge 容量和 API 就绪状态。业务登录、付费 AI、邮件及真实渲染单独验收。

~~~powershell
node scripts/deploy-aliyun.mjs verify $v
~~~

## 备份和回退

- 云端 /opt/booth-ai/releases/版本/ 下有 plan.json、report.json 和 rollback/。服务端备份包括数据库逻辑备份、Silo 及密钥归档、原编排和编排 .env，按发布范围保留站点配置与同站 prev-版本。数据库备份用 pg_restore 读取完整数据流，校验文件摘要。同机备份不能代替异地备份。
- 仅允许撤销当前最近一次成功发布。无新增迁移且数据库校验和与发布前一致时可切回旧应用，保留期间新增的数据。传入的是要撤销的版本。服务端回退需停写授权，前端回退省略 -AllowDowntime。
- 开始切换后失败且迁移历史未变，控制器会尝试恢复原版本。若显示 recovery-required，检查实际迁移、已接收的业务写入和备份，按发布清单第 7 节处置。不要自动回灌数据库、共享 Redis 或覆盖对象。保留上一版镜像、站点目录和受控备份直至回退窗口结束。
- 首次迁移保留旧入口、原 SSH 主机名与渲染双来源。两个新代理可与旧前端共存。原 OpenResty 配置单独存放在 /opt/booth-ai/pre-same-origin，回退脚本不删除代理、DNS 或 Windows 任务。

~~~powershell
./scripts/rollback.ps1 -Target aliyun -Version $v -AllowDowntime
./scripts/deploy-status.ps1 -Target aliyun
~~~

## 维护部署通道

- 本机 .local/deploy/aliyun/ 保存专用 id_ed25519、独立 known_hosts、管理端存储键和不含运行密钥的计划及报告。主机名 boothapi.baolinfeng.cn 用于 SSH，浏览器业务走客户端和后台各自的 /api。迁移主机名时先通过管理终端核对主机指纹，再更新目标与固定的 known_hosts。不要复用 booth-render 的密钥。
- 服务器账号 booth-deploy 没有 Docker 组权限。root 持有其家目录、authorized_keys、sudoers 和 /usr/local/lib/booth-deploy 下的程序。SSH 强制命令只接收 status、put、check、apply、rollback。发布密钥具备替换本应用和接触应用运行数据的能力，必须按生产凭证保护。传输校验和用于检查文件完整性。
- 初次安装需要可信管理终端。将 infra/deploy/aliyun 中的 gateway.py、deploy.py、install.sh 及部署公钥 deploy.pub 放在 root 独占的 0700 目录，Linux 脚本用 LF，执行 bash install.sh。已有账号时不要重装。更新控制器须经管理终端比对 SHA-256 后用 install 分别以 0755、0700 覆盖 gateway.py、deploy.py，部署密钥不能上传或执行管理脚本。
- proxy.py 仅限已有这两个静态站的首次同源迁移，在同目录放 api.conf 和 assets.conf 后通过管理终端执行。它先备份再运行 OpenResty 配置检查和重载。容器名、站点路径及数据库角色按这台机器固定，重建 1Panel 容器后先核对。
- 撤销通道时，由管理员先停用该账号的 authorized_keys 和对应 sudoers 项，确认没有进行中的发布，再处理本机密钥。不要触碰渲染隧道账号。

<a id="incident-20270101"></a>
## 2027-01-01 上线问题与处理

本次从 `440cf783` 升级到 `70b7a190`。以下按排查顺序整理。时间均为 UTC+8，版本、备份和验收结果见 [上线记录](阿里云1Panel发布清单.md#history)。

### 先判断能否重试

| 观察到的状态 | 下一步 |
| --- | --- |
| SSH 超时，无法取得状态 | 暂停重发。通过阿里云监控或 1Panel 确认主机压力、发布进程和对应版本的 `report.json`。SSH 断开后远端切换仍可能继续。 |
| `overloaded=true`，状态里缺少容器等字段 | 控制器主动跳过了后续探测。先处理资源压力，恢复后再查。单项为 `null` 表示该项未取得结果，不能按零积压或正常处理。 |
| 仅预检失败，尚未生成本次 `report.json` | 查清原因并确认没有遗留演练进程。发行文件已全部上传且未改变时，可用 `./scripts/deploy-check.ps1 -Target aliyun -Version $v -Uploaded` 重新预检。 |
| `last.result=running` | 等待云端完成当前阶段，保留现场，不重复请求切换。 |
| `last.phase=previous-version-restored` | 先核对旧镜像、两站入口和健康状态，再按 `failedAt` 排查。保留失败版本的报告和备份，修复后用新版本号重新打包、预检和备份。 |
| `last.phase=recovery-required` | 控制器可能仍在尝试恢复。若状态持续不变，确认远端任务是否结束，保护现场并按 [手动回退步骤](阿里云1Panel发布清单.md#verify) 核对迁移和新增写入。 |
| `last.result=success` 且版本吻合，但本机公网验收失败 | 保留当前部署，先检查公网代理、缓存和网络。使用原提交及原发行目录运行 `node scripts/deploy-aliyun.mjs verify $v`，只重验公网文件和匿名接口。 |

### 1. 恢复演练期间网站变慢，SSH 和 1Panel 超时

这台 ECS 有 2 核，系统可用总内存约 1.58 GiB。临时库恢复期间，一分钟负载升至 22.30。阿里云在 21:48 和 21:57 分别报告系统盘吞吐量和 IOPS 达到上限，Linux 的 I/O 与内存完全阻塞时间占比一度都接近或超过 80%。当时磁盘仍有约 25 GiB 可用，容器也曾显示健康。**磁盘剩余空间和容器健康状态都不能单独证明主机还有能力做恢复演练。**

1. 先暂停新的恢复、打包和重复查询。查看 `memAvailableMiB`、`load1`、`ioStallPct`、`memoryStallPct`。后两项来自 Linux PSI 的 `full avg10`，是最近 10 秒的阻塞指标。SSH 不通时查看 ECS 的系统盘监控和云助手，避免反复启动诊断进程。
2. 本次超时出现在演练清理阶段。重启后查到残留的 `booth_rehearsal_*` 临时库，已核对其归属和数据数量，再单独清理。恢复后的数量核对通过，整次演练没有正常结束。**禁止按名称前缀批量删除数据库。**
3. 本次取得单独授权后正常重启了整台 ECS，影响同机其他站点。下次展台服务停写授权不包含整机重启。面板会话可能失效，阿里云安全验证由账号持有人完成。
4. 最终发布逐份核对了 162 份 SQL，校验和全部匹配，未新增迁移。后续仅在有新增迁移且满足上文资源条件时同机演练。资源不足时先安排有余量的恢复环境，保留预检保护。

以下命令仅供有管理权限的人员在服务器只读排查。先核对实际 PostgreSQL 容器名。专用部署账号不提供交互终端。

~~~bash
uptime
free -m
df -h /opt
cat /proc/pressure/io /proc/pressure/memory
docker exec 1Panel-postgresql-PtfA psql -X -U booth -d booth -Atc \
  "SELECT datname, numbackends FROM pg_stat_database WHERE datname ~ '^booth_rehearsal_[0-9a-f]{12}$'"
~~~

<a id="silo-recovery"></a>
### 2. 重启后首页可访问，API 和文件请求却返回 502

本次静态站先恢复，Worker 已健康，API 仍在启动。检查发现独立容器 `silo` 为 `exited`，重启策略为 `no`。核对原数据目录挂载后启动原容器，将策略调整为 `unless-stopped`。如果 Silo 在备份期间被手动停止，仍需确认它已重新启动。

~~~bash
docker inspect silo --format '{{.State.Status}} {{.HostConfig.RestartPolicy.Name}}'
docker inspect silo --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{println}}{{end}}'
curl -sS --max-time 5 -o /dev/null -w '%{http_code}\n' http://127.0.0.1:19000/minio/health/live
curl -fsS --max-time 5 http://127.0.0.1:3000/health/ready
~~~

确认挂载为 `/opt/booth-ai/silo -> /data`，且没有备份正在停写后，才能按授权启动原容器。挂载异常先查明原因，避免新建空桶或覆盖原目录。恢复标准为 Silo 返回 200，API 的 `database`、`redis`、`storage` 均为 `ok`，两站的 `/api/v1/admin/me` 匿名访问均返回 401 JSON，真实签名缩略图可读。

### 3. 备份文件已生成，发布却在 backup 阶段失败

本次第一次切换的 `failedAt=backup`。备份后 Silo 刚启动时可能重置连接，第一次健康探测失败。控制器自动恢复了旧服务。数据库备份和存储归档可读，但当时尚未完成整套备份校验。

已将存储探测改为等待 HTTP 200，失败后间隔 2 秒重试，等待期限 75 秒。首次尝试的报告和备份由管理员归档在本版本 `attempt-1/`，随后重新预检、停写、备份并校验，第二次发布成功。日常重试保留原报告，使用新版本号，避免绕过已使用版本的保护。**只要旧服务恢复过写入，下一次切换就要重新备份。**

### 4. Windows 计划任务已停止，渲染端口仍被占用

本次计划任务显示 `Ready`，但 Node 监督进程、Bridge 和 SSH 子进程仍在运行。启动第二个实例前，先确认无在途任务，再核对进程归属。

~~~powershell
Get-ScheduledTask -TaskName 'Booth AI Production Renderer' | Select-Object TaskName, State
Get-NetTCPConnection -LocalPort 15033 -State Listen -ErrorAction SilentlyContinue |
    Select-Object LocalAddress, LocalPort, OwningProcess
~~~

迁移脚本会核对生产目录、父子进程、启动时间和隧道账号，避免误停开发节点或其他 SSH 会话。首次迁移已经完成，日常发布无需再次运行。重启后从云端执行状态查询，空闲时应有 `capacity=1`、`active=0`、`free=1`。

本次真实渲染首次返回 `FS62_BLENDER_EXIT_1`。测试样例把 `cornerParts` 传成了数组，Python 校验要求对象。将空配置改为 `{}` 后，生产 Worker 通过新域名取回渲染资源，Windows Blender 生成了 GLB 和正、左、右三张 PNG。该错误码也可能有其他原因，先区分资源下载、参数校验和 Blender 执行失败。

### 5. 首次接入和预检的其他问题

| 现象 | 本次处理及后续排查 |
| --- | --- |
| 1Panel 显示 `Access Temporarily Unavailable` | 检查是否使用了已登录的浏览器会话和正确的安全入口。日常发布直接用专用 SSH，控制器更新才需要管理通道。 |
| Windows 生成的部署公钥无法通过安装校验 | 公钥文件带有 CRLF，安装脚本已在校验前移除行尾的回车。仅上传部署公钥，保留原有渲染专用账号。 |
| `workload=null`，任务查询报枚举值无效 | 不同任务表的状态类型和允许值不同，统一统计已改用 `status::text`。再次出现空值时先查查询错误，不能直接判定队列已排空。 |
| `notifications=3`，任务和邮件均为 0 | 本次为历史通知，生产未配置 Webhook，保留记录且未补发。若已配置 Webhook，待投递通知会阻止服务端切换，先确认处理状态。 |
