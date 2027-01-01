#Requires -Version 7.3
[CmdletBinding()]
param(
    [ValidateSet('aliyun')][string]$Target = 'aliyun',
    [Parameter(ParameterSetName='Build')][ValidateSet('client','admin','server','all')][string]$App = 'all',
    [Parameter(Mandatory,ParameterSetName='Prepared')][ValidatePattern('^[0-9]{17}-[0-9a-f]{8}$')][string]$Version,
    [switch]$AllowDowntime,
    [switch]$AllowMigrations
)
$ErrorActionPreference = 'Stop'
if (!$Version) {
    $dirty = git -C "$PSScriptRoot/.." status --porcelain
    if ($LASTEXITCODE -or $dirty) { throw 'A clean Git checkout is required.' }
    if ($App -in 'all','server' -and !$AllowDowntime) { throw 'Server release requires -AllowDowntime.' }
    & "$PSScriptRoot/deploy-status.ps1" -Target $Target
    $release = & "$PSScriptRoot/package.ps1" -Target $Target -App $App | ForEach-Object {
        Write-Host $_
        if ($_ -match '^Release: (.+)$') { Split-Path -Leaf $Matches[1] }
    }
    if (!$release -or $release -is [array]) { throw 'No unique release directory.' }
    $Version = $release
    & "$PSScriptRoot/deploy-check.ps1" -Target $Target -Version $Version
}
$arguments = @('apply', $Version)
if ($AllowDowntime) { $arguments += '--downtime' }
if ($AllowMigrations) { $arguments += '--migrate' }
& node "$PSScriptRoot/deploy-aliyun.mjs" @arguments
if ($LASTEXITCODE) { throw 'Check deploy-status for remote result before retrying.' }
