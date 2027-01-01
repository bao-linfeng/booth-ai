#Requires -Version 7.3
# One-time transition. Keep the SSH destination and pinned bridge version intact.
[CmdletBinding()]
param([Parameter(Mandatory)][switch]$AllowRestart)
$ErrorActionPreference = 'Stop'
if (!$AllowRestart) { throw 'Renderer restart not authorized.' }
$dir = (Resolve-Path -LiteralPath "$PSScriptRoot/../.local/1panel/render-prod").Path
$task = 'Booth AI Production Renderer'
$file = Join-Path $dir 'run.cjs'
$prev = Join-Path $dir 'run.before-same-origin.cjs'
$old = "FS62_BRIDGE_ASSET_ORIGINS:'https://'+host,"
$new = "FS62_BRIDGE_ASSET_ORIGINS:'https://boothapi.baolinfeng.cn,https://boothai.baolinfeng.cn',"
$source = [IO.File]::ReadAllText($file)
if ($source.Contains($new)) { throw 'Already configured. Check the running task separately.' }
if (!$source.Contains($old) -or ((Test-Path -LiteralPath $prev) -and [IO.File]::ReadAllText($prev) -ne $source)) {
    throw 'Unexpected launcher or previous migration.'
}

function Get-RendererCapacity {
    $token = [IO.File]::ReadAllText((Join-Path $dir 'bridge-token')).Trim()
    $headers = @{ Authorization = 'Bearer ' + $token }
    Invoke-RestMethod -Uri 'http://127.0.0.1:15033/capacity' -Headers $headers -TimeoutSec 5
}
function Wait-RendererReady {
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Seconds 2
        try {
            $capacity = Get-RendererCapacity
            $tunnel = Get-Content -LiteralPath "$dir/tunnel.json" -Raw | ConvertFrom-Json
            if ($capacity.capacity -eq 1 -and $tunnel.state -eq 'started' -and
                (Get-NetTCPConnection -OwningProcess $tunnel.pid -State Established -RemotePort 22 -ErrorAction SilentlyContinue)) { return }
        } catch { continue }
    }
    throw 'Renderer did not reconnect.'
}
function Stop-RendererTask {
    $bridgeId = (Get-Content -LiteralPath "$dir/bridge.json" -Raw | ConvertFrom-Json).pid
    $sshId = (Get-Content -LiteralPath "$dir/tunnel.json" -Raw | ConvertFrom-Json).pid
    $bridge = Get-CimInstance Win32_Process -Filter "ProcessId=$bridgeId"
    $ssh = Get-CimInstance Win32_Process -Filter "ProcessId=$sshId"
    Stop-ScheduledTask -TaskName $task
    # Task Scheduler can leave the detached Node supervisor and its children running.
    if ($bridge -and $ssh -and $bridge.ParentProcessId -eq $ssh.ParentProcessId -and
        $bridge.Name -eq 'node.exe' -and $bridge.CommandLine.Contains($dir) -and $bridge.CommandLine.Contains('fs62-render-bridge.mjs') -and
        $ssh.Name -eq 'ssh.exe' -and $ssh.CommandLine.Contains($dir) -and $ssh.CommandLine.Contains('booth-render@')) {
        $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($bridge.ParentProcessId)"
        if ($parent.Name -eq 'node.exe' -and $parent.CommandLine.Contains('run.cjs') -and $parent.CreationDate -le $bridge.CreationDate) {
            foreach ($item in $parent,$bridge,$ssh) {
                $now = Get-CimInstance Win32_Process -Filter "ProcessId=$($item.ProcessId)"
                if ($now -and $now.CreationDate -eq $item.CreationDate) { Stop-Process -Id $item.ProcessId }
            }
        }
    }
    for ($i=0; $i -lt 20; $i++) {
        Start-Sleep -Milliseconds 500
        $children = @('bridge','tunnel') | ForEach-Object { (Get-Content -LiteralPath "$dir/$_.json" -Raw | ConvertFrom-Json).pid }
        if (!(Get-Process -Id $children -ErrorAction SilentlyContinue) -and (Get-ScheduledTask -TaskName $task).State -ne 'Running') { return }
    }
    throw 'Previous renderer process still active. Do not start a second instance.'
}

if ((Get-RendererCapacity).active -ne 0) { throw 'Renderer busy.' }
if (!(Test-Path -LiteralPath $prev)) { Copy-Item -LiteralPath $file -Destination $prev }
Stop-RendererTask
try {
    [IO.File]::WriteAllText($file, $source.Replace($old, $new))
    & node --check $file
    if ($LASTEXITCODE) { throw 'Invalid launcher.' }
    Start-ScheduledTask -TaskName $task
    Wait-RendererReady
    Write-Host 'Renderer restarted. Verify Worker connectivity using deploy-status.'
} catch {
    Stop-RendererTask
    Copy-Item -LiteralPath $prev -Destination $file -Force
    Start-ScheduledTask -TaskName $task
    Wait-RendererReady
    throw
}
