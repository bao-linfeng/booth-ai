# 阿里云 1Panel 发布清单

个人阿里云日常发布使用 [SSH 自动部署](阿里云SSH自动部署.md)。遇到 SSH 超时、接口 502、备份失败或渲染异常，先查 [2027-01-01 上线问题与处理](阿里云SSH自动部署.md#incident-20270101)，再决定是否重试。以下手动步骤也用于首次接入、排障与恢复。

适用已有的 `booth-ai` 生产站点。先选发布范围，再到对应步骤。首次安装、反向代理和数据服务配置见 [1Panel 服务端部署](1Panel服务端部署.md)。[上次上线记录](#history) 只作比对，发布前以线上实际版本为准。

| 这次改了什么 | 准备什么 | 在哪里切换 |
| --- | --- | --- |
| 只改客户端 | `client.tar.gz` | [客户端](https://boothai.baolinfeng.cn/) 的 `index` 目录 |
| 只改管理后台 | `admin.tar.gz` | [管理后台](https://boothadmin.baolinfeng.cn/) 的 `index` 目录 |
| API、Worker、迁移 | `booth-server-<版本>.tar` | 1Panel 原编排 `booth-ai` 的共享 `image`，同时更新 API 和 Worker |
| 接口、路由、权限或功能开关联动 | 服务端镜像和所有受影响的前端包 | 先备齐，再在同一窗口切换。两个前端都变更时共 3 个包 |
| Blender 脚本、Bridge 或渲染协议 | 匹配版本的 `apps/fs62-renderer` 运行文件 | [Windows 生产节点](#renderer)，协议变更时与 Worker 配套升级 |
| 模型用途、展具、模板、物料或算量规则 | 核对线上差异和关联文件 | 后台维护或定向导入。保留已有对象键和业务记录 |

**个人阿里云已完成同源迁移。** 仅发前端可使用 SSH 自动部署，也可手动走 [准备](#prepare) → [打包](#build) → [上传和预解压](#upload) → [切换静态站](#switch) → [验收](#verify)。不需要停 API、Worker 或 Silo。

**涉及服务端**在切换静态站前完成 [备份与升级](#server)。现有站点不执行开发库整库恢复，不重复导入上次的渲染资源。

**下次发布可直接复用这段任务说明**，将括号内容换成本次范围。

> 请按《阿里云 1Panel 发布清单》将〔分支或提交〕发布到原站，范围为〔客户端 / 管理后台 / 服务端 / 渲染节点〕，停写窗口为〔时间或无需停写〕。先核对线上版本和本地环境文件，保留线上数据、密钥与渲染隧道。按范围打包、校验、备份和切换。完成后记录各组件版本、回退路径、验收证据和未验证项。

<a id="prepare"></a>
## 1. 确定版本和范围

- [ ] 记录目标分支、提交、未提交变更和上次各组件版本。先运行 `./scripts/deploy-status.ps1 -Target aliyun`。本次两站和服务端基线为 `70b7a190`，Windows 渲染脚本固定在 `440cf783`。分批发布后用各组件实际基线做 Git 差异比对。
- [ ] 先核对 `current`、`last.version` 和 `last.phase`，确认没有正在切换或等待恢复的发布。手动发布时再登录 1Panel 核对两站目录与编排。
- [ ] 检查 `overloaded`、可用内存、磁盘余量和 I/O 压力。服务端升级前确认停写窗口、备份位置及回退版本。新增迁移先评估恢复演练所需资源，整机重启需单独授权。
- [ ] 确认 API、Worker 健康，数据库、Redis 和 Silo 均就绪。刚重启过主机时，按 [Silo 恢复检查](阿里云SSH自动部署.md#silo-recovery) 核对原容器和挂载。涉及渲染时确认 Bridge 空闲。
- [ ] 仅核对配置项和公开域名。仓库根 `.env` 属于服务端，本地 `CLIENT_PUBLIC_URL` 指向开发机。生产沿用编排的 `https://boothai.baolinfeng.cn`。禁止将整个 `.env` 复制到服务器或前端。
- [ ] 首次升级到不含 SMTP 的新镜像时，在候选编排中给 API 和 Worker 同时配置与本机相同的灵通邮箱和 SMTP 参数。保留本站的 `CLIENT_PUBLIC_URL`，核对待发邮件。只改 SMTP 时更新运行配置、重建容器即可。见 [邮箱过渡步骤](四环境配置与打包维护方案.md)。

### 首次从独立 API 域名切换（第 1 至 3 步已完成，保留供恢复参考）

1. 备份两个站点的 OpenResty 配置、原编排和 Windows 启动脚本。按 [同源代理配置](1Panel服务端部署.md#same-origin) 给两站加 `/api/`，给客户端加 `/booth-assets/`。先验证两站 `/api/v1/admin/me` 匿名访问返回 401 JSON，文件跨域预检返回 204。保留旧入口供切换与回退。
2. Windows 的 `.local/1panel/render-prod/run.cjs` 已分开 SSH 连接地址和下载来源。回退窗口内 `FS62_BRIDGE_ASSET_ORIGINS` 同时接受旧来源和 `https://boothai.baolinfeng.cn`，用逗号分隔。重启计划任务并按第 6 节验证。SSH 连接地址、主机指纹和转发限制保持原样。
3. 在第 4 节候选编排中，把 API 和 Worker 的 `S3_PUBLIC_ENDPOINT` 同步改为 `https://boothai.baolinfeng.cn`，保留 `CLIENT_PUBLIC_URL` 和两个站点的 `CORS_ORIGINS`。按第 4、5 节升级并切换两站。确认新签名文件可供两站和渲染节点读取，验证客服访客 Cookie、SSE 和下载。
4. 等旧签名链接、缓存页面和在途任务不再依赖旧入口，且回退窗口结束，再收窄渲染白名单并停用旧 HTTP 反代。**不要直接删除旧 DNS**，SSH 隧道若仍使用旧主机名，先迁移并核验主机指纹与转发。回退时恢复旧编排、前端、代理和节点配置，保留两种来源直至在途请求结束。

<a id="build"></a>
## 2. 本机打包

仓库根目录使用 PowerShell 7.3+ 和 Node 24。按范围**选择一条**，各前端提前安装好依赖。完整包和服务端包还需 Docker Buildx。命令只生成本地文件。

```powershell
./scripts/package.ps1 -Target aliyun
./scripts/package.ps1 -Target aliyun -App client
./scripts/package.ps1 -Target aliyun -App admin
./scripts/package.ps1 -Target aliyun -App server
./scripts/package.ps1 -Target aliyun -App renderer
```

脚本使用两个前端各自的 `.env.aliyun`，客户端 `VITE_API_BASE_URL` 留空，后台 `VITE_GLOB_API_URL=/api`。无需手改 `.env.production.local`。管理端缓存参数首次生成后保留在 `.local/deploy/aliyun/`。新服务端镜像不含 SMTP。旧版本镜像仍按含凭据文件保管。

从终端输出的 `Release:` 行取本次目录，核对 `release.json` 中的目标、版本、提交、未提交状态和实际包含的组件。失败的 `.building-*` 目录不能交付。以下变量供第 7 节使用。

```powershell
$out = Read-Host '请输入本次 Release 目录绝对路径'
$manifest = Get-Content -LiteralPath "$out/release.json" -Raw | ConvertFrom-Json
if ($manifest.target -ne 'aliyun') { throw '目标不匹配' }
$v = $manifest.version
$manifest
```

<a id="upload"></a>
## 3. 上传和预解压

1. 1Panel → 终端，使用 Bash。把版本填成第 2 节输出。以下命令在同一个终端执行，重开终端后重新设置变量。
2. 1Panel → 系统 → 文件，将本地 `release/aliyun/<版本>/` 里的发行包、`release.json` 和 `SHA256SUMS` 上传到 `$work`。浏览器自动化无法访问本机文件时，可用 1Panel 手动上传或经授权的安全传输通道。渲染隧道账号不能登录或传文件。
3. 上传后运行校验。只预解压本次需要的站点，先不改在线目录。发布目录应为全新目录，出现重名先核查上次操作。

```bash
v='替换为本次版本'
work="/opt/booth-ai/upgrade-$v"
sites=/opt/1panel/www/sites
client="$sites/boothai.baolinfeng.cn"
admin="$sites/boothadmin.baolinfeng.cn"
compose=/opt/1panel/docker/compose/booth-ai
umask 077
mkdir -m 700 "$work"
```

```bash
(
set -eu
cd "$work"
sha256sum -c SHA256SUMS
# 全部 OK 后继续。检查原站目录和编排路径，按实际结果调整变量。
docker inspect booth-ai-api-1 --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'
docker ps --filter name=booth-ai --format '{{.Names}} {{.Image}} {{.Status}}'
df -h /opt
stage_site() (
  set -eu
  test -f "$1/index/index.html"
  mkdir "$1/next-$v"
  tar -xzf "$work/$2.tar.gz" -C "$1/next-$v"
  test -f "$1/next-$v/index.html"
  chmod -R u=rwX,go=rX "$1/next-$v"
)
# 按本次新目录内的包处理。检查两站没有旧 API 域名，管理后台配置使用 /api。
if test -f "$work/client.tar.gz"; then
  stage_site "$client" client
  if grep -riFl 'boothapi.baolinfeng.cn' "$client/next-$v"; then exit 1; fi
fi
if test -f "$work/admin.tar.gz"; then
  stage_site "$admin" admin
  if grep -riFl 'boothapi.baolinfeng.cn' "$admin/next-$v"; then exit 1; fi
  grep -lF '"VITE_GLOB_API_URL":"/api"' "$admin/next-$v"/_app-config*.js
fi
for image in "$work"/booth-server-*.tar; do
  if test -f "$image"; then docker load -i "$image"; fi
done
echo '预检完成'
)
```

<a id="server"></a>
## 4. 服务端升级和备份

**以线上编排为准。** 本地 `.local/1panel/docker-compose.yml` 仍是旧快照。保留数据库、Redis、Silo、会话、AI 加密密钥、外部登录、公开域名、渲染网络和只读令牌挂载。不要在终端输出完整编排、容器环境变量或签名 URL。

1. **停机前**检查实际镜像、任务积压、在途渲染、待发邮件和 Webhook。记下现有数据库版本和关键数量。涉及迁移时用最新备份恢复到独立临时库，将新版迁移进程的数据库指向临时库，只运行 `node dist/scripts/migrate.js`，不启动连接真实队列的测试 Worker。失败先定位，保留已执行迁移校验和。
2. **准备候选编排**。在 1Panel 终端执行 `cp "$compose/docker-compose.yml" "$work/candidate.yml"`，在文件管理器中只改副本的共享 `image`（按 `release.json` 的 `server.image`，复用归档时与目录版本可能不同） 和本次必要字段。确认 `api`、`worker` 都使用新标签，核对 [渲染配置](#renderer)。以下命令通过 `--project-directory` 保留原编排目录。
3. **停写并备份**。阻止新任务，等现有任务完成，停止 API 和 Worker。按 [部署手册第 8.2 节](1Panel服务端部署.md) 备份 `booth` 数据库、编排和 Silo。打包数据目录时先停 Silo，完成后启动并验证可用。共享 PostgreSQL、Redis 保持运行。备份前端和单独挂载的密钥。备份放在 `$work/rollback/`，记录实际文件名并校验归档与校验和。
4. **迁移并启动**。确认新镜像已加载、备份可恢复、Silo 可用。跨渲染协议时先更新节点，待迁移及资源准备完成再启动 Worker。按阶段执行，任一步失败就停在当前阶段，保留旧站和备份。

```bash
# 停机前检查。PG 改为当前 1Panel 容器名。
PG=1Panel-postgresql-PtfA
docker exec "$PG" psql -U booth -d booth -Atc 'SELECT max(version), count(*) FROM schema_migrations'
docker compose -p booth-ai --project-directory "$compose" -f "$work/candidate.yml" config -q
docker compose -p booth-ai --project-directory "$compose" -f "$work/candidate.yml" config --images
```

```bash
# 仅在停写、备份、候选编排核对完成后执行
(
  set -eu
  candidate() { docker compose -p booth-ai --project-directory "$compose" -f "$work/candidate.yml" "$@"; }
  candidate run --rm --no-deps -T api node dist/scripts/migrate.js
  candidate run --rm --no-deps -T api node dist/scripts/storage-init.js
)
```

迁移成功后检查 `schema_migrations` 和业务数据。本次若新增必需资源，先补齐并核对。不要直接重跑旧版一次性导入脚本。确认可以恢复服务后执行以下切换，编排自带的启动命令会再次幂等检查迁移和私有桶。

```bash
(
  set -eu
  install -m 600 "$work/candidate.yml" "$compose/docker-compose.yml"
  docker compose -p booth-ai -f "$compose/docker-compose.yml" up -d --wait --wait-timeout 160 api worker
  curl -fsS http://127.0.0.1:3000/health/ready
)
```

<a id="switch"></a>
## 5. 切换静态站

仅更新前端时可以直接到这里。联动发布时先确认后端健康。确保原站没有需要额外保留的手工文件，检查 `next-<版本>` 内的入口和资源。每个站点切换时将整个旧目录保留为 `prev-<版本>`。同一版本不要重复切换。

```bash
(
set -eu
switch_site() (
  set -eu
  test -f "$1/index/index.html"
  test -f "$1/next-$v/index.html"
  test ! -e "$1/prev-$v"
  mv "$1/index" "$1/prev-$v"
  mv "$1/next-$v" "$1/index" || { mv "$1/prev-$v" "$1/index"; exit 1; }
)
# 确认本次预解压和地址校验全部通过后，按包切换对应站点
if test -f "$work/client.tar.gz"; then switch_site "$client"; fi
if test -f "$work/admin.tar.gz"; then switch_site "$admin"; fi
)
```

<a id="renderer"></a>
## 6. Windows 生产渲染节点

阿里云主机上次检查为 2 核、1.58 GiB 内存。生产使用本机 Blender，Windows 需联网并保持用户登录，可锁屏。睡眠、关机或注销会中断渲染。

| 位置 | 同源迁移后的目标配置 |
| --- | --- |
| Windows | 计划任务 `Booth AI Production Renderer` 随用户登录启动。`.local/1panel/render-prod/run.cjs` 固定脚本版本，依赖 Node 24、Windows OpenSSH、`D:/Programs/blender/blender.exe` |
| 隧道 | Windows `127.0.0.1:15033` 经 SSH 反向转发至 Docker 私网网关 `172.30.62.1:15033`。`booth-render` 仅允许指定转发，禁用交互会话。开发节点 `5033` 与生产独立，两端均不开放公网渲染端口 |
| 编排 | API、Worker 加入 `1panel-network` 和外部网络 `booth-render-private`。`FS62_RENDER_ENABLED=true`、`DESIGN_RENDER_MODE=bridge`、`FS62_BRIDGE_URL=http://172.30.62.1:15033`、`DESIGN_RENDER_CONCURRENCY=1` |
| 令牌与下载 | `/opt/booth-ai/secrets/fs62-bridge-token:/run/secrets/fs62_bridge_token:ro`，`FS62_BRIDGE_TOKEN_FILE=/run/secrets/fs62_bridge_token`。节点的 `FS62_BRIDGE_ASSET_ORIGINS=https://boothai.baolinfeng.cn` |

```powershell
Get-ScheduledTask -TaskName 'Booth AI Production Renderer' | Select-Object TaskName,State
Get-NetTCPConnection -LocalPort 15033 -State Listen
# 仅任务未运行时执行
Start-ScheduledTask -TaskName 'Booth AI Production Renderer'
```

**只发前端或不涉及渲染协议的后端时保留现有节点。** 更新渲染器时，将匹配提交的 `apps/fs62-renderer/` 运行文件复制到 `.local/1panel/render-prod/<新版本>/`，包括 Bridge、supervisor 和相关 Python 模块。按 [渲染器说明](../apps/fs62-renderer/README.md) 检查依赖。排空任务，停止生产计划任务，确认旧的 15033 监听和对应隧道已退出，再调整 `run.cjs` 的 `version` 并启动任务。保留旧脚本目录、密钥、主机指纹和工作目录，不要用开发任务替换生产任务。

**从云端 Worker 检查隧道**。在 1Panel 终端执行，两项都应返回 200，空闲时 `free` 为 1。只看 API 就绪状态无法判断渲染是否可用。

```bash
docker exec -i booth-ai-worker-1 node --input-type=module - <<'NODE'
import { readFileSync } from 'node:fs'
const token = readFileSync(process.env.FS62_BRIDGE_TOKEN_FILE, 'utf8').trim()
for (const path of ['/health/ready', '/capacity']) {
  const res = await fetch(new URL(path, process.env.FS62_BRIDGE_URL), {
    headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(6000)
  })
  if (!res.ok) throw Error(path + ' HTTP ' + res.status)
  const { available, capacity, active, free } = await res.json()
  console.log(path, res.status, { available, capacity, active, free })
}
NODE
```

<a id="verify"></a>
## 7. 验收和回退

- [ ] 1Panel 中 API、Worker 都为 `healthy`，镜像标签正确。在服务器执行 `curl -fsS http://127.0.0.1:3000/health/ready` 返回 200，`database`、`redis`、`storage` 都为 `ok`。核对本次实际迁移与源文件。
- [ ] 在本地 PowerShell 对照发布包与公网文件。浏览器强制刷新 [展台设计](https://boothai.baolinfeng.cn/design) 和 [管理后台](https://boothadmin.baolinfeng.cn/)，检查入口、菜单、登录、刷新子路由和接口请求。请求应命中各自站点的 `/api/v1/...`。出现旧域名、`/api/api/` 或接口返回 HTML 时回查第 1、2 节。
- [ ] 按变更范围核对展具、缩略图、模板、AI 用途、物料和规则。涉及渲染时检查第 6 节，实际生成 GLB 与正、左、右三张预览图。记录验证是在 Worker 直接调用还是用户提交经队列完成。付费调用、真实询价和邮件投递按授权范围执行。
- [ ] 在发布记录中写清时间、提交、各包版本、备份位置、迁移前后数量、验收结果和未验证项。保留可回退版本，清理临时传输文件，含密钥的备份另行安全保管。

```powershell
# 沿用第 2 节的 $out。只验证本次构建的前端。
foreach ($site in @(@('client','boothai'), @('admin','boothadmin'))) {
    $archive = Join-Path $out "$($site[0]).tar.gz"
    if (!(Test-Path -LiteralPath $archive)) { continue }
    $dir = Join-Path $out "verify-$($site[0])"
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    tar -xzf $archive -C $dir
    $paths = @('index.html')
    $html = Get-Content -LiteralPath "$dir/index.html" -Raw
    $html = $html -replace '(?s)<!--.*?-->', ''
    $paths += [regex]::Matches($html, '<script[^>]+src="/([^"]+\.js)"') | ForEach-Object { $_.Groups[1].Value }
    foreach ($path in $paths) {
        $url = "https://$($site[1]).baolinfeng.cn/$path"
        $res = Invoke-WebRequest -Uri $url -Headers @{'Cache-Control'='no-cache'; 'Accept-Encoding'='identity'} -TimeoutSec 20
        $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($res.RawContentStream.ToArray()))
        if ($hash -ne (Get-FileHash -LiteralPath "$dir/$path").Hash) { throw "线上文件不匹配 $url" }
        "OK $url"
    }
}
```

**回退**：静态站切换失败且旧前端兼容当前 API 时，将新 `index` 改名保留，把对应 `prev-<版本>` 改回 `index`，再核对入口、脚本和运行时配置。服务端失败时保持停写，核对已经提交的迁移。只有旧程序兼容当前库才切回旧镜像。若不兼容，先保护新增数据，按同一时间点恢复数据库、对象、密钥、编排、前端和渲染节点。核对队列及投递状态，避免重复处理。不要回灌共享 Redis 或修改迁移校验和。

<a id="history"></a>
## 8. 上线记录（UTC+8）

### 2027-01-01 22:12 · 专用 SSH 发布与同源代理

完整的故障现象、只读检查命令和重试条件见 [上线问题与处理](阿里云SSH自动部署.md#incident-20270101)。

- `fs62` 分支 `70b7a190`，版本 `20270101133510697-70b7a190`。两站、API 和 Worker 已切换。八个渲染运行文件与原版本逐项一致，更新了 Windows 启动器下载来源，保持原隧道、脚本目录和并发 1。
- 预检中同机恢复演练期间出现内存与磁盘压力，已通过控制台正常重启 ECS。临时库内核对过迁移、方案、用户和展具数量，随后删除该临时库。原 Silo 重启策略为 `no`，已启动并调整为 `unless-stopped`。脚本增加资源检查，没有新增迁移时直接比对全部校验和。
- 首次切换因存储启动探测过早而自动恢复旧服务，记录保留在此版本的 `attempt-1/`。调整探测后重新备份并发布成功。未执行新增迁移，162 条校验和一致，保留 48 个方案、1 个用户、16 套展具、64 份渲染资源。两容器运行时 SMTP 与本机一致。未配置 Webhook，3 条历史通知未投递。
- 两站 5 个公网文件与发行包一致，两站同源匿名接口返回 401 JSON。16 个缩略图使用客户端域名且后台跨域访问通过。Worker 的签名下载与 Silo 原始文件内容一致。生产 Worker 直接调用 Windows Blender，使用新域名下载场景、展具和零件，取回带展具的 GLB 及正、左、右三张 PNG。验收样例的 `cornerParts` 需用对象。未用真实账号走完用户提交、入队和入库，未发送邮件或调用付费 AI。
- 回退文件在 `/opt/booth-ai/releases/20270101133510697-70b7a190/rollback/`，两站各保留 `prev-20270101133510697-70b7a190`。旧站点配置在 `/opt/booth-ai/pre-same-origin/`。备份位于同机，未验证异地副本。旧 HTTP 入口暂留供回退，旧主机名继续用于 SSH，勿删除 DNS。

### 2027-01-01 20:18 · 首次上线展台设计

| 项目 | 本次结果 |
| --- | --- |
| 发布 | `fs62` 分支 `440cf783`，`20261031-01` → `20270101-200104-440cf783`。客户端、管理后台、API、Worker 和 Windows 渲染脚本配套切换 |
| 数据 | 最新线上备份恢复演练通过。正式迁移 `092` → `185`，执行 70 个文件，共 162 条记录。保留 48 个方案、1 个用户。版本号存在跳号和同前缀文件，按完整文件名核对 |
| 展台设计 | 16 套展具、64 份渲染资源（场景、零件库、62 份 STL），共 96 个对象回读校验通过。4 个官方模板可访问。物料档案为空，规则沿用生产 v2，未发布开发库 v3 的 2 条按墙补充规则 |
| AI 与询价 | 概念图、背景图分别复用线上方案主题和画稿的模型，各 1 积分。平面识图沿用智选解析模型。自主设计询价前后端均关闭 |
| 已验收 | 两站首页、入口脚本、后台运行时配置、设计相关组件共 9 个公网文件与发布包一致。客户端设计页、展具、缩略图、模板和 API 就绪检查通过。生产 Worker 通过隧道调用真实 Blender，取回带展具的 GLB 和三张 PNG |
| 未验收 | 未通过真实账号走完设计提交、排队、入库全链路，未执行付费 AI 生成和真实询价 |
| 回退资料 | 云端 `/opt/booth-ai/upgrade-20270101-200104-440cf783/rollback/` 中的 `booth.dump`、`silo.tar.gz`、`frontend.tar.gz`、`docker-compose.yml` 通过 `SHA256SUMS` 校验。两站各留 `prev-20270101-200104-440cf783`。备份位于同机，未验证异地副本。此次涉及表、列改名，不能单独回退镜像 |
