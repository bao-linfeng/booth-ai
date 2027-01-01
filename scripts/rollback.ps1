#Requires -Version 7.3
[CmdletBinding()]
param(
    [ValidateSet('aliyun')][string]$Target = 'aliyun',
    [Parameter(Mandatory)][ValidatePattern('^[0-9]{17}-[0-9a-f]{8}$')][string]$Version,
    [switch]$AllowDowntime
)
$ErrorActionPreference = 'Stop'
$status = & node "$PSScriptRoot/deploy-aliyun.mjs" status | ConvertFrom-Json
if ($LASTEXITCODE -or $status.current.latest -ne $Version) { throw 'Only the current release can be rolled back.' }
if ($status.current.server -eq $Version -and !$AllowDowntime) { throw 'Server rollback requires -AllowDowntime.' }
& node "$PSScriptRoot/deploy-aliyun.mjs" rollback $Version
if ($LASTEXITCODE) { throw 'Rollback failed. Check deploy-status.' }
