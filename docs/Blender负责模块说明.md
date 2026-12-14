# Blender 负责模块说明

本文梳理当前平台中由 Blender 负责的各项功能模块。

## 0. Blender 与非 Blender 的边界

对照 FS62-Demo-Handoff 项目，真正以 Blender 进程运行（`import bpy`）的脚本只有 3 个：

| 脚本 | 负责章节 |
|------|------|
| `render_layout.py` | 第 1–5 章 |
| `render_booth.py` | 第 6–7 章 |
| `render_fixture_thumbnails.py` | 第 8 章 |

以下能力容易误认为属于 Blender，实际在 Blender 之外执行：

- **画面稿生成管道**：`layout_art.py`（`/api/artwork`、`/api/artwork-background` 路由），PIL 排版 + 生图 API 出背景图；Blender 只把产出的 PNG 作为纹理贴进场景（`preview_faces` / `artwork` 配置项）。
- **平面布局推导与顶部结构拟合**：`layout_inferred.py`、`layout_overhead.py` 等纯 Python 推理/几何计算，结果交给 `render_layout.py` 渲染。
- **BOM 计算**：`layout_bom.py` 为纯 Python，仅在结构模式下被 Blender 进程内 import 用来写 `bom.json`。
- **展具目录**：`fixture_catalog.py` 只读 `03_Blender产品库` 下各 `.blend` 的 JSON 元数据，不启动 Blender。

---

## 1. 根据平面布局生成三维展台

这是当前平台主要使用的 Blender 功能。

**入口：**

- `apps/client/src/pages/FS62Workbench.vue`
- `apps/server/src/modules/booth-design/model-jobs.ts`
- `tools/fs62-studio/FS62-Web-Demo/render_layout.py`

用户在前端调整或确认以下参数：

- 展位宽度、深度和限高
- 墙体
- 门体
- 立柱
- 拱形结构
- 展具
- 画面稿
- 墙面材质及画面设置

服务端将这些数据转换成 Blender 脚本需要的 `config.json`，然后运行：

```
render_layout_server.py
  └── render_layout.py
```

Blender 会依次执行：

1. 清空场景
2. 根据布局创建实体墙体
3. 装配 FS62 标准框架
4. 添加墙体连接件、螺丝和立柱配件
5. 添加门体和拱形结构
6. 加载展具模型
7. 加载画面稿纹理
8. 添加地台、灯光、摄影机和棚拍背景
9. 按布局自动计算摄影机位置和取景范围

> 因此它不是简单地把平面图"挤出"成模型，而是依据 FS62 的实体零件、料号和安装规则生成展台结构。

---

## 2. 生成三视角效果图

`render_layout.py` 使用 Cycles 渲染三张图片：

| 文件 | 视角 | 用途 |
|------|------|------|
| `front.png` | 正面平视 | 正面效果图 |
| `left.png` | 左前方低机位 | 侧面效果图 |
| `right.png` | 右侧鸟瞰 | 俯视效果图 |

渲染分辨率根据是否有画面稿自动调整：

- 普通预览：约 1280×840、1200×1200
- 带画面稿：约 1600×1050、1500×1500

GPU 加速优先级依次为：NVIDIA OptiX → CUDA → AMD HIP → Intel ONEAPI，均不可用时回退至 CPU 渲染。

---

## 3. 生成可交互查看的 GLB 模型

普通平面布局渲染会导出 `model.glb`，包含：

- 墙体框架
- 连接件
- 画面
- 地台
- 展具
- 画面面位标记等元数据

前端通过 `Fs62ModelViewer.vue` 加载 GLB，提供交互式三维查看。

任务成功后，以下文件会上传至 S3 并返回 presigned URL 给前端：

```
model.glb
front.png
left.png
right.png
```

---

## 4. 生成框架结构模型

在本机工作台的结构检查流程中，`/api/structure` 会触发结构模型生成。对应脚本仍为 `render_layout.py`，但传入：

```json
{ "structure": true }
```

结构模式下 Blender 会：

- 生成墙体框架、立柱、连接件和紧固件
- **不**生成普通展具
- **不**生成墙面画面
- **不**进行普通三视角效果图渲染
- 导出结构模型：`structure.glb`

---

## 5. 同时生成结构 BOM 数据

结构模式还会生成 `bom.json`，根据 Blender 场景中实际生成的对象料号统计材料数量，再交给 `layout_bom.py` 生成清单数据。

BOM 与以下实际生成对象直接关联：

- 型材
- 框架
- 螺丝
- 连接件
- 立柱配件

> **注意：** 目前平台主流程中的 FS62 BOM 主要由 Node.js 的 `apps/server/src/modules/booth-design/bom.ts` 计算；Blender 生成的 `bom.json` 主要属于本机工作台的结构检查流程。

---

## 6. 预设 6×3 米展台效果图

`render_booth.py` 用于另一条较早的预设展台渲染流程，基于默认的 `FS62_耳机展台_3x6m.blend`。

**可调参数：**

- 展位宽度和深度
- 左右侧翼
- 后墙片数
- 试听位数量
- 风格
- 地毯颜色
- 品牌名称
- 外侧画面开关

Blender 会修改场景中的地台比例、后墙框架、侧翼、展具位置、品牌文字、墙面颜色、灯光和摄影机，最终生成：

```
front.png
left.png
right.png
```

> 这条路径主要服务于旧的本机 FS62 工作台预设模式。

---

## 7. 在 Blender 内直接生成画面元素

在 `render_booth.py` 中，Blender 会直接生成一些简单的三维/平面画面元素（Curve、Font 和 Material 对象，不依赖外部图片）：

- 品牌文字
- 标题文字
- 频率环形图案
- 波形线条
- 墙面颜色
- 画面材质
- 单面翼板背面材质

---

## 8. 生成展具缩略图

`render_fixture_thumbnails.py` 用于从展具模型库批量生成缩略图。

流程：

1. 加载展具模型
2. 创建简单地面、背景、灯光和摄影机
3. 渲染展具
4. 输出缩略图
