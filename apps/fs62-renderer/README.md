# FS62 Blender 渲染器

本目录仅包含 FS62 的 Blender 渲染脚本与宿主机 Node.js bridge。平台任务仍由 `apps/server` 管理；场景、FS62 实体零件库、STL 零件及展具模型由管理后台维护并存入 S3，不复制到本目录。

## 目录结构

- **Node Bridge**：`fs62-render-bridge.mjs`（HTTP 服务，控制节点容量、临时目录与短期任务状态）
- **启动与部署**：`start-fs62-blender-bridge.cmd`（主启动脚本）、`start-fs62-renderer.cmd`（兼容转发入口）、`install-fs62-renderer-task.ps1`（Windows 计划任务注册脚本）
- **Blender 渲染脚本**：`render_layout_server.py` → `render_layout.py`（依赖 `layout_model.py`、`fixture_catalog.py`，`structureOnly` 模式依赖 `layout_bom.py`）

## 本机环境

- Node.js 24 或更高版本。
- Blender 可执行文件必须在运行 bridge 的 Windows 主机可访问；渲染资源由平台任务下载或经 S3 短期签名 URL 提供。

可通过 `BLENDER_EXE` 指定 Blender 可执行文件；启动脚本默认使用 `D:\Programs\blender\blender.exe`，该路径不存在时回退到 PATH 中的 `blender`。

## 启动

启动 `start-fs62-blender-bridge.cmd`。bridge 默认监听 `0.0.0.0:5033`，只接受 bearer token 认证。令牌保存在仓库根目录 `.local/fs62-bridge-token`，不会提交到 Git；Compose 中的 Worker 默认通过 `host.docker.internal:5033` 调用该 bridge。计划任务安装入口为 `install-fs62-renderer-task.ps1`。

bridge 仅负责 Blender 子进程、临时输入/产物和短期任务状态；任务持久化、队列、用户权限、S3 上传及结果查询仍由 `apps/server` 负责。`render_layout_server.py` 与 `render_layout.py` 由 Blender 内置 Python 执行，不需要为渲染安装普通 Python 服务依赖。首次使用前需在管理端「AI 工作台 → FS62 渲染资源」上传默认场景、FS62 实体零件库和渲染会用到的 STL 文件。

## 单节点运行与恢复

先应用迁移 179 并更新 Bridge，再启用新版 Worker。旧 Bridge 会忽略执行 ID，升级前应先排空渲染任务。Bridge 与 Worker 使用相同的 Blender 版本、脚本和资源。生产环境只在内网开放端口，使用独立受限账户，配置私有持久化目录和资源来源。单节点同端口仅启动一个 Bridge 实例。

| 位置 | 配置 | 默认或约束 |
|---|---|---|
| Worker | `DESIGN_RENDER_MODE` | 设置了 `FS62_BRIDGE_URL` 时为 `bridge`，否则为 `direct`。Compose 默认配置了 URL，直连需要指定模式并安装 Blender |
| Worker | `DESIGN_RENDER_CONCURRENCY` | 1，压测前保持与节点容量一致 |
| Worker | `DESIGN_RENDER_MAX_ATTEMPTS` / `DESIGN_RENDER_RETRY_DELAY_MS` | 含首次共 3 次，基础等待 10000 ms，之后 3 倍退避并增加至多 15% 抖动 |
| Worker | `DESIGN_RENDER_TIMEOUT_MS` | 1200000，单次领取后的执行预算，含准备与上传。持续容量不足也以此为等待上限 |
| Worker | `DESIGN_RENDER_HEARTBEAT_MS` / `DESIGN_RENDER_LEASE_MS` | 15000 / 90000，租约至少覆盖 3 个心跳且短于执行预算 |
| 两端 | `BLENDER_PROCESS_TIMEOUT_MS` | 900000，需分别设置并给上传和清理留出时间 |
| Bridge | `BLENDER_MAX_CONCURRENCY` | 1，超出容量拒绝新任务，同 ID 重放不占新名额 |
| Bridge | `FS62_BRIDGE_DATA_DIR` | 默认系统临时目录，按端口创建私有子目录；生产需持久化，Linux 子目录由服务账户持有且权限 0700 |
| Bridge | `FS62_BRIDGE_MIN_FREE_MB` / `FS62_BRIDGE_RETENTION_MS` | 512 / 1800000。保留时长应覆盖下载和故障恢复窗口 |
| Bridge | `FS62_BRIDGE_ASSET_ORIGINS` | 逗号分隔的 S3 下载来源，含协议和端口。未设置时允许任意 HTTP(S) 来源，生产应显式限制 |

所有接口使用原有 Bearer 认证。用 `GET /health/live`、`GET /health/ready` 检查进程和依赖，`GET /capacity` 查看可用槽位，`GET /metrics` 查看本次启动以来的计数、耗时和失败分布。外部探针从令牌文件读取认证信息，勿记录请求头或签名 URL。

Worker 通过 `POST /render` 提交，`x-execution-id` 为去掉连字符的执行 UUID。同 ID 不同内容返回 409。恢复时先查 `GET /jobs/:id`，已完成则取回原产物，执行中则继续跟踪，查无记录才重新提交。完成索引过期后无法保证复用原计算。超时通过 `DELETE /jobs/:id` 尝试终止，丢失租约只停止本地跟踪。Bridge 重启后将正在执行的索引标为中断，Worker 在预算内换 ID 重试。

每次队列投递只执行一次。业务重试由数据库记录可投递时间并在同一事务重新开放 Outbox，BullMQ 以业务 ID 和投递版本去重。容量退让不消耗渲染次数。每分钟检查失效租约和已投递超过两分钟的排队任务。旧版本不能提交结果或清理新版本产物。数据库提交结果不明时保留对象，排查孤立对象须先核对业务引用。

运行 [渲染指标 SQL](../../infra/design-render-metrics.sql) 查看积压、近 24 小时成功率、超时率、重试、排队与执行耗时。排队从首次创建或重试到期算起，成功执行耗时涵盖准备和上传。按 `design_model_job_attempts.job_id`、`dispatch_version` 追踪单次投递。Bridge 进程指标重启后清零。

在本目录运行 `node --test tests/bridge.test.mjs` 验证故障处理。真实样例见[渲染一致性验证](../../docs/Blender渲染一致性验证.md)。
