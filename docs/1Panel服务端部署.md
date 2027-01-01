# 1Panel 服务端部署手册（boothapi.baolinfeng.cn）

> 适用：已装好 1Panel（含 OpenResty），参展商端、管理端静态文件已上线。
> **升级现有阿里云站点，先看 [阿里云 1Panel 发布清单](阿里云1Panel发布清单.md)。** 该站点使用两个独立静态网站和 Windows 渲染节点。首次部署先按第 0.1 节准备数据。仅整体迁移到空环境时使用第 7 节。

---

## 0. 部署全景

```
浏览器 ── HTTPS ── 1Panel OpenResty（host 网络）
  ├─ boothai.baolinfeng.cn     参展商端静态网站（已上线）
  ├─ boothadmin.baolinfeng.cn  管理端静态网站（已上线）
  └─ boothapi.baolinfeng.cn    反向代理（本文新建）
       ├─ /booth-assets/*  → 127.0.0.1:19000  Silo（私有桶的签名下载）
       └─ /*               → 127.0.0.1:3000   API

Docker 网络 1panel-network：
  1Panel 应用：PostgreSQL · Redis      ← 应用商店安装
  1Panel 容器：silo                    ← 容器页面创建
  1Panel 编排：booth-ai（api + worker） ← 本地打包的服务端镜像
```

| 域名 | 用途 |
|------|------|
| `boothai.baolinfeng.cn` | 参展商端，出现在 `CORS_ORIGINS`、`CLIENT_PUBLIC_URL` |
| `boothadmin.baolinfeng.cn` | 管理端，出现在 `CORS_ORIGINS` |
| `boothapi.baolinfeng.cn` | API + 文件下载，出现在 `S3_PUBLIC_ENDPOINT`、两个前端的构建配置 |

> 三个域名必须同属 `baolinfeng.cn`：在线客服的访客令牌放在 `SameSite=Lax` 的 Cookie 里，前端和 API 同站才会带上。

文件链接是基于 `S3_PUBLIC_ENDPOINT` 的签名 URL（`https://boothapi.baolinfeng.cn/booth-assets/<key>?X-Amz-...`），由 OpenResty 原样转发给 Silo，不需要单独的文件域名。代理时 **Host、路径、查询参数都不能改**，否则签名校验失败。

---

### 0.1 每次发布要带哪些文件和数据

**按改动范围分别发布客户端、管理后台、服务端和渲染节点，沿用线上数据库、对象存储、Redis 和密钥。** 服务端镜像不含两个前端或 Blender。本地修改过的业务配置不会随镜像发布。需要同步的配置先核对差异，再通过管理端维护或导入，避免用开发库覆盖线上数据。

| 交付物 | 包含内容 | 何时准备、放在哪里 |
| --- | --- | --- |
| `booth-server-<版本>.tar` | Node.js 运行环境、编译后的 API / Worker 与脚本、生产依赖、SQL 迁移及脚本写入的 SMTP 默认配置 | 每次服务端发布导入 1Panel 镜像；同一镜像启动两个进程 |
| 编排与密钥 | 数据服务地址、凭据、会话密钥、AI 加密密钥、域名与功能开关 | 首次配置，升级保留。迁移已有 AI 供应商时必须保留源库对应的 `AI_MODEL_ENCRYPTION_KEY`。密钥通过受控渠道单独交付 |
| `booth.dump` 和 `silo-export.tar.gz` | 同一停写窗口导出的 PostgreSQL `booth` 库与 Silo `booth-assets` 私有桶 | 仅在需要整体迁移原环境时成对交付，按第 7 节恢复到空库、空桶。全新部署可按下表直接初始化 |
| FS62 渲染节点 | 与服务端版本匹配的 `apps/fs62-renderer/` 脚本、Node.js、Blender、独立令牌和节点配置 | 启用三维渲染时单独部署到内网节点，见第 4.1 节。更新渲染协议或脚本时同步升级节点 |
| 参展商端与管理端 | 两个前端各自的静态构建产物 | 页面、接口契约或构建变量变化时分别更新静态网站。客户端开关见第 1 节 |

**业务数据核对表**。迁移 SQL 只提供表结构和脚本中明确写入的初始值。若只需要复用基础配置，按下表逐项准备，避免夹带测试用户、项目或待投递任务。

| 功能 | PostgreSQL 中的数据 | 还需交付或核对的文件 |
| --- | --- | --- |
| 账号与系统配置 | 角色及操作权限、字典与多语言条目、签到积分、项目分配、客服设置 | 核对外部登录地址和线上角色授权。外部账号系统独立运行 |
| AI 生成与翻译 | 供应商及加密凭据、模型、用途分配与定价、提示词、生成设置 | 新环境可在后台重新配置；确认各用途可用，禁止把供应商密钥写入前端或业务数据包说明 |
| 标准方案 | 方案、规格、清单、审核状态、设计模板、资产版本和渲染复核记录 | 效果图、蒙版、报馆图及底稿、平面素材、模型和已有版本文件 |
| 展台设计 | 官方画面模板、展具和渲染资源登记、产品体系、物料档案、算量规则草稿与发布版本 | 在「展台设计」核对默认场景 `.blend`、实体零件库 `.blend`、所需 STL、展具 `.blend` 和缩略图。物料档案可用工作簿导入，核对规则已发布 |
| 存量业务 | 设计记录和草稿、清单版本、用户与积分、生成任务、询价项目、报价、客服会话和通知 | 保留原对象键及版本对应的参考图、生成图片、设计附件、渲染图、GLB、项目附件等。仅迁数据库会出现记录可见但文件打不开 |

Redis 队列、会话、开发机根目录 `.env`、`.local/`、日志和渲染临时目录均不放入服务端镜像。跨环境迁移前先核对在途任务与邮件、Webhook 待投递记录，恢复后 Worker 会继续处理数据库中的待办。全新环境只需按所启用的功能配置基础资料。

## 1. 前置检查

- 服务器时间准确（`timedatectl status`），S3 签名与会话都依赖时间。
- `boothapi.baolinfeng.cn` 的 A 记录指向服务器（大陆服务器需备案）。
- 安全组只开放 80、443（SSH、面板端口仅限自己 IP）。`3000`、`5033`、`5432`、`6379`、`19000`、`19001` 都不要对公网开放。
- 1Panel → 容器 中确认 OpenResty 是 `host` 网络，否则代理 `127.0.0.1` 会 502。
- 服务器能访问 `https://api.lingtong.net.cn`（灵通登录）和所用的 AI 供应商接口。
- CPU 架构：`uname -m`，`x86_64` 或 `aarch64`，第 3 步打包时要对应。
- 参展商端用 history 路由，静态网站必须回退到 `index.html`，否则站内跳转正常、刷新子页面（如 `/history/designs`）却返回 nginx 404。网站 → `boothai.baolinfeng.cn` → 伪静态，选「自定义」填入下面内容并保存。若校验报 `duplicate location "/"`，改为在「配置文件」原有的 `location /` 里加 `try_files` 这一行。管理端用 hash 路由，不需要配置。

  ```nginx
  location / {
      try_files $uri $uri/ /index.html;
  }
  ```

---

### 1.1 核对前端构建配置

现有阿里云站点的两个包分别是 `client.tar.gz` 和 `admin.tar.gz`。按 [发布清单第 2 节](阿里云1Panel发布清单.md#build) 操作，尤其要检查管理端生成的 `_app-config*.js`。禁止把根目录 `.env` 或服务端镜像上传到静态站点目录。

仓库生产配置默认使用同源路径（client 为 `/`，admin 为 `/api`）。本文采用独立 API 域名，在各前端构建环境中设置下列变量后重新构建并发布。若继续用同源路径，两个静态网站都要把 `/api/` 原样代理到 API，并沿用第 5 节的 SSE 设置，避免请求被静态网站回退规则接管。

| 构建位置 | 变量 | 本文部署值 |
| --- | --- | --- |
| `apps/client` | `VITE_API_BASE_URL` | `https://boothapi.baolinfeng.cn` |
| `apps/admin/apps/web-antd` | `VITE_GLOB_API_URL` | `https://boothapi.baolinfeng.cn/api` |
| `apps/client` | `VITE_DESIGN_QUOTE_ENABLED` | 自主设计询价在生产默认关闭。启用时设为 `true`，并同时开启第 4 节的 `DESIGN_QUOTE_ENABLED` |

## 2. 在 1Panel 安装数据服务

先在 1Panel 终端生成后面要用的随机值，记到密码管理器里：

```bash
for name in SESSION_SECRET AI_MODEL_ENCRYPTION_KEY SILO_PASSWORD; do echo "$name=$(openssl rand -hex 32)"; done
```

### 2.1 PostgreSQL

PostgreSQL 与 Redis 是服务器上多个项目（booth-ai、nyz-rag 等）共用的 1Panel 应用，版本与本地共用基础设施 `D:/baolf/infra`、CI 保持一致：PostgreSQL 镜像为 `pgvector/pgvector:0.8.7-pg18`（PostgreSQL 18 + pgvector 0.8.7），Redis 为 `8.10.3`。各项目用自己的库与非超级用户账号，Redis 按项目分逻辑库（booth-ai 为 0 号）。已安装则跳过对应步骤；从旧版本（`postgres:*-alpine`、Redis 7）升级见 [`1Panel数据服务升级.md`](1Panel数据服务升级.md)。

1. 应用商店 → PostgreSQL → 安装，版本选 **18**，**不要勾选「端口外部访问」**；高级设置中编辑 compose 文件，把镜像 `postgres:18.x-alpine` 改为 `pgvector/pgvector:0.8.7-pg18`。不要用应用商店里单独的 pgvector 应用（另占一份内存，且不在 1Panel 数据库页面里管理）。
2. 数据库 → PostgreSQL → 创建数据库：名称 `booth`，用户 `booth`，密码用 1Panel 生成的即可（只含字母数字，免得在 URL 里转义）。
3. 1Panel 创建的账号可能带 `SUPERUSER`，在终端去掉并确认（容器名在 容器 列表里看，形如 `1Panel-postgresql-xxxx`）：

   ```bash
   PG=1Panel-postgresql-xxxx; ROOT=$(docker exec $PG printenv POSTGRES_USER)
   docker exec $PG psql -U $ROOT -d postgres -c "ALTER ROLE booth NOSUPERUSER NOCREATEROLE NOCREATEDB;"
   docker exec $PG psql -U $ROOT -d postgres -tAc "select rolname, rolsuper from pg_roles where rolname='booth';"   # 应为 booth|f
   ```

4. 记下**容器名**；数据库密码在 数据库 → PostgreSQL 列表的「密码」列，点眼睛图标可见。

> **不要点这个 PostgreSQL 应用的「升级」按钮**：它会按应用商店定义把镜像改回 alpine，数据目录不兼容。升级小版本时在「编辑 compose 文件」里改镜像标签，并同步本地 `D:/baolf/infra/compose.yml` 与 `infra/compose.ci.yaml`。

### 2.2 Redis

1. 应用商店 → Redis → 安装，版本选 **8.10.3**，设置密码（`openssl rand -hex 24`），**不要勾选「端口外部访问」**；宿主机端口不能与已有 Redis 冲突（已占用 6379 时改为 6380，容器间仍通过容器名的 6379 访问）。
2. 数据库 → Redis → 顶部「设置」→ 持久化：打开 **appendonly**，`appendfsync` 选 `everysec`，保存。队列数据靠它在重启后保留。
3. 在 数据库 → Redis 页面的命令终端执行 `CONFIG GET appendonly`、`CONFIG GET maxmemory-policy`，应分别为 `yes`、`noeviction`（后者是默认值，BullMQ 要求）。
4. 应用商店 → 已安装 → Redis → 参数，记下密码；容器名在 容器 列表里看（形如 `1Panel-redis-xxxx`）。

> 这个 Redis 由多个项目共用，booth-ai 固定用 0 号库（下面 `REDIS_URL` 末尾的 `/0`，与本地一致）；不要执行 `FLUSHALL`。

### 2.3 Silo

先在 1Panel 终端建好数据目录（1Panel 创建容器时不会自动建目录，缺失会报 `bind source path does not exist`）：

```bash
mkdir -p /opt/booth-ai/silo
```

然后 容器 → 容器 → 创建，按表单从上到下填（以 1Panel v2.2.5 为准）：

| 位置 | 填写 |
|------|------|
| 名称 | `silo` |
| 镜像 | 勾选「手动输入」，填 `pgsty/silo:RELEASE.2026-09-16T00-00-00Z`（拉取失败时先在 容器 → 配置 里设置镜像加速） |
| 端口 | 保持「暴露端口」，点「添加」两次：<br>服务器 `127.0.0.1:19000` → 容器 `9000`<br>服务器 `127.0.0.1:19001` → 容器 `9001`（控制台，可不加）<br>服务器一栏必须带 `127.0.0.1:`，且**前后不能有空格**，否则报「请输入合法的 ip 地址」 |
| 「网络」标签 | 把 `bridge` 改成 `1panel-network` |
| 「挂载」标签 | 添加：服务器 `/opt/booth-ai/silo` → 容器 `/data`，读写 |
| 「命令」标签 | Command 填 `server /data --console-address :9001`，Entrypoint 留空 |
| 「标签 & 环境变量」标签 | 环境变量添加两条：`MINIO_ROOT_USER=booth`、`MINIO_ROOT_PASSWORD=<SILO_PASSWORD>` |
| 「重启规则」标签 | 一直重启 |

确认后，容器列表里 `silo` 为「已启动」、端口显示 `127.0.0.1:19000-19001`；日志中出现 `API: http://...:9000` 即正常（`WARNING: Host local has more than 0 drives of set` 是单盘部署的固定提示，忽略）。

存储桶 `booth-assets` 不用手动建，API 启动时会自动创建（私有桶）。

---

## 3. 本地打包服务端镜像（Windows PowerShell）

打包产物统一放在仓库根目录的 `release/`（已在 `.gitignore` 中忽略）：

```powershell
cd D:\baolf\lingtong\booth-ai
$v = Get-Date -Format 'yyyyMMdd-HHmmss'   # 记录版本号，供第 4 节使用
./scripts/package-server.ps1 -Version $v
# 服务器是 aarch64 时：./scripts/package-server.ps1 -Version $v -Platform linux/arm64
```

打包需要 Docker Buildx。根目录 `.env` 必须存在，`SMTP_HOST`、`SMTP_FROM` 必填，填写 `SMTP_USER` 时还需 `SMTP_PASSWORD`。脚本自动读取根目录 `.env`，把 `SMTP_HOST`、`SMTP_PORT`、`SMTP_SECURE`、`SMTP_USER`、`SMTP_PASSWORD`、`SMTP_FROM` 保存到生产镜像，导出为 `release/booth-server-<版本>.tar`。本地邮件能发送且 `.env` 配置完整时，线上 Worker 无需再填写 SMTP 参数。每次打包都会重新读取邮件配置，修改 SMTP 后需重新打包发布。

只有这 6 项会写入镜像，不包含本地数据库、Redis、S3、会话密钥及 `CLIENT_PUBLIC_URL`；邮件链接使用下面编排里的线上地址。镜像和 tar 含邮件凭据，按含密码文件保管。生产打包统一使用脚本，它负责传入邮件配置并刷新配置缓存，避免继续用原来的裸 `docker build` 命令漏带配置。

1Panel 的「导入镜像」只能选服务器上的文件，所以分两步：

1. 系统 → 文件，进入 `/opt/booth-ai`，点「上传」把 `release/booth-server-<版本>.tar` 传上去。
2. 容器 → 镜像 → 导入镜像，路径选 `/opt/booth-ai/booth-server-<版本>.tar`，导入。镜像列表出现 `booth-ai-server:<版本>` 后，在文件管理里删掉服务器上的 tar。本地 `release/` 里的旧 tar 留最近一两个用于回滚即可。

---

## 4. 编排部署 API + Worker

1Panel → 容器 → 编排 → 创建编排，名称 `booth-ai`，选择「编辑」，粘贴下面的内容并替换所有 `<...>`。

> 本地 `.local/1panel/docker-compose.yml` 可能是旧快照。升级时以线上正在使用的编排为准，先备份再修改版本和必要字段，保留渲染网络与令牌挂载。**不要把真实密钥写回本文档。**

```yaml
x-server: &server
  image: booth-ai-server:<版本>   # 发布新版本时只改这一处
  pull_policy: never
  init: true
  restart: unless-stopped
  networks: [1panel-network]
  logging:
    driver: json-file
    options: { max-size: '20m', max-file: '5' }
  environment:
    NODE_ENV: production
    LOG_LEVEL: info
    TRUST_PROXY: '1'
    DATABASE_URL: postgres://booth:<数据库密码>@<PostgreSQL 容器名>:5432/booth
    REDIS_URL: redis://:<Redis 密码>@<Redis 容器名>:6379/0
    S3_ENDPOINT: http://silo:9000
    S3_PUBLIC_ENDPOINT: https://boothapi.baolinfeng.cn
    S3_BUCKET: booth-assets
    S3_ACCESS_KEY: booth
    S3_SECRET_KEY: <SILO_PASSWORD>
    SESSION_SECRET: <SESSION_SECRET>
    AI_MODEL_ENCRYPTION_KEY: <AI_MODEL_ENCRYPTION_KEY>
    EXTERNAL_API_URL: https://api.lingtong.net.cn
    CORS_ORIGINS: https://boothai.baolinfeng.cn,https://boothadmin.baolinfeng.cn
    CLIENT_PUBLIC_URL: https://boothai.baolinfeng.cn
    DESIGN_QUOTE_ENABLED: 'false'   # 开启自主设计询价时改为 'true'
    FS62_RENDER_ENABLED: 'false'    # 接入渲染节点后按第 4.1 节修改
    # 打包脚本已内置本地 SMTP；以下仅用于覆盖镜像中的配置
    # 465 端口 SMTP_SECURE 为 'true'，587 为 'false'
    # SMTP_HOST: smtp.example.com
    # SMTP_PORT: '465'
    # SMTP_SECURE: 'true'
    # SMTP_USER: ...
    # SMTP_PASSWORD: ...
    # SMTP_FROM: 灵通展台 <noreply@example.com>
    # PROJECT_NOTIFICATION_WEBHOOK_URL: https://...
    # PROJECT_NOTIFICATION_WEBHOOK_SECRET: 至少 32 字节

services:
  api:
    <<: *server
    # 每次启动先执行数据库迁移和建桶（都是幂等的），成功后再启动 API
    command: [sh, -c, 'node dist/scripts/migrate.js && node dist/scripts/storage-init.js && exec node dist/api.js']
    ports:
      - '127.0.0.1:3000:3000'
    healthcheck:
      test: [CMD, node, -e, "fetch('http://127.0.0.1:3000/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 10s
      timeout: 5s
      retries: 30
      start_period: 30s

  worker:
    <<: *server
    command: [node, dist/worker.js]
    # 让进行中的 AI 调用跑完；worker 内部 170 秒兜底退出
    stop_grace_period: 180s
    depends_on:
      api:
        condition: service_healthy
    healthcheck:
      test: [CMD, node, -e, "process.exit(Date.now()-require('node:fs').statSync('/tmp/worker-ready').mtimeMs<30000?0:1)"]
      interval: 10s
      timeout: 5s
      retries: 12
      start_period: 20s

networks:
  1panel-network:
    external: true
```

保存后 1Panel 会执行 `docker compose up -d`。worker 等 api 健康后才启动，首次部署要多等一两分钟（要跑完全部迁移）。

`booth-ai-api-1` 的日志里依次出现 `Applied migration ...`、`Database migrations ready`、`Private storage bucket ready`、`Server listening at http://...:3000` 即成功。`FastifyDeprecation` 和 `strict mode: use allowUnionTypes` 两类提示不影响运行。

> - 密码里若有 `$`，在 YAML 中要写成 `$$`；有 `@ : / #` 等字符时，`DATABASE_URL`/`REDIS_URL` 里要做 URL 编码。
> - `AI_MODEL_ENCRYPTION_KEY` 用来加密数据库里的 AI 供应商凭据，**上线后不能再改**，要和数据库备份一起保存。要迁移本地数据时必须填本地 `.env` 里的值（见第 7 节）。
> - `SESSION_SECRET` 改了所有用户需要重新登录。
> - `S3_PUBLIC_ENDPOINT` 不要带 `/booth-assets`；`CORS_ORIGINS` 不带末尾 `/`、不能用通配符。
> - 生产环境不注册 Swagger `/docs`，属正常。
> - 编排中显式设置的 SMTP 参数优先于镜像内置值；没有配置时自动使用打包值。需要禁用邮件时，在共享 `environment` 中设置 `SMTP_HOST: ''`。API 和 Worker 必须使用同一份邮件配置。

---

### 4.1 可选：接入 FS62 三维渲染

> 下方 `5033` 适用于直接连接内网 Bridge。阿里云原站已通过 SSH 反向隧道连接 Windows，使用 `booth-render-private` 和 `15033`。更新前请核对 [生产渲染节点](阿里云1Panel发布清单.md#renderer)，不要用通用示例覆盖线上编排。

生产镜像没有 Blender 和渲染脚本。使用内网 Bridge 时，API 与 Worker 都要能读取同一令牌，Worker 还要能连接渲染节点。未接入时保留 `FS62_RENDER_ENABLED: 'false'`，三维模型生成和依赖渲染的转方案操作会受限。

1. 按 [FS62 渲染器说明](../apps/fs62-renderer/README.md) 在内网节点安装 Node.js 24 和 Blender，部署同版本脚本。设置 `FS62_BRIDGE_DATA_DIR` 为私有持久化目录，`FS62_BRIDGE_ASSET_ORIGINS=https://boothapi.baolinfeng.cn`，确认节点能下载该域名下的签名资源。仅允许服务端通过受保护的内网连接访问 `5033`。
2. 将节点使用的独立令牌文件安全同步到 1Panel 主机 `/opt/booth-ai/secrets/fs62-bridge-token`。令牌至少 48 个字符。先确认是普通文件，且镜像内的 `node` 用户可读。使用下面的只读挂载，不在编排文本内填写令牌。
3. 在第 4 节 **已有的** `x-server` 下合并以下字段。`volumes` 与 `environment` 同级，保留原有环境变量，替换原来的 `FS62_RENDER_ENABLED`。将地址换成容器可访问的实际内网地址。重建 API 和 Worker。

```yaml
x-server: &server
  volumes:
    - /opt/booth-ai/secrets/fs62-bridge-token:/run/secrets/fs62_bridge_token:ro
  environment:
    FS62_RENDER_ENABLED: 'true'
    DESIGN_RENDER_MODE: bridge
    FS62_BRIDGE_URL: http://<渲染节点内网地址>:5033
    FS62_BRIDGE_TOKEN_FILE: /run/secrets/fs62_bridge_token
    DESIGN_RENDER_CONCURRENCY: '1'
```

在 1Panel 主机执行下面的只读检查，容器名按实际替换。只输出状态码，两项均应为 200。API 的 `/health/ready` 仅检查数据库、Redis 和对象存储，无法代替渲染节点检查。

```bash
docker exec booth-ai-worker-1 node -e '
const fs = require("node:fs");
const token = fs.readFileSync(process.env.FS62_BRIDGE_TOKEN_FILE, "utf8").trim();
(async () => {
  for (const path of ["/health/ready", "/capacity"]) {
    const res = await fetch(new URL(path, process.env.FS62_BRIDGE_URL), {
      headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(5000)
    });
    console.log(path, res.status);
    if (!res.ok) process.exitCode = 1;
  }
})().catch(() => { console.error("Bridge check failed"); process.exitCode = 1; });'
```

## 5. 1Panel 网站：`boothapi.baolinfeng.cn`

### 5.1 创建网站与证书

1. 网站 → 创建网站 → **反向代理**：主域名 `boothapi.baolinfeng.cn`，代理地址 `http://127.0.0.1:3000`。
2. 网站 → 证书：申请 `boothapi.baolinfeng.cn` 的证书；进入网站 → HTTPS 启用，勾选 HTTP 自动跳转 HTTPS。

### 5.2 代理规则

进入网站后按下面顺序改，**顺序不能乱**：第 1 步定义的 `$booth_cors_origin` 变量，第 3 步的规则会用到，先加规则会导致配置校验失败。每次保存 1Panel 都会先校验 nginx 配置，失败时不会生效。

**第 1 步：配置文件。** 点顶部「配置文件」，在 `server { ... }` 最后一行 `include /www/sites/boothapi.baolinfeng.cn/proxy/*.conf;` 的**上面**插入下面这段，保存：

```nginx
client_max_body_size 64m;   # 后端上传上限 50 MiB，代理层留余量

set $booth_cors_origin "";
if ($http_origin ~* "^https://(boothai|boothadmin)\.baolinfeng\.cn$") {
    set $booth_cors_origin $http_origin;
}
```

> 若保存时报 `"client_max_body_size" directive is duplicate`，说明文件里原本就有，改原来那行的值并删掉新加的这行。

**第 2 步：root 规则。** 基本 → 反向代理，root（`/` → `http://127.0.0.1:3000`）这一行点「源文」，整段替换为：

```nginx
location ^~ / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection "";
    # 任务进度与在线客服使用 SSE 长连接，必须关闭缓冲
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
}
```

**第 3 步：assets 规则。** 点「创建」，代理设置填：

| 字段 | 值 |
|------|----|
| 名称 | `assets` |
| 匹配规则 | `^~` |
| 前端请求路径 | `/booth-assets/` |
| 后端代理地址 | `http` + `127.0.0.1:19000` |
| 后端域名 | `$host`（保持默认，**不能改**，否则签名校验失败） |

确认后列表里多出 assets 一行，点它的「源文」，整段替换为：

```nginx
location ^~ /booth-assets/ {
    # proxy_pass 末尾不带路径：URI 原样转发，Host 保持 boothapi.baolinfeng.cn，签名才能校验通过
    proxy_pass http://127.0.0.1:19000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 300s;

    # 前端用 fetch 下载签名文件时需要 CORS；只放行两个前端域名
    proxy_hide_header Access-Control-Allow-Origin;
    proxy_hide_header Access-Control-Allow-Credentials;
    proxy_hide_header Access-Control-Allow-Methods;
    proxy_hide_header Access-Control-Allow-Headers;
    proxy_hide_header Access-Control-Expose-Headers;
    add_header Access-Control-Allow-Origin $booth_cors_origin always;
    add_header Access-Control-Allow-Methods "GET, HEAD, OPTIONS" always;
    add_header Access-Control-Allow-Headers "Range, Content-Type" always;
    add_header Access-Control-Expose-Headers "ETag, Content-Length, Content-Range, Content-Disposition" always;
    add_header Vary Origin always;
    if ($request_method = OPTIONS) {
        return 204;
    }
}
```

两条规则别贴反了：

| 规则 | 源文第一行 | proxy_pass |
|------|-----------|------------|
| root | `location ^~ / {` | `http://127.0.0.1:3000` |
| assets | `location ^~ /booth-assets/ {` | `http://127.0.0.1:19000` |

---

## 6. 验证与验收

在任意能上网的终端执行：

```bash
B=https://boothapi.baolinfeng.cn
curl -sS $B/health/ready; echo
# {"status":"ok","checks":{"database":"ok","redis":"ok","storage":"ok"}}
curl -sS $B/booth-assets/
# Silo 返回的 XML <Code>AccessDenied</Code>（私有桶）属正常；若是 JSON 的 404，说明 assets 规则没生效、请求落到了 API
curl -sS -i -X OPTIONS $B/booth-assets/x.png -H 'Origin: https://boothadmin.baolinfeng.cn' -H 'Access-Control-Request-Method: GET' | grep -i access-control-allow-origin
# access-control-allow-origin: https://boothadmin.baolinfeng.cn
curl -sS -i -X OPTIONS $B/api/v1/client/auth/login -H 'Origin: https://boothai.baolinfeng.cn' -H 'Access-Control-Request-Method: POST' | grep -i access-control-allow-origin
# access-control-allow-origin: https://boothai.baolinfeng.cn
curl -sS $B/api/v1/admin/me; echo
# 401，reason 为 AUTH_REQUIRED
curl -sS -o /dev/null -w '%{http_code}\n' https://boothai.baolinfeng.cn/history/designs
# 200；404 说明参展商端没配 index.html 回退（见第 1 节）
```

用 Silo 凭据生成一个指向不存在对象的签名 URL 再访问，应返回 `NoSuchKey`（签名通过、只是没有文件）；返回 `SignatureDoesNotMatch` 则是代理改了 Host 或路径。

验收清单：

- [ ] 1Panel 容器列表中 api、worker 为 healthy，PostgreSQL、Redis、silo 运行中
- [ ] 两个前端登录、登出正常，请求地址是 `https://boothapi.baolinfeng.cn/api/v1/...`，无 CORS 报错
- [ ] 方案图片能显示，链接是 `https://boothapi.baolinfeng.cn/booth-assets/...`（不能出现 `localhost`、`silo`）
- [ ] 清单/素材下载正常
- [ ] 提交一次换主题/画稿任务：进度实时更新（SSE 没被缓冲），积分结算正确
- [ ] 在线客服：刷新页面后会话还在
- [ ] 能收到询价回执邮件；后台「保存并发送报价」后收到带 Excel 附件的报价邮件，时间线出现投递成功

首次业务配置：用灵通账号登录管理端（账号需在灵通拥有已授权角色，`ROLE_ADMIN` 也按已保存的权限生效；系统没有默认管理员账号），全新库时再配置 AI 供应商/模型/用途、导入方案与素材。

---

按启用范围补充验收，涉及外部调用、积分和邮件时使用已授权的测试账号与收件人。

- [ ] 展台设计可新建、自动保存、刷新恢复并保存为设计记录。概念图、平面识图和背景图任务的进度与结果可查看。
- [ ] 在后台核对物料档案与已发布的算量规则，使用已知布局检查清单数量、物料匹配和 Excel 导出。
- [ ] 已接入 Bridge 时，生成一次结构和完整展台，检查渲染图和 GLB 下载。需要转方案时，核对授权、转出的草稿与渲染复核结果。
- [ ] 已启用自主设计询价时，登录后从设计记录核对清单并申请报价，确认后台项目能查看设计快照、清单与附件。
- [ ] 客服发送设计卡片后，坐席能看到对应设计上下文。

### 6.1 对照源端与目标端的数据

在两端的 `booth` 库执行以下只读 SQL。整体迁移时对比同一批数据；全新部署按实际业务范围检查。数量一致后，仍需抽查方案图片、历史附件、展具和模型能否下载。物料档案为空时，确认是否需要导入物料编码、单位及参考价格，不能用规则版本数代替档案数。

```sql
SELECT 'schemes' AS item, count(*) AS total FROM schemes
UNION ALL SELECT 'asset_versions', count(*) FROM asset_versions
UNION ALL SELECT 'design_records', count(*) FROM design_records
UNION ALL SELECT 'design_canvas_templates', count(*) FROM design_canvas_templates
UNION ALL SELECT 'design_fixtures', count(*) FROM design_fixtures
UNION ALL SELECT 'design_bom_rule_versions', count(*) FROM design_bom_rule_versions
UNION ALL SELECT 'design_material_mappings', count(*) FROM design_material_mappings
UNION ALL SELECT 'design_pending_materials', count(*) FROM design_pending_materials
UNION ALL SELECT 'design_renderer_assets/' || category, count(*) FROM design_renderer_assets GROUP BY category
ORDER BY item;
```

## 7.（可选）迁移本地开发数据

**仅适用于已确认需要整体复制源环境、目标库和目标桶为空的首次部署。** 已有业务的服务器按第 8.1 节升级。先暂停源端写入，等生成、渲染和投递任务收尾后停源 API 与 Worker，在同一停写窗口导出库和桶。保留对应的 `AI_MODEL_ENCRYPTION_KEY`。不要把本地 Redis 整库复制到共享实例。

本地导出前确认 `release/booth.dump`、`release/silo-export*`、容器内 `/tmp/booth.dump` 和 `/tmp/export` 没有上次的残留。每条命令成功后再执行下一条。在仓库根目录使用 PowerShell：

```powershell
cd D:\baolf\lingtong\booth-ai
New-Item -ItemType Directory -Force release | Out-Null
# 数据库（在容器内生成再拷出，不要用 PowerShell 的 > 重定向）
docker exec infra-postgres pg_dump -U booth -d booth -Fc -f /tmp/booth.dump
docker cp infra-postgres:/tmp/booth.dump ./release/booth.dump
docker exec infra-postgres pg_restore --list /tmp/booth.dump | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Invalid database archive" }
docker exec infra-postgres rm /tmp/booth.dump
# 对象存储（Silo 镜像自带 mc，凭据取容器自己的环境变量）
docker compose --env-file .env -f infra/compose.dev.yaml exec -T silo sh -ec 'mkdir /tmp/export && mc alias set src http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" && mc mirror src/booth-assets /tmp/export'
docker compose --env-file .env -f infra/compose.dev.yaml cp silo:/tmp/export ./release/silo-export
tar -czf release/silo-export.tar.gz -C release/silo-export .
Get-FileHash -Algorithm SHA256 release/booth.dump, release/silo-export.tar.gz
```

把 `release/` 下的 `booth.dump`、`silo-export.tar.gz` 上传到服务器 `/opt/booth-ai/`，然后在 1Panel 终端执行（`PG` 换成第 2.1 步记下的容器名）：

```bash
cd /opt/booth-ai
PG=1Panel-postgresql-xxxx

# 与本地 Get-FileHash 结果逐项比对，一致后再继续
sha256sum booth.dump silo-export.tar.gz
docker cp booth.dump $PG:/tmp/booth.dump
docker exec $PG pg_restore -U booth -d booth --no-owner --no-privileges --exit-on-error /tmp/booth.dump
docker exec $PG rm /tmp/booth.dump

mkdir silo-export && tar -xzf silo-export.tar.gz -C silo-export
docker exec silo test ! -e /tmp/import && docker cp silo-export silo:/tmp/import
docker exec silo sh -c 'mc alias set dst http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" && mc mb --ignore-existing dst/booth-assets && mc mirror /tmp/import dst/booth-assets'

# 恢复后记录最近一次迁移，启动后再次核对
docker exec "$PG" psql -U booth -d booth -Atc 'SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1;'
```

启动 Worker 前，核对待发邮件、通知、AI 任务及收件人，确认允许在目标环境继续处理。按第 4 节启动编排，迁移只会补跑缺少的版本，若报 checksum mismatch，说明本地库与当前代码的迁移文件不一致，先排查，不要手改 `schema_migrations`。

---

验收后清理本地 `release/`、源 Silo 容器 `/tmp/export`、目标 Silo 容器 `/tmp/import` 和服务器 `/opt/booth-ai/` 下本次生成的临时导出文件。保留受控备份。

## 8. 日常运维

### 8.1 发布新版本

阿里云原站按 [发布清单](阿里云1Panel发布清单.md) 选择发布范围。仅静态文件变动时备份并切换对应网站即可。以下步骤适用于服务端升级。

1. 记录当前镜像、编排、渲染节点版本和数据库迁移位置。按第 3 节导入新镜像；涉及前端、渲染或基础资料变更时，对照第 0.1 节准备配套交付物。
2. 暂停新任务和业务写入，等待在途任务结束，停止旧 Worker 和 API。按第 8.2 节备份。Worker 停机有 170 秒内部上限，编排留 180 秒；长时间渲染应提前排空。
3. 在 1Panel 编排中修改 `image` 版本并核对新增变量。涉及 Bridge 升级时，在新版 Worker 消费前更新渲染节点。从迁移 179 之前的版本升级时，确保 API 已执行 `179_design_render_execution.sql`，且 Bridge 支持执行 ID 后再放行新任务。
4. 启动编排。查看 API 迁移日志和 `schema_migrations`，与本次发布的 `apps/server/migrations/` 文件核对。按第 6 节检查 API、Worker、渲染节点及业务，再恢复流量。保留上一版镜像与备份。

**回滚**：只有数据库结构和数据仍兼容旧程序时才直接切回旧镜像。否则保持停写，先保留故障现场与升级后的新增数据，再恢复匹配的数据库、对象存储、密钥和编排，切回配套的前端与 Bridge。检查队列及邮件投递状态，避免重复执行。不要修改已执行迁移的校验和。

### 8.2 备份

备份以下内容，并记录对应的镜像版本和备份时间。

| 内容 | 位置 | 说明 |
|------|------|------|
| 数据库 | PostgreSQL → `booth` | 业务数据 |
| 对象存储 | `/opt/booth-ai/silo` | 方案资产、设计附件、渲染与生成结果、项目文件等完整对象数据 |
| 编排目录 | 编排 `booth-ai` 所在目录（编排页面点「目录」可见，一般是 `/opt/1panel/docker/compose/booth-ai`） | `docker-compose.yml` 中的配置与密钥，尤其是 `AI_MODEL_ENCRYPTION_KEY` |
| 两个静态网站 | `/opt/1panel/www/sites/boothai.baolinfeng.cn/index`、`/opt/1panel/www/sites/boothadmin.baolinfeng.cn/index` | 保留各自整套文件，包括入口、运行时配置和带哈希的 JS、CSS |
| 渲染节点（启用时） | 令牌挂载源文件、节点配置及脚本版本 | 单独保管，编排目录备份不包含外部挂载文件 |

> 丢了 `AI_MODEL_ENCRYPTION_KEY`，数据库里已加密的 AI 凭据就无法恢复。恢复数据库前先在编排里停止 `booth-ai`，在 数据库 → PostgreSQL → 备份列表 中恢复后再启动。

共享 Redis 保留 AOF 持久化。恢复时核对队列与数据库任务状态，不能假设所有在途任务都会自动重建。不要回灌其他项目的逻辑库。

#### 8.2.1 手动备份（目前的做法）

发布新版本、改数据服务之前都要做一次。命令在 1Panel 终端执行。

1. **数据库**：数据库 → PostgreSQL → `booth` 行的「备份列表」→「备份」，状态为「成功」即可。
2. **核对加密密钥**：本地 `.local/1panel/docker-compose.yml` 里有一份带密钥的编排。在服务器和本地分别执行下面这行，比对哈希前 12 位，相同说明本地那份密钥有效（只输出哈希，不显示密钥）：

   ```bash
   COMPOSE_DIR=$(docker inspect booth-ai-api-1 --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'); echo "$COMPOSE_DIR"
   grep -E '^\s*AI_MODEL_ENCRYPTION_KEY:' "$COMPOSE_DIR/docker-compose.yml" | tr -d ' \r' | sha256sum | cut -c1-12
   ```

   本地（Git Bash，仓库根目录）：`grep -E '^\s*AI_MODEL_ENCRYPTION_KEY:' .local/1panel/docker-compose.yml | tr -d ' \r' | sha256sum | cut -c1-12`

3. **打包对象存储和编排目录**。确认 `COMPOSE_DIR` 指向正确的编排目录，业务保持停写。在 1Panel 停止 Silo 后再执行下面的目录备份。若采用第 7 节的对象级导出，保持 Silo 运行并跳过第一条 `tar` 命令。

   ```bash
   du -sh /opt/booth-ai/silo
   umask 077
   TS=$(date +%F-%H%M%S); mkdir -p /opt/booth-ai/backup && cd /opt/booth-ai/backup
   tar -czf silo-$TS.tar.gz -C /opt/booth-ai silo
   tar -czf booth-ai-compose-$TS.tar.gz -C "$COMPOSE_DIR" .
   ls -lh
   ```

   备份后先启动 Silo。若正在升级，回到第 8.1 节继续发布；仅做备份时再启动 API 和 Worker。

4. **下载到本地**：数据库备份在「备份列表」里点「下载」；两个 tar 包在 系统 → 文件 → `/opt/booth-ai/backup` 中勾选下载。服务器上行只有 3 Mbps（约 0.35 MB/s），silo 越大下载越久。编排包和数据库备份含密钥与业务数据，放在不同步到公开网盘的位置。
5. 确认本地文件能打开后，删除服务器上 `/opt/booth-ai/backup` 里的旧文件，避免占满磁盘。

#### 8.2.2 自动备份（建议后续开启）

1Panel → 计划任务，按上表建三个任务：「备份数据库」选 PostgreSQL → `booth`，另外两个用「备份目录」。建议每天凌晨执行、保留 14 份，备份账号选云存储（先在 系统 → 备份账号 添加 OSS 等），只存在本机的不算备份。建好后各手动执行一次，在执行记录里确认成功。

### 8.3 诊断

- 日志、资源占用：1Panel → 容器，点对应容器。
- Worker 状态：`docker exec booth-ai-worker-1 cat /tmp/worker-status.json`
- Silo 控制台：本机 `ssh -L 19001:127.0.0.1:19001 root@服务器IP`，浏览器开 `http://localhost:19001`，用 `booth` / `SILO_PASSWORD` 登录。

---

## 9. 常见问题

| 现象 | 排查方向 |
|------|----------|
| 编排报 `pull access denied for booth-ai-server` | 镜像没导入，或 `image:` 版本号与导入的不一致 |
| 编排报 `network 1panel-network not found` | 1Panel 应用还没装过；先装 PostgreSQL/Redis 会自动创建该网络 |
| api 反复重启，日志 `Missing/Invalid ...` | 对应环境变量缺失或格式错误；`AI_MODEL_ENCRYPTION_KEY` 必须是 64 位十六进制 |
| api 日志 `Migration failed` | 数据库地址/密码不对；若是 `permission denied for schema public`，在 PostgreSQL 中执行 `ALTER DATABASE booth OWNER TO booth; ALTER SCHEMA public OWNER TO booth;`（连 `booth` 库执行后者） |
| api 日志 `Waiting for Silo` 后失败 | silo 容器没在 `1panel-network`，或 `S3_ACCESS_KEY/S3_SECRET_KEY` 与 Silo 环境变量不一致 |
| `/health/ready` 返回 503 | 看 `checks` 中 database / redis / storage 哪一项失败 |
| 参展商端刷新子页面 404 Not Found（nginx） | 参展商端网站没配伪静态 `try_files $uri $uri/ /index.html;`（见第 1 节） |
| 网站 502 | `curl 127.0.0.1:3000/health/live` 是否通；OpenResty 是否 host 网络 |
| 浏览器 CORS 报错 | `CORS_ORIGINS` 与地址栏来源是否完全一致（协议、子域名、端口） |
| 图片 403 `SignatureDoesNotMatch` | 代理改了 Host 或路径；`S3_PUBLIC_ENDPOINT` 误带 `/booth-assets`；服务器时间不准 |
| 下载文件报 CORS | 配置文件里 `if ($http_origin ...)` 的域名是否正确；响应里是否出现两个 `Access-Control-Allow-Origin` |
| 任务进度/客服消息延迟 | `/` 规则的 `proxy_buffering off` 是否生效；是否开了 CDN 或网站缓存 |
| 上传返回 413 | `client_max_body_size` 是否配置；超过 50 MiB 是业务上限 |
| 所有人共用一个限流额度（429） | 前面加了 CDN 后要重新设置 `TRUST_PROXY` |
| worker 日志提示 eviction policy | Redis 的 `maxmemory-policy` 不是 `noeviction` |
| AI 任务一直排队 | worker 是否 healthy；管理端是否已给对应用途分配模型 |
| 设计询价入口缺失或提交不可用 | 核对客户端构建时的 `VITE_DESIGN_QUOTE_ENABLED` 和服务端运行时的 `DESIGN_QUOTE_ENABLED`，确认已登录、设计版本及清单状态有效 |
| `FS62_RENDERER_UNAVAILABLE` 或模型任务失败 | 核对 API 与 Worker 的渲染开关、令牌文件权限和内网地址。按第 4.1 节检查节点，再核对场景、零件库、STL、展具以及节点到签名下载域名的网络 |
| 迁移后记录可见但文件打不开 | 核对数据库与桶的备份时间、对象键、桶名及签名端点，确认未遗漏历史版本或附件 |
| 本地发邮件、上线不发 | 是否使用第 3 节脚本打包；worker 日志出现 `SMTP not configured` 说明镜像未带入配置或 `SMTP_HOST` 被显式置空；出现 `Quotation email delivery failed` 按错误码排查 SMTP 认证和服务器出站网络。普通「追加跟进」不会发邮件，需要「保存并发送报价」 |
