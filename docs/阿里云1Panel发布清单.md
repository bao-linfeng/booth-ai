# 阿里云 1Panel 发布清单

适用已有的 `booth-ai` 生产站点。先选发布范围，再到对应步骤。首次安装、反向代理和数据服务配置见 [1Panel 服务端部署](1Panel服务端部署.md)。[上次上线记录](#history) 只作比对，发布前以线上实际版本为准。

| 这次改了什么 | 准备什么 | 在哪里切换 |
| --- | --- | --- |
| 只改客户端 | `client.tar.gz` | [客户端](https://boothai.baolinfeng.cn/) 的 `index` 目录 |
| 只改管理后台 | `admin.tar.gz` | [管理后台](https://boothadmin.baolinfeng.cn/) 的 `index` 目录 |
| API、Worker、迁移、内置 SMTP | `booth-server-<版本>.tar` | 1Panel 原编排 `booth-ai` 的共享 `image`，同时更新 API 和 Worker |
| 接口、路由、权限或功能开关联动 | 服务端镜像和所有受影响的前端包 | 先备齐，再在同一窗口切换。两个前端都变更时共 3 个包 |
| Blender 脚本、Bridge 或渲染协议 | 匹配版本的 `apps/fs62-renderer` 运行文件 | [Windows 生产节点](#renderer)，协议变更时与 Worker 配套升级 |
| 模型用途、展具、模板、物料或算量规则 | 核对线上差异和关联文件 | 后台维护或定向导入。保留已有对象键和业务记录 |

**仅发前端**走 [准备](#prepare) → [打包](#build) → [上传和预解压](#upload) → [切换静态站](#switch) → [验收](#verify)。不需要停 API、Worker 或 Silo。

**涉及服务端**在切换静态站前完成 [备份与升级](#server)。现有站点不执行开发库整库恢复，不重复导入上次的渲染资源。

**下次发布可直接复用这段任务说明**，将括号内容换成本次范围。

> 请按《阿里云 1Panel 发布清单》将〔分支或提交〕发布到原站，范围为〔客户端 / 管理后台 / 服务端 / 渲染节点〕，停写窗口为〔时间或无需停写〕。先核对线上版本和本地环境文件，保留线上数据、密钥与渲染隧道。按范围打包、校验、备份和切换。完成后记录各组件版本、回退路径、验收证据和未验证项。

<a id="prepare"></a>
## 1. 确定版本和范围

- [ ] 记录目标分支、提交、未提交变更和上次各组件版本。上次一起发布的版本是 `440cf783`。可用 `git diff --stat 440cf783 HEAD -- apps/client apps/admin apps/server apps/fs62-renderer` 辅助判断。分批发布后分别替换为各组件的基线。
- [ ] 登录 1Panel，确认三个域名、静态网站目录、现有编排和可用磁盘。服务端升级前确认停写窗口、备份位置及回退版本。不要把本次授权沿用到下一次生产操作。
- [ ] 仅核对配置项和公开域名。仓库根 `.env` 属于服务端，本地 `CLIENT_PUBLIC_URL` 指向开发机。生产沿用编排的 `https://boothai.baolinfeng.cn`。禁止将整个 `.env` 复制到服务器或前端。
- [ ] 在新开的 PowerShell 7.3+ 窗口从仓库根目录开始，后续只执行要发布的组件代码块。完成后关闭该窗口，清除这次的环境变量覆盖。

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true  # PowerShell 7.3+
$root = (git rev-parse --show-toplevel).Trim()
Set-Location -LiteralPath $root
git status --short --branch
$sha = (git rev-parse --short=8 HEAD).Trim()
$v = "$(Get-Date -Format 'yyyyMMdd-HHmmss')-$sha"
$out = Join-Path $root "release/$v"
New-Item -ItemType Directory -Path $out | Out-Null
$v
```

<a id="build"></a>
## 2. 本机打包

| 构建位置 | 仓库默认值 | 阿里云原站生效值 |
| --- | --- | --- |
| `apps/client/.env.production` | `VITE_API_BASE_URL=/` | `https://boothapi.baolinfeng.cn` |
| `apps/admin/apps/web-antd/.env.production` | `VITE_GLOB_API_URL=/api` | `https://boothapi.baolinfeng.cn/api` |

### 客户端

接口路径已带 `/api/v1`，构建变量只写域名。生产自主设计询价目前关闭，若要启用还需同步开启服务端 `DESIGN_QUOTE_ENABLED`。

```powershell
Push-Location (Join-Path $root 'apps/client')
try {
    $env:VITE_API_BASE_URL = 'https://boothapi.baolinfeng.cn'
    $env:VITE_DESIGN_QUOTE_ENABLED = 'false'
    pnpm build
    if (!(Select-String -Path 'dist/assets/index-*.js' -SimpleMatch $env:VITE_API_BASE_URL -Quiet)) {
        throw '客户端入口未找到生产 API 域名，请检查构建产物'
    }
    tar -czf "$out/client.tar.gz" -C dist .
} finally { Pop-Location }
```

### 管理后台

Vben 用环境文件生成运行时配置，单设 PowerShell 环境变量可能无效。下方临时写入 `.env.production.local`。若该文件已存在，先保留原内容并核对生产地址，脚本不会覆盖或删除已有文件。

`.env` 中的标题保留。存储加密参数使用受控的生产构建值，勿沿用模板默认值。本次上线使用临时随机值和独立缓存命名空间。下例沿用这一策略，重新构建会让管理员重新登录。若已管理固定的生产值，改用匹配的固定密钥和命名空间。所有 `VITE_*` 均可能进入公开产物，不要放任何服务端凭据。

```powershell
Push-Location (Join-Path $root 'apps/admin')
$local = 'apps/web-antd/.env.production.local'
$line = 'VITE_GLOB_API_URL=https://boothapi.baolinfeng.cn/api'
$created = $false
try {
    if (!(Test-Path -LiteralPath $local)) {
        New-Item -ItemType File -Path $local -Value $line | Out-Null
        $created = $true
    } elseif (!(Select-String -LiteralPath $local -Pattern ('^' + [regex]::Escape($line) + '$') -Quiet)) {
        throw '已有 .env.production.local，请先核对 VITE_GLOB_API_URL'
    }
    $env:VITE_APP_STORE_SECURE_KEY = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
    $env:VITE_APP_NAMESPACE = "booth-admin-$v"
    $env:TURBO_ENV_MODE = 'loose'
    $env:TURBO_FORCE = 'true'
    pnpm build:antd
    $dist = 'apps/web-antd/dist'
    if (!(Select-String -Path "$dist/_app-config*.js" -SimpleMatch 'https://boothapi.baolinfeng.cn/api' -Quiet)) {
        throw '管理后台运行时 API 地址错误'
    }
    tar -czf "$out/admin.tar.gz" -C $dist .
} finally {
    if ($created -and (Get-Content -LiteralPath $local -Raw) -eq $line) {
        Remove-Item -LiteralPath $local
    }
    Pop-Location
}
```

### 服务端和传输校验

阿里云当前为 `linux/amd64`。服务端打包脚本读取根 `.env` 的 SMTP 配置，**镜像和 tar 含邮件凭据**。两个前端包应直接包含 `./index.html`，避免出现 `index/dist/index.html`。包内不得出现 `.env`。

```powershell
# 本次包含服务端时执行下面两行
./scripts/package-server.ps1 -Version $v -Platform linux/amd64
Move-Item -LiteralPath "$root/release/booth-server-$v.tar" -Destination $out
```

```powershell
# 无论发布哪些组件，都在版本目录生成校验清单
Push-Location $out
try {
    $files = Get-ChildItem -File | Where-Object Name -In @('client.tar.gz', 'admin.tar.gz', "booth-server-$v.tar")
    if (!$files) { throw '没有找到发布包' }
    foreach ($file in $files | Where-Object Name -Like '*.tar.gz') {
        $entries = tar -tf $file.Name
        if ('./index.html' -notin $entries -or $entries -match '(^|/)\.env(\.|$)') {
            throw "请检查静态包目录或环境文件：$($file.Name)"
        }
    }
    $checksums = $files | ForEach-Object {
        "$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant())  $($_.Name)"
    }
    # 固定使用 LF，避免 Linux 校验时把 Windows 的回车识别成文件名的一部分
    Set-Content -LiteralPath SHA256SUMS -Encoding ascii -NoNewline -Value (($checksums -join [char]10) + [char]10)
    Get-Content -LiteralPath SHA256SUMS
} finally { Pop-Location }
```

<a id="upload"></a>
## 3. 上传和预解压

1. 1Panel → 终端，使用 Bash。把版本填成第 1 节输出。以下命令在同一个终端执行，重开终端后重新设置变量。
2. 1Panel → 系统 → 文件，将本地 `release/<版本>/` 里的发行包和 `SHA256SUMS` 上传到 `$work`。浏览器自动化无法访问本机文件时，可用 1Panel 手动上传或经授权的安全传输通道。渲染隧道账号不能登录或传文件。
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
# 按本次新目录内的包处理。静态包应打印匹配的 JS 文件名，服务端应打印本次镜像标签。
if test -f "$work/client.tar.gz"; then
  stage_site "$client" client
  grep -lF 'https://boothapi.baolinfeng.cn' "$client/next-$v"/assets/index-*.js
fi
if test -f "$work/admin.tar.gz"; then
  stage_site "$admin" admin
  grep -lF 'https://boothapi.baolinfeng.cn/api' "$admin/next-$v"/_app-config*.js
fi
if test -f "$work/booth-server-$v.tar"; then
  docker load -i "$work/booth-server-$v.tar"
fi
echo '预检完成'
)
```

<a id="server"></a>
## 4. 服务端升级和备份

**以线上编排为准。** 本地 `.local/1panel/docker-compose.yml` 仍是旧快照。保留数据库、Redis、Silo、会话、AI 加密密钥、外部登录、公开域名、渲染网络和只读令牌挂载。不要在终端输出完整编排、容器环境变量或签名 URL。

1. **停机前**检查实际镜像、任务积压、在途渲染、待发邮件和 Webhook。记下现有数据库版本和关键数量。涉及迁移时用最新备份恢复到独立临时库，将新版迁移进程的数据库指向临时库，只运行 `node dist/scripts/migrate.js`，不启动连接真实队列的测试 Worker。失败先定位，保留已执行迁移校验和。
2. **准备候选编排**。在 1Panel 终端执行 `cp "$compose/docker-compose.yml" "$work/candidate.yml"`，在文件管理器中只改副本的共享 `image: booth-ai-server:<版本>` 和本次必要字段。确认 `api`、`worker` 都使用新标签，核对 [渲染配置](#renderer)。以下命令通过 `--project-directory` 保留原编排目录。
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

| 位置 | 上次验证通过的配置 |
| --- | --- |
| Windows | 计划任务 `Booth AI Production Renderer` 随用户登录启动。`.local/1panel/render-prod/run.cjs` 固定脚本版本，依赖 Node 24、Windows OpenSSH、`D:/Programs/blender/blender.exe` |
| 隧道 | Windows `127.0.0.1:15033` 经 SSH 反向转发至 Docker 私网网关 `172.30.62.1:15033`。`booth-render` 仅允许指定转发，禁用交互会话。开发节点 `5033` 与生产独立，两端均不开放公网渲染端口 |
| 编排 | API、Worker 加入 `1panel-network` 和外部网络 `booth-render-private`。`FS62_RENDER_ENABLED=true`、`DESIGN_RENDER_MODE=bridge`、`FS62_BRIDGE_URL=http://172.30.62.1:15033`、`DESIGN_RENDER_CONCURRENCY=1` |
| 令牌与下载 | `/opt/booth-ai/secrets/fs62-bridge-token:/run/secrets/fs62_bridge_token:ro`，`FS62_BRIDGE_TOKEN_FILE=/run/secrets/fs62_bridge_token`。节点的 `FS62_BRIDGE_ASSET_ORIGINS=https://boothapi.baolinfeng.cn` |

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

- [ ] 1Panel 中 API、Worker 都为 `healthy`，镜像标签正确。[API 就绪](https://boothapi.baolinfeng.cn/health/ready) 返回 200，`database`、`redis`、`storage` 都为 `ok`。核对本次实际迁移与源文件。
- [ ] 在本地 PowerShell 对照发布包与公网文件。浏览器强制刷新 [展台设计](https://boothai.baolinfeng.cn/design) 和 [管理后台](https://boothadmin.baolinfeng.cn/)，检查入口、菜单、登录、刷新子路由和接口请求。请求应命中 `https://boothapi.baolinfeng.cn/api/v1/...`。出现同源请求或 `/api/api/` 时回查第 2 节。
- [ ] 按变更范围核对展具、缩略图、模板、AI 用途、物料和规则。涉及渲染时检查第 6 节，实际生成 GLB 与正、左、右三张预览图。记录验证是在 Worker 直接调用还是用户提交经队列完成。付费调用、真实询价和邮件投递按授权范围执行。
- [ ] 在发布记录中写清时间、提交、各包版本、备份位置、迁移前后数量、验收结果和未验证项。保留可回退版本，清理临时传输文件，含密钥的备份另行安全保管。

```powershell
# 沿用第 1 节的 $out。只验证本次构建的前端。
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
## 8. 上线记录 · 2027-01-01 20:18（UTC+8）

| 项目 | 本次结果 |
| --- | --- |
| 发布 | `fs62` 分支 `440cf783`，`20261031-01` → `20270101-200104-440cf783`。客户端、管理后台、API、Worker 和 Windows 渲染脚本配套切换 |
| 数据 | 最新线上备份恢复演练通过。正式迁移 `092` → `185`，执行 70 个文件，共 162 条记录。保留 48 个方案、1 个用户。版本号存在跳号和同前缀文件，按完整文件名核对 |
| 展台设计 | 16 套展具、64 份渲染资源（场景、零件库、62 份 STL），共 96 个对象回读校验通过。4 个官方模板可访问。物料档案为空，规则沿用生产 v2，未发布开发库 v3 的 2 条按墙补充规则 |
| AI 与询价 | 概念图、背景图分别复用线上方案主题和画稿的模型，各 1 积分。平面识图沿用智选解析模型。自主设计询价前后端均关闭 |
| 已验收 | 两站首页、入口脚本、后台运行时配置、设计相关组件共 9 个公网文件与发布包一致。客户端设计页、展具、缩略图、模板和 API 就绪检查通过。生产 Worker 通过隧道调用真实 Blender，取回带展具的 GLB 和三张 PNG |
| 未验收 | 未通过真实账号走完设计提交、排队、入库全链路，未执行付费 AI 生成和真实询价 |
| 回退资料 | 云端 `/opt/booth-ai/upgrade-20270101-200104-440cf783/rollback/` 中的 `booth.dump`、`silo.tar.gz`、`frontend.tar.gz`、`docker-compose.yml` 通过 `SHA256SUMS` 校验。两站各留 `prev-20270101-200104-440cf783`。备份位于同机，未验证异地副本。此次涉及表、列改名，不能单独回退镜像 |
