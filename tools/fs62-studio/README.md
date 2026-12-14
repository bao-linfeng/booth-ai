# FS62 Blender 渲染器

FS62 方案编辑统一使用项目客户端。本目录保留 Blender 渲染脚本、FS62 场景与模型资产，以及供 Docker Worker 连接宿主机 Blender 的 Node.js bridge；本机网页工作台不再作为产品入口。

## 已迁移内容

- `FS62-Web-Demo/`：Blender 渲染脚本和历史工作台资源。平台渲染当前调用 `render_layout_server.py` 与 `render_layout.py`。
- `05_测试验收/FS62_耳机展台_3x6m/`：默认 FS62 Blender 场景及其示例输出。
- `fs62-render-bridge.mjs`：Node.js HTTP bridge，接收平台 Worker 的渲染请求并启动 Blender。
- `start-fs62-blender-bridge.cmd`：生成本机 bridge token 并启动 Node.js bridge。
- `install-fs62-studio-task.ps1`：历史脚本路径保留，安装 Node bridge 的 Windows 登录启动任务；任务名为 `FS62 Blender Bridge`。

## 本机环境

- Node.js 24 或更高版本。
- Blender 可执行文件及全部 FS62 场景/模型资产必须在运行 bridge 的 Windows 主机可访问。

可通过 `BLENDER_EXE` 指定 Blender 可执行文件；启动脚本默认使用 `D:\Programs\blender\blender.exe`，该路径不存在时回退到 PATH 中的 `blender`。

## 启动

启动 `start-fs62-blender-bridge.cmd`。bridge 默认监听 `0.0.0.0:5033`，只接受 bearer token 认证。令牌保存在仓库根目录 `.local/fs62-bridge-token`，不会提交到 Git；Compose 中的 Worker 默认通过 `host.docker.internal:5033` 调用该 bridge。

bridge 仅负责 Blender 子进程、临时输入/产物和短期任务状态；任务持久化、队列、用户权限、S3 上传及结果查询仍由 `apps/server` 负责。`render_layout_server.py` 与 `render_layout.py` 由 Blender 内置 Python 执行，不需要为渲染安装普通 Python 服务依赖。
