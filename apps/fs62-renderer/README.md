# FS62 Blender 渲染器

本目录仅包含 FS62 的 Blender 渲染脚本与宿主机 Node.js bridge。平台任务仍由 `apps/server` 管理；场景、FS62 实体零件库、STL 零件及展具模型由管理后台维护并存入 S3，不复制到本目录。

## 目录结构

- **Node Bridge**：`fs62-render-bridge.mjs`（HTTP 服务，管理渲染队列、临时目录与短期任务状态）
- **启动与部署**：`start-fs62-blender-bridge.cmd`（主启动脚本）、`start-fs62-renderer.cmd`（兼容转发入口）、`install-fs62-renderer-task.ps1`（Windows 计划任务注册脚本）
- **Blender 渲染脚本**：`render_layout_server.py` → `render_layout.py`（依赖 `layout_model.py`、`fixture_catalog.py`，`structureOnly` 模式依赖 `layout_bom.py`）

## 本机环境

- Node.js 24 或更高版本。
- Blender 可执行文件必须在运行 bridge 的 Windows 主机可访问；渲染资源由平台任务下载或经 S3 短期签名 URL 提供。

可通过 `BLENDER_EXE` 指定 Blender 可执行文件；启动脚本默认使用 `D:\Programs\blender\blender.exe`，该路径不存在时回退到 PATH 中的 `blender`。

## 启动

启动 `start-fs62-blender-bridge.cmd`。bridge 默认监听 `0.0.0.0:5033`，只接受 bearer token 认证。令牌保存在仓库根目录 `.local/fs62-bridge-token`，不会提交到 Git；Compose 中的 Worker 默认通过 `host.docker.internal:5033` 调用该 bridge。计划任务安装入口为 `install-fs62-renderer-task.ps1`。

bridge 仅负责 Blender 子进程、临时输入/产物和短期任务状态；任务持久化、队列、用户权限、S3 上传及结果查询仍由 `apps/server` 负责。`render_layout_server.py` 与 `render_layout.py` 由 Blender 内置 Python 执行，不需要为渲染安装普通 Python 服务依赖。首次使用前需在管理端「AI 工作台 → FS62 渲染资源」上传默认场景、FS62 实体零件库和渲染会用到的 STL 文件。
