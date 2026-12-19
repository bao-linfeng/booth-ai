# AI 工作台全链路方案集成规划

> 本文基于仓库现有实现，梳理展台 AI 生成业务（概念图 → 平面布局 → 画面稿 → 框架图 → 效果图 / 3D 模型 → 方案清单）与平台核心方案体系（管理后台 `AI 智选 → 方案列表` 及下游询价项目链路）的现状断点、约束冲突与统一集成方案。

---

## 一、 现状梳理：为什么目前是“各自独立”的？

### 1. 现有端到端链路与断层点

```mermaid
flowchart LR
  subgraph C["前端：各自独立的页面与本地缓存"]
    A["AIWorkbench (/ai-workbench)"] --> B["FS62Studio (/ai-workbench/fs62)"]
    B -->|"1. 概念图任务 booth_concept_jobs"| B1["选定概念图 assetId"]
    B1 -->|"2. 平面识图 infer-plan（服务端不落库）"| S1["sessionStorage: fs62.generated-plan.v1"]
    S1 --> D["FS62Design 路由壳 (/ai-workbench/fs62/workbench)"]
    D -->|"view=layout（含 layoutView=plan/bom）"| L["FS62Layout (draftKey: fs62.layout.draft.v1)"]
    D -->|"view=visual/orbit/art/framework/bom"| W["FS62Workbench (draftKey: fs62.workbench.draft.v1)"]
    L <-->|"sessionStorage: fs62.layout-handoff.v1"| W
    B -.->|"独立发起 canvas_artwork_jobs（仅灯箱查看，未传给工作台）"| D5
    W -.->|"独立发起 canvas_artwork_jobs（drawArtwork 未消费结果）"| D5
  end

  subgraph DB["后端：相互隔离的表体系"]
    D1[("booth_concept_jobs / assets / directions / handoffs")]
    D2[("fs62_bom_designs（仅 id, user_id）")]
    D3[("fs62_bom_versions + fs62_bom_rule_versions")]
    D4[("fs62_model_jobs（structure_only / 完整模型+三视图）")]
    D5[("canvas_artwork_jobs（未绑定方案）")]
    D6[("schemes（AI 智选方案列表）")]
    D7[("scheme_assets / asset_versions")]
    D8[("scheme_boms / scheme_bom_items")]
  end

  L -.->|"本地随机 designId #1"| D2
  W -.->|"本地随机 designId #2"| D2
  D2 --> D3
  D2 --> D4
  D6 --> D7
  D6 --> D8
```

通过核对客户端、服务端与管理后台源码，可以定位到 **6 个核心割裂点**（以及若干现有隐性缺陷）：

1. **平面布局生成没有服务端方案起点**：
   - [service.ts](../apps/server/src/modules/booth-design/service.ts#L36-L130) 的 `inferBoothPlan` 仅通过 SSE 流式返回一次性 `BoothPlanResult` JSON，**没有任何落库动作**（`096` 等迁移只配置了模型与提示词，`booth_plan` 也不扣积分）；
   - [FS62Studio.vue](../apps/client/src/pages/FS62Studio.vue#L512-L548) 将结果写入 `sessionStorage['fs62.generated-plan.v1']` 后跳转 `/ai-workbench/fs62/workbench?view=layout`，刷新或换设备即丢失，也无法追溯它源自哪个 `booth_concept_jobs`。
   - 此外，[FS62Studio.vue](../apps/client/src/pages/FS62Studio.vue#L728-L759) 目前只有“我有现成方案（上传 1~6 张参考图）”“我想先看几个方案（概念图）”“AI 四向画面” 3 张卡片，**尚未提供“从标准模板 / 空白尺寸直接新建”入口**。
2. **两个工作台页面使用两套草稿与两个 `designId`（隐性分裂 + 草稿互相覆盖）**：
   - `/ai-workbench/fs62/workbench` 由 [FS62Design.vue](../apps/client/src/pages/FS62Design.vue#L5-L8) 按 `view === 'layout'` 分发到 `FS62Layout.vue` 或 `FS62Workbench.vue`，**两页都各自挂载了 `useFs62Bom`**（`FS62Layout` 通过 `layoutView=bom` 也支持算量与保存）；
   - [FS62Layout.vue](../apps/client/src/pages/FS62Layout.vue#L72-L81) 使用 `localStorage['fs62.layout.draft.v1']`，传入 [fs62-bom.ts](../apps/client/src/services/api/fs62-bom.ts#L57-L64) 的 scope 为 `fs62.layout.draft.v1.<draftId>`；
   - [FS62Workbench.vue](../apps/client/src/pages/FS62Workbench.vue#L292)（`useFs62Bom` 见 L389-L391，本地读写见 L689-L708）使用 `localStorage['fs62.workbench.draft.v1']`，传入的 scope 为 `fs62.workbench.draft.v1`；
   - 两页只在切换路由时通过一次性 `sessionStorage['fs62.layout-handoff.v1']` 传递数据，导致同一设计在 `fs62_bom_designs` 里经常分裂为两个 `designId`；且存在两个现有 Bug：`FS62Workbench.persistDraft()` 未保存 `entities`（刷新丢失墙体/展具），`FS62Layout.restoreDraft()`（L138-L158）先读 `localStorage` 再读 `sessionStorage` handoff，导致从 Workbench 返回 Layout 的改动会被旧草稿覆盖。
3. **AI 四向画面未真正闭环进画稿与方案**：
   - `canvas_artwork_jobs`（[102_canvas_artwork_jobs.sql](../apps/server/migrations/102_canvas_artwork_jobs.sql#L1-L26)，归属 `modules/generation/canvas-artwork/`）只挂在 `user_id` 下，没有关联任何方案，结果直接存 `canvas_artwork_job_results.object_key`，未写入 `scheme_assets` / `asset_versions`；
   - `FS62Studio.vue` 与 `FS62Workbench.vue` **各自独立发起** `canvas_artwork_jobs`：`FS62Studio` 生成后只能在灯箱查看，从未向工作台传递；`FS62Workbench.vue`（[L253-L284](../apps/client/src/pages/FS62Workbench.vue#L253-L284)）轮询成功后仅展示 `✓ 整套画面已生成，可在画面稿视图中逐面查看。`，[drawArtwork()](../apps/client/src/pages/FS62Workbench.vue#L548-L613) 并未读取 `canvasActiveJob.directions` 底图（官方样式已从 `canvas-templates` 接口拉取，但品牌 Logo / 商品图 / 单面图片仍以 base64 WebP 存于浏览器内存或 `localStorage`）。
4. **渲染/模型/清单挂在简化代理表下，且存在遗留接口与支撑模块分散**：
   - `fs62_bom_designs` 只有 `id` 和 `user_id` 两列（[102_fs62_bom_versions.sql](../apps/server/migrations/102_fs62_bom_versions.sql#L1-L4)）；
   - 框架图（`structure_only = true`，产 `structure.glb`）和完整 3D 模型 + 3 视角效果图（`structure_only = false`，产 `model.glb` + `front/left/right.png`）均存于 `fs62_model_jobs`（[109](../apps/server/migrations/109_fs62_model_jobs.sql)、[114](../apps/server/migrations/114_fs62_structure_model_jobs.sql)、[117](../apps/server/migrations/117_fs62_model_job_content_hash.sql)、[118](../apps/server/migrations/118_fs62_model_job_source_hash.sql)），背后依赖 `fixture-models`（展具 `.blend` 库）与 `fs62-renderer-assets`（Blender 场景与部件库）；
   - 历史表 `fs62_renderings`（[108_fs62_renderings.sql](../apps/server/migrations/108_fs62_renderings.sql)）虽已不被前端页面调用，但后端 `POST/GET .../booth-designs/bom/renderings*` 路由与客户端封装仍保留；另存在未使用的 `booth_concept_handoffs` 交接凭证、重复文件 `modules/booth-design/canvas-templates.ts` 及重复的客户端模板接口。
5. **与平台核心 `schemes`（管理后台「AI 智选 → 方案列表」）完全是两套世界**：

| 维度 | 平台标准方案（`AI 智选 → 方案列表`） | 现有 AI 工作台方案（FS62） |
|---|---|---|
| 主实体表 | `schemes`（[003_schemes.sql](../apps/server/migrations/003_schemes.sql)、[012_selection_dictionary_units.sql](../apps/server/migrations/012_selection_dictionary_units.sql)） | `fs62_bom_designs`（无名称、尺寸、状态、来源） |
| 归属与可见性 | 管理员创建，按 `publish_status` 公开匹配 | 前端随机 UUID 绑定 `user_id`，用户自己可见 |
| 3D / 框架资产 | `scheme_assets(type='model')`（服务端不限后缀，后台详情页与客户端目前仅 `.skp` 上传/下载） | `fs62_model_jobs.model_key`（`.glb`，含 `structure_only` 框架图与完整模型） |
| 效果图 / 报馆图 / 画面 | `scheme_assets`：`rendering`×3、`mask`×3、`drawing`（报馆图）、`artwork`（平面素材，含 `theme_generation`/`artwork_generation` 私有结果） | `fs62_model_jobs.preview_keys`（3 张 PNG）、`canvas_artwork_jobs`（四向底图）、前端 Canvas |
| 方案清单 | `scheme_boms` + `scheme_bom_items`（Excel 导入核验，含单价/总价/ERP码）+ `checklist` 附件 | `fs62_bom_versions`（按 `fs62_bom_rule_versions` 从 `layout` JSON 实时算量，无单价/ERP码） |
| 后台视图 | `AI 智选`：[方案列表](../apps/admin/apps/web-antd/src/views/scheme/list/index.vue)、[方案详情](../apps/admin/apps/web-antd/src/views/scheme/detail/index.vue)（6 页签）；另有 `资源管理` 4 页、`项目管理 → 清单管理` | `AI 工作台` 菜单下拆散为 8 个页面：任务/数据类（[概念方案](../apps/admin/apps/web-antd/src/views/booth-concept-jobs/index.vue)、[FS62 方案清单](../apps/admin/apps/web-antd/src/views/fs62-bom/index.vue)、[三维模型任务](../apps/admin/apps/web-antd/src/views/fs62-model-jobs/index.vue)、[画稿生成记录](../apps/admin/apps/web-antd/src/views/artwork-jobs/index.vue)）+ 配置/素材类（`FS62 算量规则`、`官方画面模板`、`展具资源`、`FS62 渲染资源`） |
| 下游成交链路 | 前端 `/schemes/:code/quote` → 后端 `GET /api/v1/client/schemes/:code/quote-context` + `POST /api/v1/client/quote-requests` 写入 `projects` | **无法进入报价/项目池**，客户端也无「我的方案」入口（仅有 `/my-projects` 与 `/my-searches`） |

6. **AI 工作台入口未串联**：[AIWorkbench.vue](../apps/client/src/pages/AIWorkbench.vue#L8-L39)（中文文案位于 `apps/client/src/plugins/i18n/zh.json:47-61`）仍标明“独立设计模块 · 与现有商品方案分开保存”，其中“品牌视觉与画面”也只跳去 `/ai-selection`。

---

## 二、 目标定位：以 `schemes` 为统一方案聚合根的全链路架构

按照业务定位：**“从生成概念图开始，到生成平面布局作为方案起点，后续框架图、画面稿、效果图、3D 模型、方案清单均属于该方案资源，且与管理后台「方案列表」是同一个方案实体”**，统一后的数据与业务模型如下：

```mermaid
flowchart TB
  C["0. 前置创意阶段（方案孵化前）<br/>booth_concept_jobs（生成 3 张概念图）<br/>或 用户上传 1~6 张参考图 / 选择模板与空白尺寸"]
  C -->|"确定方向，生成平面布局 / 模板或空白建案<br/>★ 方案生成起点 ★"| S["1. 统一方案主表 schemes<br/>origin='ai_workbench' | 'catalog'<br/>visibility='private' | 'public'<br/>owner_user_id / source_concept_job_id / current_layout"]

  S --> L["2. 平面布局草稿<br/>schemes.current_layout + layout_revision<br/>（含尺寸/墙体/展具/拱形/画稿配置）"]
  S --> A1["3. 画面资源<br/>canvas_artwork_jobs（绑定 scheme_id）<br/>+ scheme_assets(type='artwork', source='ai_workbench')"]
  S --> A2["4. 框架图资源<br/>fs62_model_jobs(structure_only=true, scheme_id)<br/>产出写入 scheme_assets(type='framework', source='ai_workbench')"]
  S --> A3["5. 效果图 & 3D 模型资源<br/>fs62_model_jobs(structure_only=false, scheme_id)<br/>产出写入 scheme_assets(type='rendering'x3, type='model', source='ai_workbench')"]
  S --> B1["6. 方案清单<br/>fs62_bom_versions(scheme_id)（结构算量 + .xlsx）<br/>管理员可补价/映射转为 scheme_boms 标准商务清单"]

  S -->|"用户端：我的 AI 方案 / 工作台继续编辑 / 发起询价"| P["projects（报价/项目管理，快照 AI 方案与算量清单）"]
  S -->|"管理端：AI 智选 → 方案列表统一查看<br/>审核并补齐 16 项发布门禁后转为公开方案"| PUB["AI 选型公共候选池"]
```

---

## 三、 集成改造方案（分 5 个层面）

### 层面 1：数据模型收敛与现有约束兼容

核心原则：**废除把 `fs62_bom_designs` 作为伪方案主表的做法，全部收敛到 `schemes` + `scheme_assets` + `asset_versions` 体系中**，同时严格守住现有公共选型池、`readiness` 发布门禁、字典引用与外键约束。

1. **扩展 `schemes` 表（新增迁移）**
   - `origin`：`text NOT NULL DEFAULT 'catalog' CHECK (origin IN ('catalog', 'ai_workbench'))`（区分标准方案库 vs AI 工作台方案；**注意 `schemes` 表已有自由文本列 `source`** 供后台填写人工来源备注，不要复用或覆盖 `schemes.source`，前端展示上将 `origin` 与 `source` 明确区分）。
   - `visibility`：`text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private'))`（后台录入默认 `public`；AI 工作台创建的方案默认 `private`）。
   - **必须新增数据库不变量**：`CHECK (NOT (visibility = 'private' AND publish_status = 'published'))`。现有客户端公开查询（选型、封面、交付物、BOM）大量仅按 `publish_status = 'published'` 过滤，加上此约束可在 DB 层彻底杜绝私有 AI 方案泄露。
   - `owner_user_id`：`uuid REFERENCES users(id) ON DELETE RESTRICT`（与 `scheme_assets.owner_user_id` 的删除策略保持一致；`schemes.created_by`/`updated_by` 原本就允许为 `NULL`，不会触发管理员外键冲突）。
   - `source_concept_job_id` / `source_concept_asset_id`：可空外键，分别指向 `booth_concept_jobs(id)` 与 `booth_concept_assets(id)`（`ON DELETE SET NULL`），支持同一概念图多次演化出不同方案。
   - `current_layout`（`jsonb`）与 `layout_revision`（`integer NOT NULL DEFAULT 0`）：保存方案最新可编辑的 FS62 布局（含 `width`/`depth`/`height`/墙体/立柱/门/展具 `fixture.modelId`/顶部拱形 `arches`/画稿配置 `artConfig` & `faceArtwork`），以服务端为唯一真相源。
   - **编码、尺寸与字典对齐规则**：
     - 服务端自动生成唯一 `code`（例如 `AI-YYYYMMDD-XXXX`），用户可修改 `name`；
     - `area_sqm` **必须严格满足 `schemes_area_matches_dimensions` 约束**（[012_selection_dictionary_units.sql](../apps/server/migrations/012_selection_dictionary_units.sql#L119-L122)：`area_sqm = length_mm::numeric * width_mm::numeric / 1000000`），由 SQL 精确计算，禁止写入 JS 浮点近似值；
     - `product_system_id` 按字典项 **`item_value = 'fs62_fabric'`**（标签 `FS62布框`，非 `'FS62'`）查找关联；
     - **禁止对私有 AI 方案调用 `ensureSelectionSizes`**：标准方案写入时会自动把尺寸注册进公共 `booth_size` 字典，AI 私有草稿若调用会污染公共尺寸字典；同时需评估 `dictionary_item_scheme_reference_guard` 触发器（012 迁移）对私有草稿引用字典项时阻塞管理员删除字典项的影响（例如允许非 `public` 草稿不阻塞删除，或仅在转正时强制绑定字典）。

2. **统一方案资源归属：`scheme_assets` + `asset_versions`（同步适配 [050_asset_scope.sql](../apps/server/migrations/050_asset_scope.sql) 与 [004_assets.sql](../apps/server/migrations/004_assets.sql)）**
   - **扩展 CHECK 约束**：
     - 修改 `scheme_assets.type` CHECK，新增 `'framework'`（专门标识 FS62 结构框架图 `.glb`，与完整展台 `'model'` 明确区分）；
     - 同时修改 `scheme_assets_source_check` **与 `scheme_assets_scope_check`**，放行 `(source = 'ai_workbench' AND visibility = 'private' AND owner_user_id IS NOT NULL)`；
     - 保持 `scheme_baseline_assets` 视图定义不变（仅 `source = 'scheme' AND visibility = 'public' AND owner_user_id IS NULL`），从而保证 `readiness.ts` 与 AI 选型完全不受私有资产干扰。
   - **解决 `scheme_baseline_assets` 与管理后台查看的衔接**：
     - 现有管理端资产读写（[assets/queries.ts](../apps/server/src/modules/assets/queries.ts#L104-L174)、[assets/service.ts](../apps/server/src/modules/assets/service.ts#L41)）**全部只查 `scheme_baseline_assets`**；
     - 因此必须为 `origin = 'ai_workbench'`（`visibility = 'private'`）方案在 `assets` 模块新增面向管理员与方案归属用户的非基线资产查询接口（查询 `scheme_assets WHERE scheme_id = $1 AND source = 'ai_workbench'`），管理后台方案详情页和客户端工作台才能直接看到这组资产。
   - **处理 `asset_versions.object_key UNIQUE` 约束**：
     - [004_assets.sql](../apps/server/migrations/004_assets.sql#L22) 对 `asset_versions.object_key` 建了全局唯一约束；
     - 当 `fs62_model_jobs` 按 `source_hash` 复用已有产物、或任务重试产生相同 `object_key` 时，注册资产必须采用**幂等复用逻辑**（若 `object_key` 已在 `asset_versions` 存在则直接复用其 `asset_version_id`，不得重复 `INSERT` 触发 `23505`）；
     - PNG/JPEG 效果图写入 `asset_versions`（`created_by = NULL`）后，会自动匹配现有 `asset_versions_rendition_pending_idx`（088 迁移），享受自动生成 WebP 缩略图能力。
   - **扩展任务表并迁移历史数据**：
     - `fs62_model_jobs`、`fs62_bom_versions` 迁移绑定至 `schemes(id)`（替换 `design_id -> fs62_bom_designs`；历史 `fs62_bom_designs` 按 `(id, user_id)` 批量补建对应 `origin = 'ai_workbench', visibility = 'private'` 的 `schemes` 记录）；
     - 为 `fs62_model_jobs` **新增可空列 `asset_version_id`（FK `asset_versions(id) ON DELETE SET NULL`）** 以追溯注册出的模型/框架图资产版本；
     - 为 `canvas_artwork_jobs` **新增可空列 `scheme_id`（FK `schemes(id) ON DELETE SET NULL`）**；生成的四向底图及合成后的各墙面画面稿注册到 `scheme_assets(type='artwork', source='ai_workbench')`；
     - **彻底清理遗留代码（遵循不写向后兼容 shim 约定）**：同步下线并删除 `fs62_renderings` 表及其残留路由（[fs62-bom/index.ts](../apps/server/src/http/client/fs62-bom/index.ts#L113-L160)）与客户端封装（[fs62-bom.ts](../apps/client/src/services/api/fs62-bom.ts#L66-L81)），同时评估清理未被引用的 `modules/booth-design/canvas-templates.ts`、重复的客户端模板接口与无调用方的 `booth_concept_handoffs`。

3. **方案清单两套体系的分工与衔接（`fs62_bom_versions` 与 `scheme_boms`）**
   - 现状差异必须明确：
     - `fs62_bom_versions` 是**结构算量清单**（依赖 `layout` 与 `fs62_bom_rule_versions`，行结构为 `{ group, name, sku, spec, qty, unit, location }`，**没有 `unit_price`、`total_price`、`erp_code`**）；
     - `scheme_boms` / `scheme_bom_items` 是**商务核验清单**（无 `sku` 列，使用 `product_model` / `erp_code` / `unit_price` / `total_price` 及必填 `measurement_kind`；变更日志 `bom_change_logs.admin_id` 为 `NOT NULL REFERENCES admins(id)`；其 `createSourceAsset` 写入 `scheme_baseline_assets`）。
   - **集成策略（拆开用户态与管理态，避免硬塞冲突）**：
     - **用户工作台 / 发起询价阶段**：`fs62_bom_versions` 挂在 `scheme_id` 下，用户保存时生成新算量版本并按需将导出 `.xlsx` 注册为 `scheme_assets(type='checklist', source='ai_workbench')`；**用户端发起询价时不强行写入 `scheme_boms` / `bom_change_logs`**，而是直接把最新 `fs62_bom_versions` 快照进 `projects.materials_snapshot`，交由业务/工程人员在项目中深化报价；
     - **管理员“同步/转正为标准清单”阶段**：由管理员在后台显式操作（具备 `admin_id`），将最新 `fs62_bom_versions.bom.rows` 按 `sku -> product_model` 预填映射、补齐单价/ERP码与 `measurement_kind` 后落入 `scheme_boms` + `scheme_bom_items`，完成核验后满足公开方案的 `BOM_NOT_VERIFIED` 门禁。

---

### 层面 2：业务链路重构（以“平面布局”为起点，串联整条 AI 生产流水线）

将现有割裂步骤重塑为围绕同一个 `schemeCode` / `schemeId` 的连贯状态机：

1. **Step 0 — 创意孵化（可选前置：`booth_concept_jobs`）**
   - 用户输入面积/限高/描述/可选参考图 → 生成 3 张概念图 → 选择其中 1 张（`selectConceptResult`）。
   - 此阶段尚未生成正式方案，支持同一概念任务多次演化不同平面方案。
2. **Step 1 — 方案生成起点：创建/生成平面布局（`schemes` 诞生点）**
   - 三条入口统一在服务端落库 `schemes(origin='ai_workbench', visibility='private', owner_user_id=userId)` 并返回 `schemeCode`：
     - **路径 A（概念图 → 平面）**：选中概念图后调用建案型识图接口（传入 `sourceConceptJobId` + `assetIds`，服务端流式识别并校验 `BoothPlan` 后在同一流程内落库 `schemes` + `current_layout` + 概念溯源外键）；
     - **路径 B（参考图导入 → 平面）**：用户在“我有现成方案”上传 1~6 张参考图识图，成功后同样直接创建 `schemes`；
     - **路径 C（新增：模板 / 空白新建 → 平面）**：在 `FS62Studio` 补齐“从标准模板/空白尺寸新建”入口，点击即调 `POST /api/v1/client/ai-schemes` 落库 `schemes`。
   - 前端拿到 `schemeCode` 后统一跳转 `/ai-workbench/schemes/:code?tab=plan`，彻底移除 `sessionStorage['fs62.generated-plan.v1']`。
3. **Step 2 — 平面布局调整与画稿设计（同页同一份权威草稿）**
   - 合并 `FS62Layout.vue` 与 `FS62Workbench.vue` 的数据源，消除双 `localStorage`、双 `designId`、`FS62Workbench` 丢失 `entities` 及 `FS62Layout` 覆盖 handoff 的问题，以服务端 `schemes.current_layout` 为唯一真相。
   - **修复 AI 四向画面断点**：
     - 统一在方案工作台内发起 `canvas-artwork-jobs` 时传入 `schemeCode`（绑定 `scheme_id`），`FS62Studio` 独立入口生成的画稿也支持在工作台按记录选用或一键建案；
     - 修复 `drawArtwork()` 真正消费 `canvasActiveJob` 生成的四向底图；
     - **修正墙面朝向映射规则**：因 AI 识图墙体 ID 为 `generated-wall-${index}`、手动加墙为随机 UUID（并非固定 `rear-wall`/`left-wall`），自动将四向底图（`front`/`back`/`left`/`right`）映射到墙面时**必须基于墙体的几何位置与法线朝向**，而非硬编码墙体 ID，同时保留用户手动改绑单面底图的能力；
     - 四向底图及用户上传的 Logo/商品图/最终合成的墙面画面不再仅存 `localStorage` base64，统一上传至对象存储并注册到 `scheme_assets(type='artwork', source='ai_workbench')`。
4. **Step 3 — 框架图（结构检查）**
   - 在工作台「框架图」视图触发 `fs62_model_jobs(structure_only=true, scheme_id=scheme.id)`；
   - **修正前端 `sourceHash` 计算口径**：当前 [FS62Workbench.vue](../apps/client/src/pages/FS62Workbench.vue#L294-L306) 将 `artwork`/`faces`/`fixtures` 全算进了框架图 `sourceHash`，改造时需改为仅按结构实体（尺寸/墙体/立柱/门/拱形）计算，避免改画面导致框架图无效重算；
   - Worker 生成 `structure.glb` 后，幂等注册到 `scheme_assets(type='framework', source='ai_workbench')` 并回写 `fs62_model_jobs.asset_version_id`。
5. **Step 4 — 效果图 & 3D 模型**
   - 触发 `fs62_model_jobs(structure_only=false, scheme_id=scheme.id)`；
   - Worker 生成 `model.glb` 与 `front.png`/`left.png`/`right.png` 后，除更新任务状态外，幂等注册为该方案的 `scheme_assets(type='model', source='ai_workbench')` 和 3 条 `scheme_assets(type='rendering', source='ai_workbench', sort_order=1..3)`；
   - **补齐 Worker 渲染一致性**：本地 Blender CLI 路径（[model-jobs.ts](../apps/server/src/modules/booth-design/model-jobs.ts#L381)）当前未传入 `artworkFiles`（仅 host bridge 模式在 L97 支持），需统一处理；同时补齐 [worker.ts](../apps/server/src/worker.ts#L384-L452) 中 `canvasArtworkWorker` 的 `health()`/`shutdown()` 与 `fs62RenderQueue` 指标监控。
6. **Step 5 — 方案清单与下游询价（`projects`）**
   - 工作台「方案清单」视图保留实时算量（`previewFs62Bom`）与保存版本（`fs62_bom_versions(scheme_id)`）及 `.xlsx` 导出；
   - **打通询价链路改造清单**（覆盖 `GET /api/v1/client/schemes/:code/quote-context` 与 `POST /api/v1/client/quote-requests`）：
     - `GET /schemes/:code/quote-context` 传入 `optionalClientUserId(request)`；
     - `captureScheme`（[projects/snapshot.ts](../apps/server/src/modules/projects/snapshot.ts#L95-L118)）按 `origin` 分支：
       - `catalog` 方案保持原有 16 项 `readiness.canSelect` 强校验；
       - `ai_workbench` 私有方案**强制要求已登录且 `owner_user_id === currentUserId`**（显式拒绝匿名提交与管理端无归属 `linkProjectScheme` 跨用户关联），不要求 `publish_status = 'published'` 与 3 蒙版/报馆图，直接快照 `current_layout`、最新 `fs62_bom_versions` 以及已有的 `rendering`/`model`/`framework`/`artwork` 资产；
     - `entryPoint` 枚举新增 `'ai_workbench'`；扩展 `MaterialsSnapshot` 结构兼容 FS62 算量清单与 3D/框架图资产，同时兼容 `openingCount` 可空或由平面布局推算；
     - **方案删除保护**：因 `project_asset_versions.asset_version_id` 为 `ON DELETE RESTRICT`（[035_projects.sql](../apps/server/migrations/035_projects.sql#L25)），已被项目引用的 AI 方案不得物理删除（需改为归档/软删或禁止删除已询价方案）。

---

### 层面 3：服务端模块边界、污染隔离与架构合规

1. **严格适配 [module-boundaries.test.ts](../apps/server/tests/architecture/module-boundaries.test.ts#L78-L165)**
   - 现状依赖：`schemes -> [dictionaries]`、`assets -> [media, schemes]`、`booth-design -> [credits, fixture-models, fs62-renderer-assets, generation, prompts]`、`projects -> [dictionaries, generation, identity, media, schemes, selection]`、`generation -> [credits, media, prompts]`；
   - 注意静态测试的**两项硬规则**：`dependsOn` 必须无环，且**不能声明未实际使用的 `dependsOn` 边**（L134-L139）；同时建议顺手把 `tableOwners` 正则补齐 `canvas_artwork_job*` 与 `booth_concept_handoffs`。
   - 推荐依赖组织（无环 DAG）：
     - 保持 `schemes` 与 `assets` 为基础领域模块（均不反向依赖 `booth-design`），分别通过 `exposes` 暴露 AI 方案基础写入（如 `ai-schemes.ts`）和内部生成资产幂等注册（如 `registerGeneratedAsset`）；
     - 新增上层编排模块 `ai-scheme-workflow`（参考 [apps/server/AGENTS.md](../apps/server/AGENTS.md#L113) 的 `client-sign-in` / `prompt-preview` 模式），协调 `booth-design`、`schemes`、`assets`、`generation`、`dictionaries` 完成建案、渲染产物回写、画稿资产注册及管理员“转正为标准方案”。
2. **存量模块的私有方案隔离清单（防污染/越权）**
   - **管理端方案接口**：`listSchemes` 默认支持按 `origin`/`visibility` 筛选；`updateScheme`/`deleteScheme`/批量导入 `findSchemesByCodes`/审核发布逻辑须明确区分 `origin = 'ai_workbench'`，防止误操作私有草稿或触及 `ensureSelectionSizes`；
   - **管理端清单列表**：`listBoms`（[bill-of-materials/repository.ts](../apps/server/src/modules/schemes/bill-of-materials/repository.ts#L95-L119)）补充 `origin`/`visibility` 展示或过滤；
   - **管理端项目关联**：`linkProjectScheme`（`userId = null`）禁止关联他人的私有 AI 方案。
3. **新增资产类型与权限码全套合规步骤**
   - 若新增 `scheme_assets.type = 'framework'` 或新增「AI 方案转正/同步清单」接口，必须同步完成 **4 处改动**（缺一都会导致测试失败）：
     1. 更新 [identity/permissions.ts](../apps/server/src/modules/identity/permissions.ts#L1-L8) 的 `assetPermissionGroups` 与 `permissionGroups`（以及 `http/admin/assets/index.ts` 权限映射）；
     2. 为新路由声明 `config.permissions`（受 `tests/http/admin-roles.test.ts` 校验）；
     3. 追加幂等 SQL 迁移将新权限码授予 `ROLE_ADMIN`；
     4. 将新权限码登记到 [admin-roles-integration.test.ts](../apps/server/tests/integration/admin-roles-integration.test.ts#L27-L36) 的 `introducedAfter072` 列表中（见 [apps/server/AGENTS.md](../apps/server/AGENTS.md#L215)）。

---

### 层面 4：客户端前端（`apps/client`）路由与页面整合

1. **统一路由与新增“我的 AI 方案”入口**
   - `/ai-workbench`（[AIWorkbench.vue](../apps/client/src/pages/AIWorkbench.vue)）：移除“独立设计模块 · 与现有商品方案分开保存”提示，展示「我的 AI 方案（最近设计）」+「新建 AI 方案」+「AI 选方案」+「品牌视觉与画面」；
   - `/my-schemes`（新增，或并入导航与 `/ai-workbench`）：目前客户端仅有 `/my-projects` 与 `/my-searches`，补齐参展商管理/续编/复制/归档自己 AI 方案的列表入口；
   - `/ai-workbench/fs62`（[FS62Studio.vue](../apps/client/src/pages/FS62Studio.vue)）：定位为**方案创建引导页 + 概念探索记录**，在现有「我有现成方案（1~6 张参考图）」「概念图探索」之外补齐「从模板 / 空白尺寸新建」，建案成功后直接跳转 `/ai-workbench/schemes/:code?tab=plan`；
   - `/ai-workbench/schemes/:code`（替代原 `/ai-workbench/fs62/workbench` 双壳页）：
     - 统一加载服务端 `scheme` 及其 `current_layout`、资产列表、最新模型/框架图任务、最新 BOM 版本与关联画稿任务；
     - 6 个步骤 Tab 共享同一状态源与服务端 `schemeId`：
       1. `plan`（平面布局：含展具库 `fixture-models` 选择与高度校验、保存布局）
       2. `art`（画面稿：复用服务端 `canvas-templates` 官方模板 + 关联 `canvas_artwork_jobs` 四向 AI 底图 + 按墙面几何朝向自动绑定 + 品牌排版 + 单面微调）
       3. `framework`（框架图：仅按结构实体计算 `sourceHash` 触发/复用 `structure_only=true` 任务）
       4. `visual`（效果图：渲染三视角 PNG，支持查看/下载并同步至 `rendering` 资产）
       5. `orbit`（360° 模型：在线预览 `.glb` 并**补齐 `.glb` 下载按钮**，当前 `Fs62ModelViewer` 仅有重置视角）
       6. `bom`（方案清单：实时算量、保存版本、导出 `.xlsx`，并提供「发起询价 / 申请报价」跳转 `/schemes/:code/quote?entryPoint=ai_workbench`）；
   - [SchemeDetail.vue](../apps/client/src/pages/SchemeDetail.vue#L447)：同步支持 `.glb` 模型预览/下载（当前仅支持 `.skp` 下载），以便转正后的 AI 方案在公共详情页正常展示。

---

### 层面 5：管理后台（`apps/admin`）方案中心与运维视图融合

1. **方案列表统一入口（`AI 智选 → 方案列表`，[list/index.vue](../apps/admin/apps/web-antd/src/views/scheme/list/index.vue) & [options.ts](../apps/admin/apps/web-antd/src/views/scheme/list/options.ts)）**
   - 增加「**方案类型（`origin`：标准方案库 / AI 工作台）**」「**可见性（公开 / 私有）**」「**创建用户**」字段与筛选项（与原有自由文本「来源 `source`」明确区分）；
   - 提供「全部方案 / 标准方案库 / 用户 AI 方案」快速切换，默认不破坏现有标准方案运营视图；
   - 复用并扩展现有「资产清单」列（目前展示 `模/效/蒙/纸/平` 5 项计数），补充 `框`（框架图）与 `清`（清单）或 AI 方案专属状态标签。
2. **方案详情页聚合全链路资源（[detail/index.vue](../apps/admin/apps/web-antd/src/views/scheme/detail/index.vue)，路由 `/scheme/detail/:code`）**
   - 现有详情页有 **6 个页签**：`基础信息`、`打标`、`模型`、`资产汇总`、`简化清单`、`审核发布`；
   - 对 `origin = 'ai_workbench'` 的方案：
     - **基础信息**：展示归属用户、`source_concept_job_id` 概念图溯源与参考图、只读平面布局预览；
     - **模型页签**：放宽前端 `.skp` 单一限制（L379/L1113），复用 [Fs62ModelViewer.vue](../apps/admin/apps/web-antd/src/views/fs62-model-jobs/components/Fs62ModelViewer.vue) 直接预览并下载 `framework.glb` 与 `model.glb`；
     - **资产汇总**：通过扩展后的管理端资产查询展示 `source = 'ai_workbench'` 的 3 视角效果图、画面素材、框架图、3D 模型与清单附件；
     - **简化清单**：展示 `fs62_bom_versions` 历史算量版本与 `.xlsx` 下载，并提供管理员「同步/补价转为标准商务清单（`scheme_boms`）」入口；
     - **审核发布（转正为标准库方案）**：提供「**复制/转为标准库方案**」操作（将资产转/复制为 `source = 'scheme', visibility = 'public'`），继续以现有 **16 项 `readiness` 门禁**（3 效果图配 3 蒙版、报馆图、模型、平面素材、已核验 `scheme_boms` + `checklist`、`opening_count ∈ 1..4`、字典标签、整体审核）作为公开进入 AI 选型池的品质门槛。
3. **保留并增强 `AI 工作台` 运维监控菜单**
   - 保留 `AI 工作台` 菜单下的任务/记录视图，并在列表与详情中补齐「**所属方案（`schemeCode`）**」跳转 `/scheme/detail/:code`：
     - [概念方案](../apps/admin/apps/web-antd/src/views/booth-concept-jobs/index.vue)（顺带统一其列表/详情分散在 `ai-models` 与 `booth-design` 路由且权限码不一致的问题）；
     - [三维模型任务](../apps/admin/apps/web-antd/src/views/fs62-model-jobs/index.vue)（顺带在列表 API 与筛选中补出 `structureOnly` 字段，区别框架图与完整模型任务）；
     - [FS62 方案清单](../apps/admin/apps/web-antd/src/views/fs62-bom/index.vue)（列表补充 `schemeCode` 列）；
     - [画稿生成记录](../apps/admin/apps/web-antd/src/views/artwork-jobs/index.vue)（**该页及 [admin/artwork-jobs/index.ts](../apps/server/src/http/admin/artwork-jobs/index.ts) 已预留 `schemeCode` 列与筛选**，补齐 `canvas_artwork_jobs.scheme_id` 后更新 [generation/admin-queries.ts](../apps/server/src/modules/generation/admin-queries.ts#L39-L75) 关联 `schemes.code` 即可直接生效）。
   - `FS62 算量规则`、`官方画面模板`、`展具资源`、`FS62 渲染资源` 4 个配置/素材维护页保持定位不变。

---

## 四、 建议实施顺序（低风险演进路径）

1. **阶段 1（数据层打通、约束加固与历史对齐）**：
   - 新增迁移扩展 `schemes`（`origin`、`visibility`、`owner_user_id`、`source_concept_*`、`current_layout`、`layout_revision` + 私有禁发布 `CHECK`）、扩展 `scheme_assets`（`'framework'` 类型、`'ai_workbench'` 来源与 `scheme_assets_scope_check`）、为 `fs62_model_jobs` 增加 `asset_version_id`、为 `canvas_artwork_jobs` 增加 `scheme_id`；
   - 将 `fs62_bom_versions`、`fs62_model_jobs` 从 `fs62_bom_designs` 迁移关联到 `schemes.id`（历史记录平滑补建私有 `schemes`），并清理 `fs62_renderings` 遗留表/路由/客户端封装；
   - 同步权限码（`assetPermissionGroups`、`ROLE_ADMIN` 迁移、`introducedAfter072`）并给存量管理端方案/清单查询加上默认隔离过滤。
2. **阶段 2（服务端链路闭环、模块边界与询价适配）**：
   - 实现 `POST/GET/PUT /api/v1/client/ai-schemes`（支持识图建案与模板/空白建案，跳过 `ensureSelectionSizes`，精确计算 `area_sqm`）；
   - 通过 `ai-scheme-workflow` 编排层打通模型任务/框架图/画稿/算量清单的幂等资产注册（兼容 `asset_versions.object_key UNIQUE`），并修复 `worker.ts` 监控与本地渲染画稿透传；
   - 改造 `quote-context`、`captureScheme` 与 `projects` 快照，支持用户私有 AI 方案询价（拦截匿名与跨用户）并加上已询价方案防删保护；
   - 跑通 `tests/architecture/module-boundaries.test.ts`、`admin-roles-integration.test.ts` 及服务端 `check` 服务。
3. **阶段 3（客户端工作台统一与闭环修复）**：
   - `FS62Studio` 补齐模板/空白新建入口，所有建案路径直接落库并跳转 `/ai-workbench/schemes/:code`；
   - 合并 `FS62Layout` 与 `FS62Workbench` 状态源，修复 `entities` 丢失、handoff 覆盖与 `structureOnly` `sourceHash` 过宽问题；
   - 修复 `drawArtwork()` 按几何朝向绑定并渲染 `canvas_artwork_jobs` 底图，补齐 `.glb` 下载、「我的 AI 方案」列表及工作台内「申请报价」入口。
4. **阶段 4（管理后台方案中心化）**：
   - 在 `AI 智选 → 方案列表` 与 `方案详情`（6 页签）接入 AI 工作台方案查看、3D/框架图预览、算量版本查看、「同步为标准清单」与「转为标准库方案」流程；
   - 在 `booth-concept-jobs`、`fs62-model-jobs`（补 `structureOnly`）、`fs62-bom`、`artwork-jobs`（打通 `schemeCode`）补齐跳转 `/scheme/detail/:code` 链接并修复 `booth-concept-jobs` 权限不一致问题。
