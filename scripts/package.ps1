#Requires -Version 7.3
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('aliyun', 'lingtong-test', 'lingtong-prod')]
    [string]$Target,
    [ValidateSet('all', 'client', 'admin', 'server', 'renderer')]
    [string]$App = 'all',
    [ValidateSet('linux/amd64', 'linux/arm64')]
    [string]$Platform = 'linux/amd64',
    [string]$RuntimeEnvFile,
    [string]$ServerArchive
)

$ErrorActionPreference = 'Stop'
$arguments = @($Target.ToLowerInvariant(), $App.ToLowerInvariant(), $Platform.ToLowerInvariant())
if ($RuntimeEnvFile) { $arguments += @('--runtime', (Resolve-Path -LiteralPath $RuntimeEnvFile).Path) }
if ($ServerArchive) { $arguments += @('--server', (Resolve-Path -LiteralPath $ServerArchive).Path) }
& node "$PSScriptRoot/package.mjs" @arguments
if ($LASTEXITCODE) { throw 'Release packaging failed.' }
