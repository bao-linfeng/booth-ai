#Requires -Version 7.3
[CmdletBinding()]
param(
    [ValidateSet('aliyun')][string]$Target = 'aliyun',
    [ValidatePattern('^[0-9]{17}-[0-9a-f]{8}$')][string]$Version,
    [switch]$Uploaded
)
$ErrorActionPreference = 'Stop'
if (!$Version) {
    & "$PSScriptRoot/deploy-status.ps1" -Target $Target
    return
}
$arguments = @('prepare', $Version)
if ($Uploaded) { $arguments += '--uploaded' }
& node "$PSScriptRoot/deploy-aliyun.mjs" @arguments
if ($LASTEXITCODE) { throw 'Release check failed. No cutover requested.' }
