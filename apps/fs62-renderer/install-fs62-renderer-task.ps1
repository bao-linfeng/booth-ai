param([string]$Account)

$ErrorActionPreference = 'Stop'
$legacyTaskNames = @('FS62 Studio', 'FS62 Studio on port 8768')
$taskName = 'FS62 Blender Bridge'
if (!$Account) {
    $Account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
}

$bridge = Join-Path $PSScriptRoot 'fs62-render-bridge.mjs'
$launcher = Join-Path $PSScriptRoot 'start-fs62-blender-bridge.cmd'
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
$tokenFile = Join-Path $PSScriptRoot '..\..\.local\fs62-bridge-token'
if (!$node -or !(Test-Path -LiteralPath $bridge -PathType Leaf) -or !(Test-Path -LiteralPath $launcher -PathType Leaf)) {
    throw 'FS62 could not find Node.js or the Blender bridge.'
}
if (!(Test-Path -LiteralPath $tokenFile -PathType Leaf)) {
    $tokenDirectory = Split-Path -Parent $tokenFile
    New-Item -ItemType Directory -Path $tokenDirectory -Force | Out-Null
    $token = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48)).TrimEnd('=').Replace('+', '-').Replace('/', '_')
    [IO.File]::WriteAllText($tokenFile, $token, [Text.Encoding]::ASCII)
}

$action = New-ScheduledTaskAction -Execute $env:ComSpec -Argument ('/c ""{0}""' -f $launcher) -WorkingDirectory $PSScriptRoot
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
    Description = 'Start the Node.js FS62 Blender bridge on port 5033.'
}
foreach ($legacyTaskName in $legacyTaskNames) {
    Stop-ScheduledTask -TaskName $legacyTaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $legacyTaskName -Confirm:$false -ErrorAction SilentlyContinue
}
Register-ScheduledTask @task -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName,State,@{n='Account';e={$_.Principal.UserId}}
