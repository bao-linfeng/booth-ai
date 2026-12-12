# FS62 Studio 本机工作台

这是平台 FS62 概念图交接使用的本机 Python/Blender 工作台。浏览器从参展商端选择概念图后，会打开 `http://127.0.0.1:8768/`，工作台通过一次性票据读取图片、展台尺寸和限高，然后进入平面编辑器。

## 已迁移内容

- `FS62-Web-Demo/`：工作台网页、Python 服务、渲染脚本、Three.js vendor 和示例图片。
- `05_测试验收/FS62_耳机展台_3x6m/`：默认 FS62 Blender 场景及其示例输出。
- `start-fs62-studio.cmd`：启动本机服务并打开工作台。
- `install-fs62-studio-task.ps1`：可选的 Windows 登录启动与故障恢复任务安装脚本。

桌面上的 `FS62-Demo-Handoff` 原目录保留不动，仓库副本现在是运行用副本。

## 本机环境

- Blender 5.2 已检测到：`C:\Program Files\Blender Foundation\Blender 5.2\blender.exe`
- Python 3.9+；图片处理依赖见 `requirements.txt`。

服务端会自动探测 Blender，也支持通过 `BLENDER_EXE` 指定其它路径。启动脚本已优先配置当前机器的 Blender 5.2 路径。

## 启动

双击 `start-fs62-studio.cmd`。工作台默认监听 `127.0.0.1:8768`。

首次使用前，如当前 Python 环境尚未安装依赖，在本目录执行：

```powershell
python -m pip install -r requirements.txt
```

需要随 Windows 登录自动启动时，以当前用户执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\install-fs62-studio-task.ps1
```
