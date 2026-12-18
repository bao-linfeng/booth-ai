# AI 工作台全链路方案集成规划

> 本文梳理现有展台 AI 生成业务（概念图 → 平面布局 → 画面稿 → 框架图 → 效果图 / 3D 模型 → 方案清单）与平台核心方案体系（管理后台「方案列表」及下游询价项目链路）的现状断点与统一集成方案。

---

## 一、 现状梳理：为什么目前是“各自独立”的？

### 1. 现有端到端链路与断层点

```mermaid
flowchart LR
  subgraph C["前端：各自独立的页面与本地缓存"]
    A["AIWorkbench<br/>(/ai-workbench)"] --> B["FS62Studio<br/>(/ai-workbench/fs62)"]
    B -->|"1. 概念图任务<br/>booth_concept_jobs"| B1["选定概念图 assetId"]
    B1 -->|"2. 平面识图 infer-plan<br/>❌ 服务端不落库"| S1["sessionStorage<br/>fs62.generated-plan.v1"]
    S1 --> L["FS62Layout<br/>(view=layout)<br/>draftKey: fs62.layout.draft.v1"]
    L -->|"sessionStorage<br/>fs62.layout-handoff.v1"| W["FS62Workbench<br/>(view=visual/orbit/art/framework/bom)<br/>draftKey: fs62.workbench.draft.v1"]
    B -->|"AI 四向背景<br/>canvas_artwork_jobs<br/>❌ 未绑定任何方案"| W
  end

  subgraph DB["后端：相互隔离的表体系"]
    D1[("booth_concept_jobs")]
    D2[("fs62_bom_designs<br/>(仅 id, user_id)")]
    D3[("fs62_bom_versions")]
    D4[("fs62_model_jobs<br/>(framework / model+效果图)")]
    D5[("canvas_artwork_jobs")]
    D6[("schemes<br/>(管理后台方案列表)")]
    D7[("scheme_assets / asset_versions")]
    D8[("scheme_boms")]
  end

  L -.->|"本地随机 designId #1"| D2
  W -.->|"本地随机 designId #2 ❌"| D2
  D2 --> D3
  D2 --> D4
  D6 --> D7
  D6 --> D8
```

通过核对客户端、服务端与管理后台源码，可以定位到 **6 个核心割裂点**：

1. **平面布局生成没有服务端方案起点**：[service.ts](../apps/server/src/modules/booth-design/service.ts#L36-L130) 的 `inferBoothPlan` 仅通过 SSE 流式返回一次性的 `BoothPlanResult` JSON，**没有任何落库动作**；前端 [FS62Studio.vue](../apps/client/src/pages/FS62Studio.vue#L512-L539) 将结果直接写入 `sessionStorage['fs62.generated-plan.v1']`，刷新或换设备即丢失，也无法追溯它是由哪个 `booth_concept_jobs` 转化而来。
2. **两个工作台页面使用两套草稿与两个 `designId`（隐性分裂）**：
   - [FS62Layout.vue](../apps/client/src/pages/FS62Layout.vue#L72-L81) 使用 `localStorage['fs62.layout.draft.v1']`，其传入 [fs62-bom.ts](../apps/client/src/services/api/fs62-bom.ts#L57-L64) 中 `fs62BomDesignId` 的 scope 为 `fs62.layout.draft.v1.<draftId>`；
   - [FS62Workbench.vue](../apps/client/src/pages/FS62Workbench.vue#L109-L112) 使用 `localStorage['fs62.workbench.draft.v1']`，传入的 scope 为 `fs62.workbench.draft.v1`；
   - 两页只在切换路由时通过一次性 `sessionStorage['fs62.layout-handoff.v1']` 传递画布数据，导致**同一套设计在平面/清单与 3D/效果图后端表 `fs62_bom_designs` 里经常分裂成两个不同的 `designId`**。
3. **AI 画面生成未真正闭环进画稿与方案**：
   - `canvas_artwork_jobs`（[102_canvas_artwork_jobs.sql](../apps/server/migrations/102_canvas_artwork_jobs.sql#L1-L26)）只挂在 `user_id` 下，没有关联任何方案；
   - 在 [FS62Workbench.vue](../apps/client/src/pages/FS62Workbench.vue#L253-L284) 中触发 `generateCanvasArtwork` 后，轮询成功仅展示文本提示 `✓ 整套画面已生成`，`drawArtwork()`（同文件 L548-L613）并未消费 `canvasActiveJob` 生成的四向底图；且 `canvasActiveJob`、品牌 Logo、商品图仅存浏览器内存或 `localStorage`。
4. **渲染/模型/清单各自挂在简化代理表下，且存在历史冗余**：
   - `fs62_bom_designs` 只有 `id` 和 `user_id` 两列（[102_fs62_bom_versions.sql](../apps/server/migrations/102_fs62_bom_versions.sql#L1-L4)）；
   - 框架图（`structureOnly: true`）和完整 3D 模型 + 3 视角效果图（`structureOnly: false`）都存进 `fs62_model_jobs`（[109_fs62_model_jobs.sql](../apps/server/migrations/109_fs62_model_jobs.sql#L1-L16)、[114_fs62_structure_model_jobs.sql](../apps/server/migrations/114_fs62_structure_model_jobs.sql#L1-L10)）；
   - 历史表 `fs62_renderings`（[108_fs62_renderings.sql](../apps/server/migrations/108_fs62_renderings.sql#L1-L14)）目前已不被前端主动调用。
5. **与平台核心 `schemes`（管理后台方案列表）完全是两套世界**：

| 维度 | 平台标准方案（管理后台「方案列表」） | 现有 AI 工作台方案（FS62） |
|---|---|---|
| 主实体表 | `schemes`（[003_schemes.sql](../apps/server/migrations/003_schemes.sql)） | `fs62_bom_designs`（无名称、尺寸、状态、来源） |
| 归属与可见性 | 管理员创建，公开匹配（`publish_status`） | 前端绑定 `user_id`，用户自己可见 |
| 3D / 框架资产 | `scheme_assets`（`type = 'model'`，目前后台上传 `.skp`） | `fs62_model_jobs.model_key`（`.glb`，含 `structure_only` 与完整模型） |
| 效果图 / 画面 | `scheme_assets`（`rendering`×3、`mask`×3、`drawing`、`artwork`） | `fs62_model_jobs.preview_keys`（3 张 PNG）、`canvas_artwork_jobs`、前端 Canvas |
| 方案清单 | `scheme_boms` + `scheme_bom_items`（Excel 导入核验，含单价/ERP码） | `fs62_bom_versions`（按 `fs62_bom_rules` 从 `layout` JSON 实时算量） |
| 后台视图 | [方案列表](../apps/admin/apps/web-antd/src/views/scheme/list/index.vue)、[方案详情](../apps/admin/apps/web-antd/src/views/scheme/detail/index.vue) | 拆散在 [概念方案](../apps/admin/apps/web-antd/src/views/booth-concept-jobs/index.vue)、[FS62 方案清单](../apps/admin/apps/web-antd/src/views/fs62-bom/index.vue)、[三维模型任务](../apps/admin/apps/web-antd/src/views/fs62-model-jobs/index.vue) |
| 下游成交链路 | 方案详情 → 换主题/画稿 → `/schemes/:code/quote` 写入 `projects` | **无法进入报价/项目池** |

6. **AI 工作台入口未串联**：[AIWorkbench.vue](../apps/client/src/pages/AIWorkbench.vue#L8-L39) 上仍标明“独立设计模块 · 与现有商品方案分开保存”，其中“品牌视觉与画面”也只跳去 `/ai-selection`。

---

## 二、 目标定位：以 `schemes` 为统一方案聚合根的全链路架构

按照业务定位：**“从生成概念图开始，到生成平面布局作为方案起点，后续框架图、画面稿、效果图、3D 模型、方案清单均属于该方案资源，且与管理后台「方案列表」是同一个方案实体”**，统一后的数据与业务模型如下：

```mermaid
flowchart TB
  C["0. 前置创意阶段（方案孵化前）<br/>booth_concept_jobs（生成 3 张概念图）<br/>或 用户上传参考图 / 选择模板创建"]
  C -->|"确定方向，生成平面布局 / 空白建案<br/>★ 方案生成起点 ★"| S["1. 统一方案主表 schemes<br/>origin='ai_workbench' | 'catalog'<br/>visibility='private' | 'public'<br/>owner_user_id / source_concept_job_id"]

  S --> L["2. 平面布局版本<br/>layout（结构 JSON）+ 选品/尺寸同步"]
  S --> A1["3. 画面资源<br/>canvas_artwork_jobs（绑定 scheme_id）<br/>+ scheme_assets(type='artwork')"]
  S --> A2["4. 框架图资源<br/>fs62_model_jobs(structure_only=true)<br/>产出写入 scheme_assets(type='framework' / model)"]
  S --> A3["5. 效果图 & 3D 模型资源<br/>fs62_model_jobs(structure_only=false)<br/>产出写入 scheme_assets(type='rendering'×3, type='model')"]
  S --> B1["6. 方案清单<br/>fs62_bom_versions（参数化算量）<br/>同步/可转 scheme_boms + asset(type='checklist')"]

  S -->|"用户端：我的方案 / AI工作台继续编辑 / 发起询价"| P["projects（报价/项目管理）"]
  S -->|"管理端：方案列表统一查看<br/>支持审核、补全蒙版/报馆图后转为公开方案发布进 AI 选型"| PUB["AI 选型公共候选池"]
```

---

## 三、 集成改造方案（分 5 个层面）

### 层面 1：数据模型收敛（让 AI 方案与后台方案列表成为“同一个东西”）

核心原则：**废除把 `fs62_bom_designs` 作为伪方案主表的做法，全部收敛到 `schemes` + `scheme_assets` + `asset_versions` 体系中**。同时通过 `source` / `visibility` 隔离“用户私有草稿”与“平台公开基线方案”，避免破坏现有的 `AI 选型` 公开池与 `readiness` 发布校验。

1. **扩展 `schemes` 表（新增迁移）**
   - `origin`：`text NOT NULL DEFAULT 'catalog' CHECK (origin IN ('catalog', 'ai_workbench'))`（区分后台录入的标准库方案 vs AI 工作台生成方案）。
   - `visibility`：`text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private'))`（后台录入默认 `public`；AI 工作台创建的方案默认 `private`）。
   - `owner_user_id`：`uuid REFERENCES users(id) ON DELETE SET NULL`（AI 方案归属参展商用户；与 `visibility='private'` 配合校验）。
   - `source_concept_job_id` / `source_concept_asset_id`：可空外键，指向 `booth_concept_jobs(id)` 与 `booth_concept_assets(id)`，记录该方案是从哪次概念图孵化而来（支持一个概念图多次演化出多个方案）。
   - `current_layout`（`jsonb`）与 `layout_revision`（`integer`）：保存方案最新可编辑的 FS62 平面布局（含 `width`/`depth`/`height`/墙体/立柱/门/展具/顶部拱形 `arches`/画稿配置 `artConfig` & `faceArtwork`），彻底摆脱浏览器 `localStorage`/`sessionStorage` 作为主数据源的问题。
   - **编码生成规则**：AI 工作台创建方案时由服务端自动生成唯一 `code`（例如 `AI-YYYYMMDD-XXXX` 或 `FS62-xxxxxx`），用户可修改 `name`（默认“未命名展台方案”或根据概念描述/模板命名），并同步写入 `length_mm`、`width_mm`、`height_mm`、`area_sqm`、`product_system_id`（关联字典 `FS62`）。

2. **统一方案资源归属：`scheme_assets` + `asset_versions`（参照并扩展 [050_asset_scope.sql](../apps/server/migrations/050_asset_scope.sql)）**
   - 当前 `scheme_assets.type` 允许：`'model' | 'checklist' | 'rendering' | 'mask' | 'drawing' | 'artwork'`；`source` 允许 `'scheme' | 'theme_generation' | 'artwork_generation'`。
   - 建议扩展：
     - `type` 增加 `'framework'`（专门标识 FS62 结构框架图 `.glb`，与完整展台 `'model'` 明确区分；或在 `metadata.modelKind = 'framework' | 'full'` 区分，单独加 `'framework'` 在后台资源清单和权限判断上更直观）。
     - `source` 增加 `'ai_workbench'`（允许 `visibility = 'private'` 且 `owner_user_id` 指向方案创建者，或者当方案转为公开基线方案时迁移为 `source = 'scheme'`、`visibility = 'public'`）。
     - **保持 `scheme_baseline_assets` 视图不变**（仅含 `source = 'scheme' AND visibility = 'public'`），这样现有标准方案的发布门禁 [readiness.ts](../apps/server/src/modules/schemes/readiness.ts) 和 AI 选型完全不受私有 AI 方案干扰。
   - **资源回写机制**：
     - 当 `fs62_model_jobs`（`structure_only = true`）成功产成 `structure.glb` → 自动写入/更新该方案下的 `scheme_assets(type='framework')` 新版 `asset_versions`；
     - 当 `fs62_model_jobs`（`structure_only = false`）成功产成 `model.glb` + `front.png`/`left.png`/`right.png` → 自动写入/更新该方案下的 `scheme_assets(type='model')`（`.glb`）和 3 条按 `sort_order = 1,2,3` 排列的 `scheme_assets(type='rendering')`；
     - 当 `canvas_artwork_jobs` 或单面画面保存时 → `canvas_artwork_jobs` 增加 `scheme_id` 外键，生成的四向背景底图及最终合成的各墙面画面稿写入 `scheme_assets(type='artwork')`；
     - 上述 `fs62_model_jobs` 与 `fs62_bom_versions` 表中现有的 `design_id` 列迁移/重绑定指向 `schemes.id`（并将已有 `fs62_bom_designs` 历史数据平滑迁移为 `origin='ai_workbench'` 的 `schemes` 记录），保留任务日志表 `fs62_model_jobs` 作为异步渲染任务追踪表，同时标记清理无用的 `fs62_renderings` 旧表。

3. **方案清单两套体系的统一（`fs62_bom_versions` 与 `scheme_boms`）**
   - `fs62_bom_versions` 是**结构算量清单**（依赖 `layout` 与 `fs62_bom_rules`，用于工作台实时算量、导出物料 Excel）；
   - `scheme_boms` 是**商务交付/核验清单**（含 `unit_price`、`total_price`、`erp_code`，用于 `projects` 报价快照）。
   - **集成策略**：
     - `fs62_bom_versions` 关联到 `scheme_id`（取代 `design_id`），每次用户在工作台点击「保存方案」时生成新的算量版本，并同步生成/更新一份 `.xlsx` 附件记录或状态标记至 `scheme_assets(type='checklist')`；
     - 当 AI 方案进入「申请报价」或管理员在后台点击「同步为标准清单」时，自动把最新 `fs62_bom_versions.bom.rows` 按 SKU 映射到 `scheme_boms` + `scheme_bom_items`（保留计算依据与 `fs62_bom_version_id`），打通报价和 ERP 物料核对。

---

### 层面 2：业务链路重构（以“平面布局”为起点，串联整条 AI 生产流水线）

将现有的 5 个割裂步骤重塑为一个连贯状态机（所有动作围绕同一个 `schemeCode` / `schemeId`）：

1. **Step 0 — 创意孵化（可选前置：`booth_concept_jobs`）**
   - 用户输入面积/限高/描述/可选参考图 → 生成 3 张概念图 → 选择其中 1 张（`selectConceptResult`）。
   - 此阶段**尚未生成正式方案**，属于创意探索任务（可从“我的概念任务”多次孵化不同平面方案）。
2. **Step 1 — 方案生成起点：创建/生成平面布局（`schemes` 诞生点）**
   - 触发入口有三条，但**终点统一在服务端创建一条 `schemes` 记录**：
     - **路径 A（概念图 → 平面）**：选中概念图后，调用新的创建型接口（如 `POST /api/v1/client/ai-schemes/from-plan` 或扩展 `infer-plan`），服务端在流式识别出 `BoothPlan` 并校验通过后，**直接持久化创建 `schemes`（`origin='ai_workbench', visibility='private'`）+ 初始 `current_layout` + 关联 `source_concept_job_id` & `source_concept_asset_id`（同时把用户上传的参考图作为方案参考/素材留档）**，返回 `schemeCode`；
     - **路径 B（参考图导入 → 平面）**：用户在“我有现成方案”上传 1~6 张参考图执行 `infer-plan`，识别成功后同样直接在服务端创建 `schemes` 并返回 `schemeCode`；
     - **路径 C（模板 / 空白新建 → 平面）**：在 AI 工作台“从标准模板/空白尺寸新建”时，立即调用 `POST /api/v1/client/ai-schemes` 落库 `schemes`，拿到真实的 `schemeCode`。
   - 前端拿到 `schemeCode` 后，直接跳转到统一工作台路由：`/ai-workbench/schemes/:code`（不再依赖 `sessionStorage` 传递 `BoothPlan`，刷新页面依然从服务端加载完整方案）。
3. **Step 2 — 平面布局调整与画稿设计（同页同一份权威草稿）**
   - 合并 [FS62Layout.vue](../apps/client/src/pages/FS62Layout.vue) 与 [FS62Workbench.vue](../apps/client/src/pages/FS62Workbench.vue) 的数据源：不再使用两套 `localStorage` key 和两套 `designId`，以服务端 `schemes.current_layout`（含平面实体 + `artConfig` + `faceArtwork`）为唯一真相，支持自动保存草稿或显式「保存版本」。
   - **修复 AI 画面断点**：在工作台内发起 `canvas-artwork-jobs` 时必传 `schemeCode`（作为 `scheme_id` 绑定）；生成完成后，将四向底图与墙面朝向（`rear-wall` ↔ `back`、`left-wall` ↔ `left` 等）自动绑定进 `faceArtwork` 并渲染到 `<canvas>`，同时把四向底图及合成后的各墙面画面写入 `scheme_assets(type='artwork')`。
   - **复用平台现有“品牌视觉”入口**：在 [AIWorkbench.vue](../apps/client/src/pages/AIWorkbench.vue) 的工作空间卡片中，补齐「我的 AI 方案」列表入口，让“品牌视觉与画面”既能服务平台选型方案，也能在 AI 方案工作台内直接使用。
4. **Step 3 — 框架图（结构检查）**
   - 在方案工作台的「框架图」视图，调用 `fs62_model_jobs`（`structure_only = true, scheme_id = scheme.id`）。
   - `sourceHash` 基于方案当前结构实体计算；Worker 渲染出 `structure.glb` 后，同步挂载到该方案的 `scheme_assets(type='framework')` 下，并关联 `fs62_model_jobs.asset_version_id`。
5. **Step 4 — 效果图 & 3D 模型**
   - 在工作台确认墙体/展具/画面后点击「生成效果图与 3D 模型」，提交 `fs62_model_jobs`（`structure_only = false, scheme_id = scheme.id`）。
   - Worker 生成 `model.glb` 与 `front.png` / `left.png` / `right.png` 后，除更新任务状态外，同步将 `model.glb` 写入 `scheme_assets(type='model')`、将三视角图写入 `scheme_assets(type='rendering', sort_order=1..3)`。
   - **效果**：方案一旦渲染成功，在客户工作台、客户「我的方案」详情、管理后台「方案详情」的「效果图 / 3D 模型」栏立即看到同一组资产，无需二次上传。
6. **Step 5 — 方案清单与保存/下游询价**
   - 在工作台「方案清单」视图实时算量（`previewFs62Bom`），保存时写入 `fs62_bom_versions(scheme_id)` 并关联更新方案清单资产（`checklist`）；
   - **打通询价（`projects`）**：由于它已经是 `schemes` 表中的一条真实方案（带有 `code`、维度、效果图、3D 模型、结构清单），可以在 AI 工作台增加**「提交询价 / 人工深化」**按钮，直接走扩展后的 `/schemes/:code/quote`（支持用户私有 `origin = 'ai_workbench'` 方案在校验 `owner_user_id === currentUserId` 后创建 `projects`，将 `current_layout`、`fs62_bom_versions`、`rendering`/`model`/`framework`/`artwork` 快照进 `projects.scheme_snapshot` & `materials_snapshot`）。

---

### 层面 3：服务端模块边界与架构合规（适配 `module-boundaries.test.ts`）

从 [module-boundaries.test.ts](../apps/server/tests/architecture/module-boundaries.test.ts#L78-L165) 可以看到严格的 AST 静态检查规则：
- `schemes` 目前只依赖 `dictionaries`；
- `assets` 依赖 `media`、`schemes`；
- `booth-design` 依赖 `credits`、`fixture-models`、`fs62-renderer-assets`、`generation`、`prompts`；
- 表写入归属检查：`fs62_model_jobs` 只能由 `modules/booth-design/model-jobs.ts` 写，`booth_concept_*` 只能由 `modules/booth-design/` 等写；
- **关键约束：`dependsOn` 必须无环，且不能从 `http/` 直接执行 SQL**。

因此推荐的模块依赖设计（零循环、最小改动）：

1. **保持 `schemes` 与 `assets` 为基础领域模块**（`schemes` 不反向依赖 `booth-design`）：
   - 在 `schemes` 的 `exposes` 中暴露 AI 方案创建/更新布局的基础写入能力（如 `ai-schemes.ts`）；
   - 在 `assets` 的 `exposes` 中暴露服务端内部资产注册能力（如 `registerGeneratedAsset`），用于在 Worker 完成渲染/算量后写入 `scheme_assets`（`source = 'ai_workbench'`）与 `asset_versions`。
2. **新增或由上层编排模块协调跨模块流程**（参考现有的 `client-sign-in`、`prompt-preview` 模式，见 [apps/server/AGENTS.md](../apps/server/AGENTS.md#L113)）：
   - 可新增上层编排模块 `ai-scheme-workflow`（或在 `booth-design` 中声明依赖 `schemes`、`assets`、`media`、`dictionaries`，只要确保 `schemes` 和 `assets` 不依赖 `booth-design`，依赖图就是严格 DAG 无环的）。
   - 该编排层负责：
     - `inferBoothPlan` 完成后在同一事务内调用 `schemes` 创建 AI 方案；
     - `processFs62ModelJob` 完成后调用 `assets` 将 `.glb`（框架图/3D模型）和 3 张效果图注册为方案资产；
     - `saveFs62Bom` 保存后同步更新 `schemes` 的摘要信息或触发清单资产同步；
     - 管理员在后台将 AI 方案「转为标准基线方案（Promote to Catalog）」时，在事务内校验/补全信息并将 `origin`/`visibility` 及对应资产 `source` 切换或复制为 `public`。
3. **新增权限码提醒**：按 [apps/server/AGENTS.md](../apps/server/AGENTS.md#L215) 规则，如果管理端新增「AI 方案审核/转正/重算」接口权限码，必须同步追加迁移把新权限码授给 `ROLE_ADMIN`，否则 `admin-roles-integration.test.ts` 会失败。

---

### 层面 4：客户端前端（`apps/client`）路由与页面整合

1. **统一路由结构**（建议保留 `/ai-workbench/fs62` 作为引导/创建入口，但编辑态统一带上方案标识）：
   - `/ai-workbench`（[AIWorkbench.vue](../apps/client/src/pages/AIWorkbench.vue)）：展示「我的 AI 方案列表（最近设计）」+「新建 AI 方案（从概念图 / 从参考图 / 从标准模板）」+「AI 选方案」。
   - `/ai-workbench/fs62`（[FS62Studio.vue](../apps/client/src/pages/FS62Studio.vue)）：定位为**方案创建引导页 + 概念探索记录**。其中「导入参考图并生成平面」与「选中概念图生成平面」不再把结果塞进 `sessionStorage`，而是请求落库建案接口拿到 `schemeCode` 后，跳转 `/ai-workbench/schemes/:code?tab=plan`。
   - `/ai-workbench/schemes/:code`（整合 [FS62Layout.vue](../apps/client/src/pages/FS62Layout.vue) 与 [FS62Workbench.vue](../apps/client/src/pages/FS62Workbench.vue) 的双壳层）：
     - 统一围绕路由参数 `:code` 加载同一份服务端 `scheme` 及其 `current_layout`、资产列表、最新模型任务、最新 BOM 版本；
     - 6 个步骤 Tab 共享同一套内存状态与服务端 `schemeId`（不再有 `FS62_LAYOUT_DRAFT` vs `workbench.draft` 两套 key 分裂）：
       1. `plan`（平面布局：起点，支持调整墙体/展具/门/顶部拱形，支持「保存布局」）
       2. `art`（画面稿：内置模板 + 已落库关联的 `canvas_artwork_jobs` 四向 AI 底图 + 品牌排版 + 单面微调，修复 `drawArtwork` 真正消费 AI 底图）
       3. `framework`（框架图：基于 `plan` 结构实时触发/复用 `structure_only=true` 的 `fs62_model_jobs`，产成并关联 `framework` 资产）
       4. `visual`（效果图：渲染三视角图，产成并关联 3 张 `rendering` 资产）
       5. `orbit`（360° 模型：在线预览并下载 `model` `.glb` 资产）
       6. `bom`（方案清单：实时计算、保存版本至服务端、导出 `.xlsx`，并提供「发起询价/申请报价」跳转 `/schemes/:code/quote`）

---

### 层面 5：管理后台（`apps/admin`）方案列表与详情融合

目前管理员需要分别去「方案管理 → 方案列表」和「AI 工作台 → 概念方案 / FS62 方案清单 / 三维模型任务」几个分散页面拼凑信息。集成后：

1. **方案列表统一入口（[方案列表](../apps/admin/apps/web-antd/src/views/scheme/list/index.vue) & [options.ts](../apps/admin/apps/web-antd/src/views/scheme/list/options.ts)）**
   - 列表中增加「**方案来源**（标准方案库 / AI 工作台）」「**可见性**（公开 / 私有）」「**创建用户**」字段与筛选项；
   - 默认列表或 Tab 可快速切换「全部方案 / 平台标准方案 / 用户 AI 生成方案」；
   - 列表页「资产清单」列顺带显示 AI 方案的资源状态（概念溯源、平面布局、框架图、效果图、3D 模型、FS62 清单）。
2. **方案详情页成为全链路资源聚合页（[方案详情](../apps/admin/apps/web-antd/src/views/scheme/detail/index.vue)）**
   - 在现有「基础信息 / 资产汇总 / 简化清单 / 就绪状态」页签基础上，对 `origin = 'ai_workbench'` 的方案展示完整的 AI 链路视图：
     - **来源溯源**：展示关联的 `booth_concept_jobs` 输入参数与选中的概念图、参考图；
     - **平面布局 & 框架图**：直接内嵌只读平面 SVG/Canvas 预览，以及 `Fs62ModelViewer`（复用 [Fs62ModelViewer.vue](../apps/admin/apps/web-antd/src/views/fs62-model-jobs/components/Fs62ModelViewer.vue)）预览框架图 `framework.glb` 和完整 `model.glb`；
     - **效果图 & 画面稿**：直接读取统一挂在 `scheme_assets` 下的 3 视角效果图与画面素材；
     - **方案清单**：同时展示 `fs62_bom_versions` 历史版本切换/Excel 下载，以及（若已转换或补充报价）`scheme_boms` 商务清单。
   - **运营转化能力（AI 方案 → 公共商品方案）**：在详情页为管理员提供「**复制/转为标准库方案**」操作，保留现有 `readiness`（3 张效果图配 3 张蒙版 + 报馆图 + 字典标签 + 整体审核）作为公开上架 AI 选型池的品质门禁，做到“用户私有随心生成，平台公开严格把关”。
3. **保留任务级菜单作为运维监控视角**
   - 原「AI 工作台」下的 [概念方案](../apps/admin/apps/web-antd/src/views/booth-concept-jobs/index.vue)、[三维模型任务](../apps/admin/apps/web-antd/src/views/fs62-model-jobs/index.vue)、[FS62 方案清单](../apps/admin/apps/web-antd/src/views/fs62-bom/index.vue) 可保留为后台任务排队/失败排查/版本审计入口，并在列表里增加「**所属方案（`schemeCode`）**」超链接，一键跳转到 `/scheme/detail/:code`。

---

## 四、 建议实施顺序（低风险演进路径）

为避免一次性大改影响线上已有标准方案与选型业务，建议按以下 4 个阶段推进：

1. **阶段 1（数据层打通与历史对齐）**：
   - 新增 DB 迁移扩展 `schemes`（`origin`、`visibility`、`owner_user_id`、`source_concept_*`、`current_layout`）、扩展 `scheme_assets`（`framework` 类型、`ai_workbench` 来源）以及给 `canvas_artwork_jobs` 增加 `scheme_id`；
   - 把 `fs62_bom_versions`、`fs62_model_jobs` 从 `fs62_bom_designs` 迁移关联到 `schemes.id`（历史 `fs62_bom_designs` 数据可按 `(id, user_id)` 批量生成对应草稿 `schemes`）。
2. **阶段 2（服务端链路闭环与模块边界适配）**：
   - 实现 `POST /api/v1/client/ai-schemes`（空白/模板/识图落地建案）及 `GET/PUT` 方案工作台接口；
   - 让 `processFs62ModelJob`、保存 `fs62_bom_versions`、`processCanvasArtworkJob` 的结果自动注册/更新为该方案的 `scheme_assets`；
   - 跑通 `tests/architecture/module-boundaries.test.ts` 与服务端 `check` 服务。
3. **阶段 3（客户端工作台统一）**：
   - `FS62Studio` 生成平面或新建方案后直接生成服务端 `schemeCode` 并跳 `/ai-workbench/schemes/:code`；
   - 统一 `FS62Layout` 与 `FS62Workbench` 的状态源，彻底移除双 `designId` 与双 `localStorage` 草稿冲突，并修通 `canvas_artwork_jobs` 底图到画稿渲染的闭环；
   - 补充「我的 AI 方案」列表及工作台内「申请报价」入口（对接 `projects`）。
4. **阶段 4（管理后台方案中心化）**：
   - 在 `views/scheme/list` 与 `views/scheme/detail` 接入 AI 工作台方案的展示、3D/框架图/算量清单查看与「转标准方案」审核流；
   - 在 `fs62-bom`、`fs62-model-jobs` 等运维视图补充跳转 `scheme/detail/:code` 的关联链接。
