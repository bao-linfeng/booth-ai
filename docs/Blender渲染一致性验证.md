# Blender 直连与 Bridge 渲染一致性验证

## 复现方法

在本地已有 Node.js 24、`apps/server` 依赖、开发数据库、Silo 及后台配置的 FS62 渲染资源时，进入 `apps/server` 执行以下命令。Blender 可以通过 `PATH` 或环境变量 `BLENDER_EXE` 指定。工具只连接本机开发服务，使用根目录 `.env` 中的开发凭据，以只读连接读取资源目录，不创建业务任务、不上传结果。

```powershell
node --import tsx ../fs62-renderer/tests/run_render_comparison.mjs R01 R02 R03 R04 R05 R06 R07 R08
node --test ../fs62-renderer/tests/compare.test.mjs
```

[运行工具](../apps/fs62-renderer/tests/run_render_comparison.mjs) 可按编号选择任意子集，默认运行 R07 和 R01。每次运行在本机回环地址启动独立的临时 Bridge，无需修改开发服务。工具依次调用同一个 FS62 Provider 的直连和 Bridge 分支。两者使用相同的合成布局、默认规则、相机脚本、Blender 可执行文件和本次样例内冻结的资源内容。R05 取按 ID 排序的前两个符合尺寸限制、已启用且有 Blend 文件的展具。跨次复测应核对布局、规则和资源摘要，尤其注意展具目录变动。

输出目录为启动时打印的 `fs62-samples-*`，位于系统临时目录。按需将其复制到受控测试存储，避免系统清理时丢失。每个样例目录包含 `direct/`、`bridge/` 两套产物及 `summary.json`、`comparison.json`。R08 仅有报告。生成失败会在 `summary.json` 记录分支和错误类别，差异或异常使进程以非零状态退出。可用 `node ../fs62-renderer/tests/compare.mjs <样例目录>` 对已有文件重新比对。

## 对比口径

- [对比工具](../apps/fs62-renderer/tests/compare.mjs) 解析 GLB 头、JSON 和二进制段，核对网格顶点、材质引用及纹理解码。比较去掉生成器标识后的 JSON 与各缓冲区视图的 SHA-256，覆盖模型变换、几何、材质和贴图。另存文件级 SHA-256，供排查元数据差异。
- 分别解码正、左、右视图。常规尺寸为 1280×840、1280×840、1200×1200，带画面时为 1600×1050、1600×1050、1500×1500。对每幅图以 8 位 RGB 通道计算绝对误差，本机回归暂取均值 ≤ 1 且最大值 ≤ 32。更换硬件或渲染版本后需重新校准并人工复核。
- R04 使用蓝底、不对称橙色三角形，要求 GLB 内嵌可解码图像。R08 在 Provider 的资源查询处注入空结果，两条分支均应返回 `FS62_RENDERER_ASSETS_MISSING`，不启动 Blender。
- 本工具只验证 Provider 到 Blender 的两条调用路径。耗时含资源准备、进程启动、产物回传及复制，先执行的分支承担首次资源读取成本，单次测量不可用于确定部署性能或并发上限。

## 2026-12-27 本机验证

Windows，Blender 5.2.4 LTS Release Candidate，Cycles，常规 36 采样、带画面 48 采样。各组使用固定资源快照，R01、R04 已在传输层调整后复测。R04 正视图经人工检查，三角形方向与源图一致，跨墙缝连续。

| 用例 | 样例 | 直连秒数 | Bridge 秒数 | 结果 |
|---|---|---:|---:|---|
| R01 | 3×3 m 背墙 | 42.096 | 39.501 | 一致 |
| R02 | 6×3 m 背墙 | 37.315 | 40.979 | 一致 |
| R03 | 两面墙体 | 40.412 | 40.958 | 一致 |
| R04 | 自定义画面 | 68.799 | 71.328 | 一致，嵌入 1 张纹理 |
| R05 | 两个展具 | 52.660 | 42.630 | 一致 |
| R06 | 三拱及厚墙 | 48.275 | 53.281 | 一致 |
| R07 | 纯结构 | 10.587 | 6.309 | 一致，仅结构 GLB |
| R08 | 缺失资源 | — | — | 双方均在渲染前拒绝 |

本机样例和完整差异报告保存在仓库下的 `.local/render-verification/phase-5.2-20261227/`，由 Git 忽略。

## 文件核验

本次七组 GLB 的两份文件 SHA-256 均相同。六组完整模型共 18 对 PNG，解码后的 RGB 通道均值和最大绝对误差均为 0。表内摘录文件摘要前 16 位，完整摘要由每次运行的报告保存。

| 用例 | 节点 / 网格 / 材质 / 贴图 | GLB 摘要前缀 |
|---|---|---|
| R01 | 12 / 5 / 4 / 0 | `52caba97f2c0c4bc` |
| R02 | 24 / 5 / 4 / 0 | `0f73d861e9319d03` |
| R03 | 19 / 7 / 4 / 0 | `6a1cbc3ce6ca2533` |
| R04 | 14 / 7 / 5 / 1 | `75f59fa71d1e10f6` |
| R05 | 51 / 32 / 11 / 1 | `1eaab78982bfae64` |
| R06 | 128 / 51 / 5 / 0 | `fa50c56a8b185f9c` |
| R07 | 10 / 3 / 3 / 0 | `a64d5455a0a308e0` |

## Phase 5.3 自动补图对照（2026-12-27）

使用 Blender 5.2.4 LTS Release Candidate 和本地资源。进入 apps/server 后执行下列命令。每次启动临时 Bridge，无需提交业务任务。

```powershell
node --import tsx ../fs62-renderer/tests/run_render_comparison.mjs R09 R10
```

| 用例 | 直连耗时（秒） | Bridge 耗时（秒） | 验证结果 |
|---|---:|---:|---|
| R09 带贴图背墙 | 80.328 | 90.231 | 三组效果图像素一致，蒙版和底稿逐字节一致 |
| R10 双墙与两套展具 | 44.586 | 44.729 | 三组效果图像素一致，蒙版和底稿逐字节一致 |

两组样例均经过 Worker 的渲染清单校验。R10 正面、左侧和右侧蒙版覆盖率分别约 27.84%、27.53%、17.51%。抽查可见墙面和展具遮挡，未标记的展具保持受保护。进入 apps/fs62-renderer 执行以下命令可独立验证遮挡、展具标记、空蒙版和 Bridge 文件传输。

```powershell
blender -b --factory-startup --python-exit-code 1 --python tests/check_visible_mask.py
node --test tests/bridge.test.mjs tests/compare.test.mjs
```

以上耗时为单次本机记录，包含资源准备和输出校验。未测生产并发、峰值显存及其他 Blender 版本。正交图上的尺寸供人工核对，正式报馆资料需按项目要求复核。
