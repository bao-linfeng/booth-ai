# 算量规则多产品体系 Provider 抽象方案

本文细化[《展台设计算量规则管理后台改造方案》](展台设计算量规则管理后台改造方案.md) §6.8 与 Phase 4.3。建议沿用现有产品体系入口，以静态注册表统一管理端试算和正式算量。FS62 是首个实现，保留现有算法和历史 BOM 归档行为。以下接口和目录为目标设计，实施与验收状态见第八、九节。

## 实施记录

已完成 Phase 4.3。生产注册表仅包含 FS62，第二体系只在测试中注册。几何和物料仍使用当前 FS62 布局、规格常量及已绑定的规则快照，独立几何版本由 Phase 4.1 衔接。

- 迁移 `137_design_bom_provider.sql` 为版本和草稿识别 Schema 1、2，回填 SKU 引用并建索引（一次性历史回填假设：执行 `137` 时存量规则行均属于 FS62，因此全量补齐弧框料号 `FS62-4Y992×496`、`FS62-4Y992×992`；已执行的迁移受 SHA-256 校验保护不可修改，后续新增体系均在初始化与保存时经 `extractReferencedSkus` 独立写入；弧框料号沿用全角 `×` 以对齐 FS62 实物料号及渲染 STL 资产，直框料号使用半角 `x`，运行时统一由 `fs62ArchFrameSku` 生成）。发布记录在 `publication_review` 中保存复核内容和草稿修订号，发布人和时间沿用版本字段。
- 管理端通过 `GET /api/v1/admin/design/bom/rules/systems` 取得能力及标准案例。新体系由具备发布权限的管理员调用 `POST /api/v1/admin/design/bom/rules/initialize?productSystem=<code>` 初始化。校验返回 `reviewToken`，发布同时提交该值、原版本与修订号、`confirmed: true`。
- 迁移 `138_design_bom_reviews.sql` 按清单版本单独保存确认。具备清单读取和规则发布权限的管理员通过 `POST /api/v1/admin/design/bom/versions/:bomVersionId/confirm` 提交说明。查看和导出历史归档无需重新算量，Excel 导出优先读取 `bom.issues` 并兼容历史 `bom.notes`。
- HTTP 契约（`bom-schema.ts`）不再依赖 `fs62/layout.js`，布局校验下沉至各体系 Provider 的 `validateLayout`；`DesignBom` 与 `listDesignBomVersions` 将 FS62 专属统计字段（`frames`、`columns`、`fixtures`、`doors`、`walls`、`arches`、`area`、`heightMm`）收口为可选/可空并透传 `metrics`。
- 同一 SKU、单位、位置、规格的行合计数量并汇总依据，缺失 SKU 时用分组与名称识别。试算差异与完整物料对比统一由服务端 `bom-rules/comparison.ts` 计算并随 `/simulate` 返回 `materials`，避免前后端重复维护；长度单位（`m`、`米`）按毫米精度保留 3 位小数，其余单位（含面积及 `kg`/`L` 等小数计量单位）最多保留 6 位小数以消除浮点误差且不误取整。剩余规格一对一时展示规格变更，多对多时分别列出新增和移除。
- 回归用例见服务端 `fs62-bom-provider.test.ts`、`design-bom-registry.test.ts`、`design-rule-systems.test.ts`、`design-bom-integration.test.ts`、`design-bom-review.test.ts` 和管理端 `bom-rules/index.test.ts`。下文现状指改造前基线。

## 一、现状与改造目标

现有服务端已经能按设计记录识别产品体系，规则管理仍直接依赖 FS62。以下路径相对于 `apps/server/src/modules/design/`。

| 位置 | 当前行为 | 改造目标 |
|---|---|---|
| `product-systems/index.ts` | `resolveDesignSystem` 通过分支识别两个 FS62 字典值 | 保留统一入口，内部改用静态注册表 |
| `product-systems/fs62/index.ts` | 加载 `currentRules(db)`，再绑定实际算量函数 | 通用服务按体系加载版本，交给 Provider 解析并绑定配置 |
| `bom-rules/repository.ts` | SQL 硬编码两个字典值，历史六参数配置与当前默认值合并 | 按体系 ID 存取原始快照，由 FS62 迁移链解析旧结构 |
| `bom-rules/simulation.ts` | 直接调用 FS62 算量，内置标准案例、框和门停用检查 | 通用层编排试算，体系专属逻辑移入 Provider |
| `apps/server/src/http/admin/design/bom/rules.ts`（仓库相对路径） | `productSystem` 枚举仅允许 FS62，路由直接使用 FS62 Schema | 解析体系上下文，校验请求外层结构，交给业务服务处理配置 |

核心验收目标是同一套输入和版本在管理端与正式算量中产生一致结果。新增体系只需注册实现和管理端组件，通用流程无需增加体系判断。

## 二、统一产品体系注册与分发

### 2.1 目录与能力边界

沿用 AI 接入的注册表与适配器思路。算量依赖历史 Schema 和迁移链，所有实现通过静态 import 在启动时注册。数据库保存业务配置和版本，不动态加载代码。

```text
apps/server/src/modules/design/
├── bom-rules/
│   ├── repository.ts        # 原始快照、体系隔离、事务与乐观锁
│   ├── service.ts           # 解析上下文、加载规则、发布门禁
│   ├── simulation.ts        # 样本读取、试算编排
│   └── comparison.ts        # 通用差异比较
└── product-systems/
    ├── index.ts             # 现有对外入口
    ├── registry.ts          # 唯一注册表，索引规范编码和别名
    ├── types.ts             # 体系能力与通用契约
    └── fs62/
        ├── index.ts         # 组合 FS62 能力
        ├── bom-provider.ts  # 绑定配置、校验及算量
        ├── bom-rules.ts     # 类型、Schema、业务校验与默认配置
        ├── migration.ts     # 历史 Schema、冻结默认值和升级步骤
        ├── standard-cases.ts
        ├── bom.ts           # 保留现有算法
        ├── defaults.ts
        ├── dimensions.ts
        └── model.ts
```

```typescript
interface ProductSystemProvider {
  readonly code: string;
  readonly dictionaryValues: readonly string[];
  readonly bomRules?: BomRuleProvider;
  readonly model?: ModelProvider;
  readonly geometry?: GeometryProvider;
}

interface ProductSystemContext {
  readonly id: string;
  readonly code: string;
  readonly provider: ProductSystemProvider;
}
```

本期只抽象算量能力。`model`、`geometry` 表示后续可独立开放的能力，现有模型及几何流程继续工作。算量服务先检查 `bomRules` 是否可用，再调用具体操作。体系实现不反向依赖规则仓储，避免注册表与仓储之间形成循环依赖。

### 2.2 体系身份与隔离

| 标识 | 用途 | FS62 示例 |
|---|---|---|
| `code` | 程序内部唯一规范编码，对外使用 `productSystemCode` 表示 | `fs62_fabric` |
| `dictionaryValues` | 可识别的不可变字典值，兼容历史数据 | `['fs62_fabric', 'FS62布框']` |
| `productSystemId` | 当前数据库的 `dictionary_items.id`，对应上下文的 `id` | UUID |

1. 启动时检查规范编码和别名。同一标识归属多个 Provider 时启动失败，禁止后注册项覆盖前者。
2. 管理端按规范编码解析 `product_system` 字典项。没有匹配项时提示不可用，多个匹配项时报告配置冲突，禁止任取第一条。
3. 已保存设计由服务端根据归属和 `design_records.product_system_id` 解析体系。保留现有设计行锁、Worker 重新解析及未保存设计的默认体系行为。显式指定未知体系时禁止回退 FS62。
4. 同一操作只解析一次上下文。`withRules` 按该 ID 锁定字典行，事务内的 `currentRules`、`draft`、恢复、删除、发布和发布后回读均显式使用该 ID。保留 `expectedVersion`、`expectedRevision` 和 `baseVersion` 校验。
5. 历史版本按 `(product_system_id, version)` 定位，试算设计及 BOM 样本在查询时校验体系归属。禁止仅凭版本号或样本 ID 跨体系读取。

## 三、Provider 接口与类型安全

### 3.1 通用层只持有已解析的规则

各体系内部可以使用泛型和具体类型，例如 `Fs62BomRuleSettings`。对外通过 `parseSettings` 把原始配置、迁移和运行时类型检查封装在同一边界。通用层不使用 `BomRuleProvider<never>`、`any` 或直接把 JSONB 断言为具体配置。

```typescript
interface BomRuleProvider {
  readonly schemaVersion: number;
  readonly settingsSchema: object;
  getDefaultSettings(): unknown;
  getStandardCases(): readonly StandardCase[];
  parseSettings(raw: unknown, schemaVersion: number): ParsedBomRules;
}

interface ParsedBomRules {
  validate(): ValidationResult;
  calculate(input: BomCalculationInput): BomResult;
  extractReferencedSkus(): readonly string[];
  serialize(): unknown;
}
```

```typescript
const rules = provider.parseSettings(snapshot.settings, snapshot.schemaVersion);
const validation = rules.validate();
if (validation.errors.length === 0) {
  const result = rules.calculate(input);
  // 交给试算对比或正式 BOM 归档流程
}
```

`parseSettings` 完成结构校验并在内部调用 `migrateSettings`，返回绑定本体系配置的实例。业务校验独立执行，允许保存结构合法但尚未通过业务校验的草稿。`serialize()` 返回当前 Schema 的配置副本，写入时同步记录对应的 `schemaVersion`。默认配置也必须经过相同解析流程。

### 3.2 通用契约与专属职责

| 通用层 | Provider 层 |
|---|---|
| 体系选择、权限、审计、草稿并发、版本与发布事务 | 配置 Schema、默认值、迁移、业务校验 |
| 读取样本、准备一致的输入、组织试算、执行发布门禁 | 校验布局及几何输入、提供标准案例与审核基准、执行算量 |
| 物料差异、计算依据展示、引用落库与索引 | 输出标准物料行、特有指标、待核事项，提取 SKU |

`BomCalculationInput` 包含体系身份、布局快照、几何输入、物料快照及规则版本上下文，Phase 4.1 后包含 `geometryVersion`。布局和几何的具体结构由体系校验。`BomResult` 包含物料明细、计算依据、待核事项、规则和引擎版本。体系扩展字段由对应实现解释，通用层只消费明确约定的字段。

## 四、规则版本、历史迁移与初始化

### 4.1 版本分工

| 字段 | 含义 |
|---|---|
| `version` | 体系内的业务规则发布版本 |
| `schemaVersion` | JSONB 配置结构版本，决定解析与迁移路径 |
| `engineVersion` | 算量算法版本 |
| `geometryVersion` | 几何规格版本 |
| `revision` | 防止草稿并发覆盖的修订号 |

迁移 `136_design_bom_rule_drafts.sql` 已建立体系内版本主键和草稿外键。通过后续增量迁移为 `design_bom_rule_versions` 和 `design_bom_rule_drafts` 补齐 `schema_version`，与 Phase 3.5 共用同一套字段和迁移链。先按已知结构识别并回填旧六参数与完整配置，核对异常记录后再设置非空约束。禁止把业务版本号当作结构版本，或将所有旧数据统一标为最新版。

### 4.2 迁移与归档

读取原始 JSONB → 识别来源 Schema → 校验源结构 → 逐版升级并校验每步输出 → 返回当前配置。

- FS62 的六参数配置使用迁移文件内冻结的历史默认值补全，保留原配置的显式值。调整最新默认配置不得改变旧快照的迁移结果。
- 遇到不支持的未来版本、缺失的迁移步骤或无法识别的结构，明确报告失败，禁止静默补默认值。
- 查看历史规则时只在内存迁移。恢复时按当前结构写入新草稿，保留原版本内容。历史 BOM 查看与导出直接使用归档结果，不用新引擎重算。

### 4.3 新体系初始化

新增字典项 → 注册服务端 Provider 和管理端组件 → 校验默认配置并运行标准案例 → 初始化规则 v1 → 开放规则管理与正式算量。

初始化按体系加锁，在事务内检查是否已有规则。已有版本时跳过，禁止覆盖已有规则或草稿。未初始化的体系明确显示状态，不在首次查询或正式计算时隐式创建规则。

## 五、统一算量、差异比较与发布门禁

### 5.1 试算与正式算量共用入口

管理端草稿试算、版本对比、标准案例校验、客户端 BOM 预览与正式 BOM 生成统一调用 `ParsedBomRules.calculate()`。各场景负责选取规则快照、准备输入和处理结果。正式算量只加载已发布规则，草稿不得进入生产路径。

试算对生效版与候选版分别绑定配置，共用同一份布局、几何和物料快照以及同一引擎。对比时按稳定物料标识、规格、单位和位置匹配行，明确同键合并规则及各单位的数量精度。分别展示新增、移除、数量、规格、计算依据和待核事项变化，避免数组顺序导致误报。搭建高度等特有指标由体系提供比较口径，框和门停用检查移入 FS62 实现。

### 5.2 结构化校验与错误处理

```typescript
interface RuleIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  path?: string;
  params?: Record<string, unknown>;
  ruleId?: string;
  sku?: string;
  sourceId?: string;
}

interface ValidationResult {
  errors: RuleIssue[];
  warnings: RuleIssue[];
}
```

例如 `FRAME_SPLIT_RULE_MISSING` 可关联 `frames[2]`，管理端据此定位到具体 Tab、表格行和字段。`validate()` 与 `calculate()` 使用稳定的事项编码。HTTP 错误遵循项目的 `error.code` 大类和 `error.reason` 业务原因约定，未支持体系沿用 `409 DESIGN_PRODUCT_SYSTEM_UNSUPPORTED`。接口从字符串数组调整为事项对象时同步更新响应 Schema、前端类型、提示映射和契约测试。

| 操作 | 结构错误 | 业务 Error | Warning |
|---|---|---|---|
| 保存草稿 | 阻止 | 允许保存并展示问题 | 允许 |
| 试算 | 阻止 | 阻止无效配置试算，保留诊断 | 允许并展示 |
| 发布 | 阻止 | 阻止 | 复核确认后允许 |
| 正式算量 | 阻止 | 无法完整计算时停止，禁止生产放行 | 记录待核事项，确认后方可放行 |

发布时在锁内对同一草稿修订重新校验，确认内容变化后须重新复核。规则发布确认与单份清单生产放行分别记录。清单确认按 BOM 版本记录确认人、时间、事项及说明，重新算量后不得沿用旧确认。

## 六、管理端接口与组件注册

建议沿用现有路由前缀，新增 `GET /api/v1/admin/design/bom/rules/systems`。以下为返回示例，能力值和 Schema 版本以服务端实际注册及初始化状态为准。

```json
{
  "code": 0,
  "data": [
    {
      "id": "00000000-0000-4000-8000-000000000001",
      "productSystemCode": "fs62_fabric",
      "name": "FS62布框",
      "schemaVersion": 2,
      "initialized": true,
      "capabilities": {
        "bomRules": true,
        "simulation": true,
        "model": true
      }
    }
  ]
}
```

- 服务端以启用的字典项为基础，合并注册能力和初始化状态。没有实现的字典项也可以展示，相关能力标为不可用。页面可用性由服务端能力、初始化状态、前端组件和用户权限共同决定。
- 现有规则接口沿用查询参数 `productSystem`，值为规范编码 `productSystemCode`。管理端对当前版本、历史、草稿、恢复、试算和发布显式传入所选体系。服务端校验权限和体系，不信任前端传入的能力或数据库 ID。
- HTTP 层约束请求外层字段，动态 `settings` 交给对应 Provider 做完整结构校验，禁止未经验证直接入库。历史响应的可变快照片段可原样透传，避免序列化丢失体系字段。
- 管理端 `bom-rules/` 外壳负责切换、草稿、版本、试算对比、计算依据抽屉和发布。业务 Tab 与组件按规范编码静态注册，FS62 组件归入 `fs62/`。切换时保护未保存修改，按体系隔离缓存、案例、表单及修订号，取消或忽略旧请求的迟到响应。

| 状态 | 处理方式 |
|---|---|
| 字典启用，算量未注册 | 显示「暂不支持」，禁止回退 FS62 |
| 已注册，尚未初始化 | 提示待初始化，禁止正式算量 |
| 后端可用，前端缺少组件 | 提示当前页面不支持该体系，禁止编辑 |
| 两端就绪且已初始化 | 按权限开放操作 |
| 注册编码或别名冲突 | 启动校验失败 |

前端只维护本地组件映射，可用体系清单由服务端提供。字典允许先于自动算量能力上线，测试无需断言所有启用字典项均已注册。

## 七、边界与后续衔接

- **几何版本（Phase 4.1）**：`ProductSpecManifest` 属于体系维度，后续由 `geometry` 能力提供 `geometryManifest`，通用层不解析几何字段。
- **SKU 反向引用（Phase 4.1 前置）**：`referenced_skus` 的提取统一走 `extractReferencedSkus`，通用层负责落库与索引，不感知各体系的规则结构。
- **框规格强约束联动（Phase 3.5）**：当前 `fs62Errors` 要求框规格与 `fs62Defaults` 完全一致，开放新增/停用规格必须先落地 `splitExactly` 精确拆分校验，两者在 FS62 provider 内部联动，不影响本方案的通用层结构。
- **不引入的能力**：不做动态插件加载、低代码规则编辑器或脚本执行，与改造方案 §6.8 的结论一致。
- **范围控制**：本期不拆分独立算量微服务，不新增跨项目共享 SDK，不实现尚无业务需求的其他体系算法。第二体系仅作测试替身。

## 八、实施顺序

以下为 Phase 4.3 内部的实施顺序。与 Phase 3.5、4.1 已完成的能力复用同一实现，避免重复迁移。

### 第一阶段（P0）统一体系身份和数据隔离

- [x] 固化现有 FS62 代表性输入、物料结果、计算依据及待核事项，作为回归基准。
- [x] 扩展现有产品体系入口，注册 FS62，校验编码和别名冲突。
- [x] 贯通体系上下文，改造仓储查询、事务锁、草稿、发布、恢复及样本归属检查。
- [x] 补齐两表 Schema 版本、存量回填、冻结默认值、迁移链和幂等初始化。

### 第二阶段（P0）统一算量与校验

- [x] 封装 FS62 Provider，迁入标准案例、专属校验和 SKU 提取，保持现有算法。
- [x] 统一试算、正式算量和客户端预览入口，实现结构化事项、差异比较及发布门禁。
- [x] 管理端路由移除 FS62 类型依赖，协同更新调用端契约和错误提示。

### 第三阶段（P1）管理端切换与第二体系验证

- [x] 提供体系能力查询，抽出管理端组件注册表和 FS62 业务 Tab。
- [x] 使用独立 Schema、标准案例和 Tab 的测试体系，验证切换、隔离和不支持状态。
- [x] 在 `tests/architecture/module-boundaries.test.ts` 检查通用规则模块及管理端规则路由不直接导入具体体系实现。注册表冲突用单元测试覆盖，真实字典映射、事务锁和隔离用集成测试覆盖。

## 九、验收清单

- [x] FS62 改造前后，固定输入的物料、数量、计算依据及待核事项一致。
- [x] 同体系、布局、几何版本、物料快照、规则配置和引擎版本下，管理端试算与正式算量结果一致。
- [x] 第二测试体系可独立注册、解析配置、运行专属案例并分发算量，通用业务逻辑无需增加体系判断。
- [x] 两个体系可拥有相同规则版本号，查询与恢复均命中各自的快照。
- [x] 保存、放弃、恢复和发布草稿互不影响，同体系过期修订仍返回冲突。
- [x] 其他体系的设计、BOM 样本不能用于当前体系试算。
- [x] 切换体系时 Tab、配置、案例、草稿和修订号正确隔离，迟到的旧请求不会覆盖当前页面。
- [x] 旧六参数规则迁移结果可重复，最新默认值变化不影响结果，恢复不改写历史版本。
- [x] 未知未来 Schema、缺失迁移步骤及非法结构均明确失败。
- [x] 未注册体系不回退 FS62，缺少组件时禁止编辑，重复编码或别名冲突可被检测。
- [x] 新体系初始化可重复执行，不覆盖已有规则和草稿。
- [x] 校验错误阻止发布，Warning 确认与对应修订或清单版本绑定。
- [x] 历史 BOM 查看及导出保持归档结果。
