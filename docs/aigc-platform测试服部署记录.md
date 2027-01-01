# aigc-platform 测试服部署记录

> 本文保留历史操作。新版本使用 [四环境打包入口](四环境配置与打包维护方案.md) 的 `-Target lingtong-test`。两个前端已使用同源配置，服务端已取消内置 SMTP。API 和 Worker 都需注入与本机相同的灵通 SMTP 参数，移除旧的空主机覆盖。HTTP 测试入口设置 `ALLOW_HTTP_CLIENT_PUBLIC_URL=true`，切换 HTTPS 时移除。测试会真实发信，先检查待发任务和收件人。下文关于旧镜像内置邮件和临时前端覆盖的步骤仅适用于历史版本。

## 部署现状

本记录对应一次在已有业务的 CentOS 7 服务器上部署测试环境的过程。记录截至公网访问排查阶段：应用在服务器本机及 SSH 隧道下可访问，公网端口映射尚待网络管理员确认。

| 项目 | 配置 |
| --- | --- |
| 公网 SSH | `root@36.153.53.85`，端口 `6543` |
| 服务器网卡地址 | `198.168.0.172`（`eth0`） |
| 系统与架构 | CentOS 7，内核 `3.10.0-1160.el7.x86_64`，`x86_64` |
| 项目目录 | `/mnt/dataother/aigc-platform` |
| Docker / Compose | Docker 26.1.4 / Compose v2.27.1 |
| 参展商端测试入口 | `http://36.153.53.85:18081`（公网尚未验证通过） |
| 管理端测试入口 | `http://36.153.53.85:18082`（公网尚未验证通过） |

服务器已有宿主机 Nginx、Java 和 Node 业务，以及 Nacos、MySQL、Redis 容器。此次使用独立容器和网络，没有替换现有 Nginx 或数据服务；未安装 1Panel。CentOS 7 已停止维护，本环境适用于当前测试，长期部署应规划受支持的系统。

## 架构和端口

Docker 网络 `aigc-platform` 中运行：

| 容器 | 镜像 | 职责 |
| --- | --- | --- |
| `aigc-platform-postgres` | `pgvector/pgvector:0.8.7-pg18` | PostgreSQL 18 和 pgvector |
| `aigc-platform-redis` | `redis:8.10.3` | 队列和会话；AOF `everysec`、`noeviction` |
| `aigc-platform-silo` | `pgsty/silo:RELEASE.2026-09-16T00-00-00Z` | S3 兼容对象存储 |
| `aigc-platform-api` | `booth-ai-server:test-20261206-01` | API、启动时迁移及初始化存储桶 |
| `aigc-platform-worker` | 同 API 镜像 | 异步任务与调度 |
| `aigc-platform-web` | `nginx:1.26-alpine` | 两个静态前端及 API、文件代理 |

API 的容器端口 3000 仅映射到宿主机 `127.0.0.1:18080`；Silo 的 9000、9001 仅映射到 `127.0.0.1:19000`、`127.0.0.1:19001`。PostgreSQL 和 Redis 没有发布宿主机端口。Web 容器的 8081、8082 分别映射到宿主机 `0.0.0.0:18081`、`0.0.0.0:18082`。

两个 Web 入口通过 `/api/` 代理 API，通过 `/booth-assets/` 代理 Silo；签名文件的公开地址配置为 `http://36.153.53.85:18081`，代理必须保留原始 Host（包括端口）、路径及查询参数。

**当前使用公网 HTTP**：登录凭据和业务数据传输未加密，访问应在上游安全组或网关限制可信来源，仅使用测试账号和测试数据。旧镜像在生产模式下签发带 `Secure` 的客服访客 Cookie，浏览器通过公网 HTTP 访问时无法使用。新镜像支持下文的 HTTP 兼容模式。

## 配置文件与数据

以下均位于 `/mnt/dataother/aigc-platform`：

```text
.env                         密码与应用密钥，权限 600
docker-compose.data.yml      PostgreSQL、Redis、Silo
docker-compose.app.yml       API、Worker
docker-compose.web.yml       独立 Nginx 测试代理
data/postgres/               PostgreSQL 数据
data/redis/                  Redis 数据
data/silo/                   Silo 数据
nginx/default.conf           两个 Web 入口与 CORS 来源
nginx/proxy-routes.conf      API 和对象存储代理
web/client/                  参展商端构建产物
web/admin/                   管理端构建产物
```

三个 Compose 文件共用默认项目名 `aigc-platform`，单独操作其中一个时会提示其他容器为 orphan。**不要使用 `--remove-orphans`**，以免移除另外两个编排中的容器。

`.env` 包含数据库、Redis、Silo 密码以及 `SESSION_SECRET` 和 `AI_MODEL_ENCRYPTION_KEY`。不要公开或提交。AI 加密密钥必须与数据库备份一起安全保存；丢失后无法解密已保存的 AI 供应商凭据。初始三项数据服务密码曾在排查输出中暴露，随后已轮换；不要再次粘贴 `docker compose config` 的完整输出。

数据库 `booth` 由非超级用户 `aigc_app` 持有，应用使用该账号；`booth` 是初始化管理员。PostgreSQL 18 挂载为 `./data/postgres:/var/lib/postgresql`，不能使用旧的 `/var/lib/postgresql/data` 作为挂载目标。

## 已执行的部署步骤

### 1. 准备数据服务

在服务器创建项目目录，拉取上表中的 PostgreSQL、Redis 和 Silo 镜像，生成独立密码并写入权限为 600 的 `.env`。在 `docker-compose.data.yml` 中配置独立网络、持久化目录和健康检查，然后启动：

```bash
cd /mnt/dataother/aigc-platform
docker compose --env-file .env -f docker-compose.data.yml up -d
docker compose --env-file .env -f docker-compose.data.yml ps
```

PostgreSQL 创建空库 `booth` 后，创建 `aigc_app`，赋予 `LOGIN`、`NOSUPERUSER`、`NOCREATEDB`、`NOCREATEROLE`，并把数据库所有者改为 `aigc_app`。`vector` 可用版本已确认是 `0.8.7`。

### 2. 打包并上传服务端

在 Windows 本机仓库根目录执行：

```powershell
cd D:\baolf\lingtong\booth-ai
./scripts/package-server.ps1 -Version test-20261206-01
scp -P 6543 .\release\booth-server-test-20261206-01.tar root@36.153.53.85:/mnt/dataother/aigc-platform/
```

打包脚本会将本地 `.env` 中的 SMTP 配置写入镜像；镜像和 tar 必须按敏感文件保管。测试服应用环境显式设置 `SMTP_HOST: ""`，避免发送真实邮件。

在服务器导入：

```bash
cd /mnt/dataother/aigc-platform
docker load -i booth-server-test-20261206-01.tar
docker run --rm --network none --entrypoint node booth-ai-server:test-20261206-01 --version
```

Node 版本检查返回 `v24.15.0`。这仅验证 Node 可启动，不代表所有运行时行为均已验证。

### 3. 启动 API 与 Worker

在 `.env` 中生成 `SESSION_SECRET` 和 `AI_MODEL_ENCRYPTION_KEY`，在 `docker-compose.app.yml` 中配置数据库、Redis、Silo、外部灵通 API 及两个前端来源。应用以 `NODE_ENV: production` 运行，API 启动时依次执行迁移、存储桶初始化和 API 进程；Worker 等待 API 健康。

```bash
cd /mnt/dataother/aigc-platform
docker compose --env-file .env -f docker-compose.app.yml up -d
docker compose --env-file .env -f docker-compose.app.yml ps
curl -sS http://127.0.0.1:18080/health/ready
```

已观察到迁移执行至 `092_drop_legacy_backup_tables.sql`、私有桶创建成功，API 和 Worker 均为 healthy；健康检查中 database、redis、storage 均为 `ok`。迁移版本以实际部署镜像为准。

### 4. 构建并上传前端

参展商端在本机 `apps/client` 目录构建时覆盖 `VITE_API_BASE_URL` 为空，使本平台 API 使用同源路径。管理端在 `apps/admin` 下执行 `pnpm build:antd`，测试构建必须确保 `apps/web-antd/.env.production.local` 中 `VITE_GLOB_API_URL=/api`；已有该文件时保留其他内容。

管理端的 Vben 构建插件从环境文件加载运行时配置，单独设置 PowerShell 的 `$env:VITE_GLOB_API_URL` 未能覆盖打包结果。构建后先检查 `apps/web-antd/dist/_app-config*.js` 中的配置，再打包上传：

```powershell
Get-ChildItem .\apps\web-antd\dist -Filter '_app-config*.js' | Select-String 'VITE_GLOB_API_URL'
```

构建产物分别上传并解压到 `web/client` 和 `web/admin`。参展商端使用 history 路由，Nginx 配置 `try_files $uri $uri/ /index.html`；管理端使用 hash 路由。当前测试部署曾直接修改服务器上的管理端 `_app-config`，下次部署时需检查新包，不能依赖旧文件的修改。

### 5. 配置独立 Web 代理

`docker-compose.web.yml` 使用独立 Nginx 容器挂载两个静态目录以及 `nginx/` 下的配置文件。API 代理关闭缓冲、设置长超时，供 SSE 使用；对象存储代理保留 Host 和原始 URI，并只允许配置中的两个前端来源。

```bash
cd /mnt/dataother/aigc-platform
docker compose -f docker-compose.web.yml run --rm --no-deps web nginx -t
docker compose -f docker-compose.web.yml up -d
```

API 容器重建后，重启本项目的 Web 容器以重新解析上游地址：

```bash
docker restart aigc-platform-web
```

## 检查与访问

服务器上检查：

```bash
cd /mnt/dataother/aigc-platform
docker compose --env-file .env -f docker-compose.app.yml ps
docker exec aigc-platform-postgres pg_isready -U booth -d booth
curl -i http://127.0.0.1:19000/minio/health/live
curl -sS http://127.0.0.1:18080/health/ready
curl -I http://127.0.0.1:18081/
curl -I http://127.0.0.1:18082/
docker exec aigc-platform-worker cat /tmp/worker-status.json
```

Silo 健康接口 HTTP 200 且正文为空属正常。未登录的 `/api/v1/admin/me` 返回 401 属正常。避免在命令输出或截图中泄露密码、签名 URL 和令牌。

公网未打通时，可在 Windows 建立 SSH 隧道：

```powershell
ssh -p 6543 -L 18081:127.0.0.1:18081 -L 18082:127.0.0.1:18082 root@36.153.53.85
```

保持连接后访问 `http://localhost:18081` 和 `http://localhost:18082`。当前 S3 公共端点已改成公网 IP，隧道页面产生的文件链接仍会指向公网地址；公网未打通前文件访问可能失败。输入 `exit` 关闭 SSH 会话和隧道，不会停止容器。

## 已解决的问题

### PostgreSQL 18 不断重启

错误提示 `/var/lib/postgresql/data` 是 unused mount。将宿主机挂载目标改为 `/var/lib/postgresql`，重新创建 PostgreSQL 容器后启动成功。此次 SELinux 为 Disabled；不要未经确认就修改文件权限或 SELinux 配置。

### 管理端仍请求原 API 域名

管理端生产构建的运行时配置曾保留 `https://boothapi.baolinfeng.cn/api`。浏览器 Network 中可以核对实际请求 URL；服务器上检查 `web/admin/index.html` 引用的 `_app-config*.js`，并确认其中 `VITE_GLOB_API_URL` 为 `/api`。此次测试服曾直接修改该构建产物；后续应在构建时用 `.env.production.local` 覆盖，并在上传前检查。

### Compose orphan 警告

因为不同 Compose 文件共用项目名，单独执行某个文件时可能列出其他服务。不要使用 `--remove-orphans`；分别操作当前文件中指定的服务。

## 客服访客 HTTP 兼容模式

兼容模式镜像为 `booth-ai-server:test-20261207-cs-http`，归档为 `release/booth-server-test-20261207-cs-http.tar`。按上文步骤上传并导入该镜像，在 `docker-compose.app.yml` 中更新 API 服务的 `image`，并在它的 `environment` 中添加 `CS_VISITOR_COOKIE_SECURE: "false"`。生产模式默认带 `Secure`，该配置允许浏览器通过 HTTP 使用 `booth_cs_visitor` 访客 Cookie。切换到 HTTPS 后移除这项配置并重建 API。

应用配置后重建 API 并重启 Web 代理，使代理重新解析 API 的容器地址。按本文的 Compose 配置，服务名为 `api`。

```bash
cd /mnt/dataother/aigc-platform
docker compose --env-file .env -f docker-compose.app.yml up -d --no-deps --wait api
curl -fsS http://127.0.0.1:18080/health/ready
docker restart aigc-platform-web
```

用浏览器无痕窗口打开公网参展商端，未登录时打开客服并发送一条消息。检查 `/customer-service/visitors` 的 `Set-Cookie` 包含 `HttpOnly` 和 `SameSite=Lax`，且没有 `Secure`。后续发送消息的请求应带访客 Cookie，并返回 HTTP 201。测试服邮件投递仍按 `SMTP_HOST` 配置控制。

## HTTP 测试服邮件投递

镜像 `booth-ai-server:test-20261207-cs-http-mail` 支持用公网 HTTP 地址生成邮件链接。更新 `docker-compose.app.yml` 的服务端镜像后，在共用 `environment` 中移除用于禁用内置配置的 `SMTP_HOST: ""`，并添加以下两项。显式配置其他 SMTP 服务器时，填写对应的运行时 SMTP 参数。

```yaml
ALLOW_HTTP_CLIENT_PUBLIC_URL: "true"
CLIENT_PUBLIC_URL: http://36.153.53.85:18081
```

Worker 启动后会处理已入队的邮件。启用前检查 `project_receipt_emails`、`project_quotation_emails` 和 `cs_email_outbox` 的待发记录。SMTP 投递仍使用 TLS。

```bash
cd /mnt/dataother/aigc-platform
docker compose --env-file .env -f docker-compose.app.yml config --quiet
docker compose --env-file .env -f docker-compose.app.yml up -d --no-deps --wait worker
```

在测试邮箱提交询价或人工需求，核对邮件投递状态和正文链接。切换到 HTTPS 后，将 `CLIENT_PUBLIC_URL` 更新为 HTTPS 并移除 `ALLOW_HTTP_CLIENT_PUBLIC_URL`。

本次测试服已启用邮件投递。Worker 使用 `booth-ai-server:test-20261207-cs-http-mail` 并处于 healthy。积压的 1 封受理回执和 1 封客服回复提醒均在首次投递时被 SMTP 服务器接受。API 当次继续由原容器提供服务，共用配置已更新至新镜像。

## 当前待解决：公网无法访问

服务器 `127.0.0.1:18081` 和 `:18082` 返回 HTTP 200；应用容器 healthy。Windows 的 `Test-NetConnection` 曾显示成功，但接口为 `nekotun`；Windows `curl` 随后收到 `Empty reply from server`，Nginx 未记录带标记的外部请求。手机移动网络也无法访问。因此尚不能认定公网 HTTP 链路已通。

服务器公网 SSH 为 `36.153.53.85:6543`，宿主机 SSH 监听 22，可能存在上游 NAT 或端口映射。`198.168.0.172` 并非 RFC 1918 私网地址，具体拓扑应由网络管理员确认。

先在服务器验证网卡地址：

```bash
curl -I --max-time 10 http://198.168.0.172:18081/
curl -I --max-time 10 http://198.168.0.172:18082/
```

请网络管理员确认公网入口、目标、端口是否被占用及安全组/防火墙规则；如为 NAT，所需映射为：

| 公网入口 | 目标 |
| --- | --- |
| `36.153.53.85:18081` | `198.168.0.172:18081` |
| `36.153.53.85:18082` | `198.168.0.172:18082` |

如果实际公网端口不同，需同步修改 `S3_PUBLIC_ENDPOINT`、API 的 `CORS_ORIGINS` 和 Nginx 的 CORS 来源，再重建相关容器。公网打通后，应验证两个前端登录、管理端与客户端图片显示、素材下载、AI 任务、SSE、访客客服消息和外部登录服务连通性。
