param([string]$Account)

$ErrorActionPreference = 'Stop'
$taskName = 'FS62 Studio'
if (!$Account) {
    $Account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
}

$server = Join-Path $PSScriptRoot 'FS62-Web-Demo\server.py'
$python = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
if (!(Test-Path -LiteralPath $python -PathType Leaf)) {
    $python = (Get-Command python.exe -ErrorAction SilentlyContinue).Source
}
if (!$python -or !(Test-Path -LiteralPath $server -PathType Leaf)) {
    throw 'FS62 could not find its Python runtime or server.py.'
}

$action = New-ScheduledTaskAction -Execute $python -Argument ('-X utf8 -B "{0}" --supervise' -f $server)
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $Account
$principal = New-ScheduledTaskPrincipal -UserId $Account -LogonType Interactive -RunLevel Limited
$recovery = @{
    MultipleInstances = 'IgnoreNew'
    StartWhenAvailable = $true
    AllowStartIfOnBatteries = $true
    DontStopIfGoingOnBatteries = $true
    ExecutionTimeLimit = [TimeSpan]::Zero
    RestartCount = 99
    RestartInterval = New-TimeSpan -Minutes 1
}
$settings = New-ScheduledTaskSettingsSet @recovery
$task = @{
    TaskName = $taskName
    Action = $action
    Trigger = $trigger
    Principal = $principal
    Settings = $settings
    Description = 'Start the local FS62 Studio on port 8768 and recover its web service after a failure.'
}
Register-ScheduledTask @task -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName,State,@{n='Account';e={$_.Principal.UserId}}
